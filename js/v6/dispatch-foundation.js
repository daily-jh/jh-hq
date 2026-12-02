/* JH-HQ dispatch foundation: pure planning only. Trusted server inputs required. No network, keys, storage or execution. */
'use strict';
function assessConnection(profile, nowMs, requirements) {
  const p=profile||{}, r=requirements||{}, mode=p.mode||"manual";
  const base={agent_id:p.agent_id||null,mode,automatic:false,dispatchable:false};
  const deny=(reason)=>({...base,reason});
  if(!p.agent_id)return deny("unknown_agent");
  if(p.kind==="virtual")return deny("parent_executor_required");
  if(p.enabled!==true)return deny("disabled_or_unknown");
  if(p.quota==="exhausted")return deny("quota_exhausted");
  if(p.quota!=="available")return deny("quota_unknown");
  if(!["api","worker","scheduled","manual"].includes(mode))return deny("unknown_mode");
  if(!Array.isArray(p.capabilities)||!Array.isArray(r.capabilities)||!r.capabilities.length||!r.capabilities.every(c=>p.capabilities.includes(c)))return deny("capability_unverified");
  if(!["personal","internal","public"].includes(r.scope)||!Array.isArray(p.scopes)||!p.scopes.includes(r.scope))return deny("scope_denied");
  if(r.scope==="internal"&&p.internal_approved!==true)return deny("internal_approval_required");
  if(mode==="manual")return {...base,reason:"manual_ack_required"};
  const stamp=Date.parse(p.checked_at||"");
  if(!Number.isFinite(nowMs)||!Number.isFinite(stamp)||stamp>nowMs||nowMs-stamp>15*60*1000)return deny("probe_stale_or_missing");
  if(p.probe!=="passed"||p.executor_verified!==true)return deny("executor_unverified");
  if(p.budget_allowed!==true)return deny("budget_unverified_or_blocked");
  if(mode==="scheduled")return {...base,reason:"scheduled_pull_only"};
  return {...base,automatic:true,dispatchable:true,reason:"verified_executor"};
}

function planDispatch(task, profiles, runs, nowMs) {
  const t=task||{}, id=t.id==null?"":String(t.id);
  const out=(state,reason,extra={})=>({task_id:id||null,state,reason,execute:false,...extra});
  if(!id||!["todo","doing"].includes(t.status)||!t.assignee)return out("blocked","invalid_or_closed_task");
  if(t.approval_required!==false && t.approval_verified!==true)return out("approval_wait","approval_not_verified");
  if(!Array.isArray(runs)||t.runs_verified!==true)return out("blocked","run_history_unverified");
  const history=runs.filter(x=>x&&String(x.task_id)===id);
  if(history.some(x=>["running","blocked","unknown"].includes(x.status)))return out("reconcile","unresolved_run");
  if(history.some(x=>x.status==="succeeded"))return out("blocked","already_succeeded");
  if(history.some(x=>["failed","canceled"].includes(x.status))&&t.retry_approved!==true)return out("reconcile","retry_requires_review");
  const ids=[t.assignee,...(Array.isArray(t.fallbacks)?t.fallbacks:[])].filter((v,i,a)=>typeof v==="string"&&a.indexOf(v)===i);
  const checks=ids.map(agent_id=>assessConnection((profiles||[]).find(p=>p.agent_id===agent_id),nowMs,t));
  const primary=checks[0];
  const candidate=checks.find(c=>c.dispatchable);
  if(candidate){
    if(candidate.agent_id!==t.assignee&&t.delegation_approved!==true)return out("handoff_wait","delegation_requires_acceptance",{candidate:candidate.agent_id,checks});
    return out("ready","claim_required",{candidate:candidate.agent_id,delegated_from:candidate.agent_id===t.assignee?null:t.assignee,checks});
  }
  if(primary&&["manual_ack_required","scheduled_pull_only"].includes(primary.reason))return out("ack_wait",primary.reason,{candidate:primary.agent_id,checks});
  return out("blocked","no_verified_executor",{checks});
}

function acknowledgementState(delivery) {
  const d=delivery||{};
  if(d.run_id&&d.run_verified===true)return "run_recorded";
  if(d.accepted===true&&d.ack_verified===true)return "accepted";
  if(d.ack_verified===true&&d.accepted===false)return "declined";
  if(d.ack_verified===true)return "acknowledged";
  if(d.delivery_verified===true)return "delivered";
  return "queued";
}
const HQDispatchFoundation={assessConnection,planDispatch,acknowledgementState};
if(typeof module==='object'&&module.exports)module.exports=HQDispatchFoundation;
else if(typeof globalThis!=='undefined')globalThis.HQDispatchFoundation=HQDispatchFoundation;
