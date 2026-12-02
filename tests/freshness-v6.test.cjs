const {test}=require('node:test');const assert=require('node:assert/strict');
const F=require('../js/v6/freshness.js');
const now=Date.parse('2026-12-02T05:00:00Z');
test('stale after 48h or when time is unknown',()=>{
  assert.equal(F.isStale('2026-12-01T05:00:00Z',now),false);
  assert.equal(F.isStale('2026-11-30T04:59:00Z',now),true);
  assert.equal(F.isStale(0,now),true);
  assert.equal(F.isStale('',now),true);
});
test('KST time: today shows HH:MM, older shows M/D HH:MM',()=>{
  assert.equal(F.when('2026-12-02T04:10:00Z',now),'13:10');
  assert.equal(F.when('2026-11-29T01:00:00Z',now),'11/29 10:00');
});
test('html shows source, time and old badge, escaped',()=>{
  const h=F.html('<x>','2026-11-28T00:00:00Z',now);
  assert.match(h,/&lt;x&gt;/);assert.match(h,/오래된 값/);
  assert.doesNotMatch(F.html('노션 TASK','2026-12-02T04:00:00Z',now),/오래된 값/);
});
test('sources: server vs local vs reports fallback',()=>{
  assert.equal(F.stateSource({mode:'local'}).source,'이 브라우저 기록 (서버 미연결)');
  const s=F.stateSource({mode:'office_api',lastFullAt:now,snapshotFresh:false});assert.equal(s.t,now);assert.match(s.extra,/연결 끊김/);
  assert.equal(F.reportsSource({state:'ok',at:'2026-12-02T04:00:00Z'}).source,'사무실 서버 자료실');
  assert.match(F.reportsSource({state:'unauthorized'}).extra,/401/);
});
test('header label uses Notion board totals',()=>{
  const B=require('../js/v6/board-tab.js'),S=require('../js/v6/status-board.js');
  const t=S.totals([{total:5,done:2,doing:1,waiting:1,overdue:0},{total:3,done:0,doing:2,waiting:0,overdue:1}]);
  assert.equal(B.label(t),'진행 3 · 남은 일 6');
});
