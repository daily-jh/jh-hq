'use strict';
const assert=require('node:assert/strict');
const {assessConnection,planDispatch,acknowledgementState}=require('../js/v6/dispatch-foundation.js');
const now=1796220000000;
const primary={"agent_id":"pickle1","kind":"account","enabled":true,"mode":"api","quota":"available","capabilities":["research"],"scopes":["personal"],"checked_at":"2026-12-02T13:59:59.000Z","probe":"passed","executor_verified":true,"budget_allowed":true};
const backup={"agent_id":"claude","kind":"account","enabled":true,"mode":"worker","quota":"available","capabilities":["research"],"scopes":["personal"],"checked_at":"2026-12-02T13:59:59.000Z","probe":"passed","executor_verified":true,"budget_allowed":true};
const task={"id":"17","status":"todo","assignee":"pickle1","fallbacks":["claude"],"scope":"personal","capabilities":["research"],"approval_required":false,"runs_verified":true};
const tests=[
["verified API eligible",()=>assessConnection(primary,now,task).dispatchable,true],
["manual not automatic",()=>assessConnection({...primary,mode:"manual"},now,task).dispatchable,false],
["scheduled not push",()=>assessConnection({...primary,mode:"scheduled"},now,task).reason,"scheduled_pull_only"],
["virtual not independent",()=>assessConnection({...primary,kind:"virtual"},now,task).reason,"parent_executor_required"],
["unknown quota",()=>assessConnection({...primary,quota:null},now,task).reason,"quota_unknown"],
["stale probe",()=>assessConnection({...primary,checked_at:new Date(now-16*60000).toISOString()},now,task).reason,"probe_stale_or_missing"],
["future probe",()=>assessConnection({...primary,checked_at:new Date(now+1).toISOString()},now,task).reason,"probe_stale_or_missing"],
["unverified budget",()=>assessConnection({...primary,budget_allowed:null},now,task).reason,"budget_unverified_or_blocked"],
["scope rejected",()=>assessConnection(primary,now,{...task,scope:"internal"}).reason,"scope_denied"],
["candidate never executes",()=>planDispatch(task,[primary],[],now).execute,false],
["primary ready",()=>planDispatch(task,[primary,backup],[],now).candidate,"pickle1"],
["fallback approval",()=>planDispatch(task,[{...primary,quota:"exhausted"},backup],[],now).state,"handoff_wait"],
["fallback accepted",()=>planDispatch({...task,delegation_approved:true},[{...primary,quota:"exhausted"},backup],[],now).candidate,"claude"],
["unknown run data blocks",()=>planDispatch({...task,runs_verified:false},[primary],[],now).state,"blocked"],
["cross-agent active run blocks",()=>planDispatch(task,[primary],[{task_id:"17",agent:"claude",status:"running"}],now).state,"reconcile"],
["blocked run reconciles",()=>planDispatch(task,[primary],[{task_id:"17",status:"blocked"}],now).state,"reconcile"],
["successful run not repeated",()=>planDispatch(task,[primary],[{task_id:"17",status:"succeeded"}],now).reason,"already_succeeded"],
["failed run review",()=>planDispatch(task,[primary],[{task_id:"17",status:"failed"}],now).reason,"retry_requires_review"],
["approval defaults closed",()=>planDispatch({...task,approval_required:undefined},[primary],[],now).state,"approval_wait"],
["mere assignment not acknowledgement",()=>acknowledgementState({agent_id:"claude"}),"queued"],
["unverified run not accepted",()=>acknowledgementState({run_id:"fake"}),"queued"],
["verified run recorded",()=>acknowledgementState({run_id:"run_1",run_verified:true}),"run_recorded"]
];
for(const [name,fn,expected] of tests){assert.equal(fn(),expected,name);console.log('PASS '+name)}
console.log(tests.length+'/'+tests.length+' passed');
