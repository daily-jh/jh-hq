// DESIGN.md token table must match the CSS that actually wins (hq-look-v7, loaded last).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

function tokens(css, selector) {
  const out = {};
  const re = new RegExp(selector.replace(/[[\]().=]/g, '\\$&') + '\\s*\\{([^}]*)\\}', 'g');
  let m;
  while ((m = re.exec(css))) for (const d of m[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+)/g)) out[d[1]] = d[2].trim();
  return out;
}

test('DESIGN.md token table matches live CSS values', () => {
  const css = read('css/hq-design-v63.css') + read('css/hq-common-v618.css') + read('css/hq-look-v7.css').replace(/html\.hq-shell56\.hq-v5-active/g, 'html.hq-shell56');
  const light = tokens(css, 'html.hq-shell56');
  const dark = tokens(css, 'html.hq-shell56[data-theme=dark]');
  const rows = [...read('DESIGN.md').matchAll(/^\| `(--[a-z0-9-]+)` \| `([^`]+)` \| `([^`]+)` \|/gm)];
  assert.ok(rows.length >= 12, 'token table present');
  for (const [, name, l, d] of rows) {
    assert.strictEqual(light[name], l, name + ' light');
    assert.strictEqual(dark[name], d, name + ' dark');
  }
});

test('design-v63 loads after the office core bundle so its tokens win', () => {
  const html = read('index.html');
  assert.ok(html.indexOf('css/hq-design-v63.css') > html.indexOf('css/hq-office-core-v6.css'));
});

/* V6.61: 폰(390px) 메모 화면이 가로로 잘리지 않게 하는 최소 계약 — CI(static-ui 밖 full-integration)에서도 지킨다. */
test('V6.61 메모 작성 칸·목록은 칸 폭 밑으로 줄어들 수 있다', () => {
  const css = read('css/styles.css');
  assert.match(css, /\.memo\{grid-template-columns:minmax\(0,1fr\);grid-template-rows:auto minmax\(220px,1fr\)\}/, '좁은 화면 메모는 1fr 이 아니라 minmax(0,1fr) 이어야 한다');
  assert.match(css, /\.memo__form\{[^}]*min-width:0[;}]/);
  assert.match(css, /\.memo__list\{[^}]*min-width:0[;}]/);
  assert.match(css, /\.memo__row \.sender\{flex:1 1 100%;min-width:0\}/);
  assert.match(css, /\.memo__row>\.btn\{flex:none;white-space:nowrap\}/);
});

test('V6.61 메모 삭제 ✕ 는 손가락 기기에서도 보인다', () => {
  const css = read('css/styles.css');
  assert.match(css, /@media \(hover:none\)\{\.mcard2__del\{opacity:\.72\}\}/);
  assert.match(css, /\.mcard2__del\{[^}]*width:24px;height:24px/);
});

