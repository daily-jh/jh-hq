'use strict';
// Run: node --test tests/team-roles-v38.test.js
const {test}=require('node:test');
const assert=require('node:assert/strict');
const H=require('../js/hq-team-roles.js');
const A=require('../js/hq-office-art-v34.js');
const now=Date.parse('2026-11-30T10:00:00Z');
const at=new Date(now-1000).toISOString();
function msg(text,extra={}){return {id:'101',authorId:'jihun',at,text,...extra};}
function assignments(text,extra={},tasks=[]){return H.assignments(tasks,[msg(text,extra)],now);}
test('six independent artworks and exact parent counts',()=>{
 assert.equal(H.roles.length,6);
 assert.equal(new Set(H.roles.map(r=>r.art)).size,6);
 for(const [p,n] of Object.entries({gpt:2,claude:2,pickle1:1,pickle2:1}))assert.equal(H.roles.filter(r=>r.parent===p).length,n);
});
test('different instructions to different recipients do not contaminate classification',()=>{
 assert.deepEqual(Object.keys(assignments('@GPT 복지 사례계획 @Claude API 서버 DB')).sort(),['claude.be','gpt.plan']);
 assert.deepEqual(Object.keys(assignments('@GPT UI 디자인 @Claude API 서버 DB')).sort(),['claude.be','gpt.ux']);
 assert.deepEqual(Object.keys(assignments('@GPT @피클2 UI 정리')).sort(),['gpt.ux','pickle2.life']);
});
test('model metadata and structured mentions',()=>{
 assert.deepEqual(Object.keys(assignments('[개인 업무] [모델 요청: GPT=UI] @GPT 복지 사업')),['gpt.plan']);
 assert.deepEqual(Object.keys(assignments('API 백엔드 서버',{mentions:['claude']})),['claude.be']);
});
test('only confirmed and recent owner instructions',()=>{
 for(const extra of [{id:'msg_tmp'},{id:'srv_tmp'},{authorId:'pickle2'},{at:new Date(now-121000).toISOString()},{at:new Date(now+1000).toISOString()}])assert.deepEqual(assignments('@피클1 체험단 정리',extra),{});
 assert.deepEqual(assignments('@피클1'),{});
});
test('newest active task first and completed exact task is not replayed',()=>{
 const done={id:'a',assigneeId:'pickle1',status:'done',title:'체험단 정리',updatedAt:new Date(now).toISOString()};
 assert.deepEqual(assignments('@피클1 체험단 정리',{},[done]),{});
 const tasks=[{id:'a',status:'doing',assigneeId:'pickle2',title:'오래된 일정',updatedAt:new Date(now-10000).toISOString()},{id:'b',status:'doing',assigneeId:'pickle2',title:'최신 일정',updatedAt:at}];
 assert.equal(H.assignments(tasks,[],now)['pickle2.life'].id,'task:b');
});
test('all map projections have valid coordinates and floor filtering',()=>{
 for(const v of ['plan','section','3f','2f','1f'])for(const r of H.roles)for(const k of ['planHome','planWork']){
  const p=A.screen(v,A.world(r.floor,r[k]));
  assert.equal(p.visible,['plan','section',r.floor].includes(v));
  if(p.visible)assert.ok(Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1);
 }
});
