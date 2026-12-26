'use strict';
/* V6.89: 연결이 없거나 끊겼을 때 쓴 글을 잃지 않고, 보낸 척하지 않는다. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8'),app=read('js/app.js');
const card=require('../js/v6/connect-card.js'),pages=require('../js/v6/owner-pages.js'),sec=require('../js/v6/secretary.js');
const at='2026-12-25T20:41:00Z',now=Date.parse('2026-12-26T01:30:00Z');
test('연결 칸은 키 하나만 묻고, 실패 이유를 할 일로 말한다',()=>{
 const html=card.chatHTML();assert.equal((html.match(/data-conn-key/g)||[]).length,1);assert.match(html,/autocomplete="current-password"/);
 assert.match(card.plain('err','적용 실패 · 인증 실패(401)'),/키가 맞지 않아요/);assert.match(card.plain('err','서버에 연결할 수 없습니다'),/서버가 답하지 않아요/);
 assert.match(read('index.html'),/js\/v6\/connect-card\.js/);assert.match(read('index.html'),/data-conn-copy/);
});
test('연결 전이나 끊긴 동안에는 보내지 않고 글을 남긴다',()=>{
 const send=app.match(/function sendHomeChat\(\)[\s\S]*?\n  \}/)[0],local=send.indexOf("getMode()==='local'"),off=send.indexOf('!serverDataKnown()'),first=send.indexOf('submitOfficeChat');
 assert.ok(local>0&&local<first&&off>0&&off<first);assert.doesNotMatch(app,/로컬 데모에 저장했습니다/);assert.doesNotMatch(app,/id: 'memo_seed_/);
});
test('잠깐 끊겨도 확인한 신원을 지키고, 키가 거절되면 버린다',()=>{
 const src=app.match(/function verifiedIdentity\(\)\{.*\}/)[0],run=(verified,gen,action)=>new Function('verified','HQDB',src+';return verifiedIdentity();')(verified,{getConnectionGeneration:()=>gen,getStatus:()=>({action})});
 const v={gen:3,identity:{role:'owner',canWrite:true}};assert.equal(run(v,3,'retry'),v.identity);assert.equal(run(v,3,'rekey'),null);assert.equal(run(v,4,''),null);assert.equal(run(null,3,''),null);
});
const brief=t=>pages.parseBriefing([{id:'9',authorId:'pickle1',at,text:'[일일 보고 · 피클1] 아침 브리핑\n'+t}],now);
test('브리핑 끝의 안내 문장은 할 일로 세지 않는다',()=>{
 for(const f of ['사례관리·개인정보 원문은 포함하지 않았습니다.','사례관리·개인정보·연락처 원문은 포함하지 않았습니다.'])assert.deepEqual(brief('■ 지훈 님 확인 대기\n1) 가 여부 2) 나 여부\n\n'+f).waits,['가 여부','나 여부']);
});
test('이미 지난 결제 시각과 일정 없음은 마감이 아니다',()=>{
 assert.equal(pages.due('04:56 Apple Services 5,900원 본인 결제 여부',at,now),null);assert.equal(pages.due('오늘(12/26 토): 캘린더 일정 없음',at,now),null);
 assert.equal(pages.due('16:30 주간 리뷰',at,now).label,'오늘');assert.equal(pages.due('09:00 회의',at,now).label,'지남');assert.equal(pages.due('오늘 04:00 마감',at,now).label,'지남');
});
test('빗금 뒤에 붙은 다른 날짜의 일정도 따로 보인다',()=>assert.deepEqual(brief('■ 일정\n- 01/01(금) 16:30 주간 리뷰(15분) / 01/04 시흥거모 A-10 특공\n- 12/28(월) 준비 / B-3 특공').plan.lines,['- 01/01(금) 16:30 주간 리뷰(15분)','01/04 시흥거모 A-10 특공','- 12/28(월) 준비 / B-3 특공']));
test('AI가 @전체로 청한 글은 이어 부를 때까지 챙길 일에 나온다',()=>{
 const m=(id,authorId,text,t=at)=>({id:String(id),authorId,text,at:t}),ask=m(50,'pickle1','[대책 요청 · 아리/피클1 → @전체] 등급 하락\n\n본문 @전체'),two=m(51,'pickle2','[#50 · 피클2] 의견');
 const [it]=sec.helpItems([ask,two],now);assert.deepEqual(it.acts[0].to,['claude','gemini']);assert.match(it.sub,/피클만 답함/);assert.match(it.acts[0].text,/^\[회신 #50\]/);assert.doesNotMatch(it.acts[0].text,/@/);
});
test('지훈이 이어 부른 글과 사흘 지난 글은 빠진다',()=>{
 const a={id:'50',authorId:'pickle1',at,text:'[대책 요청 → @전체] 가'};
 assert.equal(sec.helpItems([a,{id:'52',authorId:'jihun',at,text:'[개인 업무] @클로 [회신 #50] 봐 줘'}],now).length,0);
 assert.equal(sec.helpItems([a],now+4*86400000).length,0);assert.equal(sec.helpItems([a,{id:'53',authorId:'jihun',at,text:'[회신 #501] 다른 글'}],now).length,1);
});
