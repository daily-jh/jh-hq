'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const l=fs.readFileSync(path.join(__dirname,'../js/ledger.js'),'utf8'),a=fs.readFileSync(path.join(__dirname,'../js/app.js'),'utf8');
const from=new Function('nowIso',l.slice(l.indexOf('  function fromServer('),l.indexOf('  function upsertServer('))+';return fromServer;')(()=> 'now');
test('server IDs and body lines are normalized',()=>{const r=from({id:12,task_id:3,body:['line1','line2']});assert.equal(r.id,'srv:12');assert.equal(r.rawId,'12');assert.equal(r.taskId,'3');assert.deepEqual(r.body,['line1','line2']);});
test('audit routes by raw ID and task board provides links',()=>{assert.ok(a.includes('HQLedger.openLinkedReport(b.dataset.auditReport)'));assert.ok(a.includes('HQLedger.showTaskReports(task.id)'));assert.ok(a.includes('HQLedger.draftForTask(task)'));});
test('QA failure uses PATCH and operational guards do not mirror local writes',()=>{assert.ok(l.includes("p.mode==='qa_fail'?'PATCH':'POST'"));assert.ok(l.includes("result:'failed',note:reason"));assert.ok(l.includes("ledgerScope()&&S.api.state!=='ok'"));assert.ok(l.includes("item.source!=='server'||S.api.state!=='ok'"));});
