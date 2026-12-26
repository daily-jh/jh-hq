'use strict';
/* V6.91: 물음에 답을 붙여 보내고, 못 받은 답은 이유를 피해 다시 부른다. 예시 글은 모두 가상이다. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
globalThis.HQWorkspace=require('../js/hq-workspace-v32.js');
const A=require('../js/hq-ask-cards-v61.js'),K=require('../js/v6/answer-picks.js'),P=require('../js/v6/owner-pages.js'),S=require('../js/v6/secretary.js');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8'),NOW=Date.parse('2026-12-26T03:00:00Z');
let n=100;const m=(authorId,text,at)=>({id:String(n++),authorId,text,at:at||new Date(NOW-3600000+n*1000).toISOString()});
const rows=list=>P.askRows(A.group(list,'jihun',HQWorkspace),{ask:A,status:c=>c.status,hidden:()=>false,skipped:()=>false,now:NOW});
const LIMIT='지금은 답을 만들지 못했어요 (제공사 사용 한도 초과). 오후 3시 20분에 다시 열려요. 그동안은 제미를 불러 주세요.',PRIV='개인정보로 보이는 내용이 있어 Gemini로 보내지 않았어요. 빼고 다시 불러 주세요.';
/* 제미 응답기의 거르개를 원본에서 그대로 꺼내 쓴다. */
const src=read('integrations/responders/gemini-responder.js'),hasPII=vm.runInNewContext(src.slice(src.indexOf('const PII'),src.indexOf('const SYSTEM'))+';hasPII');

test('확인할 일의 물음에는 고를 답이 붙고, 할 일에는 붙지 않는다',()=>{
 assert.deepEqual(K.choices('가나 앱 5,900원 본인 결제 여부'),['내가 결제한 것 맞아','모르는 결제야']);
 assert.ok(K.choices('A 기관 지원 여부').includes('패스'));assert.ok(K.choices('B 단지 지원 판단').includes('할래'));assert.ok(K.choices('가게 한줄평 등록 여부').includes('했어'));
 assert.equal(K.choices('결과보고서 제출(12/31)'),null);assert.equal(K.choices('19:30 예약'),null);});

test('고른 답이 아리에게 보낼 글에 들어가고, 체크만 한 일은 끝냄으로 적는다',()=>{
 const t=P.doneDraft({id:'7',waits:['가 결제 여부','나 제출','다 지원 여부']},{'7:0':'모르는 결제야','7:1':1});
 assert.match(t,/#7/);assert.match(t,/- 가 결제 여부: 모르는 결제야\n- 나 제출: 끝냄$/);assert.doesNotMatch(t,/다 지원/);assert.match(t,/결제·신청·취소는 하지 마세요/);});

test('AI가 번호로 되물으면 확인할 답이 되고 물음마다 고를 답을 뽑는다',()=>{
 const q=m('jihun','[개인 업무] @피클1 정리해 줘'),a=m('pickle1','[#'+q.id+' · 피클1] 결과값이 빠져 보류했습니다.\n\n■ 현재 상태\n- 할 일 2건\n\n■ 반영에 필요한 확인값 (채팅으로 알려주시면 반영하겠습니다)\n1) 가게 둘: 둘 다 등록 완료인지(완료 시 처리)\n2) 결제 5,900원: 본인 결제 맞음 / 미인식(확인 필요)\n3) B 단지: 특공(12/28 10:00~17:00) 지원 / 패스 (지원 시 캘린더 등록)');
 const r=rows([q,a])[0];assert.equal(r.lane,'check');assert.deepEqual(r.qs.map(x=>x.opts),[['네','아니요'],['본인 결제 맞음','미인식'],['특공(12/28 10:00~17:00) 지원','패스']]);
 const h=P.asksHTML([r],'check',NOW,true,0,{['q:'+a.id+':1']:'미인식'});assert.match(h,/data-v="미인식" aria-pressed="true"/);assert.match(h,/물음 3개/);
 assert.match(K.answerDraft(r.id,r.qs,[undefined,'미인식','패스']),/1\) 가게 둘: 아직 모름, 그대로 둬\n2\) 결제 5,900원: 미인식\n3\) B 단지: 패스$/);
 assert.deepEqual(K.questions('추천 순서입니다.\n1) 가: 싸요\n2) 나: 가까워요'),[],'안내 목록은 물음이 아니다');
 assert.deepEqual(K.questions('셋 중 골라 주세요.\n1) 가: 싸요\n2) 나: 가까워요'),[]);});

