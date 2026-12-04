import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createAccessGate, hash, randomToken } from '../worker/access.mjs';
import { readFileSync } from 'node:fs';

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  const DB = {prepare(sql) { return { args: [], bind(...args) { this.args=args; return this; }, async first() { return sqlite.prepare(sql).get(...this.args) || null; }, async run() { return sqlite.prepare(sql).run(...this.args); } }; }, async batch(items) { return Promise.all(items.map(item=>item.run())); } };
  let clock=Date.now(), sent=[], failPush=false;
  const env={DB,BARK_URL:'https://api.day.app/test-key'};
  const gate=createAccessGate({portfolio:readFileSync(new URL('../site/index.html',import.meta.url),'utf8'),now:()=>clock,send:async(url,options)=>{sent.push(JSON.parse(options.body));return Response.json({code:failPush?500:200});}});
  const next=async request=>new Response('protected:'+new URL(request.url).pathname);
  const call=(path,data,headers={})=>gate(new Request('https://test.example'+path,{method:data?'POST':'GET',headers:{Origin:'https://test.example','Content-Type':'application/json',...headers},...(data?{body:JSON.stringify(data)}:{})}),env,next);
  const apply=async(reason='想了解内容策划作品')=>{const visitor=randomToken();const response=await call('/_access/request',{reason,visitor});const {id}=await response.json();const key=sent.at(-1)?.url.split('.').at(-1);return {id,visitor,key,response};};
  return {sqlite,env,call,apply,sent,advance(ms){clock+=ms;},fail(){failPush=true;}};
}

test('approval grants one document only; assets require both visit URL and HttpOnly cookie',async()=>{
 const s=setup();const root=await s.call('/');assert.equal(root.status,200);assert.match(await root.text(),/申请访问/);
 assert.equal((await s.call('/assets/skills/image1.jpeg')).status,403);
 assert.equal((await s.call('/api/visits')).status,403);
 const a=await s.apply();assert.equal(a.response.status,200);assert.equal(s.sent.length,1);
 assert.equal((await s.call('/_access/enter',a)).status,403);
 assert.equal((await s.call('/_access/review',{id:a.id,key:randomToken()})).status,403);
 await s.call('/_access/review');assert.equal((await (await s.call('/_access/status',a)).json()).state,'pending');
 assert.equal((await s.call('/_access/decide',{...a,decision:'approve'})).status,200);
 assert.equal((await s.call('/_access/decide',{...a,decision:'approve'})).status,409);
 const entered=await s.call('/_access/enter',a);assert.equal(entered.status,200);
 const {html}=await entered.json();const token=html.match(/<base href="\/_view\/([a-f0-9]+)/)[1];
 assert.match(html,/技能展示/);assert.match(html,/href="\/#about"/);assert.match(html,/pagehide/);
 assert.equal((await s.call('/_access/enter',a)).status,403);
 const cookie=entered.headers.get('set-cookie').split(';')[0];assert.match(entered.headers.get('set-cookie'),/HttpOnly; SameSite=Strict; Secure/);
 const resource='/_view/'+token+'/assets/skills/image1.jpeg';
 assert.equal((await s.call(resource)).status,403);
 const valid=await s.call(resource,null,{Cookie:cookie});assert.equal(valid.status,200);assert.match(valid.headers.get('cache-control'),/no-store/);
 assert.equal((await s.call('/_view/'+token+'/index.html',null,{Cookie:cookie})).status,404);
 assert.match(await (await s.call(resource,null,{Cookie:cookie,'Sec-Fetch-Mode':'navigate'})).text(),/申请访问/);
 assert.match(await (await s.call('/',null,{Cookie:cookie})).text(),/申请访问/);
 assert.equal((await s.call('/_access/end',{token},{Cookie:cookie})).status,200);
 assert.equal((await s.call(resource,null,{Cookie:cookie})).status,403);
});

test('denied, expired and cancelled requests cannot be used',async()=>{
 for(const action of ['deny','expire','cancel']){
  const s=setup(),a=await s.apply();
  if(action==='deny')await s.call('/_access/decide',{...a,decision:'deny'});
  if(action==='expire')s.advance(16*60_000);
  if(action==='cancel')await s.call('/_access/cancel',a);
  assert.equal((await s.call('/_access/decide',{...a,decision:'approve'})).status,409);
  assert.equal((await s.call('/_access/enter',a)).status,403);
 }
});

test('server validation, CSRF and rate limits prevent unwanted pushes',async()=>{
 const s=setup();
 assert.equal((await s.call('/_access/request',{reason:'a',visitor:randomToken()})).status,400);
 assert.equal((await s.call('/_access/request',{reason:'valid',visitor:randomToken()},{Origin:'https://evil.example'})).status,400);
 assert.equal((await s.call('/_access/request',{reason:'x'.repeat(5000),visitor:randomToken()})).status,400);
 assert.equal(s.sent.length,0);
 const a=await s.apply();assert.equal((await s.call('/_access/request',{reason:'repeat',visitor:a.visitor})).status,200);assert.equal(s.sent.length,1);
 await s.apply();assert.equal((await s.apply()).response.status,429);assert.equal(s.sent.length,2);
 s.advance(61_000);assert.equal((await s.apply()).response.status,200);
});

test('Bark or storage failure never opens the portfolio',async()=>{
 const s=setup();s.fail();const a=await s.apply();assert.equal(a.response.status,502);
 assert.equal((await s.call('/assets/day.png')).status,403);
 delete s.env.BARK_URL;assert.equal((await s.apply()).response.status,503);
 delete s.env.DB;assert.equal((await s.call('/_access/request',{reason:'hello',visitor:randomToken()})).status,503);
});

test('parallel consume is atomic and authorization is visitor-bound',async()=>{
 const s=setup(),a=await s.apply();await s.call('/_access/decide',{...a,decision:'approve'});
 assert.equal((await s.call('/_access/enter',{...a,visitor:randomToken()})).status,404);
 const responses=await Promise.all([s.call('/_access/enter',a),s.call('/_access/enter',a)]);
 assert.deepEqual(responses.map(x=>x.status).sort(),[200,403]);
});

test('request and approval scripts parse and never interpolate visitor text into HTML',async()=>{
 const {Script}=await import('node:vm');const {requestPage,reviewPage,protectPortfolio}=await import('../worker/access-views.mjs');
 for(const html of [requestPage('test'),reviewPage('test'),protectPortfolio('<html><head></head><body></body></html>',randomToken())]){
  for(const match of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g))new Script(match[1]);
 }
 const s=setup(),a=await s.apply('<script>alert(1)</script>');const review=await s.call('/_access/review');
 assert.ok(!(await review.text()).includes('<script>alert(1)</script>'));
 const info=await (await s.call('/_access/review',{id:a.id,key:a.key})).json();assert.equal(info.reason,'<script>alert(1)</script>');
});
