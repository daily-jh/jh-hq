'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const R=require('../js/hq-office-runtime-v415.js');
test('one holder; existing rider not preempted by new urgent work',()=>{
 const s=R.lift();
 assert.equal(R.reconcile(s,[{id:'a',priority:0},{id:'b',priority:3}],0),'b');
 assert.equal(R.status(s,'a'),'wait');
 assert.equal(R.reconcile(s,[{id:'a',priority:10},{id:'b',priority:3}],100),'b');
 R.release(s,'b');
 assert.equal(R.reconcile(s,[{id:'a',priority:10}],101),'a');
});
test('waiting age prevents permanent starvation',()=>{
 const s=R.lift();
 R.reconcile(s,[{id:'rider',priority:9},{id:'idle',priority:0}],0);
 R.release(s,'rider');
 assert.equal(R.reconcile(s,[{id:'idle',priority:0},{id:'work',priority:3}],16000),'idle');
});
test('cancelled rider and queue entry are reconciled',()=>{
 const s=R.lift();
 R.reconcile(s,[{id:'first',priority:3},{id:'second',priority:0}],0);
 assert.equal(R.reconcile(s,[{id:'second',priority:0}],1),'second');
 assert.equal(R.status(s,'first'),'');
 assert.equal(R.reconcile(s,[],2),null);
 assert.equal(s.queue.size,0);
});
for(const [id,text,expected] of [
 ['gpt.plan','복지 사업 기획','work/read'],['gpt.ux','디자인 개선','work/type'],
 ['pickle1.infra','서버 배포','work/type'],['pickle2.life','여행 일정','work/read'],
 ['claude.fe','접근성 검수','work/review'],['claude.be','API 개발','work/type'],
 ['gpt.plan','자료 분석','work/read'],['gpt.ux','보고','work/present'],
 ['pickle1.infra','문서 전달','work/handoff'],['claude.be','결재 검토','work/review']
])test(id+': '+text,()=>assert.equal(R.rolePose(id,{text},null,'','work',0),expected));
test('verified workflow maps sender and receiver poses without fake assignment',()=>{
 assert.equal(R.rolePose('gpt.plan',null,{kind:'handoff'},'sender','home',0),'work/handoff');
 assert.equal(R.rolePose('gpt.plan',null,{kind:'handoff'},'receiver','home',0),'work/review');
 assert.equal(R.rolePose('gpt.plan',null,{kind:'report'},'','home',0),'idle/front');
 assert.equal(R.rolePose('gpt.plan',null,null,'','rest',0),'rest/drink');
 assert.equal(R.rolePose('gpt.plan',null,null,'','rest',3500),'work/read');
});
test('frame throttling preserves initial and time-reset rendering',()=>{
 assert.equal(R.frameDue(undefined,0,80),true);
 assert.equal(R.frameDue(0,79,80),false);
 assert.equal(R.frameDue(0,80,80),true);
 assert.equal(R.frameDue(100,0,80),true);
});