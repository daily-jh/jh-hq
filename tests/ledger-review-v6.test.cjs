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

// ── V6.45: 분류 칩은 데이터에만 있는 분류(문서·링크)도 포함한다 ───────────
const chipsOf=(()=>{
  const head=l.slice(l.indexOf('  var CATS ='),l.indexOf('\n',l.indexOf('  var CATS =')));
  const src=l.slice(l.indexOf('  function reportCategoryChips('),l.indexOf('  var S = {'));
  return new Function(head+'\n'+src+';return reportCategoryChips;')();
})();
test('분류 칩은 고정 목록에 없는 실제 분류를 뒤에 붙인다',()=>{
  const out=chipsOf({'일일':1,'진행':1,'검수':3,'문서·링크':2});
  assert.deepEqual(out.slice(0,8),['전체','일일','주간','진행','완료','장애','검수','개선 제안']);
  assert.deepEqual(out.slice(8),['문서·링크'],'데이터에만 있는 분류가 칩에 없다');
});
test('칩 순서는 데이터 입력 순서와 무관하고 중복이 없다',()=>{
  const a=chipsOf({'문서·링크':2,'회의':1,'일일':1}),b=chipsOf({'일일':1,'회의':1,'문서·링크':2});
  assert.deepEqual(a,b);assert.equal(new Set(a).size,a.length);assert.equal(a[0],'전체');
});
test('칩에는 분류가 없거나 비어 있는 키가 섞이지 않는다',()=>{
  assert.deepEqual(chipsOf({'':2,'전체':7,'검수':1}),['전체','일일','주간','진행','완료','장애','검수','개선 제안']);
});
test('보고 목록 필터는 이 칩 목록을 그대로 쓴다',()=>{
  assert.match(l,/var chips = reportCategoryChips\(cats\);/);
  assert.ok(!l.includes("var chips = ['전체'].concat(CATS);"),'고정 목록만 쓰는 예전 코드가 남아 있다');
});
