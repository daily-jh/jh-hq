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
