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

/* ── V6.57: 앞으로 7일 마감 띠 · 날짜 정렬 · 연도 표기 ── */
const fs=require('node:fs'),path=require('node:path');
const css=fs.readFileSync(path.join(__dirname,'..','css','v6-status-board.css'),'utf8');
const week={today:'2026-12-12',areas:[
 {name:'일상',total:3,done:0,doing:1,waiting:0,todo:2,overdue:1},
 {name:'대외활동',total:1,done:0,doing:0,waiting:0,todo:1,overdue:0}],tasks:[
 {id:'a',title:'우린탕 방문',area:'일상',status:'진행중',done:false,date:'2026-12-12',url:'https://app.notion.com/p/w'},
 {id:'b',title:'반지공방',area:'일상',status:'미진행',done:false,date:'2026-12-13'},
 {id:'c',title:'자료집 배포',area:'대외활동',status:'미진행',done:false,date:'2026-12-15'},
 {id:'d',title:'후쿠오카 여행',area:'일상',status:'진행중',done:false,date:'2027-02-27'},
 {id:'e',title:'기한 지난 일',area:'일상',status:'미진행',done:false,date:'2026-12-10'},
 {id:'f',title:'날짜 미정',area:'일상',status:'미진행',done:false,date:null},
 {id:'g',title:'지난 완료',area:'일상',status:'완료',done:true,date:'2026-12-09',doneDate:'2026-12-11'}]};

