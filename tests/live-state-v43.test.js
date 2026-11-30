'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const C=require('../js/hq-collab-v32.js');
const now=Date.parse('2026-11-30T11:00:00Z'),at=new Date(now-1000).toISOString();
test('all seven account seats, no duplicate or unverified attendees',()=>{
 const people=['gemini','jihun','notion','gpt','claude','pickle2','pickle1','gpt'].map(id=>({id,status:'meeting'})).concat([{id:'phantom',status:'meeting',scenePlaceholder:true}]);
 const messages=[{id:'1',room:'strategy',authorId:'pickle1',at,text:'[ACK] 수신'},{id:'2',room:'strategy',authorId:'gpt',at,text:'회의 의견'},{id:'msg_tmp',room:'strategy',authorId:'jihun',at,text:'전송 전'}];
 const scene=C.meetingScene(people,messages,now,true,false);
 assert.equal(scene.attendees.length,7);assert.equal(scene.attendees[0].id,'jihun');
 assert.deepEqual(scene.speakers.map(x=>x.id),['gpt']);
 assert.equal(C.meetingScene(people,messages,now,false,false).count,null);
});
test('permission is locked until the role is verified',()=>{
 const window={};
 new Function('window',fs.readFileSync(path.join(__dirname,'../js/readonly-guard.js'),'utf8'))(window);
 const g=window.HQReadonlyGuard;
 assert.equal(g.evaluate(null,'office_api').readOnly,true);
 assert.equal(g.evaluate({role:'owner',canWrite:true},'office_api').readOnly,false);
 assert.equal(g.evaluate({role:'agent',canWrite:false},'office_api').kind,'no_write');
 assert.equal(g.evaluate({role:'legacy',canWrite:false},'office_api').readOnly,true);
 assert.equal(g.evaluate(null,'local').readOnly,false);
});
test('full snapshot failure cannot become live through message fallback',async()=>{
 const s=fs.readFileSync(path.join(__dirname,'../js/db.js'),'utf8');
 let source='function OfficeApiAdapter(){};';
 for(const n of ['_markFull','_markFailure','_poll','_sig']){
  const i=s.search(new RegExp('OfficeApiAdapter\\.prototype\\.'+n+'\\s*='));
  assert.ok(i>=0);
  const tail=s.slice(i+1),match=/\n  (?:OfficeApiAdapter\.prototype\.|\/\*)/.exec(tail);
  source+=s.slice(i,match?i+1+match.index:s.length)+'\n';
 }
 const A=new Function('global',source+';return OfficeApiAdapter;')({document:{hidden:false}});
 const a=new A(),health=[];let fallback=0;
 Object.assign(a,{_seq:0,_busy:false,_stopped:false,_fullAt:0,_failureCount:0,_health:ok=>health.push(ok),_emit:()=>{},_fetchFull:()=>Promise.resolve({}),_fetchMessages:()=>{fallback++;return Promise.resolve({});}});
 async function run(){a._poll(false);for(let i=0;i<16;i++)await Promise.resolve();}
 await run();assert.equal(health.at(-1),true);
 a._fetchFull=()=>Promise.reject(Error('network'));await run();assert.equal(health.at(-1),false);assert.equal(fallback,1);
 a._identity={role:'owner'};a._fetchFull=()=>Promise.reject(Object.assign(Error('auth'),{status:401}));await run();assert.equal(a._identity,null);assert.equal(fallback,1);
 a._fetchFull=()=>Promise.resolve({});await run();assert.equal(health.at(-1),true);
 assert.notEqual(a._sig({messages:[{id:'1',text:'abc'}]}),a._sig({messages:[{id:'1',text:'def'}]}));
});
