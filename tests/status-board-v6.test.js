'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),SB=require('../js/v6/status-board.js'),S=require('../js/hq-shell-v56.js');
const data={today:'2026-12-02',areas:[{name:'일상',total:3,done:1,doing:1,waiting:0,todo:1,overdue:1}],tasks:[
 {id:'1',title:'<b>병원</b> 예약',area:'일상',status:'진행중',done:false,date:'2026-11-30',priority:'⏫ 높음',url:'https://app.notion.com/p/abc'},
 {id:'2',title:'관리비',area:'일상',status:'미진행',done:false,date:null,url:'javascript:alert(1)'},
 {id:'3',title:'청소',area:'일상',status:'완료',done:true,date:'2026-11-20',doneDate:'2026-11-21',url:'https://www.notion.so/x'}]};
test('totals and overdue',()=>{assert.deepEqual(SB.totals(data.areas),{open:2,doing:1,waiting:0,overdue:1});assert.equal(SB.isLate(data.tasks[0],data.today),true);assert.equal(SB.isLate(data.tasks[1],data.today),false);});
test('board escapes titles and shows 67% complete? no: 33%',()=>{const h=SB.boardHTML(data);assert.match(h,/33%/);assert.match(h,/&lt;b&gt;병원/);assert.doesNotMatch(h,/<b>병원/);assert.match(h,/기한 지남 1/);});
test('sheet rows: only notion links, late marked, done tab',()=>{const h=SB.rowsHTML(SB.openTasks(data,'일상'),data.today);assert.match(h,/href="https:\/\/app.notion.com\/p\/abc"/);assert.doesNotMatch(h,/javascript:/);assert.match(h,/지남 11\/30/);assert.match(h,/미정/);
 const d=SB.rowsHTML(SB.doneTasks(data,'일상'),data.today);assert.match(d,/11\/21/);assert.match(SB.rowsHTML([],data.today),/없어요/);});
test('menu has 상황판 tile opening in same tab',()=>{const h=S.toolsHTML(S.toolGroups({},[{href:'https://app.notion.com/p/x',label:'작업실'}]));assert.match(h,/href="board.html">/);assert.match(h,/상황판/);assert.match(h,/app.notion.com\/p\/x" target="_blank"/);
 /* V6.46: 상황판 이름은 board.html 타일 하나에만 붙는다(일상 보고 탭과 섞이지 않게) */
 const tile=h.slice(h.indexOf('href="board.html">'));assert.match(tile.slice(0,400),/<b>상황판<\/b>/);});
