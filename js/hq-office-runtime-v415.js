/* Shared visual traffic and role behavior. No network, model calls or server-state mutation. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQOfficeRuntime=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
function lift(){return {holder:null,queue:new Map()};}
function reconcile(s,requests,now){
 var live=new Set();
 (requests||[]).forEach(r=>{if(!r||!r.id)return;live.add(r.id);var old=s.queue.get(r.id);s.queue.set(r.id,{id:r.id,at:old?old.at:now,priority:r.priority||0});});
 for(var id of s.queue.keys())if(!live.has(id))s.queue.delete(id);
 if(s.holder&&!live.has(s.holder))s.holder=null;
 if(!s.holder&&s.queue.size){
  var rows=Array.from(s.queue.values()).sort((a,b)=>(b.priority+Math.floor((now-b.at)/4000))-(a.priority+Math.floor((now-a.at)/4000))||a.at-b.at||a.id.localeCompare(b.id));
  s.holder=rows[0].id;
 }
 return s.holder;
}
function release(s,id){s.queue.delete(id);if(s.holder===id)s.holder=null;}
function status(s,id){return s.holder===id?'ride':s.queue.has(id)?'wait':'';}
function rolePose(id,assignment,event,side,phase,elapsed){
 if(phase==='handoff')return 'work/handoff';
 if(phase==='rest')return Math.floor(elapsed/3500)%2?'work/read':'rest/drink';
 if(assignment){
  var text=String(assignment.text||'');
  if(/결재|승인|검수|검토|평가|테스트|qa|review/i.test(text))return 'work/review';
  if(/인계|전달|handoff/i.test(text))return 'work/handoff';
  if(/발표|보고|회의|present/i.test(text))return 'work/present';
  if(/조사|분석|자료|검색|비교|모니터링/i.test(text))return 'work/read';
  return ({'gpt.plan':'work/read','gpt.ux':'work/type','pickle1.infra':'work/type','pickle2.life':'work/read','claude.fe':'work/type','claude.be':'work/type'})[id]||'work/type';
 }
 if(event&&side){if(event.kind==='handoff')return side==='sender'?'work/handoff':'work/review';if(event.kind==='report')return side==='sender'?'work/present':'work/read';if(event.kind==='approval')return side==='sender'?'work/handoff':'work/review';if(event.kind==='meeting')return side==='sender'?'work/present':'work/read';}
 return 'idle/front';
}
function workLabel(p){return ({'work/read':'자료 확인','work/type':'문서·개발 작업','work/review':'검토·검수','work/handoff':'인계 연출','work/present':'발표·보고 연출','rest/drink':'휴식 연출'})[p]||'대기';}
function frameDue(last,now,interval){return !Number.isFinite(last)||now-last>=interval||now<last;}
return{lift,reconcile,release,status,rolePose,workLabel,frameDue};
});