/* V6.62: 자료실 본문 이동·작업 보드 빈 안내의 최소 계약 — CI(static-ui)에서도 지킨다. */
test('V6.62 좁은 화면 자료실은 고른 보고의 본문으로 옮겨 가고 「목록으로」가 보인다', () => {
  const ledger = read('js/ledger.js');
  const css = read('css/v6-662-clarity.css');
  assert.match(read('index.html'), /id="reportDetail" tabindex="-1"/);
  assert.match(ledger, /revealReportDetail\(\);/);
  assert.match(ledger, /data-report-back/);
  assert.match(css, /\.repd__back\{display:none\}/, '넓은 화면에서는 숨긴다');
  assert.match(css, /@media \(max-width:1250px\)\{[\s\S]{0,200}\.repd__back\{display:inline-flex/, '좁은 화면에서는 보인다');
});

test('V6.62 검색으로 빈 작업 보드는 이유와 「조건 지우기」를 보여 준다', () => {
  const app = read('js/app.js');
  assert.match(app, /data-board-clear>조건 지우기/);
  assert.match(app, /조건에 맞는 업무 없음/);
  assert.match(read('css/v6-662-clarity.css'), /\.board__filter-note\{grid-column:1\/-1/);
});

/* V6.63: 일상 보고 띠 숫자와 카드 버튼 키보드 초점의 최소 계약 — CI(static-ui)에서도 지킨다. */
test('V6.63 앞으로 7일 띠는 기한 지난 일을 숫자에 섞지 않고 따로 안내한다', () => {
  const sb = read('js/v6/status-board.js');
  assert.match(sb, /t\.date>=today&&t\.date<=end/, '7일 띠는 오늘~7일 뒤만 센다');
  assert.match(sb, /data-scope="late"/, '기한 지난 일로 가는 버튼');
  assert.match(read('css/v6-status-board.css'), /\.sb-week-late\{[^}]*min-height:3[4-9]px/);
});

test('V6.63 카드에 키보드 초점이 오면 단계 버튼이 보인다', () => {
  const css = read('css/v6-663-focus.css');
  assert.match(css, /\.tcard:focus-within \.tcard__actions\{opacity:1\}/);
  assert.match(read('index.html'), /css\/v6-663-focus\.css\?v=663/);
});

/* V6.64: 초점 테두리·24px 단계 버튼·320px 연결 정보 폼의 최소 계약 — CI(static-ui)에서도 지킨다. */
test('V6.64 카드 초점 테두리는 셸 선택자를 이기고, 단계 버튼은 24px 이상이다', () => {
  const css = read('css/v6-664-fit.css');
  assert.match(css, /html\.hq-shell56 #hqWorkspaceBody \.tcard:focus-within,[\s\S]{0,120}border-color:rgba\(141,171,209,\.34\)/,
    '셸의 (1,2,1) 규칙을 이기는 (1,3,1) 선택자여야 초점 테두리가 바뀐다');
  assert.match(css, /@media \(min-width:761px\)\{[\s\S]*\.tcard__actions button\{[^}]*width:24px;height:24px/,
    '넓은 화면 단계 버튼은 WCAG 2.5.8 최소 24px');
  assert.match(read('index.html'), /css\/v6-664-fit\.css\?v=664/);
});

test('V6.64 연결 정보 폼은 320px 에서도 칸 폭 안에 들어온다', () => {
  const css = read('css/v6-664-fit.css');
  assert.match(css, /#sbCfg\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css, /#sbCfg>input,#sbCfg>\.sb-btn\{[^}]*min-width:0[^}]*width:100%/);
  assert.match(read('board.html'), /css\/v6-664-fit\.css\?v=664/);
});

/* V6.65: 카드 hover 테두리·상태 칩 겹침·좁은 화면 공유 채팅 멘션 칩의 최소 계약 — CI(static-ui)에서도 지킨다. */
test('V6.65 카드 hover 테두리는 셸 선택자를 이기고, 상태 칩은 단계 버튼 줄 자리를 비운다', () => {
  const css = read('css/v6-665-fit.css');
  assert.match(read('index.html'), /css\/v6-665-fit\.css\?v=665/);
  assert.match(css, /html\.hq-shell56 #hqWorkspaceBody \.tcard:hover,[\s\S]{0,80}border-color:rgba\(141,171,209,\.34\)/,
    'hover 도 (1,3,1) 선택자여야 셸의 (1,2,1) 규칙에 밀리지 않는다');
  assert.match(css, /@media \(min-width:761px\)\{[\s\S]*\.tcard:is\(:hover,:focus-within\) \.tcard__v6 \.v6-ev\{[^}]*max-width:calc\(100% - var\(--v665-act/,
    '호버/초점 때 상태 칩이 단계 버튼 줄 폭만큼 자리를 비운다');
  assert.match(css, /\.lane--doing\{--v665-act:136px\}/);
});

test('V6.65 좁은 화면 공유 채팅 멘션 칩은 자기 줄 전체를 쓰고 높이 24px 이상이다', () => {
  const css = read('css/v6-665-fit.css');
  assert.match(css, /@media \(max-width:760px\)\{[\s\S]*#composer \.composer__top \.quick\{flex:1 1 100%[^}]*flex-wrap:wrap/,
    '멘션 칩 줄이 보낸사람 칸 옆에 눌리지 않는다');
  assert.match(css, /#composer \.composer__top \.quick button\{height:24px;min-height:24px\}/, 'WCAG 2.5.8 최소 24px');
});

/* V6.66: 공유 채팅 검색 필터 칩 줄바꿈·761~861px 창 왼쪽 잘림·좁은 폰 짧은 화면 작성칸의 최소 계약 — CI(static-ui)에서도 지킨다. */
test('V6.66 공유 채팅 검색 필터 칩은 줄바꿈하고 761px 이상 창은 남은 폭 안에 들어간다', () => {
  const css = read('css/v6-666-fit.css');
  const html = read('index.html');
  assert.match(html, /css\/v6-666-fit\.css\?v=666/);
  assert.ok(html.indexOf('css/v6-666-fit.css?v=666') > html.indexOf('css/v6-chat-space.css?v=1'), 'V6 채팅 공간 규칙 뒤에 싣는다');
  assert.match(css, /html\.hq-shell56 \.lq-search__chips\{flex-wrap:wrap;overflow-x:visible;row-gap:4px\}/,
    '검색 필터 칩이 가로 스크롤로 잘리지 않고 줄바꿈한다');
  assert.match(css, /@media \(min-width:761px\)\{[\s\S]*:has\(#panel\)[\s\S]*width:min\(510px,calc\(100vw - var\(--shell-chat-w\) - 12px\)\)/,
    '761~861px 에서 510px 창이 왼쪽으로 넘치지 않는다');
});

test('V6.66 좁은 폰의 짧은 화면(≤600px·높이 ≤700px)에서 공유 채팅 작성칸이 탭바 위에 남는다', () => {
  const css = read('css/v6-666-fit.css');
  assert.match(css, /@media \(max-width:600px\) and \(max-height:700px\)\{[\s\S]*\.ro-banner\{flex-wrap:nowrap;align-items:center/,
    '읽기 전용 배너를 한 줄로 압축');
  assert.match(css, /#viewChat \.lq-search__field\{flex:1 1 120px\}/, '검색 입력칸이 건수·최신 글과 한 줄');
  assert.match(css, /#panel #chatScroll\{min-height:0\}/, '기록 칸 최소 높이 때문에 작성칸이 밀려나지 않는다');
  assert.match(css, /#panel #composer\{padding-block:4px\}/);
});

/* V6.67: 일상 보고 작성줄 두 줄 배치·넓은 화면 멘션 칩 24px·남은 24px 미만 버튼의 최소 계약 — CI(static-ui)에서도 지킨다. */
test('V6.67 일상 보고 작성줄은 작성 영역이 좁을 때만 두 줄로 나뉜다', () => {
  const css = read('css/v6-667-fit.css');
  const html = read('index.html');
  assert.match(html, /css\/v6-667-fit\.css\?v=667/);
  assert.ok(html.indexOf('css/v6-667-fit.css?v=667') > html.indexOf('css/v6-666-fit.css?v=666'), 'V6.66 스타일 뒤에 싣는다');
  assert.match(css, /html #viewDaily \.hqd-section\{container-type:inline-size\}/);
  assert.match(css, /@container \(max-width:520px\)\{[\s\S]*\.hqd-compose\{flex-wrap:wrap\}/,
    '작성 영역이 520px 이하일 때만 줄을 나눈다');
  assert.match(css, /\.hqd-compose select\{flex:1 1 100%;min-width:0;max-width:100%\}/, '카테고리 선택칸이 윗줄 전체');
  assert.match(css, /\.hqd-compose textarea\{flex:1 1 0;min-width:0\}/, '입력칸이 남는 폭을 쓰고 줄어든다');
});

test('V6.67 공유 채팅 멘션 칩과 남은 작은 버튼은 넓이와 무관하게 24px 이상이다', () => {
  const css = read('css/v6-667-fit.css');
  assert.match(css, /html\.hq-shell56 #hqWorkspaceBody #panel #composer \.composer__top \.quick button\{height:24px;min-height:24px\}/,
    '넓은 화면(≥761px) 멘션 칩도 WCAG 2.5.8 최소 24px');
  assert.match(css, /html\.hq-shell56 #hqWorkspaceBody \.tcard__title,[\s\S]{0,90}\.tcard__title\{min-height:24px\}/,
    '업무 카드 제목 버튼(상세 열기) 높이 24px');
  assert.match(css, /html\.hq-shell56 #hqWorkspaceBody \.linkbtn,[\s\S]{0,90}\.linkbtn\{min-width:24px\}/,
    '자료실 첨부 「열기」 폭 24px');
});

/* V6.68: 남은 24px 미만 조작 요소(개인 비서 칸 3종·접이식 요약 5종)와 768 대화창 일상 보고 카테고리 선택칸의 최소 계약 — CI(static-ui)에서도 지킨다. */
test('V6.68 개인 비서 칸의 3종(작업실 대화 보기·대화 옵션·전송 전 확인)은 24px 이상이다', () => {
  const css = read('css/v6-668-fit.css');
  const html = read('index.html');
  assert.match(html, /css\/v6-668-fit\.css\?v=668/);
  assert.ok(html.indexOf('css/v6-668-fit.css?v=668') > html.indexOf('css/v6-667-fit.css?v=667'), 'V6.67 스타일 뒤에 싣는다');
  assert.match(css, /html\.hq-shell56 #hqShellChat #homeChatRoom:not\(\[hidden\]\)\{display:inline-flex;align-items:center;min-height:24px\}/);
  assert.match(css, /html\.hq-shell56 #hqShellChat \.hq-chat-options>summary\{min-height:24px;align-content:center\}/);
  assert.match(css, /html\.hq-shell56 #hqShellChat #hqCommandPreview>summary\{min-height:24px;align-content:center\}/);
});

test('V6.68 접이식 요약과 일상 보고 카테고리 선택칸은 24px 이상이다', () => {
  const css = read('css/v6-668-fit.css');
  assert.match(css, /\.hq-quest-options>summary\{min-height:24px;align-content:center\}/, '업무 카드 관련 자료·협업');
  assert.match(css, /#artifactList details>summary\{min-height:24px;align-content:center\}/, '결재함 기존 공개 검수 문서 목록');
  assert.match(css, /\.hq-results-upload>summary\{min-height:24px;align-content:center\}/, '자료실 대화상자 파일 등록');
  assert.match(css, /\.hqd-inline-more>summary,[\s\S]{0,80}\.hqd-done>summary\{min-height:24px;align-content:center\}/, '일상 보고 연결·인계·완료 내역');
  assert.match(css, /#viewDaily \.hqd-compose select\{min-height:24px\}/, '768 대화창 일상 보고 카테고리 선택칸');
});

/* V6.69: 지도 위 상태 칩 24px(마지막 남은 24px 미만 조작 요소)와 낮은 대비 글자(라이트·다크) 4.5:1 이상의 최소 계약 — CI(static-ui)에서도 지킨다. */
test('V6.69 지도 위 상태 칩은 24px 이상이며 V6.68 스타일 뒤에 싣는다', () => {
  const css = read('css/v6-669-a11y.css');
  const html = read('index.html');
  assert.match(html, /css\/v6-669-a11y\.css\?v=669/);
  assert.ok(html.indexOf('css/v6-669-a11y.css?v=669') > html.indexOf('css/v6-668-fit.css?v=668'), 'V6.68 스타일 뒤에 싣는다');
  assert.match(css, /\.v6-chip\{min-height:24px\}/, '지도 상태 칩 최소 높이 24px');
  assert.equal(css.split('!important').length - 1, 0, '!important 로 덮지 않는다');
});

test('V6.69 낮은 대비 글자와 보조 글자 토큰을 두 테마에서 4.5:1 이상으로 덮는다', () => {
  const css = read('css/v6-669-a11y.css');
  assert.match(css, /html:not\(\[data-theme="dark"\]\) \.hq-ranks__src\[data-state="none"\]\{color:#7a5310\}/, '라이트 역할 순위 출처 줄');
  assert.match(css, /\.meeting__table\{color:#2b2114\}/, '회의실 탁자 위 글자');
  assert.match(css, /html\.hq-shell56\[data-theme="dark"\] \.org-acct__st\[data-status="busy"\][\s\S]{0,600}\{color:#e7c67f\}/, '다크 조직도 상태·가안');
  assert.match(css, /html\.hq-shell56\[data-theme="dark"\] \.appr__qa span\{color:#9ec5f0\}/, '다크 결재함 QA 결과');
  assert.match(css, /html\.hq-shell56\[data-theme="dark"\] \.appr__qa\[data-state="passed"\] span\{color:#7bd3a8\}/);
  assert.match(css, /html:not\(\[data-theme="dark"\]\) #viewAireport,\nhtml:not\(\[data-theme="dark"\]\) #aipDrawer\{--aip-mute:#66666c\}/);
  assert.match(css, /html\.hq-shell56\{--muted:#66666c\}/);
  assert.match(css, /html\.hq-shell56\[data-theme="dark"\]\{--muted:#9d9da5\}/);
});
