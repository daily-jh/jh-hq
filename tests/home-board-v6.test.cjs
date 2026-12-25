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
 assert.ok(H.LINKS.length>0);});

/* 짜임(2026-12-26): 지훈이 고른 홈페이지 구조. 알림 줄, 그림 위 글, 제목·줄·개수, 상품 칸 같은 AI. */
const rows=[row('c1','check',{last:{message:{authorId:'claude'}}}),row('c2','check',{last:{message:{authorId:'gpt'}}}),row('w1','wait',{waiting:['muse']}),row('w2','wait',{waiting:['claude']}),row('g','got')];

test('그림 위 글과 챙길 것 머리는 같은 수를 말하고, 연결 전에는 수를 말하지 않는다',()=>{
 const x={...base,rows};assert.match(H.captionHTML(x),/12월 25일 금요일/);assert.match(H.captionHTML(x),/챙길 일 2건이 있어요/);assert.match(H.boardHTML(x).rest,/>2건 모두 보기</);
 assert.match(H.captionHTML({...base,brief:null}),/지금 챙길 일이 없어요/);
 const off=H.captionHTML({...base,live:false});assert.match(off,/서버에 연결되면/);assert.doesNotMatch(off,/없어요|\d건/);});

test('알림 줄은 가장 가까운 일정 하나를 보이고 누르면 오늘이 열린다',()=>{
 const h=H.noticeHTML(base);assert.match(h,/^<button type="button" data-home-go="daily">/);assert.match(h,/12\/25 23:30~23:45 주간 리뷰/);assert.doesNotMatch(h,/실습 준비/);
 const evil=H.noticeHTML({...base,brief:{...brief,plan:{title:'일정',lines:['- 12/26 <img src=x>']}}});assert.match(evil,/&lt;img/);
 assert.match(H.noticeHTML({...base,brief:null}),/남은 일정이 없어요/);assert.doesNotMatch(H.noticeHTML({...base,brief:null,live:false}),/없어요/);});

test('AI 칸 딱지는 확인할 답과 기다리는 답뿐이고 확인할 답이 먼저다',()=>{
 const side=H.boardHTML({...base,rows}).side,cell=id=>side.match(new RegExp('<li><button type="button" data-home-who="'+id+'"[\\s\\S]*?</li>'))[0];
 assert.match(cell('claude'),/<em>확인할 답 1<\/em>/);assert.doesNotMatch(cell('claude'),/기다리는 답/);assert.match(cell('muse'),/<em class="is-wait">기다리는 답 1<\/em>/);assert.doesNotMatch(cell('gemini'),/<em/);
 assert.match(side,/AI 7명/);assert.equal((side.match(/data-home-who=/g)||[]).length,7);});

test('맡긴 일 머리의 개수는 전체 수이고 첫 화면은 다섯 줄까지만 보인다',()=>{
 const many=Array.from({length:8},(_,i)=>row('m'+i,'check'));const h=H.boardHTML({...base,rows:many}).rest;
 assert.match(h,/8건 모두 보기/);assert.equal((h.match(/<li><button type="button" data-home-lane=/g)||[]).length,5);});

test('짜임: LED 띠는 없고, 모서리는 각지고, 알림 줄과 메뉴 높이는 한 값에서 나온다',()=>{
 const css=read('css/hq-look-v7.css'),js=read('js/v6/home-board.js');
 assert.doesNotMatch(css,/--led-|\.home-led/);assert.doesNotMatch(js,/ledBand|ledSVG|setInterval/);
 assert.match(css,/--r-card:0px;--r-inner:0px;--r-ctl:0px/);assert.match(css,/--shell-dock-h:calc\(var\(--io-bar\) \+ var\(--io-head\)\)/);
 const frame=css.slice(css.indexOf('/* ── 짜임 (2026-12-26) ──'));assert.ok(frame.length>1000);
 for(const h of frame.replace(/color:#fff\b|color:#fff}|outline:2px solid #fff|#000 62%/g,'').match(/#[0-9a-f]{3,6}\b(?![^{}]*\{)/gi)||[])assert.fail('짜임 절에 hex 직접 사용: '+h);
 assert.doesNotMatch(css,/!important[^{}]*!important[^{}]*!important[^{}]*!important/);});
