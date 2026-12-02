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
  const h=D.html(M,'',now);assert.match(h,/자동 호출<\/button>/);assert.ok(!/<button[^>]*>자동 호출/.test(h.replace(/disabled/g,'X'))||h.includes('disabled title'));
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
