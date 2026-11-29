/* Pure planning preview: never dispatches work or makes a provider call. */
(function(root){
'use strict';
function gate(p,cap,now){
 if(!p||!Array.isArray(p.capabilities)||!p.capabilities.includes(cap))return 'capability_mismatch';
 if(!p.enabled||p.activation!=='verified')return 'candidate_not_enabled';
 if(!p.model_id||!p.actor_id||!p.runtime_id||!p.quota_pool_id)return 'binding_missing';
 if(p.cost_policy!=='verified_free')return 'cost_approval_required';
 if(p.authorized!==true||p.model_invocation_verified!==true||p.actor_verified!==true)return 'verification_missing';
 var hb=Date.parse(p.last_seen),qt=Date.parse(p.quota_observed_at);
 if(!Number.isFinite(now)||!Number.isFinite(hb)||hb>now||now-hb>420000)return 'heartbeat_stale';
 if(!Number.isFinite(qt)||qt>now||now-qt>600000)return 'quota_unknown';
 if(!Number.isFinite(p.remaining_tokens)||p.remaining_tokens<=0)return 'quota_unavailable';
 if(p.busy!==false)return 'worker_busy_or_unknown';
 return 'eligible';
}
function preview(positions,cap,now){
 return (positions||[]).filter(p=>Array.isArray(p.capabilities)&&p.capabilities.includes(cap))
 .map(p=>({id:p.id,model:p.model_family,reason:gate(p,cap,now)}));
}
var api={gate,preview};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.HQWorkforceV3=api;
})(typeof window!=='undefined'?window:globalThis);
