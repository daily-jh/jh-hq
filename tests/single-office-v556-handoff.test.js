const test=require('node:test');
const assert=require('node:assert/strict');
const office=require('../js/hq-single-office-v5.js');
const roles=require('../js/hq-team-roles.js');
const collab=require('../js/hq-collab-v32.js');
const now=Date.parse('2026-12-01T07:00:00Z');
const record=(id,authorId,text,ago)=>({id,authorId,text,at:new Date(now-ago).toISOString()});
const handoff=record('101','gpt','[시스템 개편] @피클1 [업무 #42] [업무 인계] 디자인 검수',120000);
const reply=record('102','pickle1','[회신 #101] 확인',60000);
const project=(messages,known=true)=>office.linkedHandoff(messages,roles,collab,known,now);
test('linked handoff reply yields real sender, recipient and task',()=>{
 assert.deepEqual(project([handoff,reply]),{id:'102',request:'101',from:'gpt',to:'pickle1',task:'42',at:now-60000});
});
test('request without reply, unrelated account, local IDs and unverified data never animate',()=>{
 assert.equal(project([handoff]),null);
 assert.equal(project([handoff,{...reply,authorId:'pickle2'}]),null);
 assert.equal(project([handoff,{...reply,id:'msg_local'}]),null);
 assert.equal(project([handoff,reply],false),null);
 assert.equal(project([handoff,{...reply,text:'확인'}]),null);
});
test('no future, stale, early or ambiguous replies',()=>{
 assert.equal(project([handoff,record('102','pickle1','[회신 #101] 확인',-1000)]),null);
 assert.equal(project([handoff,record('102','pickle1','[회신 #101] 확인',180000)]),null);
 assert.equal(project([record('101','gpt','@피클1 [업무 인계] 자료',1800000),record('102','pickle1','[회신 #101] 확인',1000000)]),null);
 assert.equal(project([{...handoff,text:'@전체 [업무 인계] 자료'},reply]),null);
 assert.equal(project([{...handoff,text:'@피클1 @피클2 [업무 인계] 자료'},reply]),null);
});
test('deduplicates reply record and picks newest explicit link',()=>{
 const later=record('103','pickle1','[회신 #101] 추가 회신',30000);
 assert.equal(project([reply,handoff,reply,later]).id,'103');
});
