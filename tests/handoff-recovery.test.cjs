'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../integrations/slack/slack-bridge.js');
const H = require('../integrations/responders/handoff.js');
const owners = [{id:'pickle2',name:'피클',wake:'office',keywords:[]}];
const cfg = {team:'T1',owner:'U1',channel:'C1'};
const ownerEvent = {team_id:'T1',event:{type:'message',user:'U1',channel:'C1',ts:'100.1',text:'@제미 공개 자료 검토'}};
const tag = (id=2) => ({id,sender:'gemini',room:'lounge',text:'(#1 답변) 인계 요청 [인계→pickle2]',mentions:[]});
function fixture(mode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'handoff-recovery-'));
  const stateFile = path.join(dir,'state.json');
  const msgs=[], notices=[];
  let posts=0, clock=Date.parse('2026-12-14T00:00:00Z'), failRead=false, failSlack=false;
  const opts = {cfg,owners,stateFile,killFile:path.join(dir,'STOP'),now:()=>new Date(clock),log:()=>{},
    office:async(method,p,body)=>{
      if (method==='GET') {
        if (failRead && p.includes('room=lounge')) throw new Error('read unavailable');
        const since=Number((/since=(\d+)/.exec(p)||[])[1]||0);
        const limit=Number((/limit=(\d+)/.exec(p)||[])[1]||500);
        return msgs.filter(m=>m.id>since).slice(0,limit);
      }
      if (body.text.includes('[인계 · ')) {
        posts++;
        const persisted=JSON.parse(fs.readFileSync(stateFile,'utf8'));
        assert.ok(persisted.handoff_pending['1'],'intent must be on disk before POST');
        if (mode==='reject') throw Object.assign(new Error('POST /api/messages -> 403'),{status:403,office_rejected:true});
        if (mode==='no-write') throw new Error('timeout');
        const row={id:Math.max(...msgs.map(m=>m.id))+1,...body};
        msgs.push(row);
        if (mode==='late') {failRead=true;throw new Error('timeout');}
        if (mode==='lost') throw new Error('timeout');
        return row;
      }
      const row={id:1,...body};msgs.push(row);return row;
    },
    slack:async(method,body)=>{if(method==='chat.postMessage'){notices.push(body);if(failSlack && body.text.includes('지연 답변'))throw new Error('Slack response lost');}return {ok:true,ts:'900.1'};}};
  return {create:()=>S.createBridge(opts),msgs,notices,stateFile,dir,posts:()=>posts,advance:(ms=61000)=>{clock+=ms;},allowRead:()=>{failRead=false;},loseSlackResponse:()=>{failSlack=true;}};
}
async function start(f) {const b=f.create();await b.init();assert.equal(await b.onEvent(ownerEvent),'sent');f.msgs.push(tag());return b;}
test('successful handoff persists intent and maps reply',async()=>{const f=fixture('ok');try{const b=await start(f);await b.tick();assert.equal(f.posts(),1);assert.deepEqual(b.state().handoff_pending,{});assert.deepEqual(b.state().map[3],['C1','100.1']);}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});
test('stored POST with lost response reconciles without resend',async()=>{const f=fixture('lost');try{const b=await start(f);await b.tick();assert.equal(f.posts(),1);assert.deepEqual(b.state().handoff_pending,{});assert.deepEqual(b.state().map[3],['C1','100.1']);f.msgs.push({id:4,sender:'pickle2',room:'lounge',text:'[#3 · 피클2] 완료'});await b.tick();assert.ok(f.notices.some(x=>x.thread_ts==='100.1'&&x.text.includes('완료')));}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});
test('no-write timeout remains pending across restart; no blind POST',async()=>{const f=fixture('no-write');try{let b=await start(f);await b.tick();assert.equal(b.state().handoff_pending['1'].status,'unknown');assert.equal(f.posts(),1);b=f.create();await b.init();f.msgs.push(tag(3));f.advance();await b.tick();assert.equal(f.posts(),1);assert.ok(b.state().handoff_pending['1']);assert.ok(f.notices.some(x=>x.text.includes('자동 재전송하지 않습니다')));}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});
test('readback unavailable then restart recovers stored message',async()=>{const f=fixture('late');try{let b=await start(f);await b.tick();assert.ok(b.state().handoff_pending['1']);f.allowRead();b=f.create();await b.init();f.advance();await b.tick();assert.equal(f.posts(),1);assert.deepEqual(b.state().handoff_pending,{});assert.deepEqual(b.state().map[3],['C1','100.1']);}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});
test('documented denial stays rejected, never resends',async()=>{const f=fixture('reject');try{const b=await start(f);await b.tick();assert.equal(b.state().handoff_pending['1'].status,'rejected');f.msgs.push(tag(3));f.advance();await b.tick();assert.equal(f.posts(),1);assert.ok(f.notices.some(x=>x.text.includes('거절되었습니다')));}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});
test('missing reply id and sensitive request at cap are blocked',async()=>{const read=async()=>[{id:1,sender:'jihun',room:'lounge',text:'OTP 해제'}];const day=()=>new Date('2026-12-14T00:00:00Z');assert.equal(await H.route({...tag(),id:undefined},{},owners,read,day),null);const state={handoff_day:'2026-12-14',handoff_n:H.MAX_PER_DAY};assert.deepEqual(await H.route(tag(),state,owners,read,day),{sensitive:true,srcId:1});});
test('corrupt state fails closed instead of resetting cursor',async()=>{const f=fixture('ok');try{fs.writeFileSync(f.stateFile,'broken');await assert.rejects(f.create().init());assert.equal(f.posts(),0);}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});

