'use strict';
/* 홈 판: 이미 정리된 값만 다시 보여 주고, 모르는 것은 말하지 않는다. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const H=require('../js/v6/home-board.js'),P=require('../js/v6/owner-pages.js'),read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const now=Date.parse('2026-12-25T01:00:00Z'),at='2026-12-24T21:00:00Z';
const brief={id:'9',at,today:true,waits:['구독 결제(12/25)','지난 일(12/20)','먼 일(12/31)','한줄평(12/26)'],plan:{title:'일정',lines:['- 12/28 실습 준비','- 12/25 23:30~23:45 주간 리뷰','- 12/24 지난 회의']}};
const base={now,live:true,items:[],jobs:[],brief,done:{},rows:[],messages:[],presets:[],due:P.due,when:P.when,clock:()=>'내일 05:40'};
const row=(id,lane,o)=>Object.assign({id,lane,title:'질문 '+id,badge:'기다리는 중',waiting:[],people:[{id:'claude'}],last:null,line:''},o);

test('챙길 것은 오늘·내일 마감만 넣고 체크한 일은 뺀다',()=>{
 assert.deepEqual(H.todo(base).map(t=>t.title),['구독 결제(12/25)','한줄평(12/26)']);
 assert.deepEqual(H.todo({...base,done:{'9:0':1}}).map(t=>t.title),['한줄평(12/26)']);
 assert.equal(H.todo({...base,brief:{...brief,today:false}}).length,0);});

test('서버에 연결되지 않으면 AI에게 보내는 초안 버튼을 두지 않는다',()=>{
 const items=[{id:'a',title:'방문',sub:'',acts:[{label:'준비할 것 받기',to:'pickle2',text:'x'}]},{id:'b',title:'되물은 답',sub:'',acts:[{label:'확인할 답 보기',lane:'check'}]}];
 assert.deepEqual(H.todo({...base,brief:null,items,live:false}).map(t=>!!t.act),[false,true]);
 const off=H.boardHTML({...base,brief:null,live:false});assert.doesNotMatch(off.rest+off.side,/없어요|글 없음/);assert.match(P.heroHTML(now,0,0,true),/서버에 연결되면/);});

test('다음 일정은 지난 것을 빼고 가까운 순서다',()=>{assert.deepEqual(H.plan(base).map(p=>p.text),['12/25 23:30~23:45 주간 리뷰','12/28 실습 준비']);assert.deepEqual(H.plan({...base,brief:null}),[]);});

test('AI 줄은 기다리는 답과 마지막 글만 말하고 일하는 중이라고 하지 않는다',()=>{
 const x={...base,rows:[row('1','wait',{waiting:['claude','muse']}),row('2','wait',{waiting:['claude']})],messages:[{authorId:'gemini',at:'2026-12-24T01:00:00Z'},{authorId:'gemini',at:'2026-12-25T00:30:00Z'}]};
 const c=Object.fromEntries(H.crewRows(x.rows,x.messages).map(r=>[r.id,r]));assert.equal(c.claude.wait,2);assert.equal(c.muse.wait,1);assert.equal(c.gemini.last,'2026-12-25T00:30:00Z');assert.equal(c.gpt.last,'');
 const side=H.boardHTML(x).side;assert.match(side,/오늘 09:30/);assert.match(side,/글 없음/);assert.doesNotMatch(side,/작업 중|업무 중|온라인/);});

test('맡긴 일은 되물은 답을 먼저 보여 주고 받은 글은 이스케이프한다',()=>{
 const h=H.boardHTML({...base,rows:[row('w','wait'),row('c','check',{title:'<img src=x>',line:'<b>',last:{message:{authorId:'claude'}}}),row('d','done')]}).rest;
 assert.ok(h.indexOf('&lt;img src=x&gt;')<h.indexOf('질문 w'));assert.doesNotMatch(h,/<img src=x>/);assert.doesNotMatch(h,/질문 d/);});

test('홈 판은 서버에 쓰지 않고 owner-pages 보다 먼저 실린다',()=>{
 const js=read('js/v6/home-board.js'),html=read('index.html');assert.doesNotMatch(js,/fetch\(|XMLHttpRequest|sendMessage/);assert.ok(html.indexOf('js/v6/home-board.js?v=')>0&&html.indexOf('js/v6/home-board.js?v=')<html.indexOf('js/v6/owner-pages.js?v='));
 for(const l of H.LINKS)assert.match(read('css/hq-look-v7.css'),new RegExp('data-hue='+l.hue));});

/* V6.87 LED 띠: 점 글자는 숫자에만, 수는 아래 칸과 같고, 모르면 0 대신 '-'다. */
test('LED 띠는 지금 챙길 것·맡긴 일과 같은 수를 보이고 하루 넘은 답만 금색으로 표시한다',()=>{
 const rows=[row('c1','check',{last:{message:{authorId:'claude'}}}),row('c2','check',{last:{message:{authorId:'gpt'}}}),row('w1','wait',{waiting:['muse'],late:true}),row('w2','wait',{waiting:['gemini']}),row('g','got')];
 const x={...base,rows};const h=H.ledBand(x);
 assert.match(h,/챙길 일 2건, 확인할 답 2건, 기다리는 답 2건\(하루 넘음 1건\)이 있어요/);
 assert.match(h,/data-home-go="daily"[^>]*aria-label="챙길 일 2건 보기"/);assert.match(h,/data-home-lane="check"/);assert.match(h,/data-home-lane="wait" class="is-late"/);assert.match(h,/<em>하루 넘음<\/em>/);
 assert.match(h,/12월 25일 금요일/);assert.match(h,/숫자는 10:00 기준/);assert.doesNotMatch(h,/날씨/);
 const plain=H.ledBand({...x,rows:rows.map(r=>({...r,late:false}))});assert.doesNotMatch(plain,/is-late|하루 넘음/);});

