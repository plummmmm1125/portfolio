const style = `:root{color-scheme:light;color:#242622;background:#fafaf8;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue",sans-serif}*{box-sizing:border-box}body{margin:0;min-height:100svh;display:flex;flex-direction:column}header,footer{padding:28px 6vw;display:flex;justify-content:space-between;gap:20px;font-size:13px;letter-spacing:.08em}header strong{font-size:18px;letter-spacing:0}header span,footer{color:#777c73}main{width:min(100% - 44px,520px);margin:auto;padding:60px 0 80px}.eyebrow{font-size:12px;letter-spacing:.18em;color:#777c73;margin:0 0 22px}h1{font-size:clamp(34px,8vw,48px);font-weight:600;letter-spacing:-.05em;line-height:1.2;margin:0 0 20px}.intro{line-height:1.85;color:#71766c;margin-bottom:38px}label{display:block;font-size:15px;margin-bottom:12px}textarea{display:block;width:100%;resize:vertical;min-height:146px;border:1px solid #dcded6;border-radius:14px;background:white;padding:18px;font:inherit;font-size:16px;line-height:1.7;color:inherit;outline:none}textarea:focus{border-color:#65715b;box-shadow:0 0 0 3px #65715b18}.hint{font-size:12px;color:#777c73;line-height:1.8;margin:10px 0 24px}button{border:0;border-radius:999px;padding:16px 24px;background:#292e24;color:white;font:inherit;cursor:pointer;min-height:52px}button:disabled{opacity:.5;cursor:default}form>button{width:100%}.secondary{background:#e9ece4;color:#343c2c}.actions{display:flex;gap:12px}.actions button{flex:1}.status{line-height:1.8;margin:20px 0;white-space:pre-wrap}.reason{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.85;padding:22px;background:#fff;border:1px solid #e4e6df;border-radius:14px;margin:24px 0}.meta{font-size:13px;color:#777c73}a{color:inherit}footer{font-size:11px}button:focus-visible,a:focus-visible{outline:3px solid #89997d;outline-offset:5px}[hidden]{display:none!important}@media(max-width:500px){header,footer{padding:24px}header span{font-size:10px}main{padding:42px 0}footer{flex-wrap:wrap}}`;

function shell(title, body, script, nonce) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${title} · 李欣玉</title><style nonce="${nonce}">${style}</style></head><body><header><strong>李欣玉</strong><span>CONTENT & DESIGN</span></header><main>${body}</main><footer><span>© XINYU LI · PRIVATE PORTFOLIO</span><span>每次访问，单独授权</span></footer><script nonce="${nonce}">${script}</script></body></html>`;
}

const common = String.raw`const status=document.querySelector('.status');
async function api(action,data){const response=await fetch('/_access/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store',signal:AbortSignal.timeout(15000)});const result=await response.json();if(!response.ok)throw new Error(result.message||'暂时无法处理，请稍后重试。');return result;}
function message(text){status.textContent=text;}
addEventListener('pageshow',event=>{if(event.persisted)location.replace('/');});`;

export function requestPage(nonce) {
  return shell('申请访问', `<p class="eyebrow">A LITTLE INTRODUCTION FIRST</p><h1>很高兴，与你相遇。</h1><p class="intro">这里是我的个人作品集。<br>请简单写下访问原因，待我同意后即可浏览。</p><form><label for="reason">访问原因</label><textarea id="reason" name="reason" minlength="2" maxlength="300" placeholder="例如：想了解你的内容策划作品，交流合作机会。" required></textarea><p class="hint">仅需填写访问原因，请勿填写敏感个人信息。<br>原因将发送给网站主人用于审批，申请 15 分钟内有效。<br>刷新或重新打开网页，均需重新申请；单次浏览最长 2 小时。</p><button type="submit">申请访问</button></form><p class="status" role="status" aria-live="polite"></p><noscript>请开启 JavaScript 后提交访问申请。</noscript>`, common + String.raw`
const form=document.querySelector('form'),button=form.querySelector('button');
const visitor=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
let id,entering=false,stopped=false;
form.addEventListener('submit',async event=>{event.preventDefault();button.disabled=true;try{const result=await api('request',{reason:form.reason.value,visitor});id=result.id;form.hidden=true;message('申请已发送，正在等待同意。\n请保持此页面打开，无需刷新。');poll();}catch(error){message(error.message);button.disabled=false;}});
async function poll(){if(stopped)return;try{const result=await api('status',{id,visitor});if(result.state==='approved'){entering=true;const response=await api('enter',{id,visitor});document.open();document.write(response.html);document.close();return;}if(result.state!=='pending'){stopped=true;message(result.state==='denied'?'本次访问申请未获同意。':'本次申请已失效，请刷新后重新申请。');return;}}catch(error){message(error.message+'\n正在尝试重新连接，请勿刷新。');}setTimeout(poll,5000);}
addEventListener('pagehide',()=>{stopped=true;if(id&&!entering)navigator.sendBeacon('/_access/cancel',new Blob([JSON.stringify({id,visitor})],{type:'application/json'}));});`, nonce);
}

export function reviewPage(nonce) {
  return shell('审批访问', `<p class="eyebrow">PRIVATE PORTFOLIO / ACCESS REQUEST</p><h1>一位访客，想看看。</h1><p class="intro">查看访问原因，再决定是否开放本次浏览。</p><div class="meta" id="time"></div><div class="reason" hidden></div><div class="actions" hidden><button id="deny" class="secondary">拒绝</button><button id="approve">同意本次访问</button></div><p class="hint">同意仅适用于这一次页面打开。<br>访客刷新或重新打开网页后，需要再次申请。</p><p class="status" role="status" aria-live="polite">正在读取申请…</p>`, common + String.raw`
const [id,key]=location.hash.slice(1).split('.');history.replaceState(null,'',location.pathname);
const actions=document.querySelector('.actions');
async function load(){try{const result=await api('review',{id,key});document.querySelector('.reason').textContent=result.reason;document.querySelector('.reason').hidden=false;document.querySelector('#time').textContent=new Date(result.created).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+' · 北京时间';if(result.state==='sending'){message('正在确认通知，请稍候…');setTimeout(load,1500);return;}if(result.state==='pending'){actions.hidden=false;message('等待你的决定');}else message('该申请已处理或已过期，无法重复批准。');}catch(error){message(error.message);}}
async function decide(decision){actions.querySelectorAll('button').forEach(b=>b.disabled=true);try{await api('decide',{id,key,decision});actions.hidden=true;message(decision==='approve'?'已同意，访客页面将自动进入作品集。':'已拒绝本次访问。');}catch(error){message(error.message);actions.querySelectorAll('button').forEach(b=>b.disabled=false);}}
document.querySelector('#approve').onclick=()=>decide('approve');document.querySelector('#deny').onclick=()=>decide('deny');load();`, nonce);
}

export function protectPortfolio(html, token) {
  const prefix = '/_view/' + token + '/';
  // All existing artwork, CSS and JS paths are relative. Keep in-page anchors
  // on the real document URL while resolving resources under this visit only.
  const guard = `<base href="${prefix}"><script>history.replaceState(null,'','/'+location.hash);addEventListener('pageshow',e=>{if(e.persisted)location.replace('/');});addEventListener('pagehide',()=>{navigator.sendBeacon('/_access/end',new Blob([JSON.stringify({token:'${token}'})],{type:'application/json'}));document.body.replaceChildren();});setTimeout(()=>location.replace('/'),7200000);</script>`;
  return html.replace('<head>', '<head>' + guard).replaceAll('href="#', 'href="/#');
}
