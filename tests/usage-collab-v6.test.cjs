const {test}=require('node:test'),assert=require('node:assert/strict');
const A=require('../js/v6/ai-report.js');
const now=Date.parse('2026-12-06T10:00:00Z'),at=new Date(now-1000).toISOString();
const r=(id,agent,usage)=>({id,agent,started_at:at,usage});
test('complete token pairs only; costs grouped by currency, zero valid',()=>{
 const s=A.usageSummary([r('1','gpt',{input_tokens:0,output_tokens:0,cost:0,currency:'USD'}),r('2','gpt',{input_tokens:10,output_tokens:20,cost:2,currency:'KRW'}),r('3','gpt',{input_tokens:99,cost:3}),r('4','gpt',{input_tokens:-1,output_tokens:8,cost:-1,currency:'USD'})]);
 assert.equal(s.tokens,30);assert.equal(s.tokN,2);assert.equal(s.costN,2);assert.equal(s.currencies.USD.amount,0);assert.equal(s.currencies.KRW.amount,2);
});
test('duplicate IDs and invalid times excluded, account coverage explicit',()=>{
 const rows=[r('1','gpt',{input_tokens:5,output_tokens:5}),r('1','gpt',{input_tokens:5,output_tokens:5}),r('2','claude',{input_tokens:2,output_tokens:3}),{...r('3','gpt',{}),started_at:'bad'},r('4','virtual',{})];
 const m=A.usageModel({state:'ok',list:rows,at:now},now,7);
 assert.equal(m.overall.runs,1);assert.equal(m.overall.tokens,5);assert.equal(m.excluded,4);assert.equal(m.agents.find(x=>x.id==='gpt').usage.runs,0);
});
test('stale, local, error and empty are different; accounting controls not invented',()=>{
 for(const api of [{state:'error',list:[],at:now},{state:'ok',list:[],at:now-60001},{state:'local',list:[],at:now}]){
 assert.equal(A.usageModel(api,now,7).known,false);assert.match(A.usageHTML(api,{now,days:7}),/실행기록 미확인/);}
 const api={state:'ok',list:[],at:now};assert.equal(A.usageModel(api,now,7).known,true);
 assert.match(A.usageHTML(api,{now,days:7}),/운영 예약 원장 미연결/);
});
