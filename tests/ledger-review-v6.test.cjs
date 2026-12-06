const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const l=fs.readFileSync(path.join(__dirname,'../js/ledger.js'),'utf8'),h=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const f=new Function(l.slice(l.indexOf('  function approvalPhase('),l.indexOf('  function renderApprovals('))+';return {approvalPhase,approvalVisible,reportVisible}')();
test('approval grouping puts failed and rejected records in attention and does not promote unknown',()=>{
 for(const s of ['supplement','qa_failed','rejected'])assert.equal(f.approvalPhase({status:s}),'attention');
 assert.equal(f.approvalPhase({status:'qa_pending'}),'qa');assert.equal(f.approvalPhase({status:'approval_pending'}),'decision');assert.equal(f.approvalPhase({status:'archived'}),'closed');assert.equal(f.approvalPhase({status:'unexpected'}),'unknown');
});
test('source and phase filters are exact and do not mix local with server',()=>{
 const rows=[{source:'server',status:'approval_pending'},{source:'local',status:'approval_pending'},{source:'server',status:'qa_pending'}];
 assert.deepEqual(f.approvalVisible(rows,'server','decision'),[rows[0]]);
});
test('version filter never treats inferred v1 as recorded',()=>{
 assert.equal(f.reportVisible({source:'server',version:'v1',versionRecorded:false},'server','recorded'),false);
 assert.equal(f.reportVisible({source:'server',version:'v1',versionRecorded:false},'server','missing'),true);
 assert.equal(f.reportVisible({source:'workspace',version:'v2'},'server','recorded'),false);
});
test('unknown approval counts and recovery disclaimer',()=>{
 assert.match(l,/setTxt\('apprPending', uncertain\?'미확인'/);
 assert.match(l,/보고 목록 응답 형식 미확인/);
 assert.match(h,/실제 폐기·복구 원장은 아직 연결되지 않았습니다/);
});