const lateReply = (id=4,ref=3) => ({id,sender:'pickle2',room:'lounge',text:'[#'+ref+' · 피클2] 지연 답변',mentions:[]});
test('reply arrives before handoff recovery: persist ID, then restore same Slack thread once',async()=>{const f=fixture('late');try{let b=await start(f);await b.tick();f.msgs.push(lateReply());await b.tick();assert.equal(b.state().handoff_pending['1'].deferred[0].status,'queued');assert.equal(f.notices.filter(x=>x.text.includes('지연 답변')).length,0);b=f.create();await b.init();f.allowRead();f.advance();await b.tick();assert.equal(f.posts(),1);assert.equal(f.notices.filter(x=>x.text.includes('지연 답변')&&x.thread_ts==='100.1').length,1);assert.deepEqual(b.state().handoff_pending,{});await b.tick();assert.equal(f.notices.filter(x=>x.text.includes('지연 답변')).length,1);}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});
test('duplicate matching handoffs do not trigger automatic deferred Slack reply',async()=>{const f=fixture('late');try{const b=await start(f);await b.tick();f.msgs.push({...f.msgs.find(m=>m.id===3),id:4},lateReply(5,3));await b.tick();f.allowRead();f.advance();await b.tick();assert.equal(b.state().handoff_pending['1'].status,'unknown');assert.equal(b.state().handoff_pending['1'].observed_ids.length,2);assert.equal(f.notices.filter(x=>x.text.includes('지연 답변')).length,0);assert.equal(f.posts(),1);}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});
test('lost Slack reply response is not replayed after restart',async()=>{const f=fixture('late');try{let b=await start(f);await b.tick();f.msgs.push(lateReply());await b.tick();f.allowRead();f.loseSlackResponse();f.advance();await b.tick();assert.equal(b.state().handoff_pending['1'].status,'confirmed');assert.equal(b.state().handoff_pending['1'].deferred[0].status,'unknown');b=f.create();await b.init();f.advance();await b.tick();assert.equal(f.notices.filter(x=>x.text.includes('지연 답변')).length,1);assert.equal(b.state().handoff_pending['1'].deferred[0].status,'unknown');}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});

test('aged unknown moves to review without deletion or retry and releases active capacity',async()=>{const f=fixture('no-write');try{const b=await start(f);await b.tick();f.advance(86400001);await b.tick();const p=b.state().handoff_pending['1'];assert.equal(p.status,'review');assert.equal(b.queueSummary().active,0);assert.equal(b.queueSummary().counts.review,1);assert.equal(f.posts(),1);f.msgs.push(tag(3));await b.tick();assert.equal(f.posts(),1);assert.ok(b.state().handed.includes(1));}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});
test('queue capacity is observable and alert is rate limited',async()=>{const f=fixture('no-write');try{const b=await start(f);await b.tick();const template=b.state().handoff_pending['1'];for(let i=10;i<109;i++)b.state().handoff_pending[String(i)]={...template,after_id:i+1};assert.equal(b.queueSummary().status,'blocked');assert.equal(b.queueSummary().active,100);assert.equal(b.queueSummary().items.length,20);assert.equal(b.queueSummary().truncated,true);f.advance();await b.tick();assert.equal(f.notices.filter(n=>n.text.includes('기록 한도에 도달')).length,1);f.advance();await b.tick();assert.equal(f.notices.filter(n=>n.text.includes('기록 한도에 도달')).length,1);assert.equal(f.posts(),1);assert.equal(JSON.parse(fs.readFileSync(f.stateFile,'utf8')).handoff_queue_summary.status,'blocked');}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});
test('malformed pending record preserves ledger in degraded mode, not a restart loop',async()=>{const f=fixture('no-write');try{let b=await start(f);await b.tick();const state=JSON.parse(fs.readFileSync(f.stateFile,'utf8'));state.handoff_pending['1'].status='weird';fs.writeFileSync(f.stateFile,JSON.stringify(state));b=f.create();await b.init();assert.equal(b.queueSummary().status,'degraded');assert.equal(b.state().handoff_pending['1'].status,'weird');f.msgs.push(tag(3));await b.tick();assert.equal(f.posts(),1);assert.ok(f.notices.some(x=>x.text.includes('기록 형식 오류')));}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});
test('queue summary excludes request fingerprints and Slack thread identifiers',async()=>{const f=fixture('no-write');try{const b=await start(f);await b.tick();const json=JSON.stringify(b.queueSummary());assert.ok(!json.includes('fingerprint'));assert.ok(!json.includes('100.1'));assert.ok(!json.includes('공개 자료 검토'));assert.equal(b.queueSummary().items[0].source_id,1);}finally{fs.rmSync(f.dir,{recursive:true,force:true});}});