test('V6.57/V6.63 앞으로 7일: 오늘~7일 뒤 마감만, 가까운 순(기한 지난 일은 따로 센다)',()=>{
 assert.deepEqual(SB.weekTasks(week).map(t=>t.id),['a','b','c']);
 assert.equal(SB.weekTasks(week).some(t=>t.id==='e'),false,'기한 지난 일은 띠의 7일 숫자에 섞지 않는다(V6.63)');
 assert.equal(SB.lateCount(week),1,'기한 지난 일은 따로 센다(V6.63)');
 assert.equal(SB.weekTasks(week).some(t=>t.done),false,'완료·날짜 미정은 띠에 넣지 않는다');
 assert.equal(SB.weekTasks({today:'2026-12-12',tasks:[]}).length,0);
 assert.equal(SB.weekTasks({tasks:[]}),null,'오늘 날짜가 없으면 띠를 그리지 않는다');
 assert.equal(SB.weekHTML({tasks:[]}),'');
});
test('V6.57 요일 표기: 오늘·내일·모레·D-N·지남 N일',()=>{
 assert.equal(SB.dayLabel('2026-12-12','2026-12-12'),'오늘');
 assert.equal(SB.dayLabel('2026-12-13','2026-12-12'),'내일');
 assert.equal(SB.dayLabel('2026-12-14','2026-12-12'),'모레');
 assert.equal(SB.dayLabel('2026-12-19','2026-12-12'),'D-7');
 assert.equal(SB.dayLabel('2026-12-10','2026-12-12'),'지남 2일');
 assert.equal(SB.dayLabel('',  '2026-12-12'),'');
 assert.equal(SB.addDays('2026-12-12',7),'2026-12-19');
 assert.equal(SB.addDays('2026-12-29',3),'2027-01-01','연말 넘김');
});
test('V6.57 띠는 제목·분야·날짜를 보여주고 노션 링크만 링크로 만든다',()=>{
 const h=SB.weekHTML(week);
 assert.match(h,/앞으로 7일 마감 <small>3건<\/small>/,'7일 안 마감만 센다(V6.63)');
 assert.match(h,/오늘 12\/12 기준/);
 assert.match(h,/data-scope="late"/,'기한 지난 일은 「먼저 보기」 버튼으로 안내한다(V6.63)');
 assert.match(h,/기한 지남 1건 먼저 보기/);
 assert.doesNotMatch(h,/is-late">지남/,'기한 지난 줄은 7일 띠에 넣지 않는다(V6.63)');
 assert.match(h,/is-today">오늘</);
 assert.match(h,/href="https:\/\/app\.notion\.com\/p\/w"/);
 assert.match(h,/<div class="sb-week-row">/,'노션 링크가 없으면 링크로 만들지 않는다');
 assert.match(h,/<span class="sb-week-a">대외활동<\/span>/);
 assert.doesNotMatch(h,/javascript:|<b>/);
 assert.match(SB.weekHTML({today:'2026-12-12',areas:[],tasks:[{title:'x',area:'일상',done:false,date:null}]}),/앞으로 7일 안에 마감인 일이 없어요/);
});
test('V6.57 띠는 8건까지만 그리고 나머지는 모두 보기 버튼으로 안내한다',()=>{
 const many={today:'2026-12-12',tasks:Array.from({length:11},(_,i)=>({id:String(i),title:'일 '+i,area:'일상',status:'미진행',done:false,date:'2026-12-'+String(12+(i%8)).padStart(2,'0')}))};
 const h=SB.weekHTML(many);
 assert.equal((h.match(/class="sb-week-row"/g)||[]).length,8);
 assert.match(h,/외 3건 모두 보기/);
 assert.match(h,/data-scope="week"/);
});
test('V6.57 연도가 다르면 날짜에 연도를 붙인다',()=>{
 assert.equal(SB.md('2027-02-27','2026-12-12'),'2027.02.27');
 assert.equal(SB.md('2026-12-13','2026-12-12'),'12/13');
 assert.equal(SB.md('2026-12-13'),'12/13','오늘을 모르면 예전처럼 월/일');
 assert.equal(SB.md('',  '2026-12-12'),'');
 const h=SB.rowsHTML(SB.openTasks({today:'2026-12-12',tasks:[week.tasks[3]]},'일상'),'2026-12-12');
 assert.match(h,/2027\.02\.27/);
});
test('V6.57 목록은 날짜순, 완료는 최근 것부터',()=>{
 const d={today:'2026-12-12',tasks:[
  {title:'늦은 일',area:'일상',done:false,date:'2026-12-20'},
  {title:'빠른 일',area:'일상',done:false,date:'2026-12-13'},
  {title:'미정 일',area:'일상',done:false,date:null},
  {title:'완료 A',area:'일상',done:true,date:'2026-12-01',doneDate:'2026-12-05'},
  {title:'완료 B',area:'일상',done:true,date:'2026-12-02',doneDate:'2026-12-09'}]};
 assert.deepEqual(SB.openTasks(d,'일상').map(t=>t.title),['빠른 일','늦은 일','미정 일']);
 assert.deepEqual(SB.doneTasks(d,'일상').map(t=>t.title),['완료 B','완료 A']);
});
test('V6.57 띠가 쓰는 클래스는 모두 CSS에 있다',()=>{
 for(const c of ['sb-week','sb-week-note','sb-week-row','sb-week-d','sb-week-t','sb-week-a','sb-week-date','sb-week-more'])
  assert.match(css,new RegExp('\\.'+c+'[\\s,{:]'),c);
 assert.match(css,/\.sb-week-d\.is-late/);
 assert.match(css,/@media\(max-width:760px\)\{[\s\S]*?\.sb-week ul\{grid-template-columns:1fr\}/,'폰에서는 한 줄로');
 const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8')+fs.readFileSync(path.join(__dirname,'..','board.html'),'utf8');
 assert.equal(html.split('js/v6/status-board.js?v=663-week-late').length-1,2,'두 화면 모두 새 캐시버스트로 부른다');
 assert.equal(html.split('css/v6-status-board.css?v=663-week-late').length-1,2);
});

/* ── V6.58: 숫자 카드로 모든 폴더 목록 열기 · 시트 안 찾기 ── */
const mix={today:'2026-12-13',areas:[
 {name:'일상',total:2,done:1,doing:1,waiting:0,todo:0,overdue:1},
 {name:'대외활동',total:1,done:0,doing:0,waiting:0,todo:1,overdue:0},
 {name:'회의',total:1,done:0,doing:0,waiting:1,todo:0,overdue:0}],tasks:[
 {id:'1',title:'우린탕 방문',area:'일상',status:'진행중',done:false,date:'2026-12-12',url:'https://app.notion.com/p/a'},
 {id:'2',title:'발표자료 최종본',area:'대외활동',status:'미진행',done:false,date:'2026-12-14'},
 {id:'3',title:'회신 기다림',area:'회의',status:'회신 대기',done:false,date:'2026-12-15'},
 {id:'4',title:'날짜 미정 일',area:'개인업무',status:'미진행',done:false,date:null},
 {id:'5',title:'끝난 일',area:'일상',status:'완료',done:true,date:'2026-12-10',doneDate:'2026-12-11'}]};

test('V6.58 목록: 폴더를 넘나드는 남은 일·완료·기한 지남·상태 목록',()=>{
 assert.deepEqual(SB.allOpen(mix).map(t=>t.id),['1','2','3','4'],'날짜순, 날짜 없는 일은 맨 뒤');
 assert.deepEqual(SB.allDone(mix).map(t=>t.id),['5']);
 assert.deepEqual(SB.lateTasks(mix).map(t=>t.id),['1']);
 assert.deepEqual(SB.statusTasks(mix,'회신 대기').map(t=>t.id),['3']);
 assert.deepEqual(SB.lateTasks({tasks:mix.tasks}),[],'오늘 날짜가 없으면 기한 지남 목록을 만들지 않는다');
 assert.deepEqual(SB.sheetList(mix,{type:'all'},'open').map(t=>t.id),['1','2','3','4']);
 assert.deepEqual(SB.sheetList(mix,{type:'all'},'done').map(t=>t.id),['5']);
 assert.deepEqual(SB.sheetList(mix,{type:'week'},'open').map(t=>t.id),['2','3'],'7일 목록에도 기한 지난 일은 넣지 않는다(V6.63)');
 assert.deepEqual(SB.sheetList(mix,{type:'area',name:'일상'},'open').map(t=>t.id),['1']);
 assert.deepEqual(SB.sheetList(mix,{type:'late'},'open').map(t=>t.id),['1']);
 assert.deepEqual(SB.sheetList(mix,{type:'status',status:'회신 대기'},'open').map(t=>t.id),['3']);
 assert.deepEqual(SB.sheetList(mix,null,'open'),[]);
});
test('V6.58 찾기: 제목·폴더 이름, 낱말 여러 개는 모두 포함',()=>{
 assert.equal(SB.filterTasks(mix.tasks,'').length,5,'빈 검색은 그대로');
 assert.deepEqual(SB.filterTasks(mix.tasks,'발표').map(t=>t.id),['2']);
 assert.deepEqual(SB.filterTasks(mix.tasks,'  일상   우린탕 ').map(t=>t.id),['1'],'낱말 여러 개는 AND, 공백은 무시');
 assert.deepEqual(SB.filterTasks(mix.tasks,'회의').map(t=>t.id),['3'],'폴더 이름으로도 찾는다');
 assert.deepEqual(SB.filterTasks(mix.tasks,'없는 낱말'),[]);
 assert.deepEqual(SB.filterTasks(null,'x'),[]);
 assert.deepEqual(SB.sheetTasks(mix,{type:'all'},'open','대외').map(t=>t.id),['2'],'찾기는 시트 목록 위에 걸린다');
 assert.deepEqual(SB.sheetTasks(mix,{type:'all'},'done','발표').map(t=>t.id),[],'완료 탭에서는 남은 일이 걸러진다');
});
test('V6.58 시트 제목·탭 노출 규칙',()=>{
 assert.equal(SB.sheetTitle({type:'area',name:'일상'},'open',1),'일상 · 남은 일 1건');
 assert.equal(SB.sheetTitle({type:'area',name:'일상'},'done',1),'일상 · 완료 1건');
 assert.equal(SB.sheetTitle({type:'all'},'open',4),'모든 폴더 · 남은 일 4건');
 assert.equal(SB.sheetTitle({type:'all'},'done',1),'모든 폴더 · 완료 1건');
 assert.equal(SB.sheetTitle({type:'week'},'open',3),'앞으로 7일 마감 3건');
 assert.equal(SB.sheetTitle({type:'late'},'open',1),'기한 지남 1건 · 모든 폴더');
 assert.equal(SB.sheetTitle({type:'status',status:'회신 대기'},'open',1),'회신 대기 1건 · 모든 폴더');
 assert.equal(SB.sheetTabbed({type:'area',name:'일상'}),true);
 assert.equal(SB.sheetTabbed({type:'all'}),true);
 for(const s of [{type:'week'},{type:'late'},{type:'status',status:'회신 대기'}])assert.equal(SB.sheetTabbed(s),false);
 assert.deepEqual(SB.parseScope('all'),{type:'all'});
 assert.deepEqual(SB.parseScope('week'),{type:'week'});
 assert.deepEqual(SB.parseScope('late'),{type:'late'});
 assert.deepEqual(SB.parseScope('status:진행중'),{type:'status',status:'진행중'});
 assert.equal(SB.parseScope('area'),null);
 assert.equal(SB.parseScope(undefined),null);
});
test('V6.58 숫자 카드는 셀 일이 있을 때만 누를 수 있는 버튼',()=>{
 const h=SB.boardHTML(mix);
 assert.match(h,/data-scope="all"[^>]*aria-label="남은 일 3건 보기"/);
 assert.match(h,/data-scope="status:진행중"/);
 assert.match(h,/data-scope="status:회신 대기"/);
 assert.match(h,/class="sb-kpi is-late is-btn" data-scope="late" aria-label="기한 지남 1건 보기"/);
 const none=SB.boardHTML({today:'2026-12-13',areas:[{name:'일상',total:1,done:1,doing:0,waiting:0,todo:0,overdue:0}],tasks:[{id:'x',title:'끝',area:'일상',status:'완료',done:true,date:'2026-12-01',doneDate:'2026-12-02'}]});
 assert.doesNotMatch(none,/data-scope="late"/);
 assert.match(none,/<div class="sb-kpi"><b>0<\/b><span>기한 지남<\/span><\/div>/);
 assert.doesNotMatch(none,/data-scope="all"/,'남은 일이 0이면 목록 버튼을 만들지 않는다');
});
test('V6.58 폴더를 넘나드는 목록에는 폴더 이름을 붙이고 검색 결과가 없으면 안내한다',()=>{
 const h=SB.rowsHTML(SB.allOpen(mix),mix.today,{area:true});
 assert.match(h,/<span class="sb-a">대외활동<\/span>/);
 assert.match(h,/<span class="sb-a">회의<\/span>/);
 assert.doesNotMatch(SB.rowsHTML(SB.allOpen(mix),mix.today),/sb-a/,'폴더 하나짜리 목록에는 붙이지 않는다');
 assert.match(SB.rowsHTML([{title:'x',area:'<b>일상</b>'},],mix.today,{area:true}),/&lt;b&gt;일상/);
 assert.match(SB.rowsHTML([],mix.today,{empty:'찾는 일이 없어요.'}),/찾는 일이 없어요\./);
 assert.match(SB.rowsHTML([],mix.today),/해당하는 일이 없어요/);
});
test('V6.58 새 클래스는 CSS에 있고 두 화면에 검색창과 새 캐시버스트가 있다',()=>{
 for(const c of ['sb-kpi.is-btn','sb-find','sb-row .sb-a'])
  assert.match(css,new RegExp(c.replace(/[. ]/g,m=>'\\'+m)),c);
 assert.match(css,/\.sb-tabs\[hidden\]\{display:none\}/);
 assert.match(css,/\.sb-week-more\{[^}]*cursor:pointer/);
 for(const f of ['index.html','board.html']){
  const h=fs.readFileSync(path.join(__dirname,'..',f),'utf8');
  assert.equal(h.split('id="sbFind"').length-1,1,f+' 검색창 하나');
  assert.equal(h.split('id="sbFindCount"').length-1,1,f+' 결과 건수 하나');
  assert.equal(h.split('js/v6/status-board.js?v=663-week-late').length-1,1,f+' 스크립트 캐시버스트');
  assert.equal(h.split('css/v6-status-board.css?v=663-week-late').length-1,1,f+' 스타일 캐시버스트');
 }
});
