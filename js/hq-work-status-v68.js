(function(){
'use strict';
var d=document, panel, signature='';
function el(tag,cls,text){var n=d.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
function tick(){
var api=window.HQOfficeAssignments, scene=window.HQOfficeV6Scene, host=d.getElementById('hqSingleOffice');
if(!api||!scene||!host)return;
if(!panel||!panel.isConnected){panel=el('details','hq-work-status');panel.append(el('summary','','업무 현황'),el('div','hq-work-status-body'));host.append(panel);panel.addEventListener('keydown',function(e){if(e.key==='Escape'&&panel.open){panel.open=false;panel.firstElementChild.focus();}});signature='';}
var source=api.source(), jobs=api.jobs(), rows=scene.actors.filter(function(a){return api.account(a.id);}).map(function(a){var j=jobs[a.id]||[];return {id:a.id,name:a.name,doing:j.filter(function(x){return x.doing;}).length,waiting:j.filter(function(x){return !x.doing;}).length};});
var active=rows.filter(function(r){return r.doing||r.waiting;});var sig=JSON.stringify([source,active]);if(sig===signature)return;signature=sig;
var body=panel.lastElementChild, summary=panel.firstElementChild;
var doing=active.reduce(function(n,r){return n+r.doing;},0), waiting=active.reduce(function(n,r){return n+r.waiting;},0);
summary.replaceChildren(el('span','hq-island-dot'),el('span','hq-island-label',source==='unknown'?'연결 미확인':source==='demo'?'예시 업무':'업무 현황'));
if(source!=='unknown')summary.append(el('span','hq-island-count','진행 '+doing),el('span','hq-island-count','대기 '+waiting));
summary.append(el('span','hq-island-chevron','⌄'));panel.dataset.source=source;panel.dataset.active=String(doing>0);
body.replaceChildren();body.append(el('p','hq-work-status-note',source==='unknown'?'서버 데이터 미확인':source==='demo'?'예시 데이터 · 실제 실행 아님':'서버 기록 기준 · 실제 실행 여부는 별도 확인'));
if(source==='unknown')return;
if(!active.length){body.append(el('p','','확인된 진행·미회신 업무 없음'));return;}
active.forEach(function(r){var line=el('div','hq-work-status-row');line.append(el('b','',r.name));var states=el('span','');if(r.doing)states.append(el('span','hq-work-doing','진행 '+r.doing));if(r.waiting)states.append(el('span','hq-work-waiting','회신 대기 '+r.waiting));line.append(states);body.append(line);});
}
setInterval(tick,1500);tick();
})();