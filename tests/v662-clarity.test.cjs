/* V6.62 — 읽을 때 헷갈리던 두 곳의 계약.
 *  (1) 자료실: 본문이 목록 아래로 쌓이는 폭에서 보고를 누르면 본문으로 옮겨 가고 「목록으로」가 보인다.
 *  (2) AI 작업 보드: 검색·담당·역할이 걸리면 결과 수와 「조건 지우기」가 보드 첫 줄에 나온다.
 * 화면 동작은 tests/test_ledger_full_index_browser.py 가 실제 브라우저로 확인한다.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const html = read('index.html');
const ledger = read('js/ledger.js');
const app = read('js/app.js');
const clarity = read('css/v6-662-clarity.css');

test('V6.62 자료실 본문은 좁은 화면에서 초점을 받을 수 있다', () => {
  assert.match(html, /<aside class="ldg-side ldg-side--detail" id="reportDetail" tabindex="-1" aria-label="보고 본문"><\/aside>/,
    '본문으로 초점을 옮기려면 tabindex=-1 이 필요하다');
});

test('V6.62 보고를 고르면 목록 아래 본문으로 옮겨 간다', () => {
  const open = ledger.slice(ledger.indexOf('function openReport(id)'), ledger.indexOf('function openFile(path)'));
  assert.match(open, /renderReports\(\);\s*revealReportDetail\(\);/, 'openReport 가 본문으로 옮겨 가지 않는다');
  assert.match(ledger, /function reportDetailStacked\(\)[\s\S]{0,400}?d\.top >= l\.bottom - 4/,
    '본문이 목록 아래로 쌓였는지 화면 배치로 판단해야 한다(폭 상수로 고정하지 않는다)');
  assert.match(ledger, /function revealReportDetail\(\)[\s\S]{0,400}?scrollIntoView\(\{ block: 'start'[\s\S]{0,220}?focus\(\{ preventScroll: true \}\)/,
    '본문으로 스크롤한 뒤 초점을 옮겨야 한다');
  assert.match(ledger, /prefersReducedMotion/, '움직임 줄이기 설정을 존중해야 한다');
});

test('V6.62 「목록으로」는 고른 보고로 되돌리고 초점을 그 카드에 둔다', () => {
  assert.match(ledger, /'<button type="button" class="repd__back" data-report-back aria-label="자료실 목록으로 돌아가기">‹ 목록으로<\/button>'/);
  assert.match(ledger, /function backToReportList\(\)[\s\S]{0,600}?scrollIntoView\(\{ block: 'center'[\s\S]{0,300}?btn\.focus/);
  assert.match(ledger, /if\(e\.target\.closest\('\[data-report-back\]'\)\)\{backToReportList\(\);return;\}/, '클릭 배선이 없다');
});

test('V6.62 「최신 글」은 좁은 화면에서 본문으로 간 길을 되돌리지 않는다', () => {
  assert.match(ledger, /if \(reportDetailStacked\(\)\) return;/, '최신 글 뒤 카드로 되돌아가 본문이 다시 화면 밖으로 간다');
});

test('V6.62 「목록으로」는 좁은 화면에서만 보이고 색은 토큰을 쓴다', () => {
  assert.match(clarity, /\.repd__back\{display:none\}/, '넓은 화면에서 숨기지 않았다');
  assert.match(clarity, /@media \(max-width:1250px\)\{[\s\S]{0,400}?\.repd__back\{display:inline-flex/, '좁은 화면에서 보이지 않는다');
  assert.match(clarity, /#reportDetail\{scroll-margin-top:8px\}/, '본문 첫 줄이 화면 머리에 붙는다');
  assert.doesNotMatch(clarity, /(?:^|[^-])(?:color|background|border-color)\s*:\s*#[0-9a-fA-F]{3,6}/, '토큰 대신 hex 색을 직접 썼습니다');
});

test('V6.62 검색·필터가 걸리면 보드 첫 줄에 결과 수와 조건이 나온다', () => {
  assert.match(app, /function boardFilterLabels\(\)/);
  assert.match(app, /selectedOptions\[0\][\s\S]{0,120}labels\.push\('역할 '/, '역할 칸은 id 대신 화면에 보이는 이름을 써야 한다');
  assert.match(app, /var filters=boardFilterLabels\(\),filtering=filters\.length>0,shown=0;/);
  assert.match(app, /shown\+=tasks\.length;/);
  assert.match(app, /'<b>조건에 맞는 업무 ' \+ shown \+ '건<\/b><span>· 전체 ' \+ scopeTotal \+ '건<\/span>'/);
  assert.match(app, /<button type="button" class="btn btn--sm" data-board-clear>조건 지우기<\/button>/);
  const markup = app.slice(app.indexOf('function boardMarkup()'), app.indexOf('function resetBoardFilters()'));
  assert.match(markup, /var note = filtering \?/, '조건이 없을 때도 안내 줄이 붙는다');
  assert.match(markup, /return note \+ lanes/, '안내 줄이 보드 앞에 붙지 않았다');
});

test('V6.62 조건 때문에 빈 줄은 “비어 있음”이 아니라 이유를 말한다', () => {
  const markup = app.slice(app.indexOf('function boardMarkup()'), app.indexOf('function resetBoardFilters()'));
  assert.match(markup, /\(filtering \? '조건에 맞는 업무 없음' : '비어 있음'\)/);
});

test('V6.62 「조건 지우기」는 필터 줄의 「초기화」와 같은 일을 한다', () => {
  assert.match(app, /function resetBoardFilters\(\)\{[\s\S]{0,400}?questQuery='';questAssignee='';questRole='';[\s\S]{0,400}?renderBoard\(\);[\s\S]{0,120}?q\.focus\(\)/);
  assert.match(app, /\$\('#hqQuestReset'\)\.addEventListener\('click',function\(\)\{resetBoardFilters\(\);\}\);/);
  assert.match(app, /\[el\.board,el\.boardWide\][\s\S]{0,260}?data-board-clear/, '보드의 「조건 지우기」가 배선되지 않았다');
});

test('V6.62 보드 안내 줄은 보드 그리드 전체 폭을 쓰고 작은 화면에서 넘치지 않는다', () => {
  assert.match(clarity, /\.board__filter-note\{grid-column:1\/-1;/, '세 칸 보드에서 첫 칸만 차지한다');
  assert.match(clarity, /@media \(max-width:600px\)\{[\s\S]{0,200}?\.board__filter-note\{/);
  assert.match(clarity, /\.board__filter-note \.btn\{margin-left:auto;white-space:nowrap\}/);
});

test('V6.62 바꾼 파일의 캐시 키를 올리고 새 CSS 를 싣는다', () => {
  assert.match(html, /<link rel="stylesheet" href="css\/v6-662-clarity\.css\?v=662">/);
  assert.match(html, /js\/ledger\.js\?v=662-report-detail/);
  assert.match(html, /js\/app\.js\?v=662-board-filter-v6232/);
  assert.ok(html.indexOf('css/v6-662-clarity.css') > html.indexOf('css/v6-reports-first.css'), '자료실 규칙 뒤에 실어야 이긴다');
});
