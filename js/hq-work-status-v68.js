(function(){
'use strict';
var d=document, panel, signature='';
function el(tag,cls,text){var n=d.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
function rootSession(){var obs=window.HQSessionObservation,host=d.getElementById('hqSingleOffice');if(!obs)return {status:'unknown',accounts:[]};obs.poll(!d.hidden&&!!host&&host.getClientRects().length>0&&!d.documentElement.classList.contains('hq-shell-page'));return obs.read();}
function tick(){
var api=window.HQOfficeAssignments, scene=window.HQOfficeV6Scene, host=d.getElementById('hqSingleOffice');
if(!api||!scene||!host)return;
if(!panel||!panel.isConnected){panel=el('details','hq-work-status');panel.append(el('summary','','업무 현황'),el('div','hq-work-status-body'));host.append(panel);panel.addEventListener('keydown',function(e){if(e.key==='Escape'&&panel.open){panel.open=false;panel.firstElementChild.focus();}});signature='';}
var session=rootSession(),source=api.source(), jobs=api.jobs(), rows=scene.actors.filter(function(a){return api.account(a.id);}).map(function(a){var j=jobs[a.id]||[];return {id:a.id,name:a.name,doing:j.filter(function(x){return x.doing;}).length,waiting:j.filter(function(x){return !x.doing;}).length};});
var ledger=window.HQLedger, approval=d.getElementById('approvalJumpN'), report=d.getElementById('reportUnread');
var ledgerState=ledger&&ledger.apiState(), verified=source==='server'&&ledgerState&&ledgerState.state==='ok';
var pending=verified&&approval&&/^\d+$/.test(approval.textContent.trim())?approval.textContent.trim():'미확인';
var unread=verified&&report&&/^\d+$/.test(report.textContent.trim())?report.textContent.trim():'미확인';
var active=rows.filter(function(r){return r.doing||r.waiting;});var sig=JSON.stringify([source,active,pending,unread,session.status,session.accounts]);if(sig===signature)return;signature=sig;
var body=panel.lastElementChild, summary=panel.firstElementChild;
var doing=active.reduce(function(n,r){return n+r.doing;},0), waiting=active.reduce(function(n,r){return n+r.waiting;},0);
summary.replaceChildren(el('span','hq-island-dot'),el('span','hq-island-label',source==='unknown'?'연결 미확인':source==='demo'?'예시 업무':'업무 보드'));
if(source!=='unknown')summary.append(el('span','hq-island-count','진행 표시 '+doing),el('span','hq-island-count','대기 '+waiting));
summary.append(el('span','hq-island-chevron','⌄'));panel.dataset.source=source;panel.dataset.active='false';
body.replaceChildren();body.append(el('p','hq-work-status-note',source==='unknown'?'서버 데이터 미확인':source==='demo'?'예시 데이터 · 실제 실행 아님':'업무 보드 상태 · 실제 V6 실행권과 실행 여부 미확인'));
var links=el('div','hq-island-inbox');
[['approval','결재·검수',pending],['reports','미열람 보고',unread]].forEach(function(item){
var b=el('button','hq-island-link');b.type='button';b.append(el('span','',item[1]),el('b','',item[2]));
if(item[0]==='reports')b.setAttribute('aria-label','미열람 보고 '+item[2]+' · 결과함에서 안 읽은 보고만 보기');
b.addEventListener('click',function(){panel.open=false;
 /* V6.60: 「미열람 보고 N」은 자료실을 열고 그대로 안 읽음 필터를 켠다(다른 항목은 기존 동작 그대로 그 화면으로 이동). */
 if(item[0]==='reports'&&ledger&&ledger.openReportsUnread){ledger.openReportsUnread();return;}
 var target=d.querySelector('.modebar__btn[data-view="'+item[0]+'"]');if(target)target.click();});links.append(b);
});var ops=el('button','hq-island-link hq-island-ops');ops.type='button';ops.append(el('b','','실행 관제 열기'),el('span','','연결·실행기록·확인 필요 업무'));ops.disabled=!(window.HQWorkspace&&window.HQAIReport&&window.HQAIReport.openExecution);ops.addEventListener('click',function(){if(ops.disabled)return;panel.open=false;window.HQWorkspace.open('aireport','personal');window.HQAIReport.openExecution();});body.append(links,ops,el('p','hq-work-status-note','보고 읽음은 이 브라우저 기준 · 결재·보고함의 원본 기록을 확인하세요.'));
var section=el('section','hq-session-observation');section.append(el('b','','실제 세션 관측'),el('p','hq-work-status-note',session.status==='observed'?'도구 승인·작업 상태 관측 · 업무 완료나 결재 증거 아님':'연결 미확인 · 실제 작업 상태로 집계하지 않음'));if(session.status==='observed'){session.accounts.forEach(function(r){var line=el('div','hq-work-status-row');var actor=scene.actors.find(function(a){return a.id===r.account;});line.append(el('b','',actor?actor.name:r.account),el('span','',window.HQSessionObservation.describe(r).label));section.append(line);});}body.append(section);
if(source==='unknown')return;
if(!active.length){body.append(el('p','','조회된 보드에 진행·대기 표시 없음'));return;}
active.forEach(function(r){var line=el('div','hq-work-status-row');line.append(el('b','',r.name));var states=el('span','');if(r.doing)states.append(el('span','hq-work-doing','진행 표시 '+r.doing));if(r.waiting)states.append(el('span','hq-work-waiting','회신 대기 '+r.waiting));line.append(states);body.append(line);});
}
setInterval(tick,1500);tick();
})();