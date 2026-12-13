const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=(p)=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const html=read('index.html'),ledger=read('js/ledger.js'),css=read('css/v6-reports-first.css');

/* V6.59: 자료실(보고함) 「목록 먼저」 — 접이식 필터 상자와 안 읽음만 보기.
   순수 함수 reportFilterLabels 를 잘라 실제 케이스로 확인하고, 화면 배선은 소스 계약으로 확인한다. */
const labelsOf=(()=>{
  const src=ledger.slice(ledger.indexOf('  var REPORT_SOURCE_LABEL='),ledger.indexOf('  function renderApprovals('));
  assert.ok(src.includes('function reportFilterLabels'),'reportFilterLabels 를 찾지 못했습니다');
  return new Function(src+';return reportFilterLabels;')();
})();

test('필터 요약: 조건이 없으면 빈 목록, 있으면 건 조건만 순서대로',()=>{
  assert.deepEqual(labelsOf({}),[]);
  assert.deepEqual(labelsOf({cat:'전체',author:'',reportSource:'',reportVersion:'',unreadOnly:false}),[]);
  assert.deepEqual(labelsOf({unreadOnly:true,cat:'검수',author:'pickle2',reportSource:'server',reportVersion:'recorded'},'피클2'),
    ['안 읽음만','검수','피클2','서버 보고','등록 버전 있음']);
});

test('필터 요약: 대표 지시·미등록 버전·모르는 출처도 사람이 읽는 말로',()=>{
  assert.deepEqual(labelsOf({author:'__owner'}),['대표 지시']);
  assert.deepEqual(labelsOf({author:'__owner','authorLabel':'무시됨'}),['대표 지시'],'대표 지시는 작성자 이름보다 우선');
  assert.deepEqual(labelsOf({reportVersion:'missing'}),['버전 미등록']);
  assert.deepEqual(labelsOf({reportSource:'state'}),['화면 집계']);
  assert.deepEqual(labelsOf({reportSource:'future'}),['future'],'모르는 출처는 값 그대로');
});

test('검색줄이 먼저, 필터는 접힌 상자 안, 목록은 맨 마지막',()=>{
  const search=html.indexOf('id="reportSearch"'),box=html.indexOf('id="reportFilterBox"'),list=html.indexOf('id="reportList"');
  assert.ok(search>0&&box>0&&list>0,'자료실 검색·필터·목록 표식을 찾지 못했습니다');
  assert.ok(search<box,'검색줄이 필터 상자보다 아래에 있습니다');
  assert.ok(box<list,'필터 상자가 목록보다 아래에 있습니다');
  const boxHtml=html.slice(box,list);
  assert.match(boxHtml,/^id="reportFilterBox"[\s\S]*class="ldg-filters"[^>]*id="reportFilters"/,'분류 필터가 상자 안에 없습니다');
  assert.match(boxHtml,/id="reportSenders"/,'작성자 필터가 상자 안에 없습니다');
  assert.match(boxHtml,/id="reportFilterSource"/,'출처 필터가 상자 안에 없습니다');
  assert.match(boxHtml,/id="reportFilterVersion"/,'버전 필터가 상자 안에 없습니다');
  assert.match(boxHtml,/id="reportFilterSummary"/,'필터 요약 표식이 없습니다');
  assert.match(boxHtml,/id="reportFilterCount"/,'필터 개수 표식이 없습니다');
  assert.doesNotMatch(boxHtml,/id="reportSearch"/,'검색줄이 상자 안으로 들어갔습니다');
});

test('출처 안내는 접히지 않고, 기본은 접힘(details)이다',()=>{
  const note=html.indexOf('id="reportSourceNote"'),box=html.indexOf('id="reportFilterBox"');
  assert.ok(note>0&&note<box,'출처 안내가 필터 상자 밖·위에 있지 않습니다');
  assert.match(html.slice(Math.max(0,box-120),box),/<details class="ldg-filterbox" /,'필터 상자가 details 가 아닙니다');
  assert.doesNotMatch(html,/<details class="ldg-filterbox"[^>]*\sopen[\s>]/,'필터 상자가 기본으로 펼쳐져 있습니다');
});

test('상단 안 읽음 숫자는 누를 수 있는 카드이고 값 표식은 그대로다',()=>{
  assert.match(html,/<button type="button" class="stat stat--toggle" id="reportUnreadToggle" aria-pressed="false"[^>]*aria-controls="reportList"/);
  assert.match(html,/id="reportUnreadToggle"[\s\S]*?<span class="stat__v" id="reportUnread">0<\/span>/,'reportUnread 값 표식이 사라지면 독·메뉴의 미열람 수가 깨진다');
  assert.match(ledger,/ut\.setAttribute\('aria-pressed', S\.unreadOnly \? 'true' : 'false'\)/);
  assert.match(ledger,/ut\.disabled = !S\.unreadOnly && un === 0/,'안 읽음 0건에서 죽은 필터를 남기지 않는다');
});

test('안 읽음만 보기는 목록 필터·건수·빈 안내·초기화에 모두 배선된다',()=>{
  assert.match(ledger,/if\(S\.unreadOnly&&S\.local\.read\[r\.id\]\)return false;/,'목록 필터에 안 읽음 조건이 없습니다');
  assert.match(ledger,/\|\| !!S\.unreadOnly;/,'검색 건수 계산에 안 읽음 조건이 빠졌습니다');
  assert.match(ledger,/안 읽은 보고가 없습니다\. 필터를 지우면 전체 /,'안 읽음 0건 안내가 없습니다');
  assert.ok((ledger.match(/S\.unreadOnly=false/g)||[]).length>=4,'필터 초기화 경로(지우기·최신 글·업무 연결·링크 이동)에 안 읽음 해제가 빠졌습니다');
  assert.match(ledger,/D\.repUnreadToggle\.addEventListener\('click', function \(\) \{ S\.unreadOnly = !S\.unreadOnly; renderReports\(\); \}\)/);
});

test('필터 상자 펼침 선택을 브라우저에 기억한다',()=>{
  assert.match(ledger,/pickle-hq:ledger:filter-open/);
  assert.match(ledger,/D\.repFilterBox\.addEventListener\('toggle'/);
  assert.match(ledger,/localStorage\.getItem\('pickle-hq:ledger:filter-open'\) === '1'\) D\.repFilterBox\.open = true/);
});

test('새 CSS는 토큰만 쓰고 캐시 키를 올렸다',()=>{
  assert.match(css,/#viewReports \.ldg-filterbox>summary\{/);
  assert.match(css,/min-height:44px/,'필터 요약 터치 높이가 44px 이 아닙니다');
  assert.match(css,/:focus-visible\{outline:2px solid var\(--v618-focus/,'필터 요약에 포커스 링이 없습니다');
  assert.doesNotMatch(css,/(?:color|background|border-color)\s*:\s*#/,'토큰 대신 hex 색을 직접 썼습니다');
  assert.doesNotMatch(css,/#viewApproval/,'결재함 화면을 건드리면 안 됩니다');
  assert.match(html,/css\/v6-reports-first\.css\?v=659/);
  assert.match(html,/js\/ledger\.js\?v=659-reports-first/);
});
