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

// ── V6.60: 독·전체 메뉴의 「미열람 보고 N」 → 자료실 + 안 읽음 필터, 390px 묶음 바 압축 ──
/* `.github/workflows/` 는 이번 패치에서 건드리지 않으므로, CI 가 이미 돌리는 이 파일에
   V6.60 의 핵심 계약을 함께 둔다(전체 계약은 tests/v660-unread-jump.test.cjs). */
const v660 = {
  app: fs.readFileSync(path.join(__dirname, '../js/app.js'), 'utf8'),
  dock: fs.readFileSync(path.join(__dirname, '../js/hq-work-status-v68.js'), 'utf8'),
  shell: fs.readFileSync(path.join(__dirname, '../js/hq-shell-v56.js'), 'utf8'),
  css: fs.readFileSync(path.join(__dirname, '../css/v6-reports-first.css'), 'utf8')
};
test('V6.60 미열람 보고는 자료실을 열며 안 읽음 필터를 켜고, 일반 열기는 끈 채로 시작한다', () => {
  assert.match(l, /openReportsUnread: openReportsUnread,/);
  assert.match(v660.dock, /item\[0\]==='reports'&&ledger&&ledger\.openReportsUnread/);
  assert.match(v660.shell, /b\.dataset\.tool==='reports'&&root\.HQLedger&&root\.HQLedger\.openReportsUnread/);
  assert.match(v660.app, /if\(name==='reports'&&window\.HQLedger&&HQLedger\.setUnreadOnly\)HQLedger\.setUnreadOnly\(false,true\);/);
});
test('V6.60 390px 묶음 바는 짧은 문구로 한 줄에 접고 터치 높이는 44px 그대로다', () => {
  assert.match(l, /class="v615-batch__note-short">이 브라우저에만 적용/);
  const m = v660.css.slice(v660.css.indexOf('@media (max-width:430px)'));
  assert.match(m, /#viewReports \.v615-batch__note-full\{display:none\}/);
  assert.match(m, /#viewReports \.v615-batch__scope\{[^}]*clip-path:inset\(50%\)/);
  assert.doesNotMatch(m, /min-height:\s*4[0-3]px/);
});
test('V6.60 바꾼 파일의 캐시 키를 올렸다', () => {
  for (const key of ['css/v6-reports-first.css?v=660',
    'js/hq-shell-v56.js?v=660-menu-unread', 'js/hq-work-status-v68.js?v=660-dock-unread']) {
    assert.ok(h.includes(key), '캐시 키가 올라가지 않았다: ' + key);
  }
  /* V6.62 가 ledger.js·app.js 를 다시 고쳐 키를 올렸다 — v6 계열 키면 된다. */
  assert.match(h, /js\/ledger\.js\?v=66\d-[a-z-]+/);
  assert.match(h, /js\/app\.js\?v=6\d\d-[a-z-]+/);
});
