'use strict';
/* 비서 칸: 이미 온 비서실 글에서만 챙길 일을 찾는다. 예시 가게와 글은 가상이다. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
globalThis.HQWorkspace=require('../js/hq-workspace-v32.js');
const S=require('../js/v6/secretary.js'),P=require('../js/v6/owner-pages.js'),owners=require('../config/owners.json').owners;
const T=s=>Date.parse(s+'+09:00'),iso=s=>new Date(T(s)).toISOString(),msg=(authorId,text,at)=>({id:'1',authorId,text,at:iso(at)});
const build=(lines,now,messages=[],rows=[])=>S.build({briefs:[{at:iso('2026-12-24T05:42'),lines}],messages,rows,now:T(now),newsFor:P.newsFor});
const LINE='- 12/27(일) 18:00~19:30 [체험단] 파랑국수 수원점 (예약 완료 · 2인) — 식사권 · 리뷰 마감 12/28';

test('일정 줄에서 방문만 찾고, 한 줄에 여러 날짜가 있어도 나눈다',()=>{
 const v=S.visits([{at:iso('2026-12-24T05:42'),lines:[LINE,'- 16:30~16:45 주간 리뷰 (15분)','- 오늘 자동 스케줄: 14:00 체험단 탐색','- 12/24(목) 종일 [마감] 계획']}]);
 assert.deepEqual(v.map(x=>[x.name,x.start,x.end]),[['파랑국수 수원점',T('2026-12-27T18:00'),T('2026-12-27T19:30')]]);
 const w=S.visits([{at:iso('2026-12-25T05:42'),lines:['- 12/27 18:00 파랑국수 수원점(예약 확정·2인), 12/28 특공, 12/31 정산']}]);assert.deepEqual(w.map(x=>x.name),['파랑국수 수원점']);
 assert.equal(S.visits([{at:iso('2026-12-30T05:42'),lines:['- 1/2 12:00 [체험단] 초록식당 (방문확정)']}])[0].start,T('2027-01-02T12:00'),'해를 넘긴 날짜');});

test('방문 사흘 전부터 준비를, 끝난 뒤에는 다녀왔는지 묻고, 이미 말했거나 취소되면 묻지 않는다',()=>{
 assert.equal(build([LINE],'2026-12-24T09:00').length,0);assert.match(build([LINE],'2026-12-26T19:00')[0].title,/^내일 18:00 파랑국수/);
 const went=build([LINE],'2026-12-27T20:00')[0];assert.match(went.title,/잘 다녀오셨어요/);assert.match(went.acts[0].text,/^파랑국수 수원점 체험단 다녀왔어/);
 assert.equal(build([LINE],'2026-12-27T20:00',[msg('jihun','파랑국수 다녀왔어','2026-12-27T19:50')]).length,0);
 assert.equal(build([LINE],'2026-12-26T19:00',[msg('pickle2','파랑국수 12/27 예약 취소 완료','2026-12-25T10:00')]).length,0);
 assert.equal(build([LINE],'2026-12-31T20:00').length,0,'사흘이 지나면 그만 묻는다');});

const JOBS=msg('pickle1','[#1 · 피클1] 껐어요\n\n끈 예약 (1개)\n- 🛠️ 새벽 기능 추가 (매일 03:00 — 중지)\n\n남은 예약 (3개)\n- ☀️ 아침 브리핑 (매일 05:32)\n- 🏆 공모전 수집 (매주 월·목 14:00)\n- 🏢 비서실 메시지 감시 (5분마다)','2026-12-24T10:00');
test('남은 예약 목록만 읽고, 뒤에 온 신규 등록은 더하고, 다음 실행 시각을 센다',()=>{
 const j=S.parseJobs([JOBS,msg('pickle1','예약 안내\n- 신규 등록: `🌾 새벽 최신화` (daily 03:00, 다음 실행 2026-12-25 03:08 KST)','2026-12-24T10:05'),msg('claude','남은 예약\n- 가짜 (매일 01:00)\n- 가짜2 (매일 02:00)','2026-12-24T10:06')]);
 assert.deepEqual(Object.keys(j),['pickle1']);const now=T('2026-12-25T09:46'),r=S.jobRows(j,now);
 assert.deepEqual(r.map(x=>x.name),['새벽 최신화','아침 브리핑','공모전 수집','비서실 메시지 감시']);
 assert.equal(r[0].when.label,'매일 03:00');assert.deepEqual(r.map(x=>x.next),[T('2026-12-26T03:00'),T('2026-12-26T05:32'),T('2026-12-28T14:00'),null]);
 const h=S.jobsHTML(j,now,true,()=>'');assert.equal(h.split('data-sec-job="pause"').length-1,3,'비서실 감시는 쉬게 할 수 없다');
 assert.doesNotMatch(S.jobsHTML(j,now,false,()=>''),/data-sec-(?:job|offer|refresh)/);});

test('맡길 수 있는 일은 깨울 수 있는 AI에게만 가고, 목록에 생기면 사라진다',()=>{
 S.OFFERS.forEach(o=>{assert.equal(owners.find(x=>x.id===o.to).wake,'office');assert.ok(S.parseWhen(o.time));assert.ok(o.has.test(o.label));assert.ok(o.text.includes(o.time));});
 const h=S.jobsHTML({pickle1:{at:'',list:[{who:'pickle1',name:'저녁 정리',when:S.parseWhen('매일 21:00')}]}},T('2026-12-25T09:00'),true,()=>'');
 assert.doesNotMatch(h,/data-sec-offer="evening"/);assert.match(h,/data-sec-offer="visit"/);});

test('확인 대기 칸이 없는 브리핑은 D-0·D-1 줄에서 확인할 일을 뽑는다',()=>{
 const b=P.parseBriefing([msg('pickle1','[일일 보고 · 피클1] 2026-12-25(금) 아침 브리핑\n\n■ 오늘 일정 · 마감\n- 16:30 리뷰\n- D-0: 정기결제일 · 파랑국수 한줄평 마감\n- D-1: 설문 1건','2026-12-25T05:50')],T('2026-12-25T09:00'));
 assert.deepEqual(b.waits,['정기결제일 (12/25)','파랑국수 한줄평 마감 (12/25)','설문 1건 (12/26)']);
 assert.deepEqual(b.plan.lines,['- 16:30 리뷰'],'뽑은 줄은 일정에 다시 보이지 않는다');
 assert.equal(P.dueNow(b,{},T('2026-12-25T09:00')),2);assert.equal(P.dueNow(b,{[b.id+':0']:1},T('2026-12-25T09:00')),1);});

test('저녁 정리는 아침 브리핑보다 늦게 온 것만 보이고, AI를 부르거나 서버에 쓰지 않는다',()=>{
 const e=msg('pickle1','[저녁 정리] 내일 일정','2026-12-24T21:00');assert.match(S.evening([e],iso('2026-12-24T05:42')).text,/^내일 일정/);assert.equal(S.evening([e],iso('2026-12-25T05:42')),null);
 assert.match(S.careHTML([{id:'a',title:'<b>',sub:'',acts:[]}],true),/&lt;b&gt;/);
 assert.doesNotMatch(fs.readFileSync(path.join(__dirname,'../js/v6/secretary.js'),'utf8'),/fetch\(|XMLHttpRequest|homeChatSend/);});
