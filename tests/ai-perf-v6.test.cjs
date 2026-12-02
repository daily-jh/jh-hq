const {test}=require('node:test');const assert=require('node:assert/strict');
global.HQV6TaskEvidence=require('../js/v6/task-evidence.js');
const A=require('../js/v6/ai-report.js');
const now=Date.parse('2026-12-02T07:00:00Z');
const state={members:[{id:'gpt',name:'GPT',status:'busy'},{id:'claude',name:'Claude',status:'idle'}],
 tasks:[
  {id:'1',title:'검수된 일',assigneeId:'gpt',status:'done',createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-01T10:00:00Z'},
  {id:'2',title:'자기 보고만',assigneeId:'gpt',status:'done',createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-02T01:00:00Z'},
  {id:'3',title:'근거 없는 완료',assigneeId:'claude',status:'done',createdAt:'2026-11-30T00:00:00Z',updatedAt:'2026-11-30T05:00:00Z'},
  {id:'4',title:'오래 멈춘 진행',assigneeId:'claude',status:'doing',createdAt:'2026-11-20T00:00:00Z',updatedAt:'2026-11-21T00:00:00Z'},
  {id:'5',title:'담당 없음',assigneeId:'',status:'todo',createdAt:'2026-12-02T00:00:00Z',updatedAt:'2026-12-02T00:00:00Z'}],
 messages:[
  {id:'101',authorId:'gpt',text:'[업무 #1] 완료 https://github.com/x/pull/1',at:'2026-12-01T09:00:00Z'},
  {id:'102',authorId:'claude',text:'[업무 #1] 검수 통과',at:'2026-12-01T09:30:00Z'},
  {id:'103',authorId:'gpt',text:'[업무 #2] 완료 보고',at:'2026-12-02T01:00:00Z'}]};
test('status needs evidence: reviewed / self-report / none',()=>{
  const M=A.model(state,[],now,14),by=Object.fromEntries(M.rows.map(r=>[r.id,r.st]));
  assert.deepEqual(by,{'1':'ok','2':'review','3':'bare','4':'idle','5':'wait'});
});
test('KPI: failures unknown (null, not 0), review = self-report only',()=>{
  const k=A.model(state,[],now,14).kpi;
  assert.equal(k.failed,null);assert.equal(k.done,3);assert.equal(k.review,1);assert.equal(k.doing,1);assert.equal(k.wait,1);assert.equal(k.today,2);
});
test('period filters done count; open tasks still counted',()=>{
  const M=A.model(state,[],now,1);
  assert.equal(M.kpi.done,2);assert.equal(M.kpi.doing,1);
});
test('alerts only when something needs attention',()=>{
  const ks=A.model(state,[],now,14).alerts.map(a=>a.k);
  assert.deepEqual(ks,['review','idle','nobody']);
  assert.deepEqual(A.model({members:[],tasks:[],messages:[]},[],now,14).alerts,[]);
});
test('links and reports are attached to the task',()=>{
  const r=A.model(state,[{taskId:'1',title:'보고',status:'qa_passed',reviewerId:'claude'}],now,14).rows.find(x=>x.id==='1');
  assert.deepEqual(r.links,['https://github.com/x/pull/1']);assert.equal(r.reports.length,1);assert.equal(r.linked.length,2);
});
test('perf uses explicit denominators',()=>{
  const p=A.model(state,[],now,14).perf;
  assert.equal(p.done,3);assert.equal(p.reviewed,1);assert.equal(p.bare,1);assert.equal(p.touched,5);
});
