const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=(p)=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const html=read('index.html'),ledger=read('js/ledger.js'),css=read('css/v6-reports-first.css'),
  app=read('js/app.js'),dock=read('js/hq-work-status-v68.js'),shell=read('js/hq-shell-v56.js');

/* V6.60: 독·전체 메뉴의 「미열람 보고 N」 → 자료실 + 안 읽음 필터, 그리고 390px 묶음 바 높이 압축.
   순수 함수는 잘라서 실제 값으로, 화면 배선은 소스 계약으로 확인한다. */
const targetOf=(()=>{
  const src=ledger.slice(ledger.indexOf('  function unreadOnlyTarget('),ledger.indexOf('  function setUnreadOnly('));
  assert.ok(src.includes('function unreadOnlyTarget'),'unreadOnlyTarget 을 찾지 못했습니다');
  return new Function(src+';return unreadOnlyTarget;')();
})();

test('안 읽음 필터는 안 읽은 보고가 있을 때만 켠다',()=>{
  assert.equal(targetOf(true,3),true);
  assert.equal(targetOf(undefined,1),true,'인자 없이 부르면 켜는 쪽이 기본이다');
  assert.equal(targetOf(true,0),false,'0건이면 켜지 않는다 — 죽은 필터를 남기지 않는다');
  assert.equal(targetOf(true,'0'),false);
  assert.equal(targetOf(true,'미확인'),false);
  assert.equal(targetOf(false,9),false,'끄라는 요청은 건수와 무관하게 끈다');
});

test('HQLedger 가 자료실을 열며 켜는 길과 상태만 바꾸는 길을 모두 내준다',()=>{
  assert.match(ledger,/function openReportsUnread\(\) \{/);
  assert.match(ledger,/if \(D\.opts && D\.opts\.onNavigate\) D\.opts\.onNavigate\('reports'\);/,'화면 이동을 거치지 않으면 독·메뉴에서 자료실이 열리지 않는다');
  assert.match(ledger,/setUnreadOnly: setUnreadOnly,/);
  assert.match(ledger,/openReportsUnread: openReportsUnread,/);
  assert.match(ledger,/function setUnreadOnly\(on, quiet\)/);
  assert.match(ledger,/if \(!quiet && D\.repList\) renderReports\(\);/,'조용한 설정은 그리는 일을 부르는 쪽에 맡긴다');
});

test('일반 자료실 열기는 늘 전체 목록에서 시작한다(안 읽음 필터 꺼짐)',()=>{
  assert.match(app,/if\(name==='reports'&&window\.HQLedger&&HQLedger\.setUnreadOnly\)HQLedger\.setUnreadOnly\(false,true\);/,'일반 열기에서 안 읽음 필터를 풀지 않는다');
  const open=app.slice(app.indexOf("if(name==='reports'&&window.HQLedger&&HQLedger.setUnreadOnly)"));
  assert.match(open.slice(0,220),/HQLedger\.render\(\);/,'안 읽음 필터를 푼 뒤 같은 열기에서 다시 그려야 한다');
});

test('독의 「미열람 보고」는 자료실을 열고 안 읽음만 켜며, 결재 항목은 그대로 이동한다',()=>{
  assert.match(dock,/item\[0\]==='reports'&&ledger&&ledger\.openReportsUnread/);
  assert.match(dock,/ledger\.openReportsUnread\(\);return;/);
  assert.match(dock,/var target=d\.querySelector\('\.modebar__btn\[data-view="'\+item\[0\]\+'"\]'\);if\(target\)target\.click\(\);/,'결재는 기존처럼 결재함으로 이동해야 한다');
  assert.match(dock,/aria-label','미열람 보고 '\+item\[2\]\+' · 자료실에서 안 읽은 보고만 보기'/);
});

test('전체 메뉴의 자료실 타일도 안 읽은 보고만 걸어 열고, 안 읽은 수를 말로 알린다',()=>{
  assert.match(shell,/if\(b\.dataset\.tool==='reports'&&root\.HQLedger&&root\.HQLedger\.openReportsUnread\)\{root\.HQLedger\.openReportsUnread\(\);sync\(\);return;\}/);
  assert.match(shell,/unread>0\?'안 읽은 출력물 '\+unread\+' · 누르면 안 읽은 것만':'출력물·노션·시스템 파일'/, '메뉴 타일이 누르면 안 읽은 것만 보인다고 알리지 않는다');
});

test('묶음 바는 좁은 화면용 짧은 문구를 함께 만들고 넓은 화면 문구는 그대로 둔다',()=>{
  assert.match(ledger,/<span class="v615-batch__scope">현재 검색 결과 '\+list\.length\+'건 · <\/span>미열람 '\+n\+'건/,'앞머리와 미열람 건수를 나누지 않았다');
  assert.match(ledger,/<span class="v615-batch__note-full">이 브라우저의 읽음 표시만 변경합니다\.<\/span><span class="v615-batch__note-short">이 브라우저에만 적용<\/span>/);
  assert.match(ledger,/<button type="button" class="btn btn--sm" data-read-visible'\+\(n\?'':' disabled'\)\+'>현재 결과 모두 확인<\/button>/,'묶음 읽기 버튼 이름은 그대로다');
});

test('390px 묶음 바는 한 줄로 접히고 터치 높이 44px 은 줄이지 않는다',()=>{
  const m=css.slice(css.indexOf('@media (max-width:430px)'));
  assert.ok(m.length>0,'430px 이하 규칙이 없습니다');
  assert.match(m,/#viewReports \.v615-batch\{gap:4px;padding:6px 8px;/,'여백을 줄이지 않았다');
  assert.match(m,/#viewReports \.v615-batch__note-full\{display:none\}/,'긴 안내가 좁은 화면에 남아 있다');
  assert.match(m,/#viewReports \.v615-batch__note-short\{display:inline\}/);
  assert.match(m,/#viewReports \.v615-batch__scope\{[^}]*clip-path:inset\(50%\)/,'중복되는 앞머리를 화면에서 감추지 않았다');
  assert.doesNotMatch(m,/min-height:\s*(?:\d|1\d|2\d|3\d)px/,'버튼 터치 높이를 44px 아래로 줄이면 안 된다');
  assert.doesNotMatch(m,/min-height:\s*4[0-3]px/);
});

test('새 CSS는 결재함을 건드리지 않고 토큰만 쓴다',()=>{
  assert.doesNotMatch(css,/#viewApproval/,'결재함 화면을 건드리면 안 됩니다');
  assert.doesNotMatch(css,/(?:color|background|border-color)\s*:\s*#/,'토큰 대신 hex 색을 직접 썼습니다');
  assert.match(css,/@media \(max-width:430px\)\{/);
});

test('바꾼 파일의 캐시 키를 올렸다',()=>{
  assert.match(html,/css\/v6-reports-first\.css\?v=660/);
  /* V6.62 가 같은 파일(ledger.js·app.js)의 키를 다시 올렸다 — 키 자체는 v6 계열이면 된다. */
  assert.match(html,/js\/ledger\.js\?v=66\d-[a-z-]+/);
  assert.match(html,/js\/app\.js\?v=6\d\d-[a-z-]+/);
  assert.match(html,/js\/hq-shell-v56\.js\?v=660-menu-unread/);
  assert.match(html,/js\/hq-work-status-v68\.js\?v=660-dock-unread/);
});
