import { requestPage, reviewPage, protectPortfolio } from './access-views.mjs';

export const schema = `CREATE TABLE IF NOT EXISTS access_requests (
 id TEXT PRIMARY KEY, visitor_hash TEXT UNIQUE NOT NULL, approval_hash TEXT NOT NULL,
 reason TEXT NOT NULL, ip_hash TEXT NOT NULL, state TEXT NOT NULL,
 created INTEGER NOT NULL, expires INTEGER NOT NULL,
 resource_hash TEXT, resource_expires INTEGER
);
CREATE INDEX IF NOT EXISTS access_ip_time ON access_requests(ip_hash, created);
CREATE INDEX IF NOT EXISTS access_resource ON access_requests(resource_hash);`;
const TOKEN = /^[a-f0-9]{64}$/;
const ID = /^[a-f0-9]{32}$/;
const minutes = 60_000;
const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  'CDN-Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};
export function randomToken(bytes = 32) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
}
export async function hash(value) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map(x => x.toString(16).padStart(2, '0')).join('');
}
function json(data, status = 200, extra = {}) { return Response.json(data, { status, headers: { ...headers, ...extra } }); }
function fail(message, status = 400) { return json({ message }, status); }
function page(html, nonce, portfolioCapable = false) {
  return new Response(html, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': portfolioCapable ? "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" : `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'` } });
}
function cookie(request, name) {
  return (request.headers.get('Cookie') || '').split(';').map(s => s.trim()).find(s => s.startsWith(name + '='))?.slice(name.length + 1) || '';
}
async function body(request) {
  if (request.headers.get('Origin') !== new URL(request.url).origin || request.headers.get('Sec-Fetch-Site') === 'cross-site') throw new Error('来源验证失败，请从网站页面重试。');
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) throw new Error('请求格式不正确。');
  // Bound streamed input too; Content-Length alone is not trustworthy.
  const reader = request.body?.getReader();
  if (!reader) throw new Error('请填写访问原因。');
  let total = 0, raw = '';
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > 4096) { await reader.cancel(); throw new Error('请求内容过长。'); }
    raw += decoder.decode(value, { stream: true });
  }
  const result = JSON.parse(raw + decoder.decode());
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('请求格式不正确。');
  return result;
}

export function createAccessGate({ portfolio, send = fetch, now = Date.now }) {
  const initialized = new WeakMap();
  async function dbFor(env) {
    if (!env.DB) throw new Error('storage_unavailable');
    if (!initialized.has(env.DB)) {
      // Idempotent additive schema; never touches existing visitor data.
      const setup = env.DB.batch(schema.split(';').map(s => s.trim()).filter(Boolean).map(s => env.DB.prepare(s)));
      initialized.set(env.DB, setup);
      setup.catch(() => initialized.delete(env.DB));
    }
    await initialized.get(env.DB);
    return env.DB;
  }
  return async function gate(request, env, next) {
    const url = new URL(request.url), path = url.pathname;
    const nonce = randomToken(16);
    if (request.method === 'GET' && path === '/_access/review') return page(reviewPage(nonce), nonce);
    if (path === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: { ...headers, 'Content-Type': 'text/plain' } });
    if (path.startsWith('/_access/') && request.method === 'POST') {
      let input;
      try { input = await body(request); } catch { return fail('请求无效，请从网站页面重试。'); }
      try {
        const db = await dbFor(env), time = now();
        if (path === '/_access/request') {
          if (!TOKEN.test(input.visitor || '') || typeof input.reason !== 'string') return fail('请填写访问原因。');
          const reason = input.reason.trim();
          if (reason.length < 2 || reason.length > 300) return fail('请填写 2–300 字的访问原因。');
          // Only a configured official Bark endpoint is accepted; never use client URLs.
          if (!/^https:\/\/api\.day\.app\/[A-Za-z0-9_-]+\/?$/.test(env.BARK_URL || '')) return fail('访问申请暂未开放，请稍后再试。', 503);
          const visitorHash = await hash(input.visitor);
          const existing = await db.prepare('SELECT id, state, expires FROM access_requests WHERE visitor_hash=?').bind(visitorHash).first();
          if (existing) return existing.expires > time && ['pending', 'approved'].includes(existing.state) ? json({ id: existing.id }) : fail('请刷新页面后重新申请。', 409);
          const ipHash = await hash((request.headers.get('CF-Connecting-IP') || 'local') + env.BARK_URL);
          const id = randomToken(16), key = randomToken();
          await db.prepare('DELETE FROM access_requests WHERE created < ?').bind(time - 24 * 60 * minutes).run();
          // A single conditional insert makes the notification rate limits atomic.
          const inserted = await db.prepare(`INSERT INTO access_requests (id,visitor_hash,approval_hash,reason,ip_hash,state,created,expires)
            SELECT ?,?,?,?,?,'sending',?,? WHERE
            (SELECT COUNT(*) FROM access_requests WHERE ip_hash=? AND created>?)<2 AND
            (SELECT COUNT(*) FROM access_requests WHERE ip_hash=? AND created>?)<10 AND
            (SELECT COUNT(*) FROM access_requests WHERE created>?)<100 RETURNING id`)
            .bind(id, visitorHash, await hash(key), reason, ipHash, time, time + 15 * minutes, ipHash, time - minutes, ipHash, time - 60 * minutes, time - 60 * minutes).first();
          if (!inserted) return fail('申请较频繁，请稍后再试。', 429);
          try {
            const result = await send(env.BARK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '作品集 · 新的访问申请', body: reason + '\n\n点击查看并决定是否同意。本次申请 15 分钟内有效。', group: '作品集访问审批', url: url.origin + '/_access/review#' + id + '.' + key, isArchive: 1 }), signal: AbortSignal.timeout(10000) });
            const data = await result.json();
            if (!result.ok || data.code !== 200) throw new Error('push_failed');
            await db.prepare("UPDATE access_requests SET state='pending' WHERE id=? AND state='sending'").bind(id).run();
            return json({ id });
          } catch {
            await db.prepare("UPDATE access_requests SET state='failed' WHERE id=?").bind(id).run();
            return fail('通知暂时发送失败，请稍后刷新重试。', 502);
          }
        }
        if (path === '/_access/end') {
          if (!TOKEN.test(input.token || '')) return fail('无效请求。');
          const proof = cookie(request, 'visit_' + input.token.slice(0, 16));
          if (!TOKEN.test(proof)) return fail('无效请求。', 403);
          await db.prepare("UPDATE access_requests SET state='expired' WHERE resource_hash=? AND visitor_hash=?").bind(await hash(input.token), await hash(proof)).run();
          return json({ ok: true });
        }
        if (!ID.test(input.id || '')) return fail('申请不存在或已失效。', 404);
        if (path === '/_access/review' || path === '/_access/decide') {
          if (!TOKEN.test(input.key || '')) return fail('审批链接无效或已失效。', 403);
          const row = await db.prepare('SELECT * FROM access_requests WHERE id=? AND approval_hash=?').bind(input.id, await hash(input.key)).first();
          if (!row) return fail('审批链接无效或已失效。', 403);
          if (path === '/_access/review') return json({ reason: row.reason, created: row.created, state: row.expires > time ? row.state : 'expired' });
          if (!['approve', 'deny'].includes(input.decision)) return fail('请选择同意或拒绝。');
          const result = await db.prepare("UPDATE access_requests SET state=? WHERE id=? AND state='pending' AND expires>? RETURNING id").bind(input.decision === 'approve' ? 'approved' : 'denied', row.id, time).first();
          return result ? json({ ok: true }) : fail('该申请已处理或已过期。', 409);
        }
        if (!TOKEN.test(input.visitor || '')) return fail('访问凭证无效。', 403);
        const visitorHash = await hash(input.visitor);
        const row = await db.prepare('SELECT * FROM access_requests WHERE id=? AND visitor_hash=?').bind(input.id, visitorHash).first();
        if (!row) return fail('申请不存在或已失效。', 404);
        if (path === '/_access/status') return json({ state: row.expires > time ? row.state : 'expired' });
        if (path === '/_access/cancel') {
          await db.prepare("UPDATE access_requests SET state='expired' WHERE id=? AND state IN ('pending','approved','sending')").bind(row.id).run();
          return json({ ok: true });
        }
        if (path === '/_access/enter') {
          const token = randomToken();
          const result = await db.prepare("UPDATE access_requests SET state='used',resource_hash=?,resource_expires=? WHERE id=? AND state='approved' AND expires>? RETURNING id").bind(await hash(token), time + 120 * minutes, row.id, time).first();
          if (!result) return fail('本次授权已使用或已失效，请重新申请。', 403);
          const secure = url.protocol === 'https:' ? '; Secure' : '';
          return json({ html: protectPortfolio(portfolio, token) }, 200, { 'Set-Cookie': `visit_${token.slice(0, 16)}=${input.visitor}; Path=/; Max-Age=7200; HttpOnly; SameSite=Strict${secure}` });
        }
        return fail('请求不存在。', 404);
      } catch {
        return fail('访问服务暂时不可用，请稍后再试。', 503);
      }
    }
    // Every document navigation, including refresh, gets a new blank request
    // page. Approval is never read from a remembered login or a browser cookie.
    if (request.headers.get('Sec-Fetch-Mode') === 'navigate' || request.headers.get('Sec-Fetch-Dest') === 'document' || path === '/' || path === '/index.html') {
      return request.method === 'GET' ? page(requestPage(nonce), nonce, true) : fail('请重新申请访问。', 403);
    }
    const match = path.match(/^\/_view\/([a-f0-9]{64})\/(.+)$/);
    if (!match) return fail('请先申请访问。', 403);
    try {
      const [, token, target] = match;
      const proof = cookie(request, 'visit_' + token.slice(0, 16));
      if (!TOKEN.test(proof)) return fail('请先申请访问。', 403);
      // Explicit asset allowlist; never expose a second route to portfolio HTML.
      const asset = /^(assets\/[a-zA-Z0-9_./-]+\.(png|jpe?g|webp|gif|svg|mp4|pdf)|[a-zA-Z0-9_-]+\.(css|js))$/.test(target) && !target.includes('..');
      const visits = target === 'api/visits';
      if ((!asset && !visits) || (asset && !['GET', 'HEAD'].includes(request.method))) return fail('访问路径不存在。', 404);
      const db = await dbFor(env);
      const row = await db.prepare("SELECT id FROM access_requests WHERE resource_hash=? AND visitor_hash=? AND state='used' AND resource_expires>?").bind(await hash(token), await hash(proof), now()).first();
      if (!row) return fail('本次访问已结束，请重新申请。', 403);
      url.pathname = '/' + target;
      const forwarded = new Request(url, request);
      forwarded.headers.delete('oai-authenticated-user-id');
      const response = await next(forwarded, asset);
      const protectedResponse = new Response(response.body, response);
      Object.entries(headers).forEach(([key, value]) => protectedResponse.headers.set(key, value));
      return protectedResponse;
    } catch { return fail('访问服务暂时不可用。', 503); }
  };
}
