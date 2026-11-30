/* V3.2 model evidence adapter. Catalogue verification is NOT current execution. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQModelEvidence=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
// Deliberately explicit. Other artwork names are not provider model IDs.
var mapping={'gemini:gemini-3.1-flash-lite':'gemini-lite'};
var terminal=new Set(['execution.finished','execution.failed','execution.cancelled']);
var active=new Set(['execution.started','execution.heartbeat']);
function character(provider,model){return mapping[String(provider||'').toLowerCase()+':'+String(model||'')]||null;}
function catalog(rows){var out=Object.create(null);(Array.isArray(rows)?rows:[]).forEach(function(r){
 if(!r)return;var c=character(r.provider,r.model_label);if(!c)return;
 out[c]={status:r.status==='verified'?'verified':r.status==='unavailable'?'unavailable':'unverified',model:r.model_label,verifiedAt:r.verified_at||''};
});return out;}
function normalize(e){
 if(!e||!e.event_id||!Number.isSafeInteger(e.seq)||e.seq<1||(!active.has(e.type)&&!terminal.has(e.type)))return null;
 var p=e.payload||{},c=character(p.provider,p.model_id);
 if(!c||p.source!=='worker' || p.verified!==true || !p.task_id||!p.run_id||p.run_id!==e.aggregate_id||e.actor!=='gemini'||!Number.isFinite(Date.parse(e.occurred_at)))return null;
 return {id:String(e.event_id),seq:e.seq,at:e.occurred_at,runId:p.run_id,taskId:String(p.task_id),character:c,actor:e.actor,modelId:p.model_id,terminal:terminal.has(e.type)};
}
function merge(previous,rows,now){
 var runs=new Map();(Array.isArray(previous)?previous:[]).forEach(function(r){runs.set(r.runId,r);});
 (Array.isArray(rows)?rows:[]).map(normalize).filter(Boolean).sort(function(a,b){return a.seq-b.seq;}).forEach(function(r){
  if(Date.parse(r.at)>now)return;
  var old=runs.get(r.runId);
  if(old&&(old.terminal||old.seq>=r.seq||old.character!==r.character||old.taskId!==r.taskId||old.actor!==r.actor))return;
  runs.set(r.runId,r);
 });
 return Array.from(runs.values()).sort(function(a,b){return b.seq-a.seq;}).slice(0,500);
}
function current(characterId,records,now){
 var r=(Array.isArray(records)?records:[]).find(function(e){return e.character===characterId&&!e.terminal&&Date.parse(e.at)<=now&&now-Date.parse(e.at)<=90000;});
 return r||null;
}
return Object.freeze({character:character,catalog:catalog,normalize:normalize,merge:merge,current:current});
});
