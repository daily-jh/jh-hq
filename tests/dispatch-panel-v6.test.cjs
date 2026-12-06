const {test}=require('node:test');const assert=require('node:assert/strict');
global.HQDispatchFoundation=require('../js/v6/dispatch-foundation.js');
const D=require('../js/v6/dispatch-panel.js');
const now=Date.parse('2026-12-02T14:00:00Z');
const state={tasks:[{id:'1',title:'a',assigneeId:'claude',status:'doing',updatedAt:'2026-12-02T10:00:00Z'},{id:'2',title:'b',assigneeId:'gpt',status:'todo'},{id:'3',title:'c',assigneeId:'gpt',status:'done'}]};
const fresh='2026-12-02T13:55:00Z';
test('no profiles: everything unknown, auto call disabled',()=>{
  const M=D.model(state,null,{state:'error'},now);
  assert.equal(M.profilesKnown,false);assert.ok(M.agents.every(a=>a.conn==='unk'));
  assert.equal(M.tasks.length,2);assert.ok(M.tasks.every(x=>x.ack==='queued'));
  const h=D.html(M,'',now);assert.match(h,/자동 호출 비활성화/);assert.doesNotMatch(h,/<button[^>]*>자동 호출/);
});
test('connection states come only from verified fresh probes',()=>{
  const ok={agent_id:'claude',enabled:true,mode:'api',quota:'available',probe:'passed',checked_at:fresh,executor_verified:true,budget_allowed:true};
  assert.equal(D.connState(ok,now),'ready');
  assert.equal(D.connState({...ok,checked_at:'2026-12-02T13:00:00Z'},now),'stale');
  assert.equal(D.connState({...ok,quota:'exhausted'},now),'quota');
  assert.equal(D.connState({...ok,mode:'manual'},now),'manual');
  assert.equal(D.connState({...ok,mode:'scheduled'},now),'scheduled');
  assert.equal(D.connState({...ok,budget_allowed:false},now),'unk');
  assert.equal(D.connState({...ok,enabled:false},now),'off');
  assert.equal(D.connState(null,now),'unk');
});
test('run record marks task as run_recorded, others stay queued',()=>{
  const M=D.model(state,[{id:'r1',task_id:'1',agent:'claude',status:'running',started_at:fresh}],{state:'ok',list:[]},now);
  const by=Object.fromEntries(M.tasks.map(x=>[x.id,x.ack]));assert.deepEqual(by,{'1':'run_recorded','2':'queued'});
  assert.equal(M.agents.find(a=>a.id==='claude').running,1);assert.equal(M.counts.recorded,1);
});
test('copy text carries task id and run instructions',()=>{assert.match(D.copyText(state,'2'),/\[업무 #2\].*\n.*GPT/);});

test('unknown source is never presented as an empty live queue',()=>{
 const M=D.model(state,[],{state:'ok',list:[]},now);
 const h=D.html(M,'',now,{},'unknown');
 assert.match(h,/서버 업무 스냅샷 미확인/);assert.doesNotMatch(h,/data-dsp-copy="/);
});
test('attention is sorted first and filters are local',()=>{
 const runs=[{id:'r1',task_id:'1',agent:'claude',status:'failed'},{id:'r2',task_id:'2',agent:'gpt',status:'succeeded'}];
 const M=D.model(state,runs,{state:'ok',list:[]},now);
 assert.deepEqual(D.filtered(M,{}).map(x=>x.phase),['attention','review']);
 assert.deepEqual(D.filtered(M,{dspAgent:'gpt',dspQ:'b'}).map(x=>x.id),['2']);
 assert.equal(D.runState(state.tasks[0],null,false),'unknown');
 assert.equal(D.runState(state.tasks[0],[{id:'r',task_id:'1',agent:'gpt',status:'running'}],true),'attention');
});
test('copy does not request legacy run creation or blind retry',()=>{
 assert.doesNotMatch(D.copyText(state,'1'),/POST|PATCH|\/api\/runs/);
 assert.match(D.copyText(state,'1'),/재호출하지 말고/);
});
test('escape untrusted task titles and no fake runtime authority',()=>{
 const M=D.model({tasks:[{id:'4',title:'<img onerror=alert(1)>',assigneeId:'gpt',status:'todo'}]},[],{state:'ok',list:[]},now);
 const h=D.html(M,'',now,{},'server');
 assert.match(h,/&lt;img/);assert.doesNotMatch(h,/<img onerror/);assert.match(h,/운영 연결 전/);
});
test('duplicate profiles and missing enable flag fail closed',()=>{
 const profile={agent_id:'gpt',enabled:true,mode:'api',quota:'available',probe:'passed',checked_at:fresh,executor_verified:true,budget_allowed:true};
 assert.equal(D.model(state,[],{state:'ok',list:[profile,profile]},now).agents.find(a=>a.id==='gpt').conn,'unk');
 assert.equal(D.connState({...profile,enabled:undefined},now),'unk');
});

test('future probe does not claim a recent check',()=>{
 const h=D.html(D.model(state,[],{state:'ok',list:[{agent_id:'gpt',enabled:true,checked_at:'2026-12-03T00:00:00Z'}]},now),'',now,{},'server');
 assert.doesNotMatch(h,/방금/);
});
test('more than 500 open tasks can still be paged',()=>{
 const many={tasks:Array.from({length:501},(_,i)=>({id:String(i),title:'task-'+i,assigneeId:'gpt',status:'todo'}))};
 const h=D.html(D.model(many,[],{state:'ok',list:[]},now),'',now,{dspPage:26},'server');
 assert.match(h,/task-500/);assert.doesNotMatch(h,/data-dsp-more/);
});
