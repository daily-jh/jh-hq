'use strict';
/* 오늘 · 맡긴 일 · 결과함: 이미 온 비서실 글만으로 만든다. 예시 글은 모두 가상이다. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
globalThis.HQWorkspace=require('../js/hq-workspace-v32.js');
const A=require('../js/hq-ask-cards-v61.js'),P=require('../js/v6/owner-pages.js');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8'),NOW=Date.parse('2026-12-24T03:00:00Z');
let n=0;const m=(authorId,text,at)=>({id:String(100+n++),authorId,text,at:at||new Date(NOW-3600000+n*1000).toISOString()});
const start=()=>{n=0;};
const rows=(list,o={})=>P.askRows(A.group(list,'jihun',HQWorkspace),Object.assign({ask:A,status:c=>c.status,hidden:()=>false,skipped:()=>false,now:NOW},o));

test('아침 브리핑에서 확인할 일을 번호와 가운뎃점 두 형식 모두로 나눈다',()=>{start();
 const text=w=>'[일일 보고 · pickle1.infra · 피클1]\n\n12/24(목) 아침 브리핑 요약\n\n■ 날씨\n- 맑음\n\n■ 일정 (12/24)\n- 19:30 저녁\n\n■ 지훈 님 확인 대기\n'+w+'\n\n사례관리·개인정보 원문은 포함하지 않았습니다.';
 const b=P.parseBriefing([m('pickle1',text('1) 후기 등록(12/25) 2) 19:30 예약'),'2026-12-23T20:42:00Z')],NOW);
 assert.deepEqual(b.waits,['후기 등록(12/25)','19:30 예약']);assert.equal(b.today,true);assert.deepEqual(b.plan.lines,['- 19:30 저녁']);assert.deepEqual(b.rest.map(s=>s.title),['날씨']);
 assert.deepEqual(P.parseBriefing([m('pickle1',text('- 요금 확인 · 회신'),'2026-12-22T20:42:00Z')],NOW).waits,['요금 확인','회신']);
 assert.equal(P.parseBriefing([m('pickle1',text('1) 가'),'2026-12-22T20:42:00Z')],NOW).today,false,'어제 브리핑을 오늘 것으로 보이면 안 된다');
 assert.equal(P.parseBriefing([m('claude',text('1) 가'))],NOW),null,'아리가 쓴 브리핑만 쓴다');
 assert.match(P.briefingHTML(null,{},NOW),/아침 브리핑이 없어요/);});

test('맡긴 일은 답이 없으면 기다리는 중, 되물으면 확인할 답, 아니면 답 받음이다',()=>{start();
 const q1=m('jihun','[개인 업무] @뮤즈 이어폰 가격',new Date(NOW-2*86400000).toISOString()),q2=m('jihun','[개인 업무] @피클 식당 예약'),q3=m('jihun','[개인 업무] @클로 요약');
 const r=rows([q1,q2,q3,m('pickle2','[#'+q2.id+' · 피클2] 예약 시간을 확인했습니다.\n원하시는 시간과 인원을 알려주시면 예약하겠습니다.'),m('claude','[자동응답] (#'+q3.id+' 답변) 요약입니다.')]);
 const by=Object.fromEntries(r.map(x=>[x.id,x]));
 assert.equal(by[q1.id].lane,'wait');assert.equal(by[q1.id].late,true);assert.deepEqual(by[q1.id].waiting,['muse']);
 assert.equal(by[q2.id].lane,'check');assert.equal(by[q3.id].lane,'got');});

test('같은 AI를 다시 부르면 새 답이 올 때까지 기다리는 중이고, 답하면 풀린다',()=>{start();
 const q=m('jihun','[개인 업무] @피클 예약'),a=m('pickle2','[#'+q.id+' · 피클2] 예약했습니다.'),f=m('jihun','[개인 업무] @피클2 [회신 #'+q.id+'] 방법은');
 assert.equal(rows([q,a])[0].lane,'got');assert.equal(rows([q,a,f])[0].lane,'wait');
 assert.equal(rows([q,a,f,m('pickle2','[#'+f.id+' · 피클2] 전화입니다.')])[0].lane,'got');});

test('자동응답 실패 글은 답으로 세지 않고, 완료·보류·취소·그만 기다리기는 존중한다',()=>{start();
 const q=m('jihun','[개인 업무] @클로 비교'),fail=m('claude','[자동응답] (#'+q.id+' 답변) 지금은 답을 만들지 못했어요. 잠시 뒤 다시 불러 주세요.');
 assert.equal(rows([q,fail])[0].lane,'wait');
 assert.equal(rows([q],{status:()=>'done'})[0].lane,'done');assert.equal(rows([q],{status:()=>'hold'})[0].badge,'보류');assert.equal(rows([q],{hidden:()=>true})[0].badge,'취소');
 assert.deepEqual(rows([q],{skipped:()=>true})[0].waiting,[]);
 const manual=rows([m('jihun','[개인 업무] @이음 검수')])[0];assert.deepEqual(manual.waiting,[]);assert.equal(manual.badge,'직접 불러야 함');});

test('결과함은 인계 안내·실패·내 글을 빼고 글쓴이와 낱말로 찾는다',()=>{start();
 const q=m('jihun','[개인 업무] @제미 제주 렌터카 비교'),list=[q,m('gemini','[자동응답] (#'+q.id+' 답변) 렌터카 가격 비교는 뮤즈에게 넘겼어요. 보통 이십 분 안에 이 스레드로 답이 와요. [인계→muse]'),
  m('muse','[#'+q.id+' · 뮤즈] 결론부터: 경차가 가장 쌉니다. 자세한 조건은 https://example.com/car 에서 볼 수 있고 날짜를 바꾸면 값이 달라집니다.')];
 const r=P.resultRows(list,A,A.group(list,'jihun',HQWorkspace));
 assert.deepEqual(r.map(x=>x.who),['muse']);assert.equal(r[0].links,1);assert.match(r[0].line,/제주 렌터카/);
 assert.equal(P.filterResults(r,'경차 제주','').length,1);assert.equal(P.filterResults(r,'비행기','').length,0);assert.equal(P.filterResults(r,'','claude').length,0);});

test('본문은 이스케이프하고 https 주소만 링크가 된다',()=>{
 const h=P.rich('<img src=x onerror=1> https://a.kr/?q=1&b="2 javascript:alert(1) (https://b.kr/x).');
 assert.ok(!h.includes('<img'));assert.match(h,/href="https:\/\/a\.kr\/\?q=1&amp;b="/);assert.match(h,/href="https:\/\/b\.kr\/x"/);assert.ok(!/href="javascript/.test(h));});

test('이름표 안에 괄호가 있어도 답 첫머리에 기호가 남지 않는다',()=>{
 assert.equal(A.answerText('[#1 · 이음(GPT)] 검수했습니다.'),'검수했습니다.');assert.equal(A.isSummaryLabel('[#1 · 이음(GPT) · 종합] 답'),true);assert.equal(A.isSummaryLabel('[#1 · 이음] 종합 답'),false);});

test('지난 글과 최근 글은 번호로 합치고, 화면은 서버에 쓰지 않는다',()=>{
 assert.deepEqual(P.mergeMessages([{id:'1',at:'1',text:'a'}],[{id:'1',at:'1',text:'b'},{id:'2',at:'2'}]).map(x=>x.id+(x.text||'')),['1b','2']);
 const src=read('js/v6/owner-pages.js');assert.ok(!/method:\s*'(?:POST|PATCH|PUT|DELETE)'/.test(src));assert.equal(src.split('root.fetch(').length-1,1);
 assert.doesNotMatch(read('css/v6-owner-pages.css').replace(/#(?:own|hq|view)[A-Za-z]+/g,''),/(?:background|border-color)\s*:\s*#/);});

test('연결이 끝난 뒤에도 주소로 연 화면을 지도로 되돌리지 않는다',()=>{
 const app=read('js/app.js');assert.equal(app.split("if (!HQWorkspace.isOpen()) setView('map');").length-1,2);assert.ok(!/^ {6}setView\('map'\);/m.test(app));});

const brief=(waits,plan)=>'[일일 보고 · pickle1.infra · 피클1]\n\n12/24(목) 아침 브리핑 요약\n\n■ 일정 (12/24~12/27)\n'+(plan||'- 없음')+'\n\n■ 지훈 님 확인 대기\n'+waits;
test('적힌 날짜로 남은 날을 세고, 끝 시각이 지난 오늘 일과 어제 일은 지남이다',()=>{
 const at='2026-12-23T20:42:00Z',d=t=>(P.due(t,at,NOW)||{}).label;
 assert.deepEqual(['후기 제출(오늘 마감)','한줄평(12/25)','- 12/27(일) 18:00~19:30 식사','- 12/24(목) 09:00~10:00 회의','- 12/24(목) 19:30 저녁','요금 확인','신년회 1/3','12/23 회의'].map(d),['오늘','내일','D-3','지남','오늘',undefined,'D-10','지남']);
 assert.equal(P.due('후기 제출(오늘 마감)',at,NOW+86400000).label,'지남','어제 브리핑의 오늘은 어제다');});

test('브리핑 뒤 소식은 같은 이름을 말한 구절만 붙이고, 다른 일의 취소를 옮기지 않는다',()=>{start();
 const b=P.parseBriefing([m('pickle1',brief('1) 19:30 파랑국수집 네이버 예약 2) 초록아저씨 예약 확인 3) 네이버 결제 확인'),'2026-12-23T20:42:00Z'),
  m('pickle2','파랑국수집 12/24 19:30은 삭제 확인, 초록아저씨 캘린더는 답장 전까지 유지\n네이버 결제 취소'),m('gpt','초록아저씨 일정은 최종 회신 대기로 정정했습니다.')],NOW);
 assert.equal(b.news['19:30 파랑국수집 네이버 예약'].off,true);assert.equal(b.news['초록아저씨 예약 확인'].off,false);assert.equal(b.news['초록아저씨 예약 확인'].who,'gpt');
 assert.equal(b.news['네이버 결제 확인'],undefined,'흔한 낱말만으로 잇지 않는다');
 assert.match(P.briefingHTML(b,{},NOW,true),/own-news is-off/);});

test('지난 브리핑에서 체크한 일은 알려만 주고, 끝낸 일은 아리에게 보낼 초안이 된다',()=>{start();
 const a=m('pickle1',brief('1) 파랑국수집 후기 등록(12/25) 2) 요금 확인'),'2026-12-22T20:42:00Z'),c=m('pickle1',brief('1) 파랑국수집 후기 확인 2) 요금 확인'),'2026-12-23T20:42:00Z'),b=P.parseBriefing([a,c],NOW);
 assert.equal(P.doneBefore(b.waits[0],b,{[a.id+':0']:1}),true);assert.equal(P.doneBefore(b.waits[1],b,{[a.id+':0']:1}),false);
 const done={[c.id+':1']:1};assert.match(P.doneDraft(b,done),new RegExp('#'+c.id));assert.match(P.doneDraft(b,done),/\n- 요금 확인: 끝냄$/);
 assert.match(P.briefingHTML(b,done,NOW,true),/data-own-tell>확인한 일 1건/);assert.doesNotMatch(P.briefingHTML(b,done,NOW,false),/data-own-tell/);assert.doesNotMatch(P.briefingHTML(b,{},NOW,true),/data-own-tell/);});

test('AI마다 답했는지 보여 주고, 뮤즈의 고정 안내는 되묻는 말로 보지 않는다',()=>{start();
 const q=m('jihun','[개인 업무] @피클 @뮤즈 @이음 비교'),r=rows([q,m('pickle2','[#'+q.id+' · 피클2] 정리했습니다.')])[0];
 assert.deepEqual(r.people.map(p=>p.id+':'+p.s).sort(),['gpt:call','muse:wait','pickle2:got']);assert.match(P.asksHTML([r],'all',NOW,true),/직접 불러야 함 <b>이음/);
 assert.equal(P.needsOwner('최저가는 1만 원입니다. 진행하려면 뮤즈 앱에서 승인해 주세요. *다음을 사용하여 보냄* Muse'),false);assert.equal(P.needsOwner('이음을 직접 불러 주셔야 해요.'),true);});

test('이틀 넘은 답 받음만 한꺼번에 정리 대상이다',()=>{start();
 const old=new Date(NOW-3*86400000).toISOString(),q=m('jihun','[개인 업무] @클로 요약',old),q2=m('jihun','[개인 업무] @피클 예약',old),q3=m('jihun','[개인 업무] @클로 새 질문');
 const r=rows([q,m('claude','[자동응답] (#'+q.id+' 답변) 요약입니다.',old),q2,q3,m('claude','[자동응답] (#'+q3.id+' 답변) 답입니다.')]);
 assert.deepEqual(P.oldGot(r,NOW),[q.id]);assert.match(P.asksHTML(r,'got',NOW,true),/data-own-tidy/);assert.match(P.asksHTML(r,'got',NOW,true,1),/data-own-undo/);});

test('보관한 답은 목록에서 밀려나도 보관함에 남는다',()=>{
 const row={id:'7',who:'muse',at:'2026-12-01T00:00:00Z',title:'오래된 비교',question:'',line:'',text:'본문',links:0},ui={q:'',who:'keep',max:30};
 assert.match(P.resultsHTML([],ui,NOW,{7:row},''),/오래된 비교[\s\S]*보관 취소/);assert.match(P.resultsHTML([],ui,NOW,{},''),/보관한 답이 없어요/);
 assert.match(P.resultsHTML([row],{q:'',who:'',max:30},NOW,{},'more'),/data-own-older/);});
