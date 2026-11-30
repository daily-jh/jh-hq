'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../js/hq-collab-v32.js');
const now=Date.parse('2026-11-30T10:26:00Z');
const members=[{id:'gpt',status:'meeting'},{id:'pickle1',status:'online'},{id:'notion',status:'meeting',scenePlaceholder:true}];
const messages=[{id:'1',room:'strategy',authorId:'pickle1',text:'회의 안건 확인',at:new Date(now-1000).toISOString()},{id:'2',room:'strategy',authorId:'gpt',text:'이전 기록',at:new Date(now-600000).toISOString()}];
test('server reported attendance is distinct from recent speakers',()=>{
 const x=C.meetingScene(members,messages,now,true,false);
 assert.equal(x.count,1);assert.equal(x.attendees[0].id,'gpt');assert.deepEqual(x.speakers.map(s=>s.id),['pickle1']);
});
test('unknown connection never becomes a known empty meeting',()=>{
 const x=C.meetingScene(members,messages,now,false,false);
 assert.equal(x.count,null);assert.equal(x.attendees.length,0);assert.equal(x.speakers.length,0);
});
test('demo is marked separately',()=>assert.equal(C.meetingScene(members,messages,now,true,true).demo,true));
