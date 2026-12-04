/* V6.17: inspect received audit events, never schedule or dispatch a command. */
(function(){
'use strict';
var d=document,host=d.getElementById('hqAuditTimeline');if(!host)return;
var search=host.querySelector('input'),filter=host.querySelector('select'),body=host.querySelector('.v617-events'),status=host.querySelector('.v617-status'),sig='';
function selectEvents(events,q,type){q=String(q||'').trim().toLowerCase();return events.filter(function(e){return (!type||e.type===type)&&(!q||String(e.text||'').toLowerCase().includes(q)||String(e.id||'').toLowerCase().includes(q));}).slice().sort(function(a,b){return Date.parse(b.at)-Date.parse(a.at);});}
function node(tag,text){var n=d.createElement(tag);n.textContent=text;return n;}
function paint(){if(d.hidden||!host.getClientRects().length||!window.HQAuditTimeline)return;
  var data=HQAuditTimeline.snapshot(),rows=selectEvents(data.events,search.value,filter.value),next=JSON.stringify([data.known,rows]);
 var label=data.known?'최근 수신 이벤트 '+data.events.length+'건 · 검색 결과 '+rows.length+'건 · '+new Date(data.at).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul'})+' KST'+(data.partial?' · '+data.partial:''):'서버 이벤트 미확인 · 데이터 수신을 기다려 주세요.';
 if(status.textContent!==label)status.textContent=label;if(next===sig)return;sig=next;
 var active=d.activeElement,activeId=active&&body.contains(active)?active.dataset.auditEvent:null,oldScroll=body.scrollTop;
 body.replaceChildren();
 if(!data.known||!rows.length){body.append(node('li',data.known?'조건에 맞는 수신 기록이 없습니다.':'확인되지 않은 기록은 표시하지 않습니다.'));if(activeId)search.focus({preventScroll:true});return;}
 rows.forEach(function(r){var li=node('li',''),time=node('time',new Date(r.at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}));time.dateTime=r.at;li.append(time,node('span',r.text));if(r.reportId&&window.HQLedger&&HQLedger.openLinkedReport){var b=node('button','관련 보고');b.type='button';b.dataset.auditEvent=r.id;b.addEventListener('click',function(){var latest=HQAuditTimeline.snapshot();if(latest.known&&latest.events.some(function(e){return e.id===r.id&&e.reportId===r.reportId;}))HQLedger.openLinkedReport(r.reportId);});li.append(b);}body.append(li);});body.scrollTop=oldScroll;if(activeId){var nextButton=Array.from(body.querySelectorAll('button[data-audit-event]')).find(function(b){return b.dataset.auditEvent===activeId;});if(nextButton)nextButton.focus({preventScroll:true});else search.focus({preventScroll:true});}
}
search.addEventListener('input',paint);filter.addEventListener('change',paint);host.addEventListener('toggle',paint);setInterval(paint,2000);paint();
})();