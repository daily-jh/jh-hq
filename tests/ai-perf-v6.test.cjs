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
  assert.deepEqual(ks,['review','bare','idle','nobody']);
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
test('runs API: KPI, perf and drawer data come from real runs only',()=>{
  const runs={state:'ok',list:[
    {id:'run_1',task_id:'3',agent:'claude',status:'succeeded',started_at:'2026-12-02T01:00:00Z',finished_at:'2026-12-02T01:30:00Z',duration_ms:1800000,evidence:[{kind:'pr',ref:'https://github.com/x/pull/9'}],usage:{input_tokens:100,output_tokens:50,cost:null}},
    {id:'run_2',task_id:'4',agent:'claude',status:'failed',error:'timeout',started_at:'2026-12-02T02:00:00Z',finished_at:'2026-12-02T02:10:00Z',duration_ms:600000,evidence:[]},
    {id:'run_3',task_id:'4',agent:'gpt',delegated_from:'claude',retry_of:'run_2',status:'succeeded',started_at:'2026-12-02T03:00:00Z',finished_at:'2026-12-02T03:05:00Z',duration_ms:300000,evidence:[{kind:'url',ref:'https://a.test/x'}]}]};
  const M=A.model(state,[],now,14,runs);
  assert.equal(M.kpi.failed,1);assert.equal(M.kpi.runsToday,3);
  const r3=M.rows.find(x=>x.id==='3');assert.equal(r3.st,'review');assert.ok(r3.links.includes('https://github.com/x/pull/9'));
  assert.equal(M.rows.find(x=>x.id==='4').run.id,'run_3');
  const p=M.perf;assert.equal(p.failed,1);assert.equal(p.fin,3);assert.equal(p.retries,1);assert.equal(p.delegOk,1);assert.equal(p.tokens,150);assert.equal(p.tokN,1);assert.equal(p.costN,0);
  assert.equal(A.model(state,[],now,14,{state:'error',list:[]}).kpi.failed,null);
});

test('self-scoped run records never become whole-office statistics',()=>{
 const api={state:'scoped',at:now,list:[{id:'run_1',task_id:'2',agent:'gpt',status:'failed',started_at:'2026-12-02T01:00:00Z',evidence:[]}]};
 const m=A.model(state,[],now,14,api);
 assert.equal(m.rows.find(r=>r.id==='2').run.id,'run_1');
 assert.equal(m.kpi.failed,null);assert.equal(m.kpi.runsToday,null);assert.equal(m.perf.runsOk,false);
});

test('usage tab shows responder daily cap from run checkpoint, never a guess', () => {
  const R = require('../js/v6/ai-report.js');
  const now = Date.parse('2026-12-09T03:00:00Z');
  const runs = [
    { id: 'run_1', agent: 'claude', started_at: '2026-12-09T01:00:00Z', checkpoint: 'daily_cap=150 used_today=3 day=2026-12-09' },
    { id: 'run_2', agent: 'claude', started_at: '2026-12-09T02:00:00Z', checkpoint: 'daily_cap=150 used_today=4 day=2026-12-09' },
    { id: 'run_3', agent: 'gemini', started_at: '2026-12-08T02:00:00Z', checkpoint: 'daily_cap=100 used_today=9 day=2026-12-08' },
  ];
  assert.deepStrictEqual(R.dailyCap(runs, 'claude', now).used, 4);
  assert.strictEqual(R.dailyCap(runs, 'gemini', now), null);   // other day -> unknown
  assert.strictEqual(R.dailyCap(runs, 'gpt', now), null);
});