test('날짜는 개인정보가 아니고, 연락처와 계좌꼴 번호는 여전히 막는다',()=>{
 assert.equal(hasPII('2026-12-25 12:48 기준, 2026-12-31까지'),false);
 for(const t of ['010-1234-5678','110-123-456789','a@b.kr','900101-1234567','2026-12-251-33','12-2026-12-25'])assert.equal(hasPII(t),true,t);
 assert.equal(hasPII('2026-12-25 입금 110-123-456789'),true);
 const raw='2026-12-25 기준, 0507-1111-2222, 010 1234 5678, a@b.kr, 110-123-456789',safe=K.forGemini(raw);
 assert.equal(hasPII(safe),false,safe);assert.match(safe,/2026\.12\.25/);assert.equal(K.geminiRefuses('계좌 확인'),true);});

test('못 받은 답은 직접 불러야 하는 일과 구분하고, 쉬는 AI는 빼고 다시 부른다',()=>{
 const q=m('jihun','[개인 업무] @제미나이 @클로드 [회신 #90] 2026-12-25 자료를 보고 정리해 줘'),g=m('gemini','[자동응답] (#'+q.id+' 답변) '+PRIV),c=m('claude','[자동응답] (#'+q.id+' 답변) '+LIMIT,'2026-12-26T02:36:17Z');
 const list=[q,g,c],r=rows(list)[0];assert.equal(r.badge,'답 못 받음');assert.equal(r.stuck,true);assert.deepEqual(r.failed.slice().sort(),['claude','gemini']);
 const shut=K.closed(list,NOW);assert.equal(shut.claude,Date.parse('2026-12-26T06:20:00Z'));
 const t=P.retry(r,shut);assert.deepEqual(t.to,['gemini']);assert.equal(hasPII(t.text),false);assert.match(t.text,/2026\.12\.25 자료를 보고/);assert.doesNotMatch(t.text,/@/);
 assert.deepEqual(P.retry(r,{}).to.slice().sort(),['claude','gemini']);
 const care=S.askItems([r],NOW,shut).filter(i=>i.id.startsWith('stuck-'));assert.equal(care.length,1);assert.match(care[0].sub,/오늘 15:20에 다시 열려요/);assert.equal(care[0].acts[0].again,q.id);
 const private_=Object.assign({},r,{body:'내 계좌 정리',failed:['gemini']});assert.deepEqual(P.retry(private_,{claude:1}).to,[]);assert.deepEqual(P.retry(private_,{}).to,['claude']);});

test('다시 열리는 시각은 날짜·내일·지난 시각을 글 시각 기준으로 읽는다',()=>{
 const at='2026-12-26T02:36:00Z';
 assert.equal(K.reopensAt('12/28 오후 6시에 다시 열려요',at),Date.parse('2026-12-28T09:00:00Z'));
 assert.equal(K.reopensAt('내일 오전 9시(KST)에 다시 열려요',at),Date.parse('2026-12-27T00:00:00Z'));
 assert.equal(K.reopensAt('오전 9시에 다시 열려요',at),Date.parse('2026-12-27T00:00:00Z'));
 assert.equal(K.reopensAt('1/2 오전 9시에 다시 열려요','2026-12-30T00:00:00Z'),Date.parse('2027-01-02T00:00:00Z'));
 assert.equal(K.reopensAt('곧 다시 열려요',at),null);
 assert.deepEqual(K.closed([m('claude','[자동응답] '+LIMIT,at),m('claude','[자동응답] (#1 답변) 답입니다.')],NOW),{});});

test('도움 요청 초안은 제미가 읽을 수 있고 쉬는 AI를 부르지 않는다',()=>{
 const h=m('pickle1','[대책 요청 · 아리 → @전체] 2027-01-01 등급 변경\n2026-12-25 기준 자료');
 const a=S.helpItems([h],NOW,{claude:NOW+1})[0].acts[0];assert.deepEqual(a.to,['gemini']);assert.equal(hasPII(a.text),false);
 assert.deepEqual(S.helpItems([h],NOW,{})[0].acts[0].to,['claude','gemini']);});

test('고르는 칸은 화면보다 먼저 읽히고 값은 이스케이프한다',()=>{
 const html=read('index.html');assert.ok(html.indexOf('js/v6/answer-picks.js')>0&&html.indexOf('js/v6/answer-picks.js')<html.indexOf('js/v6/secretary.js'));
 const b={id:'1',at:'2026-12-26T00:00:00Z',today:true,waits:['가 등록 여부'],plan:null,rest:[]};
 const h=P.briefingHTML(b,{'1:0':'"><img src=x>'},NOW,true);assert.doesNotMatch(h,/<img/);assert.match(h,/data-own-free="1:0"/);});
