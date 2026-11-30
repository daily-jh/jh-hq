'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const W=require('../js/hq-workflow-v44.js');
const now=Date.parse('2026-11-30T11:00:00Z');
const m=(id,authorId,text,n)=>({id,authorId,text,at:new Date(now+n*1000).toISOString()});
test('meeting declarations must reference a real owner request and cannot follow closure',()=>{
 const messages=[m('101','jihun','[개인 업무] @전체 [회의 요청] 계획 검토',0),m('102','gpt','[회의 입실] [회신 #101]',1),m('103','pickle1','[ACK] [회신 #101]',2),m('104','gpt','[회의 퇴실] [회신 #101]',3),m('105','pickle2','[회의 종료] [회신 #101]',4),m('106','jihun','[회의 종료] [회신 #101]',5),m('107','claude','[회의 입실] [회신 #101]',6),m('108','jihun','@GPT [업무 #t1] [회의 요청] 개발',7)];
 const sessions=W.sessions(messages);assert.equal(sessions.length,2);const s=sessions.find(x=>x.id==='101');assert.equal(s.closed.id,'106');assert.equal(s.people.gpt.joined,false);assert.equal(s.people.pickle1,undefined);assert.equal(s.people.claude,undefined);assert.equal(W.sessions(messages.slice().reverse())[1].closed.id,'106');
});
test('priority, assignee and exact artifact task link',()=>{
 assert.equal(W.sortTasks([{id:'a',priority:'low'},{id:'b',priority:'urgent'}])[0].id,'b');
 assert.equal(W.taskFilter([{id:'1',title:'복지 사례',assigneeId:'gpt'},{id:'2',title:'복지 사례',assigneeId:'pickle1'}],'복지 사례','gpt').length,1);
 assert.deepEqual(W.artifactTask([{task_id:'12'},{task_id:'123'}],'12'),[{task_id:'12'}]);
});
