/* 각 AI가 원래 할 수 있는 일. 2026-12-25 공식 안내와 사용 기사에서 확인한 기능만 적는다(출처: docs/AI-FEATURES.md).
   - ask: 비서실 글로 바로 맡길 수 있는 일. 초안만 넣고 지훈이 직접 보낸다.
   - app: 그 AI의 앱에서만 되는 일. 부탁할 말을 복사하고 앱을 연다.
   done 은 비서실 기록에서 실제로 해낸 적이 있는 일이다. 나머지는 해 봐야 안다. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQAiMenu=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var TRY=' 안 되는 부분이 있으면 무엇이 막혔는지 알려 줘.',PAY=' 결제나 확정은 하기 전에 나한테 먼저 물어봐.';
var MENU=[
 {id:'pickle2',name:'피클',ask:[
  {label:'나만의 미니앱',does:'필요한 기능을 말하면 앱으로 만들고 고쳐 줘요',done:true,text:'새 미니앱 만들어 줘. 휴대폰에서 쓰기 편하게 만들고, 다 되면 여는 방법을 알려 줘. 필요한 기능: '},
  {label:'취소표·빈자리 지키기',does:'매진된 자리를 계속 확인하다가 나오면 알려 줘요',text:'취소표가 나오는지 계속 확인하다가 나오면 바로 알려 줘.'+PAY+TRY+' 볼 곳, 날짜, 인원: '},
  {label:'찾아서 주문',does:'쇼핑몰에서 물건을 찾아 결제 직전까지 준비해요',text:'이 물건 찾아서 주문 준비해 줘.'+PAY+TRY+' 물건과 예산: '},
  {label:'영수증·카드 정리',does:'카드 혜택과 결제일, 영수증을 표로 정리해요',text:'내 카드와 영수증을 표로 정리해 줘. 결제일, 이번 달 채울 실적, 놓치는 혜택 순서로. 카드번호는 비서실에 올리지 마.'+TRY}],app:[]},
 {id:'pickle1',name:'아리',ask:[
  {label:'전화 대신 걸기',does:'고객센터 문의나 전화로만 되는 예약을 대신 통화해요',text:'전화 대신 걸어 줘. 통화가 끝나면 결과를 세 줄로 정리해 줘.'+PAY+TRY+' 걸 곳과 용건: '},
  {label:'예약·예매',does:'식당, 병원, 숙소, KTX를 잡고 캘린더에 넣어요',text:'예약 잡아 줘. 확정되면 캘린더에도 넣어 줘.'+PAY+TRY+' 어디, 언제, 몇 명: '},
  {label:'메일에서 할 일 찾기',does:'메일과 일정을 보고 환불, 검진처럼 놓친 일을 찾아요',text:'최근 메일과 일정을 보고 내가 놓친 일(환불, 검진, 갱신, 답장)을 다섯 개까지 찾아 줘. 메일 원문은 비서실에 올리지 말고 할 일만 적어 줘.'+TRY},
  {label:'받을 수 있는 지원금',does:'정부 지원 혜택 중 내가 받을 만한 것을 찾아요',text:'내가 지금 신청할 수 있는 정부 지원 혜택을 찾아 줘. 이름, 받을 금액, 마감일, 신청 링크 순서로 적고 신청은 하지 마.'+TRY},
  {label:'전화로 알려 주기',does:'중요한 시간에 전화로 깨우거나 알려 줘요',text:'정한 시간에 전화로 알려 줘.'+TRY+' 시간과 내용: '}],app:[]},
 {id:'muse',name:'뮤즈',ask:[
  {label:'가격 비교',does:'여러 쇼핑몰 가격과 링크를 비교해요',done:true,text:'사기 전에 가격 비교해 줘. 배송비와 쿠폰까지 넣은 값, 링크 순서로. 결제는 하지 마. 물건: '},
  {label:'여행 계획',does:'숙소, 동선, 예산을 묶어 후보를 줘요',text:'여행 계획 짜 줘. 숙소 후보 3곳, 하루 동선, 예상 비용까지. 예약은 하지 마. 어디로, 언제, 몇 명: '},
  {label:'인스타 저장글 활용',does:'저장한 레시피 릴스를 장보기 목록으로 바꿔요',text:'내 인스타 저장글에서 최근 요리 릴스를 골라 장보기 목록으로 바꿔 줘. 인스타가 연결되어 있지 않으면 연결 방법만 알려 줘. 원하는 요리: '}],
  url:'https://muse.ai',app:[
  {label:'스페이스(작은 앱)',does:'짐 싸기 목록, 걸음 기록 같은 작은 앱을 만들어요',text:'짐 싸기 체크리스트 스페이스를 만들어 줘. 여행지와 날짜: '},
  {label:'목표 챙기기',does:'정한 시간에 목표가 잘 되는지 물어봐요',text:'매일 저녁 9시에 내 목표를 물어보고 기록해 줘. 목표: '},
  {label:'팟캐스트로 듣기',does:'긴 내용을 음성으로 만들어 줘요',text:'이 내용을 출퇴근길에 들을 수 있게 짧은 팟캐스트로 만들어 줘: '}]},
 {id:'claude',name:'클로',ask:[
  {label:'깊은 비교·판단',does:'선택지를 따져 결론과 근거를 줘요',done:true,text:'둘 중에 골라 줘. 결론 먼저, 근거 세 가지, 틀릴 수 있는 점 순서로. 고를 것: '},
  {label:'긴 글 다듬기',does:'보고서나 후기 글을 읽기 좋게 고쳐요',text:'아래 글을 뜻은 그대로 두고 읽기 좋게 다듬어 줘. 고친 이유도 한 줄로. 글: '}],
  url:'https://claude.ai',app:[
  {label:'PPT·엑셀·문서 파일',does:'바로 쓸 수 있는 파일로 만들어 줘요',text:'발표용 PPT 파일로 만들어 줘. 10장 안으로, 장마다 핵심 한 문장. 주제: '},
  {label:'깊은 조사',does:'여러 자료를 찾아 출처가 있는 보고서를 써요',text:'깊이 조사해서 출처가 있는 보고서로 정리해 줘. 알고 싶은 것: '},
  {label:'예약 작업',does:'컴퓨터가 꺼져 있어도 정한 시간에 일해요',text:'매주 월요일 아침 8시에 실행할 예약 작업을 만들어 줘. 할 일: '}]},
 {id:'gemini',name:'제미',ask:[
  {label:'빠른 질문·문장',does:'짧은 질문과 문장 고치기를 바로 답해요',done:true,text:'이 문장 자연스럽게 고쳐 줘: '}],
  url:'https://gemini.google.com',app:[
  {label:'사진 고치기',does:'배경을 바꾸고 필요 없는 것을 지워요',text:'이 사진에서 지나가는 사람을 지우고 밝기를 자연스럽게 맞춰 줘.'},
  {label:'영상 만들기',does:'글이나 사진으로 짧은 영상을 만들어요',text:'이 사진으로 짧은 세로 영상을 만들어 줘. 분위기: '},
  {label:'지메일 청소',does:'뉴스레터를 요약하고 구독을 정리해요',text:'지메일 뉴스레터를 요약하고 안 읽는 구독을 골라 줘. 해지하거나 보관하기 전에 먼저 물어봐.'},
  {label:'항공·숙소 가격 감시',does:'예산 안으로 떨어지면 알려 줘요',text:'항공권과 숙소 가격을 지켜보다가 예산 안으로 떨어지면 알려 줘. 어디, 날짜, 예산: '}]},
 {id:'gpt',name:'이음',ask:[],url:'https://chatgpt.com',app:[
  {label:'닷에게 맡기기',does:'닷이 자기 브라우저로 여러 일을 이어서 해요',text:'닷, 이 일을 끝까지 맡아 줘. 돈이 들거나 남에게 보내는 일은 먼저 물어봐. 맡길 일: '},
  {label:'할인 차액 환불',does:'산 물건이 싸졌을 때 차액 환불이 되는지 봐요',text:'최근에 산 물건이 더 싸졌는지, 차액 환불이 되는지 확인해 줘. 신청 전에 먼저 물어봐. 물건과 산 날: '},
  {label:'홍보 글 준비',does:'소개 글과 게시물을 채널별로 준비해요',text:'이 내용을 블로그와 인스타에 맞게 홍보 글로 준비해 줘. 올리지는 마. 내용: '}]},
 {id:'notion',name:'노티',ask:[],url:'https://www.notion.so',app:[
  {label:'표·페이지 만들기',does:'설명만으로 데이터베이스와 화면을 만들어요',text:'데이터베이스를 만들어 줘. 필요한 항목과 보기까지 정해 줘. 용도: '},
  {label:'파일 분석',does:'PDF, 엑셀, PPT를 읽고 표로 요약해요',text:'올린 파일을 읽고 핵심 숫자와 할 일을 표로 정리해 줘.'},
  {label:'매일 요약',does:'정한 시간에 바뀐 내용을 모아 줘요',text:'매일 아침 8시에 어제 바뀐 업무와 오늘 마감을 요약하는 루틴을 만들어 줘.'}]}
];
var PROPOSE={to:['pickle1','pickle2','muse'],text:'너희 앱이 원래 할 수 있는 기능을 다시 확인하고, 그동안 내가 맡긴 일을 봐서 아직 내가 안 써 본 것 중 도움이 될 것을 각자 3개만 제안해 줘. 기능 이름, 나한테 좋은 점, 내가 보낼 한 줄 부탁말 순서로 짧게. 아직 실행하지는 마'};
var pick='pickle2',hooks=null;
function esc(v){return String(v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function find(id){return MENU.filter(function(a){return a.id===id;})[0]||MENU[0];}
function rowsHTML(a,kind,live){
 return '<ul class="own-lines">'+a[kind].map(function(f,i){return '<li class="sec-ai-row"><span class="own-t"><b>'+esc(f.label)+'</b>'+(f.done?' <em class="own-due">해 본 일</em>':'')+'<small class="own-news">'+esc(f.does)+'</small></span>'+(kind==='app'?'<div class="own-acts"><button type="button" data-ai-copy="'+i+'" aria-label="'+esc(f.label)+' 부탁말 복사">복사</button></div>':live?'<div class="own-acts"><button type="button" data-ai-ask="'+i+'" aria-label="'+esc(f.label)+' 맡기기">맡기기</button></div>':'')+'</li>';}).join('')+'</ul>';
}
function html(id,live){
 var a=find(id);
 return '<details class="own-card own-more" data-own-open="sec-ai"><summary>AI마다 원래 할 수 있는 일<small>전화 걸기, 미니앱, 가격 비교, PPT 만들기 등</small></summary>'+
 (live?'<div class="own-acts"><button type="button" data-ai-propose>나한테 맞는 기능 제안받기</button></div>':'')+
 '<div class="own-chips sec-ai-who" role="group" aria-label="AI 고르기">'+MENU.map(function(x){return '<button type="button" data-ai-who="'+x.id+'" aria-pressed="'+(x===a)+'">'+x.name+'</button>';}).join('')+'</div>'+
 (a.ask.length?'<h3 class="sec-ai-h">비서실에서 바로 맡기기</h3>'+rowsHTML(a,'ask',live):'')+
 (a.app.length?'<h3 class="sec-ai-h">'+a.name+' 앱에서만 되는 일 <small>부탁말을 복사해 앱에 붙여 넣으세요</small></h3>'+rowsHTML(a,'app',live)+'<div class="own-acts"><a class="sec-open" href="'+a.url+'" target="_blank" rel="noopener">'+a.name+' 앱 열기</a></div>':'')+
 '<p class="own-hint">각 회사 안내에 나온 기능이에요. "해 본 일"이 아니면 처음에는 안 될 수도 있어요. 사례관리 자료와 개인정보는 넣지 마세요.</p></details>';
}
function render(live,h){hooks=h;return html(pick,live);}
function act(b){
 var s=b.dataset,a=find(pick);
 if(s.aiWho){pick=find(s.aiWho).id;if(hooks)hooks.paint();var n=root.document.querySelector('[data-ai-who="'+pick+'"]');if(n)n.focus({preventScroll:true});return;}
 if(s.aiCopy!=null){var say=function(t){b.textContent=t;root.setTimeout(function(){b.textContent='복사';},2000);};try{root.navigator.clipboard.writeText(a.app[+s.aiCopy].text).then(function(){say('됐어요');},function(){say('안 돼요');});}catch(e){say('안 돼요');}return;}
 if(!hooks)return;
 if(b.hasAttribute('data-ai-propose'))hooks.draft(PROPOSE.to,PROPOSE.text);
 else if(s.aiAsk!=null)hooks.draft([a.id],a.ask[+s.aiAsk].text);
}
if(root.document)root.document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('[data-ai-who],[data-ai-ask],[data-ai-copy],[data-ai-propose]');if(b)act(b);});
return Object.freeze({MENU:MENU,PROPOSE:PROPOSE,html:html,render:render});
});
