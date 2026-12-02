/* 출처·갱신시각: 화면마다 "어디서 온 값인지, 언제 받은 값인지"를 한 줄로 보여 준다.
   48시간이 넘었거나 시각을 모르면 '오래된 값' 배지를 붙인다. 읽기만 하고 아무것도 저장하지 않는다. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQFresh=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var STALE_MS=48*3600e3;
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function ms(t){if(typeof t==='number')return t>0?t:NaN;var n=Date.parse(t||'');return isFinite(n)?n:NaN;}
function isStale(t,now){var n=ms(t);return !isFinite(n)||(now||Date.now())-n>STALE_MS;}
/* KST 표기: 오늘이면 HH:MM, 아니면 MM/DD HH:MM */
function when(t,now){var n=ms(t);if(!isFinite(n))return '';var k=new Date(n+9*3600e3),today=new Date((now||Date.now())+9*3600e3).toISOString().slice(0,10);
 var hm=String(k.getUTCHours()).padStart(2,'0')+':'+String(k.getUTCMinutes()).padStart(2,'0');
 return k.toISOString().slice(0,10)===today?hm:(k.getUTCMonth()+1)+'/'+k.getUTCDate()+' '+hm;}
/* source: 출처 이름, t: 갱신시각(ISO 또는 ms), extra: 덧붙일 말 */
function html(source,t,now,extra){var w=when(t,now),old=isStale(t,now);
 return '<span class="hq-fresh__src">출처 · '+esc(source)+'</span><span class="hq-fresh__at">'+(w?esc(w)+' 갱신':'갱신 시각 모름')+'</span>'+
  (extra?'<span class="hq-fresh__x">'+esc(extra)+'</span>':'')+(old?'<span class="hq-fresh__old" title="48시간 넘게 새 값을 받지 못했어요">오래된 값</span>':'');}
/* 사무실 서버(/api/state) 화면: 내 할 일·작업실·AI 보고 */
function stateSource(st){
 if(!st||st.mode==='local')return {source:'이 브라우저 기록 (서버 미연결)',t:0};
 if(st.mode==='office_api')return {source:'사무실 서버',t:st.lastFullAt||0,extra:st.snapshotFresh?'':'연결 끊김 · 마지막으로 받은 값'};
 return {source:st.label||st.mode,t:0};
}
/* 자료실 출력물(/api/reports) */
function reportsSource(api){
 api=api||{};
 if(api.state==='ok')return {source:'사무실 서버 자료실',t:api.at};
 var why={unauthorized:'키 인증 실패(401)',forbidden:'권한 없음(403)',missing:'서버 경로 없음(404)',error:'서버 연결 실패',local:'서버 미연결'}[api.state]||'서버 확인 전';
 return {source:'파일 카탈로그·이 브라우저 기록',t:0,extra:why};
}
function line(view,cls){var d=root.document,v=d&&d.getElementById(view);if(!v)return null;var p=v.querySelector('.hq-fresh');
 if(!p){var head=v.querySelector('.stage__head');if(!head)return null;p=d.createElement('p');p.className='hq-fresh'+(cls?' '+cls:'');p.setAttribute('role','status');head.after(p);}return p;}
function put(p,s,now){if(!p)return;p.innerHTML=html(s.source,s.t,now,s.extra);p.classList.toggle('is-old',isStale(s.t,now));}
function paint(){var now=Date.now(),st=root.HQDB&&root.HQDB.getStatus?root.HQDB.getStatus():null,ss=stateSource(st);
 ['viewDaily','viewWork','viewAireport'].forEach(function(id){put(line(id),ss,now);});
 if(root.HQLedger&&root.HQLedger.apiState)put(line('viewReports'),reportsSource(root.HQLedger.apiState()),now);}
if(root.document&&root.setInterval)root.setInterval(function(){try{paint();}catch(e){}},60000);
return Object.freeze({STALE_MS:STALE_MS,isStale:isStale,when:when,html:html,stateSource:stateSource,reportsSource:reportsSource,paint:paint});
});
