/* 질문창 위 '자주 하는 일' 한 줄.
   - 칸이 비어 있으면: 지훈이 실제로 자주 보낸 일을 버튼으로 보여 준다. 누르면 담당 AI와 문장을 초안으로 넣는다.
   - 쓰는 중이면: 그 일을 맡는 AI가 빠졌을 때 바꾸기 버튼을, 답이 드문 AI만 골랐을 때 안내를 보여 준다.
   보내기는 늘 지훈이 직접 누른다. 저장한 말은 이 기기에만 남는다. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQQuickAsks=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var OWNER='jihun',MINE_KEY='hq-quick-mine-v1',MINE_MAX=8,RECENT=30*86400000;
var NAMES={pickle1:'아리',pickle2:'피클',claude:'클로',gemini:'제미',gpt:'이음',notion:'노티',muse:'뮤즈'};
/* text 의 | 는 커서 자리. re 는 지난 글에서 같은 일을 몇 번 맡겼는지 셀 때만 쓴다. */
var PRESETS=[
 {id:'today',label:'오늘 일정',to:'pickle1',text:'오늘 남은 일정이랑 오늘 마감 알려 줘',re:/오늘[^\n]{0,8}(?:일정|업무|할 일)|오후[^\n]{0,8}일정/},
 {id:'week',label:'이번 주 마감',to:'pickle1',text:'이번 주 남은 일정이랑 마감 정리해 줘',re:/이번 ?주[^\n]{0,8}(?:마감|처리|일정|할 일)/},
 {id:'camp',label:'체험단 최신화',to:'pickle2',text:'체험단 현황 최신화해서 노션에도 반영하고, 새로 선정된 곳이 있으면 알려 줘',re:/체험단[^\n]{0,14}(?:최신화|선정|현황)/},
 {id:'book',label:'예약',to:'pickle2',text:'| 체험단 예약하려고 해. 그 시간에 되는지, 예약 방법이랑 연락처도 같이 알려 줘',re:/예약(?!\s?(?:완료|은 꺼|목록))[^\n]{0,8}(?:해|하려|방법)|체험단 예약/},
 {id:'cancel',label:'예약 취소',to:'pickle2',text:'| 취소하려고 해. 취소하기 전에 페널티부터 확인해 줘',re:/취소(?:해|하|도|\s?시)/},
 {id:'visited',label:'다녀왔어',to:'pickle2',text:'| 체험단 다녀왔어. 노션에 방문 완료로 바꾸고 원고 마감일 알려 줘',re:/다녀왔/},
 {id:'posted',label:'글 발행했어',to:'pickle1',text:'블로그에 체험단 글 발행했어. 확인해서 노션에 발행 완료랑 링크 넣어 줘',re:/발행(?:한|했)/},
 {id:'price',label:'최저가 비교',to:'muse',text:'| 최저가 비교해 줘',re:/(?:최저가|가격) ?비교/},
 {id:'app',label:'미니앱 만들기',to:'pickle2',text:'| 미니앱으로 만들어 줘. 휴대폰에서 쓰기 편하게 만들고, 다 되면 여는 방법을 알려 줘',re:/미니 ?앱[^\n]{0,10}(?:만들|추가)/},
 {id:'survey',label:'설문·출석',to:'pickle1',text:'오늘 설문·출석·경품 응모 바로 실행해 줘',re:/설문·출석/},
 {id:'team',label:'여러 AI 함께',to:'claude',text:'| 필요한 AI끼리 나눠서 하고, 결과는 하나로 정리해 줘',re:/나눠서 하고/}
];
/* config/owners.json 에서 비서실 글로 깨울 수 있는(wake: office) AI의 낱말. 순서와 값이 같은지 테스트가 지킨다. */
var KEYWORDS={
 pickle2:['체험단','리뷰노트','레뷰','강남맛집','11번가','선정','당첨','항공권','특가','후쿠오카','올리브영','재배송'],
 pickle1:['일정','캘린더','스케줄','브리핑','날씨','설문','출석','경품','응모','예약','블로그','노션'],
 muse:['가격 비교','최저가','숙소','렌터카','배달','인스타']
};
var CALL_ONLY=['gpt','notion'];
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function name(id){return NAMES[id]||id;}
/* '은/는' 을 이름 끝 받침에 맞춘다. */
function topic(word){var c=word.charCodeAt(word.length-1)-0xAC00;return word+(c>=0&&c<11172&&c%28?'은':'는');}
/* 최근 30일에 많이 맡긴 일을 앞에 둔다. 같으면 적힌 순서. 자동 인계 글은 지훈이 쓴 글이 아니다. */
function order(messages,now){
 var n={};(messages||[]).forEach(function(m){if(!m||m.authorId!==OWNER||!(now-Date.parse(m.at)<RECENT))return;var t=String(m.text||'');if(/\[인계 ·/.test(t))return;PRESETS.forEach(function(p){if(p.re.test(t))n[p.id]=(n[p.id]||0)+1;});});
 return PRESETS.map(function(p,i){return {p:p,i:i,n:n[p.id]||0};}).sort(function(a,b){return b.n-a.n||a.i-b.i;}).map(function(x){return x.p;});
}
/* 낱말이 가장 많이 걸린 담당. 이미 고른 AI가 그만큼 걸리면(예: 체험단 예약) 바꾸라고 하지 않는다. */
function ownerOf(text,selected){var best=null,hits=0,got=0;
 /* 두 곳 이상에 걸친 일을 클로에게 맡기면 클로가 나눠 맡긴다. */
 if(selected.indexOf('claude')>=0&&Object.keys(KEYWORDS).filter(function(id){return KEYWORDS[id].some(function(k){return text.indexOf(k)>=0;});}).length>1)return null;
 Object.keys(KEYWORDS).forEach(function(id){var w=KEYWORDS[id].filter(function(k){return text.indexOf(k)>=0;});if(selected.indexOf(id)>=0)got=Math.max(got,w.length);if(w.length>hits){best={id:id,word:w[0]};hits=w.length;}});return hits>got?best:null;}
/* 이어 쓰는 글([회신 #…] 등)과 글 안에서 @로 직접 부른 글은 고른 대로 둔다. */
function advise(text,selected,mentioned){
 var t=String(text||'').trim();if(t.length<2||/^\[/.test(t)||/^토론[\s:]/.test(t))return null;
 if(!mentioned){var o=ownerOf(t,selected);if(o)return {kind:'move',to:o.id,text:topic(o.word)+' '+name(o.id)+' 담당이에요'};}
 if(selected.length&&selected.every(function(k){return CALL_ONLY.indexOf(k)>=0;}))return {kind:'slow',to:mentioned?null:'gemini',text:topic(selected.map(name).join('·'))+' 여기서 부르면 답이 없을 때가 많아요'};
 return null;
}
function draftOf(text){var at=text.indexOf('|');return {text:text.replace('|',''),caret:at<0?text.length:at};}
function chipsHTML(list,mine,care){
 return (care?'<button type="button" class="is-main" data-qa-care>챙길 일 '+care+'건</button>':'')+mine.map(function(m,i){return '<button type="button" class="is-mine" data-qa-mine="'+i+'">'+esc(m.text.length>14?m.text.slice(0,13)+'…':m.text)+'</button>';}).join('')+
 list.map(function(p){return '<button type="button" data-qa="'+p.id+'" title="'+esc(name(p.to))+'에게">'+esc(p.label)+'</button>';}).join('');
}
function writingHTML(advice,saved){
 return '<div class="qa-tip" role="status">'+(advice?'<span>'+esc(advice.text)+'</span>'+(advice.to?'<button type="button" class="is-main" data-qa-to="'+advice.to+'">'+esc(name(advice.to))+'에게</button>':''):'')+'</div>'+
 '<button type="button" data-qa-save>'+(saved?'저장한 말 빼기':'자주 쓰는 말로 저장')+'</button><button type="button" data-qa-clear>지우기</button>';
}

var bridge=null,messages=[],care=0;
function mine(){try{var v=JSON.parse(root.localStorage.getItem(MINE_KEY)||'[]');return Array.isArray(v)?v.filter(function(m){return m&&typeof m.text==='string'&&Array.isArray(m.to);}):[];}catch(e){return [];}}
function setMine(v){try{root.localStorage.setItem(MINE_KEY,JSON.stringify(v));return true;}catch(e){return false;}}
function el(id){return root.document.getElementById(id);}
function paint(){
 var host=el('hqQuick'),input=el('homeChatInput');if(!host||!input||!bridge)return;
 host.hidden=!bridge.canWrite();if(host.hidden)return;
 var t=input.value.trim(),html=t?writingHTML(advise(t,bridge.selected(),bridge.mentions(t).length>0),mine().some(function(m){return m.text===t;})):chipsHTML(order(messages,Date.now()),mine(),care);
 if(host._html===html)return;var had=host._html!=null&&host.classList.contains('is-writing')===!!t;host._html=html;host.classList.toggle('is-writing',!!t);host.innerHTML=html;if(!had)host.scrollLeft=0;
}
function fill(to,text){
 var d=draftOf(text),input=el('homeChatInput');if(input.value.trim())return;
 bridge.select(to);bridge.focus();input.value=d.text;input.setSelectionRange(d.caret,d.caret);input.scrollTop=0;input.dispatchEvent(new root.Event('input',{bubbles:true}));
}
/* 홈 판의 '빠른 부탁' 버튼 */
function ask(id){var p=PRESETS.filter(function(x){return x.id===id;})[0];if(!p||!bridge||!bridge.canWrite())return;if(el('homeChatInput').value.trim()){bridge.focus();bridge.say('작성 중인 글을 먼저 보내거나 비워 주세요.');return;}fill([p.to],p.text);}
function render(next,hooks,n){messages=next||[];care=n||0;bridge=hooks;paint();}
function start(){
 var d=root.document,host=d&&el('hqQuick'),input=d&&el('homeChatInput');if(!host||!input||host.dataset.bound)return;host.dataset.bound='1';
 input.addEventListener('input',paint);
 /* 보낸 뒤에는 app.js 가 칸을 코드로 비우고, 담당을 바꾸면 이름표가 바뀐다. */
 var sel=el('homeChatSelected');if(sel&&root.MutationObserver)new root.MutationObserver(paint).observe(sel,{childList:true,characterData:true,subtree:true});
 host.addEventListener('click',function(e){
  var b=e.target.closest&&e.target.closest('button');if(!b||!bridge||!bridge.canWrite())return;var t=input.value.trim();
  if(b.hasAttribute('data-qa-care')){bridge.today();return;}
  if(b.dataset.qa){var p=PRESETS.filter(function(x){return x.id===b.dataset.qa;})[0];fill([p.to],p.text);return;}
  if(b.dataset.qaMine){var m=mine()[+b.dataset.qaMine];if(m)fill(m.to,m.text.replace(/\|/g,' '));return;}
  if(b.dataset.qaTo)bridge.select([b.dataset.qaTo]);
  else if(b.hasAttribute('data-qa-clear')){input.value='';input.dispatchEvent(new root.Event('input',{bubbles:true}));}
  else if(b.hasAttribute('data-qa-save')){
   var list=mine(),kept=list.filter(function(m){return m.text!==t;}),off=kept.length<list.length;
   if(!off&&list.length>=MINE_MAX){bridge.say('저장한 말은 '+MINE_MAX+'개까지예요. 안 쓰는 말을 불러와 빼 주세요.');return;}
   if(!setMine(off?kept:[{text:t,to:bridge.selected()}].concat(list))){bridge.say('이 기기에 저장하지 못했어요.');return;}
   bridge.say(off?'저장한 말에서 뺐어요.':'저장했어요. 칸을 비우면 맨 앞에 보여요.');
  }
  paint();input.focus({preventScroll:true});
 });
}
if(root.document)start();
return Object.freeze({PRESETS:PRESETS,KEYWORDS:KEYWORDS,CALL_ONLY:CALL_ONLY,order:order,advise:advise,draftOf:draftOf,chipsHTML:chipsHTML,writingHTML:writingHTML,paint:paint,ask:ask,render:render});
});
