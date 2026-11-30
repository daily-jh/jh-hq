'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const W=require('../js/hq-office-events-v46.js');
const T=require('../js/hq-team-roles.js');
const C=require('../assets/plush-v3/catalogue.json');
const now=Date.parse('2026-11-30T11:00:00Z');
const msg=(id,authorId,text,age=1000,mentions=[])=>({id,authorId,text,at:new Date(now-age).toISOString(),mentions});
test('handoff receivers are explicit and requests do not replay from duplicate records',()=>{
 const m=msg('501','gpt','[업무 #12] [업무 인계] API 개발\n인계 대상(@멘션): @클로드\n완료 사항: @피클2 확인 완료');
 const [e]=W.records([m,m],now,true,T.instructions);
 assert.deepEqual(e.to,['claude']);assert.equal(W.participant(e,'gpt'),'sender');assert.equal(W.participant(e,'claude'),'receiver');assert.equal(W.participant(e,'pickle2'),'');
 assert.equal(W.records([m],now,false,T.instructions).length,0);
 const blank=msg('502','gpt','[업무 인계] API\n인계 대상(@멘션): \n완료 사항: @피클1 검토',1000,['pickle1']);
 assert.deepEqual(W.records([blank],now,true,T.instructions)[0].to,[]);
});
test('unconfirmed, stale, ACK and casual text are not collaboration events',()=>{
 assert.equal(W.records([msg('msg_tmp','gpt','[보고] 완료'),msg('5','gpt','[ACK] [업무 인계]'),msg('6','gpt','[보고] 완료',91000),msg('7','gpt','보고서 작성 중')],now,true,T.instructions).length,0);
});
test('actual work takes priority and all six roles have original pose frames',()=>{
 assert.equal(W.pose('working','work',{text:'API 개발'},{kind:'report'},'sender',0),'work/type');
 assert.equal(W.pose('waiting','handoff',null,null,'',0),'work/handoff');
 assert.equal(W.pose('waiting','rest',null,null,'',0),'rest/drink');
 assert.equal(W.pose('waiting','rest',null,null,'',4000),'work/read');
 assert.equal(W.pose('working','lift',null,null,'',0),'idle/front');
 for(const r of T.roles)for(const k of ['idle/front','work/handoff','work/review','work/read','work/type','work/present','rest/drink'])assert.ok(C.characters[r.art].poses[k].length);
});
