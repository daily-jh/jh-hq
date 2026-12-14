const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=(p)=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const css=read('css/styles.css'),html=read('index.html'),app=read('js/app.js');

/* V6.61: 폰(390px) 메모 화면 — 작성 칸이 칸 폭을 밀어내 오른쪽 30px이 잘리고
   '메모 추가'·삭제 ✕ 가 화면 밖으로 나가던 문제, 터치 기기에서 ✕ 가 hover 로만 보이던 문제,
   라이트 테마에서 작성 칸만 짙은 회색이던 문제를 CSS 로 고친다. */

/** 선택자 하나의 선언 블록 본문 — 같은 파일에 규칙이 여러 번 나오면 마지막 것을 쓴다. */
function rule(selector){
  const re=new RegExp('(?:^|\\n)'+selector.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\{([^}]*)\\}','g');
  let m,last=null;
  while((m=re.exec(css)))last=m[1];
  assert.ok(last!==null,selector+' 규칙을 찾지 못했습니다');
  return last;
}
const decl=(body,prop)=>{
  const m=new RegExp('(?:^|;)'+prop+'\\s*:\\s*([^;]+)').exec(body);
  return m?m[1].trim():null;
};

test('좁은 화면 메모 한 칸은 내용 폭 밑으로 줄어들 수 있다(minmax(0,1fr))',()=>{
  assert.ok(css.includes('.memo{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(220px,1fr)}'),
    '1fr 은 min-content 아래로 줄지 않아 칸을 밀어낸다');
  assert.ok(!/\.memo\{grid-template-columns:1fr;/.test(css),'1fr 단독 지정이 남아 있으면 안 된다');
});

test('작성 칸과 목록은 자기 폭을 밀어내지 않는다(min-width:0)',()=>{
  for(const sel of ['.memo__form','.memo__list']){
    const body=rule(sel);
    assert.equal(decl(body,'min-width'),'0',sel+' 이 칸 폭을 넘길 수 있다');
  }
  assert.equal(decl(rule('.memo__form textarea'),'min-width'),'0','textarea 도 칸 폭에 맞춰 줄어야 한다');
});

test('작성 줄은 사람 선택을 한 줄로 쓰고 저장 버튼을 다음 줄로 내린다',()=>{
  assert.equal(decl(rule('.memo__row'),'flex-wrap'),'wrap');
  assert.equal(decl(rule('.memo__row .sender'),'flex'),'1 1 100%','사람 선택이 한 줄을 다 쓰지 않으면 select 최소 폭이 다시 칸을 밀어낸다');
  assert.equal(decl(rule('.memo__row .sender'),'min-width'),'0');
  const select=rule('.memo__row .sender select');
  assert.equal(decl(select,'min-width'),'0');
  assert.equal(decl(select,'max-width'),'100%');
  assert.equal(decl(rule('.memo__row>.btn'),'flex'),'none');
  assert.equal(decl(rule('.memo__row>.btn'),'white-space'),'nowrap','좁은 칸에서 「메모 추가」가 두 줄로 쪼개졌다');
});

test('메모 추가 버튼은 작성 줄 안의 저장 버튼 그대로다(배선 유지)',()=>{
  assert.match(html,/<div class="memo__row">[\s\S]*?<button class="btn btn--primary btn--sm" type="submit">메모 추가<\/button>/,'작성 줄 구조가 바뀌면 위 규칙이 닿지 않는다');
});

test('삭제 ✕ 는 손가락 기기에서도 보이고 24px 짜리 표적을 갖는다',()=>{
  const del=rule('.mcard2__del');
  assert.equal(decl(del,'width'),'24px');
  assert.equal(decl(del,'height'),'24px');
  assert.match(css,/@media \(hover:none\)\{\.mcard2__del\{opacity:\.72\}\}/,'hover 가 없는 기기에서는 ✕ 가 영영 숨은 채 남는다');
  assert.match(css,/\.mcard2__del:focus-visible\{opacity:1;/,'키보드로도 ✕ 를 드러낼 수 있어야 한다');
  assert.match(css,/\.mcard2:hover \.mcard2__del,\.mcard2:focus-within \.mcard2__del\{opacity:1\}/);
});

test('카드 머리말은 ✕ 자리를 비워 두어 시간과 겹치지 않는다',()=>{
  assert.equal(decl(rule('.mcard2__meta'),'padding-right'),'26px');
});

test('모바일·좁은 칸에서도 ✕ 는 카드 안쪽에 남는다(배선 유지)',()=>{
  assert.match(app,/<button class="mcard2__del" type="button" data-del-memo="' \+ esc\(mm\.id\) \+ '" title="메모 삭제" aria-label="메모 삭제">/);
  assert.match(app,/var d = e\.target\.closest\('\[data-del-memo\]'\);/);
});

test('라이트 테마에서 메모 작성 칸도 다른 칸처럼 흰 바탕을 쓴다',()=>{
  const light=css.slice(css.indexOf('html:not([data-theme="dark"]) :is(.topbar'));
  const list=/^html:not\(\[data-theme="dark"\]\) :is\(([^)]+)\)\{background:#fff/.exec(light);
  assert.ok(list,'라이트 테마 공통 바탕 규칙을 찾지 못했습니다');
  assert.ok(list[1].split(',').includes('.memo__form'),'메모 작성 칸만 짙은 회색으로 남아 안내 문구가 읽히지 않는다');
});

test('styles.css 캐시 키를 V6.61 로 올린다',()=>{
  assert.match(html,/href="css\/styles\.css\?v=661-memo"/);
  assert.equal(html.split('css/styles.css?').length-1,1,'styles.css 는 한 번만 실린다');
});
