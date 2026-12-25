'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const Q=require('../js/v6/quick-asks.js'),A=require('../js/hq-ask-cards-v61.js'),owners=require('../config/owners.json').owners;
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8'),NOW=Date.parse('2026-12-25T00:00:00Z');
const m=(text,at)=>({authorId:'jihun',text,at:at||'2026-12-23T00:00:00Z'});

test('담당 낱말과 답이 드문 AI는 업무 담당표와 같다',()=>{
 const o=Object.fromEntries(owners.filter(x=>x.wake==='office').map(x=>[x.id,x.keywords]));
 assert.deepEqual(Q.KEYWORDS,o);assert.deepEqual(Object.keys(Q.KEYWORDS),Object.keys(o));assert.deepEqual(Q.CALL_ONLY,A.CALL_ONLY);});

test('버튼 문장은 비서실 글로 깨울 수 있는 담당에게 가고, 넣자마자 바꾸라고 하지 않는다',()=>{
 Q.PRESETS.forEach(p=>{assert.equal(owners.find(o=>o.id===p.to).wake,p.id==='team'?'chat':'office',p.id);assert.equal(Q.advise(Q.draftOf(p.text).text,[p.to],false),null,p.id);assert.ok(p.text.split('|').length<=2);});
 assert.deepEqual(Q.draftOf('| 취소'),{text:' 취소',caret:0});});

test('최근 30일에 많이 맡긴 일이 앞에 오고, 자동 인계 글과 오래된 글은 세지 않는다',()=>{
 const ids=l=>Q.order(l,NOW).map(p=>p.id);
 assert.deepEqual(ids([]),Q.PRESETS.map(p=>p.id));
 assert.equal(ids([m('[슬랙] @뮤즈 에어팟 프로 최저가 비교해줘'),m('@뮤즈 렌터카 가격 비교해줘'),m('@제미 오늘 일정 뭐야?')])[0],'price');
 assert.equal(ids([m('[회신 #1] [인계 · 제미→뮤즈] 최저가 비교해줘'),m('최저가 비교','2026-10-01T00:00:00Z')])[0],'today');});

test('담당이 빠졌을 때만 바꾸기를 권하고, 직접 부른 글과 이어 쓰는 글은 그대로 둔다',()=>{
 const a=Q.advise('무선 청소기 최저가 비교해줘',['gemini'],false);assert.equal(a.to,'muse');assert.equal(a.text,'최저가는 뮤즈 담당이에요');
 assert.equal(Q.advise('체험단 추가 선정 확인',['gemini'],false).text,'체험단은 피클 담당이에요');
 assert.equal(Q.advise('체험단 확인',['gemini','pickle2'],false),null);assert.equal(Q.advise('@제미 체험단 확인',['gemini'],true),null);
 assert.equal(Q.advise('[회신 #1328] 예약방법은?',['pickle2'],false),null);assert.equal(Q.advise('토론 @클로 @제미 일정',['claude','gemini'],false),null);
 assert.equal(Q.advise('이거 봐줘',['gpt'],false).kind,'slow');assert.equal(Q.advise('이거 봐줘',['gpt','claude'],false),null);assert.equal(Q.advise('@이음 봐줘',['gpt'],true).to,null);});

test('여러 담당에 걸친 일을 클로에게 맡기면 한 AI로 바꾸라고 하지 않는다',()=>{
 assert.equal(Q.advise('제주 숙소 찾아서 일정에 넣어줘',['claude'],false),null);
 assert.equal(Q.advise('제주 숙소 찾아서 일정에 넣어줘',['gemini'],false).kind,'move');assert.equal(Q.advise('숙소 찾아줘',['claude'],false).to,'muse');});

test('저장한 말은 글자 그대로 보이고, AI를 부르거나 서버에 쓰지 않는다',()=>{
 assert.match(Q.chipsHTML([],[{text:'<b>x</b>',to:[]}]),/&lt;b&gt;/);
 const src=read('js/v6/quick-asks.js');assert.doesNotMatch(src,/fetch\(|XMLHttpRequest|submit|homeChatSend/);
 assert.match(read('js/app.js'),/askDraft\(\['pickle1'\],'\[회신 #'\+msg\.id\+'\] 이 답을 노션 TASK/);});
