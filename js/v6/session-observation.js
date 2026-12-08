/* V6.28 read-only session observation. No task claims, writes or model calls.
 * Poll only when the office is visible; unsupported endpoints back off.
 * V6.46: a 403/404 means the server does not expose this endpoint, so polling stops for good
 * until the connection is reconfigured (one retry per connection generation). No repeated 403 noise.
 * Freshness and connection generation are checked again at every render. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQSessionObservation=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var ids=['pickle1','pickle2','gpt','claude','gemini','notion'],fields=['working','permission_wait','idle','unknown','ended'],ttl=90000;
var state=null,generation=null,epoch=0,pending=false,next=0,requestTimeout=0,unsupported=false;
function exact(o,keys){return !!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join('|')===keys.slice().sort().join('|');}
function model(data,now){
 if(!data||data.status!=='observed'||data.execution_authority!==false||!Number.isSafeInteger(data.observed_at)||!Number.isFinite(now)||data.observed_at<0||now-data.observed_at*1000>ttl||data.observed_at*1000>now||!Array.isArray(data.accounts)||data.accounts.length>ids.length)return null;
 var out={};
 for(var r of data.accounts){
  if(!exact(r,['account'].concat(fields))||!ids.includes(r.account)||Object.prototype.hasOwnProperty.call(out,r.account)||fields.some(function(k){return !Number.isSafeInteger(r[k])||r[k]<0||r[k]>10000;}))return null;
  out[r.account]=Object.assign({},r);
 }
 return {observedAt:data.observed_at*1000,accounts:out};
}
function describe(r){
 if(!r)return {kind:'unknown',label:'세션 미확인'};
 if(r.permission_wait)return {kind:'permission_wait',label:'도구 승인 대기 '+r.permission_wait+'건'};
 if(r.working)return {kind:'working',label:'세션 작업 '+r.working+'건'};
 if(r.unknown)return {kind:'unknown',label:'세션 상태 미확인'};
 if(r.idle)return {kind:'idle',label:'세션 대기 '+r.idle+'건'};
 return {kind:'unknown',label:'활성 세션 미관측'};
}
function scope(){var db=root.HQDB;return db&&db.getMode&&db.getMode()==='office_api'&&db.getConnectionGeneration?db.getConnectionGeneration():null;}
function reset(){var g=scope();if(g!==generation){generation=g;epoch++;state=null;pending=false;next=0;requestTimeout=0;unsupported=false;}return g;}
function missingEndpoint(err){return !!err&&(err.status===403||err.status===404);}
function current(now){reset();now=now==null?Date.now():now;if(generation===null||!state||now<state.observedAt||now-state.observedAt>ttl)return null;return state;}
function account(id,now){var m=current(now);return describe(m&&m.accounts[id]);}
function read(now){var m=current(now);return m?{status:'observed',observedAt:m.observedAt,accounts:Object.values(m.accounts).map(function(r){return Object.assign({},r);})}:{status:'unknown',accounts:[]};}
function poll(visible){
 var g=reset(),db=root.HQDB,now=Date.now();
 if(!visible||g===null||unsupported||!db||!db.officeRequest)return;
 if(pending&&now>=requestTimeout){epoch++;pending=false;state=null;next=now+60000;}
 if(pending||now<next)return;
 pending=true;requestTimeout=now+15000;next=now+15000;var e=++epoch;
 Promise.resolve().then(function(){return db.officeRequest('GET','/api/v6/session-observations');}).then(function(data){
  if(e!==epoch||scope()!==g)return;
  state=model(data,Date.now());if(!state)next=Date.now()+60000;
 }).catch(function(err){if(e!==epoch||scope()!==g)return;state=null;if(missingEndpoint(err)){unsupported=true;return;}next=Date.now()+60000;}).finally(function(){if(e===epoch&&scope()===g)pending=false;});
}
return Object.freeze({model:model,describe:describe,account:account,read:read,poll:poll,unsupported:function(){reset();return unsupported;}});
});
