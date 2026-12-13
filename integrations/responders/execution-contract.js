'use strict';
// Pure policy helpers. No network, writes, credentials, scheduler, or authorization grants.
// Callers must supply trusted observations; never use model-produced claims as evidence.
function classifyAvailability(input={}, now=Date.now()){
  const at=Date.parse(input.observed_at);
  if(!Number.isFinite(now)||!Number.isFinite(at)||at>now||now-at>600000||typeof input.source!=="string"||!input.source.trim())return "unknown";
  const status=input.http_status;
  if(status===401)return "auth_required";
  if(status===403)return "forbidden";
  if(status===404)return input.endpoint_unsupported===true?"unsupported":"unknown";
  if(input.provider_quota_exhausted===true&&input.provider_evidence===true&&(status===429||status==null))return "quota_exhausted";
  if(status===429)return "rate_limited";
  if(input.transport_failed===true||Number.isInteger(status)&&status>=500&&status<=599)return "disconnected";
  if(input.capability_verified===true&&input.probe_ok===true&&Number.isInteger(status)&&status>=200&&status<300)return "ready";
  return "unknown";
}

function executionState(record={}){
  if(record.cancelled===true)return "cancelled";
  if(record.blocked===true)return "blocked";
  if(record.source_readback===true&&record.conditions_met===true&&typeof record.evidence_ref==="string"&&record.evidence_ref.trim())return "verified";
  if(record.result_stored===true)return "evidence_ready";
  if(record.start_evidence===true)return "executing";
  if(record.ack_evidence===true)return "acknowledged";
  if(record.route_readback===true)return "routed";
  return "requested";
}

function reportState(record={}){
  if(record.report_readback===true&&typeof record.report_id==="string"&&record.report_id.trim())return "verified";
  if(record.report_ambiguous===true)return "unknown";
  if(record.report_failed===true)return "failed";
  return "pending";
}

function decideAction(input={}){
  if(input.mode==="read_only"||input.read_only===true)return "read_only";
  if(input.mode!=="direct"&&input.mode!=="resume")return "blocked";
  if(input.latest_cancelled===true||input.superseded===true)return "cancelled";
  if(input.approved!==true||input.capability_verified!==true||input.source_access!==true||input.conflict!==false)return "blocked";
  if(input.restricted_action!==false||input.external_data_allowed!==true)return "blocked";
  if(input.write_ambiguous===true)return "readback_required";
  if(input.already_verified===true)return "no_change";
  return "eligible";
}

function independentFallback(primary={},candidate={},now=Date.now()){
  if(typeof primary.provider!=="string"||!primary.provider.trim()||typeof primary.scope_id!=="string"||!primary.scope_id.trim()||typeof candidate.provider!=="string"||!candidate.provider.trim()||typeof candidate.scope_id!=="string"||!candidate.scope_id.trim())return false;
  if(primary.provider===candidate.provider&&primary.scope_id===candidate.scope_id)return false;
  if(primary.provider===candidate.provider&&candidate.independent_scope_verified!==true)return false;
  return candidate.approved===true&&candidate.data_class==="public"&&candidate.cost_verified===true&&candidate.cost_upper_bound===0&&classifyAvailability(candidate,now)==="ready";
}

function retryDecision(input={}){
  if(input.write_ambiguous===true)return "readback_required";
  if(input.idempotent!==true||input.approved!==true||!Number.isInteger(input.attempt)||input.attempt<0||input.attempt>=2)return "stop";
  if(input.availability==="rate_limited"&&Number.isFinite(input.retry_after_ms)&&input.retry_after_ms>=0&&input.retry_after_ms<=300000)return "retry_after";
  if(input.availability==="disconnected")return "bounded_backoff";
  return "stop";
}

function submissionState(input={}){
  if(input.platform_receipt_verified===true)return "submitted";
  if(input.platform_blocked===true)return "blocked";
  return "submission_unverified";
}

function netTime(input={}){
  const keys=["baseline_minutes","execution_minutes","review_minutes","rework_minutes"];
  if(input.paired_evidence!==true||keys.some(k=>typeof input[k]!=="number"||!Number.isFinite(input[k])||input[k]<0))return null;
  return input.baseline_minutes-input.execution_minutes-input.review_minutes-input.rework_minutes;
}

module.exports = { classifyAvailability, executionState, reportState, decideAction, independentFallback, retryDecision, submissionState, netTime };
