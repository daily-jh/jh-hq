'use strict';
/* V6.23 — 라운지·보고함 빠른 검색/필터, 키/오류 복구(B1~B3), 390px 오피스 맞춤 배선 검증. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const lounge = require('../js/hq-lounge-search-v623.js');
const keyrec = require('../js/hq-key-recovery-v623.js');
const html = read('index.html');
const grid = read('js/hq-single-office-v5.js');
const officeCss = read('css/hq-single-office-v5.css');
const searchCss = read('css/hq-v623-search.css');
const ledger = read('js/ledger.js');
const db = read('js/db.js');
const manifest = JSON.parse(read('config/v6-bundles.json'));
const workspaceBundle = read('css/hq-workspace-core-v6.css');
const officeBundle = read('js/hq-office-core-v6.js');

test('검색은 공백을 무시하고 여러 단어를 모두 포함해야 일치한다', () => {
  assert.equal(lounge.matches('후쿠오카 항공권 갈아타기 감시', ''), true);
  assert.equal(lounge.matches('후쿠오카 항공권 갈아타기 감시', '  '), true);
  assert.equal(lounge.matches('후쿠오카 항공권 갈아타기', '항공권'), true);
  assert.equal(lounge.matches('후쿠오카 항공권 갈아타기', '후쿠오카  감시'), false);
  assert.equal(lounge.matches('주간 전략 보고서', '전략 보고서'), true);
  assert.equal(lounge.matches('피클2 QA 완료', 'QA'), true, '영문 대소문자 무시');
  assert.equal(lounge.matches('피클2 qa 완료', 'QA'), true);
});

test('라운지 검색 UI는 한국어 IME 조합과 접근성 속성을 지킨다', () => {
  const js = read('js/hq-lounge-search-v623.js');
  assert.match(js, /compositionstart/);
  assert.match(js, /compositionend/);
  assert.match(js, /if \(composing \|\| \(e && e\.isComposing\)\) return;/);
  assert.match(js, /setAttribute\('role', 'search'\)/);
  assert.match(js, /aria-live="polite"/);
  assert.match(js, /aria-pressed/);
  assert.match(js, /aria-controls="chatScroll"/);
  assert.match(js, /일치하는 메시지가 없습니다/);
  assert.match(js, /검색 ' \+ shown \+ '건 \/ 전체 '/, '일치 수를 표시한다');
});

test('라운지 단축키: Ctrl/⌘+K 포커스, Esc 검색어 지우기', () => {
  const js = read('js/hq-lounge-search-v623.js');
  assert.match(js, /\(e\.ctrlKey \|\| e\.metaKey\) && !e\.altKey && !e\.shiftKey && String\(e\.key\)\.toLowerCase\(\) === 'k'/);
  assert.match(js, /input\.focus\(\);\n\s+input\.select\(\);/);
  assert.match(js, /if \(input\.value\) \{ clearSearch\(true\); return; \}/);
  assert.match(js, /if \(dlg && dlg\.open && root\.HQWorkspace\) root\.HQWorkspace\.close\(\);/);
  assert.match(js, /가장 최근 메시지로 이동/);
});

test('보고함은 작성자 필터·일치 수·최신 글·IME를 갖춘다', () => {
  assert.match(html, /id="reportSenders"[^>]*aria-label="보고 작성자 필터"/);
  assert.match(html, /id="reportMatch"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(html, /id="reportLatest"[^>]*aria-label="검색과 필터를 지우고 가장 최근 보고를 연다"/);
  assert.match(ledger, /S\.author === '__owner'/);
  assert.match(ledger, /'검색 ' \+ list\.length \+ '건 \/ 전체 ' \+ S\.reports\.length \+ '건'/);
  assert.match(ledger, /compositionstart/);
  assert.match(ledger, /openLatestReport/);
  assert.match(ledger, /data-clear-report-filter/);
});

test('보고함 단축키는 보고함이 보일 때만 Ctrl/⌘+K를 가져간다', () => {
  assert.match(ledger, /var view = document\.getElementById\('viewReports'\);/);
  assert.match(ledger, /if \(!view \|\| !view\.getClientRects \|\| !view\.getClientRects\(\)\.length\) return;/);
  assert.match(ledger, /D\.repSearch\.focus\(\);/);
});

test('B1 빈 키는 서버 호출 전에 이유를 남기고 조용히 실패하지 않는다', () => {
  assert.match(db, /if \(!this\.cfg\.key\) \{/);
  assert.match(db, /missing_api_key/);
  assert.match(db, /x-api-key가 비어 있습니다/);
  assert.match(db, /AWS 서버 Base URL이 비어 있습니다/);
});

test('B3 401·403·5xx를 한국어로 구분한다', () => {
  const s401 = keyrec.issue({ mode: 'office_api', state: 'error', action: 'rekey', httpStatus: 401, detail: 'x-api-key가 맞지 않습니다(401) — 설정에서 키를 다시 입력하세요.' });
  const s403 = keyrec.issue({ mode: 'office_api', state: 'error', action: 'rekey', httpStatus: 403, detail: '권한 없음' });
  const s500 = keyrec.issue({ mode: 'office_api', state: 'error', action: 'retry', httpStatus: 502, detail: '서버 오류(HTTP 502)' });
  assert.equal(s401.kind, 'rekey');
  assert.match(s401.title, /401/);
  assert.equal(s403.kind, 'rekey');
  assert.match(s403.title, /403/);
  assert.equal(s500.kind, 'retry');
  assert.match(s500.title, /502/);
  assert.deepEqual(s401.actions, ['rekey', 'retry']);
  assert.deepEqual(s500.actions, ['retry']);
  assert.equal(keyrec.issue({ mode: 'office_api', state: 'live', action: '', httpStatus: 0 }), null);
  assert.equal(keyrec.issue({ mode: 'local', state: 'local' }), null);
  assert.match(db, /401/);
  assert.match(db, /403/);
  assert.match(db, /e\.status >= 500/);
});

test('B2 키 재입력·재시도 경로가 설정창과 안내 버튼에 연결된다', () => {
  const app = read('js/app.js');
  assert.match(app, /openKeyEditor: function \(\) \{ openDbDialog\(\{ focusKey: true \}\); \}/);
  assert.match(app, /keyEl\.value = '';/);
  const kr = read('js/hq-key-recovery-v623.js');
  assert.match(kr, /data-conn-act/);
  assert.match(kr, /HQConnect\.openKeyEditor\(\)/);
  assert.match(kr, /HQDB\.refreshOffice\(\)/);
});

test('연결 안내는 독 아래에 붙고 지도 영역을 그만큼 내려 겹치지 않는다', () => {
  assert.match(officeCss, /\.hq-conn-notice\{[\s\S]*?position:fixed/);
  assert.match(read('js/hq-key-recovery-v623.js'), /viewport\.style\.top = \(top \+ Math\.round\(el\.getBoundingClientRect\(\)\.height\)\) \+ 'px';|viewport\.style\.top = \(height \|\| 0\) \+ 'px';/);
  /* 화면을 열어도 PC 탭은 남아 있어야 다른 화면으로 바로 옮겨 갈 수 있다. */
  assert.doesNotMatch(officeCss, /html\.hq-workspace-open #hqSingleOffice \.v54-dock-links\{/);
  /* V6.46: 폰에서는 하단 탭바를 숨기지 않고, 투명 채팅 버튼을 뺀다(셸 규칙보다 특수도를 높인 선택자). */
  assert.match(officeCss, /@media\(max-width:760px\)\{[\s\S]{0,160}?html\.hq-shell56\.hq-workspace-open #hqSingleOffice #v5Chat\{display:none/);
});

test('390px: 세로 폰은 지도가 화면 높이를 채우고, 전체 보기는 남는다', () => {
  assert.match(grid, /function defaultMode\(\)\{return narrow\(\)&&root\.matchMedia&&root\.matchMedia\('\(orientation:portrait\)'\)\.matches\?'fill':'fit';\}/);
  assert.match(grid, /function bottomReserve\(\)/);
  assert.match(grid, /usable=Math\.max\(120,h-reserve\)/);
  assert.match(grid, /mode==='fill'\?Math\.max\(w,usable\*4\/3\):Math\.min\(w,usable\*4\/3\)/);
  assert.ok(officeBundle.includes('function bottomReserve()'), '빌드된 오피스 번들에도 반영');
  assert.match(officeCss, /@media\(max-width:600px\)\{[\s\S]*?#v5MapViewport\{max-width:100vw\}/);
  assert.match(officeCss, /#hqSingleOffice \.v54-camera\{bottom:calc\(84px \+ env\(safe-area-inset-bottom\)\)\}/);
});

test('검색 CSS는 번들에 포함되고 390px에서 입력 확대를 막는다', () => {
  const group = manifest.find(g => g.output === 'css/hq-workspace-core-v6.css');
  assert.ok(group.sources.includes('css/hq-v623-search.css'));
  assert.ok(workspaceBundle.includes('.lq-search'), '빌드된 워크스페이스 번들에 포함');
  assert.match(searchCss, /@media \(max-width:600px\)\{[\s\S]*?font-size:16px/);
  assert.match(html, /hq-lounge-search-v623\.js\?v=6\.23\.1/);
  assert.match(html, /hq-key-recovery-v623\.js\?v=6\.23\.1/);
});

test('P2-1 #dbStatus는 상태가 뜨면 스크롤과 무관하게 설정창 안에서 바로 보인다', () => {
  const app = read('js/app.js');
  const styles = read('css/styles.css');
  const status = require('../js/hq-dbstatus-v6232.js');

  /* 본문(스크롤 영역)·창 밖 판정: QA 실측값 그대로 */
  assert.equal(status.fullyVisible({ top: 670, bottom: 702 }, { top: 86, bottom: 716 }), true);
  assert.equal(status.fullyVisible({ top: 790, bottom: 822 }, { top: 86, bottom: 716 }), false, '1280px 실패 상태 문구는 본문 밖이었다');
  assert.equal(status.fullyVisible({ top: 912, bottom: 958 }, { top: 96, bottom: 766 }), false, '390px 실패 상태 문구는 본문 밖이었다');
  assert.equal(status.fullyVisible(null, { top: 0, bottom: 0 }), false);
  assert.equal(status.outsideWindow({ top: 790, bottom: 822 }, 800), true);
  assert.equal(status.outsideWindow({ top: 300, bottom: 340 }, 800), false);
  assert.equal(status.outsideWindow({ top: 10, bottom: 50 }, 0), false);

  const fake = (rect, box) => {
    const calls = [];
    const el = {
      hidden: false,
      getBoundingClientRect: () => rect,
      scrollIntoView: (opt) => { calls.push(opt || 'plain'); },
      parentElement: { getBoundingClientRect: () => box }
    };
    return { el, calls };
  };

  /* 이미 보이면(하단 고정으로 붙어 있으면) 스크롤을 건드리지 않는다 — 입력 중 화면이 튀지 않게 */
  const inside = fake({ top: 600, bottom: 640 }, { top: 86, bottom: 716 });
  assert.equal(status.reveal(inside.el, { innerHeight: 800 }), false);
  assert.deepEqual(inside.calls, []);

  /* 밖으로 밀려 있으면 nearest·smooth로 끌어온다 */
  const below = fake({ top: 790, bottom: 822 }, { top: 86, bottom: 716 });
  assert.equal(status.reveal(below.el, { innerHeight: 800 }), true);
  assert.deepEqual(below.calls, [{ block: 'nearest', inline: 'nearest', behavior: 'smooth' }]);

  /* 숨김 상태에서는 아무 것도 하지 않는다 */
  const gone = fake({ top: 790, bottom: 822 }, { top: 86, bottom: 716 });
  gone.el.hidden = true;
  assert.equal(status.reveal(gone.el, { innerHeight: 800 }), false);
  assert.deepEqual(gone.calls, []);
  assert.equal(status.reveal(null, { innerHeight: 800 }), false);

  /* 배선: 마크업(role=status·aria-live) → 하단 고정 CSS → dbStatusLine 호출 */
  assert.match(html, /<p class="dlg__status" id="dbStatus" role="status" aria-live="polite" hidden><\/p>/);
  assert.match(styles, /\.dlg__body>#dbStatus\.dlg__status\{[\s\S]*?position:sticky;bottom:0/);
  assert.match(styles, /html:not\(\[data-theme="dark"\]\) \.dlg__body>#dbStatus\.dlg__status\.err\{color:#9c2929/, '밝은 테마에서도 오류 잉크가 읽힌다');
  assert.match(app, /V6\.23\.2 P2-1[\s\S]{0,120}?HQDBStatus\.reveal\(el\.dbStatus\);/);
  assert.match(html, /js\/hq-dbstatus-v6232\.js\?v=6\.23\.2/);
  /* V6.61: 메모 화면 CSS 를 고쳐 styles.css 캐시 키를 661-memo 로 올렸다(예전 키 6.23.2 도 받아 둔다). */
  assert.match(html, /css\/styles\.css\?v=(?:661-memo|6\.23\.2)/, '스타일 캐시 갱신');
  assert.match(html, /js\/app\.js\?v=[^"]*6\d\d-[a-z-]+/, '앱 스크립트 캐시 갱신');
});
