/* AI 보고: AI 6명이 오늘 한 일·하는 일·지훈님 확인이 필요한 것을 한 화면에 모은다.
   데이터는 app.js 의 state(members·tasks·messages)와 결재함·자료실 숫자만 읽는다(쓰기 없음). */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQAIReport=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var AIS=['gpt','pickle1','pickle2','claude','notion','gemini'];
var ST={online:'온라인',busy:'업무 중',approval:'결재 대기',meeting:'회의 중',idle:'대기',waiting:'합류 대기',away:'자리 비움',offline:'오프라인'};
var TONE={busy:'on',meeting:'on',approval:'warn',online:'on',idle:'calm',waiting:'calm',away:'off',offline:'off'};
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function kstDay(iso){var t=Date.parse(iso||'');if(!isFinite(t))return '';return new Date(t+9*3600e3).toISOString().slice(0,10);}
function hm(iso){var t=Date.parse(iso||'');if(!isFinite(t))return '';var d=new Date(t+9*3600e3);return String(d.getUTCHours()).padStart(2,'0')+':'+String(d.getUTCMinutes()).padStart(2,'0');}
/* 순수 함수: state → AI별 요약 */
function build(state,now){
 state=state||{};var today=kstDay(new Date(now||Date.now()).toISOString());
 var members=state.members||[],tasks=state.tasks||[],msgs=state.messages||[];
 return AIS.map(function(id){var m=members.filter(function(x){return x.id===id;})[0];if(!m)return null;
  var mine=tasks.filter(function(t){return t.assigneeId===id;});
  var said=msgs.filter(function(x){return x.authorId===id&&kstDay(x.at)===today;});
  var last=said.slice().sort(function(a,b){return String(b.at).localeCompare(String(a.at));})[0];
  var doneToday=mine.filter(function(t){return t.status==='done'&&kstDay(t.updatedAt)===today;});
  return {id:id,name:m.name||id,status:m.status||'offline',label:ST[m.status]||'오프라인',tone:TONE[m.status]||'off',task:String(m.task||'').trim(),updatedAt:m.updatedAt,
   doing:mine.filter(function(t){return t.status==='doing';}).map(function(t){return t.title;}),
   todo:mine.filter(function(t){return t.status==='todo';}).length,
   doneToday:doneToday.map(function(t){return t.title;}),
   messages:said.length,last:last?{at:last.at,text:String(last.text||'').replace(/\s+/g,' ').slice(0,90)}:null};
 }).filter(Boolean);
}
function num(id){var d=root.document,el=d&&d.getElementById(id);var n=el?parseInt(el.textContent,10):NaN;return isFinite(n)?n:0;}
function cardHTML(a){
 var list=function(arr,max){return arr.slice(0,max).map(function(t){return '<li>'+esc(t)+'</li>';}).join('')+(arr.length>max?'<li class="air-more">외 '+(arr.length-max)+'건</li>':'');};
 return '<article class="air-card"><header><b>'+esc(a.name)+'</b><span class="air-st t-'+a.tone+'">'+esc(a.label)+'</span></header>'+
  '<p class="air-now">'+(a.task?esc(a.task):'<span class="air-dim">지금 맡은 일 없음</span>')+'</p>'+
  (a.doneToday.length?'<div class="air-sec"><h4>오늘 끝낸 일 '+a.doneToday.length+'</h4><ul>'+list(a.doneToday,3)+'</ul></div>':'')+
  (a.doing.length?'<div class="air-sec"><h4>진행 중 '+a.doing.length+'</h4><ul>'+list(a.doing,3)+'</ul></div>':'')+
  '<footer><span>오늘 메시지 '+a.messages+'건</span><span>대기 업무 '+a.todo+'건</span></footer>'+
  (a.last?'<p class="air-last"><time>'+hm(a.last.at)+'</time> '+esc(a.last.text)+'</p>':'')+'</article>';
}
function render(state){
 var d=root.document,view=d&&d.getElementById('viewAireport');if(!view)return;
 var box=view.querySelector('#airBody');if(!box)return;
 var ais=build(state),appr=num('apprPending'),qa=num('apprQa'),unread=num('reportUnread');
 var active=ais.filter(function(a){return a.tone==='on'||a.tone==='warn';}).length,done=ais.reduce(function(s,a){return s+a.doneToday.length;},0);
 box.innerHTML='<section class="air-kpis">'+
  '<button type="button" class="air-kpi'+(appr?' is-warn':'')+'" data-air-open="approval"><b>'+appr+'</b><span>결재 대기'+(qa?' · 검수 '+qa:'')+'</span></button>'+
  '<button type="button" class="air-kpi" data-air-open="reports"><b>'+unread+'</b><span>안 읽은 결과물</span></button>'+
  '<div class="air-kpi"><b>'+active+'/'+ais.length+'</b><span>지금 일하는 AI</span></div>'+
  '<div class="air-kpi"><b>'+done+'</b><span>오늘 끝낸 일</span></div></section>'+
  '<section class="air-grid">'+ais.map(cardHTML).join('')+'</section>';
}
function start(){var d=root.document,view=d&&d.getElementById('viewAireport');if(!view||view.dataset.air)return;view.dataset.air='1';
 view.addEventListener('click',function(e){var b=e.target.closest('[data-air-open]');if(b&&root.HQWorkspace)root.HQWorkspace.open(b.dataset.airOpen,'personal');});}
if(root.document){if(root.document.readyState==='loading')root.document.addEventListener('DOMContentLoaded',start);else start();}
return Object.freeze({build:build,render:render,cardHTML:cardHTML});
});