test('LED 띠는 서버 연결 전에 0이 아니라 - 를 보이고, 점 그림은 읽어 주지 않는다',()=>{
 const h=H.ledBand({...base,live:false});assert.match(h,/서버에 연결되면/);assert.match(h,/서버 연결 전/);assert.doesNotMatch(h,/숫자는 .* 기준/);
 const svgs=h.match(/<svg[^>]*>/g);assert.equal(svgs.length,4);for(const s of svgs)assert.match(s,/aria-hidden="true"/);
 assert.equal((H.ledSVG('-').match(/class="on"/g)||[]).length,5);assert.equal((H.ledSVG('00:29').match(/<circle/g)||[]).length,4*35+2);});

test('AI 줄은 확인할 답이면 내 차례, 기다리는 답이면 AI 차례로 표시하고 꺼짐 점은 두지 않는다',()=>{
 const x={...base,rows:[row('c','check',{last:{message:{authorId:'claude'}}}),row('w','wait',{waiting:['muse']})]};const side=H.boardHTML(x).side;
 assert.match(side,/data-who="claude" data-turn="me">[\s\S]*?확인할 답 1/);assert.match(side,/data-who="muse" data-turn="ai">[\s\S]*?기다리는 답 1/);
 assert.doesNotMatch(side,/data-who="gemini" data-turn/);assert.doesNotMatch(side,/답 기다림/);
 const css=read('css/hq-look-v7.css');assert.match(css,/\.home-crew \[data-turn=me\] \.home-t b::before\{background:var\(--h-teal\)\}/);assert.match(css,/\.home-crew \[data-turn=ai\] \.home-t b::before\{border:2px solid var\(--h-gold-ink\)\}/);});

test('LED 띠 색은 --led-* 토큰만 쓰고 좁은 칸에서는 두 줄로 바뀐다',()=>{
 const css=read('css/hq-look-v7.css'),led=css.slice(css.indexOf('/* ── LED 띠'));
 assert.doesNotMatch(led.slice(0,led.indexOf('/* AI 줄 상태')),/#[0-9a-f]{3,6}\b/i,'LED 띠 규칙 안에 hex 직접 사용 금지');
 assert.match(led,/@container home \(max-width:900px\)\{[\s\S]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
 assert.match(led,/\.led-counts button\{[^}]*min-height:56px/);assert.match(led,/min-height:44px/);
 assert.match(led,/prefers-reduced-motion/);});
