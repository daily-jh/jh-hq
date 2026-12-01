const test=require('node:test');
const assert=require('node:assert/strict');
const {auditMotionEvent:project}=require('../js/hq-single-office-v5.js');
const now=Date.parse('2026-12-01T07:10:00Z');
const record=(overrides={})=>Object.assign({event_id:'evt_1796109000000_1',seq:1,actor:'gpt',type:'artifact.created',aggregate_id:'art_12',occurred_at:new Date(now-30000).toISOString()},overrides);
test('verified server artifact record goes to archive, not asserted delivery',()=>{
 const e=project([record()],true,now);assert.equal(e.label,'자료 등록');assert.equal(e.target,'wp_mid_west');
});
test('owner decisions and reports are distinct events',()=>{
 for(const [type,label] of [['report.approved','결재 승인'],['report.reject','결재 반려'],['report.supplement','보완 요청'],['report.created','보고 등록']]){
 const e=project([record({type,actor:'jihun',aggregate_id:'rpt_4'})],true,now);assert.equal(e.label,label);assert.equal(e.target,'wp_ceo_door');
 }
});
test('reject invalid, stale, future, unverified and non-owner decision records',()=>{
 for(const overrides of [{event_id:'msg_local'},{seq:0},{actor:'unknown'},{type:'report.approved',aggregate_id:'rpt_4'},{aggregate_id:'rpt_4'},{occurred_at:new Date(now-600001).toISOString()},{occurred_at:new Date(now+1).toISOString()},{type:'task.sync'}])assert.equal(project([record(overrides)],true,now),null);
 assert.equal(project([record()],false,now),null);
});
test('latest verified record wins',()=>{
 assert.equal(project([record(),record({event_id:'evt_1796109000000_2',seq:2})],true,now).seq,2);
});
