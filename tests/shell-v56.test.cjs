'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),S=require('../js/hq-shell-v56.js');
function fakeBase(){const calls=[];let open=false,active='';return {calls,api:Object.freeze({open(n,s){calls.push(['open',n,s]);open=true;active=n;},close(){calls.push(['close']);open=false;},isOpen(){return open;},active(){return active;},scope(){return 'personal';},personalTargets:{gpt:{}}})};}
test('four top tabs follow what 지훈 does: talk, today, asked work, results',()=>{assert.deepEqual(Object.values(S.TABS),['내 비서','오늘','맡긴 일','결과함']);});
test('closed workspace means the office map tab (내 비서) is current',()=>{assert.equal(S.tabFor(false,'work'),'personalChat');assert.equal(S.tabFor(true,'work'),'work');assert.equal(S.tabFor(true,''),'personalChat');});
test('personal chat focuses the fixed chat instead of opening a popup',()=>{const b=fakeBase(),h={chat:0,sync:0};const w=S.wrap(b.api,{chat(){h.chat++;},sync(){h.sync++;}});
 w.open('work','personal');assert.equal(w.isOpen(),true);assert.equal(w.active(),'work');
 w.open('personalChat','personal');assert.equal(w.isOpen(),false);assert.equal(w.active(),'personalChat');assert.equal(h.chat,1);
 assert.deepEqual(b.calls.map(c=>c[0]+':'+(c[1]||'')),['open:work','close:']);});
test('system and all-record chat still use the workspace',()=>{const b=fakeBase();const w=S.wrap(b.api,{chat(){},sync(){}});w.open('personalChat','all');assert.equal(w.isOpen(),true);w.open('chat','system');assert.equal(w.active(),'chat');});
test('wrapper keeps the rest of the HQWorkspace API',()=>{const b=fakeBase();const w=S.wrap(b.api,{chat(){},sync(){}});assert.equal(w.scope(),'personal');assert.equal(w.personalTargets,b.api.personalTargets);assert.equal(w.__shell56,true);assert.ok(Object.isFrozen(w));});
test('V6 consolidated entrypoint keeps workspace and office styles and shell before app',()=>{const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
 assert.ok(html.includes('css/hq-workspace-core-v6.css'));assert.ok(html.includes('css/hq-office-core-v6.css'));
 assert.ok(!html.includes('css/hq-shell-v56.css'));assert.ok(!html.includes('css/hq-single-office-v5.css'));
 assert.ok(html.indexOf('js/hq-shell-v56.js')>=0&&html.indexOf('js/hq-shell-v56.js')<html.indexOf('js/app.js'));});
test('step 2 map cleanup: zone labels, idle sub-role tags and demo buttons hidden',()=>{const css=fs.readFileSync(path.join(__dirname,'..','css','hq-shell-v56.css'),'utf8');
 assert.match(css,/#v5Stage span\.v5-team\{display:none\}/);assert.match(css,/\.v5-actor\[data-role-parent\]\+\.v5-name\{font-size/);assert.match(css,/\.v558-bubble\{top:24%\}/);assert.match(css,/\.v54-camera button:not\(\[data-camera\]\)\{display:none\}/);});
test('step 4 phones: bottom tab bar and hidden closed chat sheet',()=>{const css=fs.readFileSync(path.join(__dirname,'..','css','hq-shell-v56.css'),'utf8');
 assert.match(css,/\.v54-dock-links\{position:fixed;left:0;right:0;bottom:0/);assert.match(css,/visibility:hidden;transition/);});
test('tabs have linkable addresses and the back button maps back to a tab',()=>{assert.equal(S.hashFor('daily'),'#work');assert.equal(S.hashFor('aireport'),'#report');assert.equal(S.hashFor('work'),'#aiwork');assert.equal(S.hashFor('reports'),'#files');assert.equal(S.hashFor('personalChat'),'');
 assert.equal(S.viewFromHash('#files'),'reports');assert.equal(S.hashFor('asks'),'#asks');assert.equal(S.viewFromHash('#asks'),'asks');assert.equal(S.viewFromHash('#report'),'aireport');assert.equal(S.viewFromHash('#work'),'daily');assert.equal(S.viewFromHash(''),'personalChat');assert.equal(S.viewFromHash('#live'),'personalChat');});
test('전체 메뉴 groups every former menu entry and shows live counts',()=>{const g=S.toolGroups({approval:2,qa:1,unread:4},[{href:'https://app.notion.com/p/x',label:'작업실'}]);const ids=g.flatMap(x=>x.items.map(i=>i.id||i.href));
 for(const id of ['work','approval','daily','asks','aireport','memo','meeting','reports','system','chat','org','crew','quota'])assert.ok(ids.includes(id),id);
 assert.equal(g.flatMap(x=>x.items).find(i=>i.id==='approval').sub,'결재 2 · 검수 1');assert.equal(S.viewFromHash('#menu'),'tools');assert.equal(S.hashFor('tools'),'#menu');
 const html=S.toolsHTML(S.toolGroups({},[{href:'https://a"b',label:'<x>'}]));assert.ok(!html.includes('<x>'));assert.ok(html.includes('&lt;x&gt;'));});
test('dark mode: shell tokens are redefined for data-theme=dark and the header gets a theme button',()=>{const css=fs.readFileSync(path.join(__dirname,'..','css','hq-shell-v56.css'),'utf8'),js=fs.readFileSync(path.join(__dirname,'..','js','hq-shell-v56.js'),'utf8');
 const dark=css.match(/html\.hq-shell56\[data-theme="dark"\]\{([^}]*)\}/);assert.ok(dark);for(const t of ['--g-ground','--g-surface','--g-label','--g-sep','--g-pri','--g-glass'])assert.ok(dark[1].includes(t+':'),t);
 assert.ok(!/background:rgba\(255,255,255,\.8/.test(css));assert.match(js,/hq-theme-btn/);assert.match(js,/'hq-theme'/);});
test('phones: work board lets lanes take their natural height',()=>{const css=fs.readFileSync(path.join(__dirname,'..','css','hq-shell-v56.css'),'utf8');assert.match(css,/#viewWork \.board--wide\{flex:none;overflow:visible;grid-template-rows:none/);});

test('every menu view has a canonical address; scope survives history',()=>{
 for(const name of ['daily','asks','aireport','work','reports','approval','meeting','memo','system','chat','org','crew','quota','personal','personalChat'])for(const scope of ['personal','system','all']){
  const route=S.routeFromHash(S.hashFor(name,scope));assert.deepEqual(route,{name,scope},name+':'+scope);
 }
 assert.deepEqual(S.routeFromHash('#quota'),{name:'quota',scope:'system'});
 assert.deepEqual(S.routeFromHash('#files?scope=all'),{name:'reports',scope:'all'});
 assert.deepEqual(S.routeFromHash('#bad?scope=system'),{name:'personalChat',scope:'personal'});
 assert.deepEqual(S.routeFromHash('#quota?scope=bogus'),{name:'quota',scope:'system'});
});
test('unconfirmed counts never become zero and menu destinations remain reachable',()=>{
 const g=S.toolGroups({approval:2,qa:null},[]);
 assert.equal(g.flatMap(x=>x.items).find(i=>i.id==='approval').sub,'결재 2 · 검수 미확인');
 assert.match(S.toolGroups({},[]).flatMap(x=>x.items).find(i=>i.id==='approval').sub,/미확인/);
 const items=g.flatMap(x=>x.items),keys=items.map(x=>x.id||x.href);
 assert.equal(new Set(keys).size,keys.length);
 for(const x of items.filter(x=>x.id&&x.id!=='connect'))assert.equal(S.viewFromHash(S.hashFor(x.id,x.scope||'personal')),x.id); // 연결 설정은 화면이 아니라 설정창을 연다
});

// ── V6.46: 라우트 이름과 화면 이름이 어긋나지 않는다 ─────────────────
test('상황판 이름은 노션 TASK 보드(board.html)에만 쓰고 daily 라우트는 오늘이다',()=>{
 assert.equal(S.TABS.daily,'오늘');
 const items=S.toolGroups({},[]).flatMap(x=>x.items);
 assert.equal(items.find(i=>i.id==='daily').label,'오늘');
 assert.equal(items.find(i=>i.href==='board.html').label,'상황판');
 assert.equal(items.filter(i=>i.label==='상황판').length,1,'상황판 타일은 하나');
});

// ── V6.47: 일상 보고 화면의 접근성 이름·제목도 탭 이름과 같다 ───────────────
test('오늘 화면의 화면 이름과 제목이 탭 이름과 같고 상황판은 비서실 보드에만 남는다',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
 const start=html.indexOf('id="viewDaily"');assert.ok(start>=0,'#viewDaily 가 없다');
 const view=html.slice(html.lastIndexOf('<section',start),html.indexOf('</section>',start));
 assert.match(view,/<section[^>]*aria-label="오늘"/);
 assert.match(view,/<h1>오늘<\/h1>/);
 assert.doesNotMatch(view,/상황판/,'오늘 화면 안에 상황판 이름이 남아 있다');
 const board=fs.readFileSync(path.join(__dirname,'..','board.html'),'utf8');
 assert.match(board,/<h1>상황판<\/h1>/);
});
test('오늘 탭 배지의 접근성 이름은 오늘과 남은 일 건수로 읽힌다',()=>{
 const attrs={},badge={textContent:'',hidden:false,className:''};
 const button={querySelector(){return null;},append(n){this.badge=n;},setAttribute(k,v){attrs[k]=v;}};
 const doc={createElement(){return badge;},querySelector(){return null;},querySelectorAll(sel){return sel.indexOf('[data-dock-view="daily"]')>=0?[button]:[];}};
 const prev={document:global.document,addEventListener:global.addEventListener,HQStatusBoard:global.HQStatusBoard,setTimeout:global.setTimeout};
 const listeners={},later=[];
 global.document=doc;global.addEventListener=(type,fn)=>{listeners[type]=fn;};global.HQStatusBoard={totals(){return {doing:1,open:6};}};global.setTimeout=fn=>{later.push(fn);return 0;};
 try{
  delete require.cache[require.resolve('../js/v6/board-tab.js')];
  require('../js/v6/board-tab.js');
  assert.equal(typeof listeners['hq:board'],'function','hq:board 처리기가 연결되지 않았다');
  listeners['hq:board']({detail:{areas:[]}});
  assert.equal(attrs['aria-label'],'오늘, 남은 일 6건');
  for(const fn of later)fn();
  assert.equal(attrs['aria-label'],'오늘, 남은 일 6건','다시 칠해도 이름이 같아야 한다');
 }finally{global.document=prev.document;global.addEventListener=prev.addEventListener;global.HQStatusBoard=prev.HQStatusBoard;global.setTimeout=prev.setTimeout;}
});

// ── V6.45: 워크스페이스는 화면 안에서 닫을 수 있어야 한다(✕·ESC) ─────────
function fakeShell(){
  const listeners={};
  const dialog={open:true,dataset:{},addEventListener(type,fn){listeners[type]=fn;},close(){this.open=false;if(listeners.close)listeners.close();}};
  const doc={
    activeElement:null,
    addEventListener(type,fn){listeners[type]=fn;},
    documentElement:{classList:{add(){},remove(){},contains(){return false;}}},
    getElementById(id){return id==='hqWorkspaceDialog'?dialog:(id==='hqWorkspaceBody'?{}:(id==='hqWorkspaceMenu'?{querySelectorAll(){return [];}}:null));},
    querySelector(){return null;},
    createComment(){return {};}
  };
  return {dialog,doc,listeners};
}
function bootWorkspace(f){global.document=f.doc;delete require.cache[require.resolve('../js/hq-workspace-v32.js')];const H=require('../js/hq-workspace-v32.js');H.setup({onOpen(){},onClose(){}});return H;}
function escEv(){return {key:'Escape',defaultPrevented:false,isComposing:false,preventDefault(){this.defaultPrevented=true;}};}
test('ESC 를 누르면 열린 워크스페이스가 닫힌다',()=>{const f=fakeShell();bootWorkspace(f);
 assert.equal(typeof f.listeners.keydown,'function','ESC 처리기가 연결되지 않았다');
 const e=escEv();f.listeners.keydown(e);assert.equal(f.dialog.open,false,'ESC 로 닫히지 않았다');assert.equal(e.defaultPrevented,true);});
test('닫힌 상태의 ESC 는 아무것도 건드리지 않는다',()=>{const f=fakeShell();bootWorkspace(f);f.dialog.open=false;const e=escEv();f.listeners.keydown(e);assert.equal(e.defaultPrevented,false);});
test('입력 중 ESC 는 초안을 지키려고 먼저 입력에서 빠져나온다',()=>{const f=fakeShell();bootWorkspace(f);
 let blurred=false;f.doc.activeElement={matches:sel=>sel.indexOf('textarea')>=0,closest:sel=>sel==='#hqWorkspaceDialog'?f.dialog:null,blur(){blurred=true;}};
 f.listeners.keydown(escEv());assert.equal(blurred,true);assert.equal(f.dialog.open,true,'입력 중에 창이 닫혀 초안이 사라졌다');
 f.doc.activeElement=null;f.listeners.keydown(escEv());assert.equal(f.dialog.open,false);});
test('안쪽 대화상자가 열려 있으면 ESC 는 그쪽에 맡긴다',()=>{const f=fakeShell();bootWorkspace(f);
 f.doc.querySelector=sel=>sel.indexOf('dialog[open]')>=0?{}:null;const e=escEv();f.listeners.keydown(e);
 assert.equal(f.dialog.open,true);assert.equal(e.defaultPrevented,false);});
test('셸 CSS 는 닫기 ✕ 를 숨기지 않는다',()=>{for(const file of ['css/hq-shell-v56.css','css/hq-office-core-v6.css']){
 for(const line of fs.readFileSync(path.join(__dirname,'..',file),'utf8').split('\n')){
  if(line.includes('data-ws-close'))assert.ok(!line.includes('display:none'),file+' 가 닫기 ✕ 를 숨긴다: '+line.slice(0,120));}}});
test('배포 번들에도 같은 ESC 처리기가 들어간다',()=>{const marker="if(e.key!=='Escape'||e.defaultPrevented||e.isComposing||!dialog||!dialog.open)return;";
 const source=fs.readFileSync(path.join(__dirname,'..','js/hq-workspace-v32.js'),'utf8'),bundle=fs.readFileSync(path.join(__dirname,'..','js/hq-workspace-core-v6.js'),'utf8');
 assert.ok(source.includes(marker),'원본에 처리기가 없다');assert.ok(bundle.includes(marker),'번들이 원본과 어긋났다');});

// ── V6.56: 탭 이름(일상 보고·AI 업무성과)을 사전에도 하나로 두고, 입력창에 접근성 이름을 둔다 ──
test('하단 탭 사전과 워크스페이스 제목 사전도 오늘·맡긴 일 이름을 쓴다',()=>{
 for(const file of ['js/hq-single-office-v5.js','js/hq-office-core-v6.js','js/hq-workspace-v32.js','js/hq-workspace-core-v6.js']){
  const src=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
  assert.ok(!src.includes("['daily','내 업무']"),file+' 하단 탭 사전에 옛 이름(내 업무)이 남아 있다');
  assert.ok(!src.includes("['aireport','AI 보고']"),file+' 하단 탭 사전에 옛 이름(AI 보고)이 남아 있다');
  assert.ok(!src.includes("daily:'내 업무'"),file+' 제목 사전에 옛 이름(내 업무)이 남아 있다');
 }
 const office=fs.readFileSync(path.join(__dirname,'..','js','hq-single-office-v5.js'),'utf8');
 assert.ok(office.includes("['daily','오늘']"),'하단 탭 사전의 daily 이름이 오늘이 아니다');
 assert.ok(office.includes("['asks','맡긴 일']"),'하단 탭 사전에 맡긴 일이 없다');
 assert.ok(office.includes("['aireport','AI 업무성과']"),'하단 탭 사전의 aireport 이름이 AI 업무성과가 아니다');
 const ws=fs.readFileSync(path.join(__dirname,'..','js','hq-workspace-v32.js'),'utf8');
 assert.ok(ws.includes("daily:'오늘'"),'제목 사전의 daily 이름이 오늘이 아니다');
});
test('사전을 바꾼 번들은 새 캐시 키로 한 번만 불러온다',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
 for(const src of ['js/hq-workspace-core-v6.js?v=677-owner','js/hq-office-core-v6.js?v=690-frame']){
  assert.equal(html.split('"'+src+'"').length-1,1,src+' 를 정확히 한 번 불러와야 한다');
 }
});
test('채팅·메모 입력창은 화면 낭독기에서도 이름으로 읽힌다',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
 const tag=(id)=>{const i=html.indexOf('id="'+id+'"');assert.ok(i>=0,id+' 입력창이 없다');const s=html.lastIndexOf('<',i),e=html.indexOf('>',i);return html.slice(s,e);};
 assert.match(tag('chatInput'),/aria-label="[^"]+"/,'채팅 입력창에 aria-label 이 없다');
 assert.match(tag('memoInput'),/aria-label="[^"]+"/,'메모 입력창에 aria-label 이 없다');
});

// ── V6.60: 자료실 타일은 안 읽은 보고 수를 보여 주고, 누르면 안 읽은 것만 연다고 알린다 ──
test('V6.60 자료실 타일 문구가 안 읽은 보고 수와 누르면 안 읽은 것만 보인다는 말을 함께 담는다',()=>{
 const tile=(c)=>S.toolGroups(c,[]).flatMap(x=>x.items).find(i=>i.id==='reports');
 assert.equal(tile({unread:3}).sub,'안 읽은 보고서 3 · 누르면 안 읽은 것만');
 assert.equal(tile({unread:0}).sub,'받은 답·보고서·노션','0건이면 누르면 안 읽은 것만 이라고 하지 않는다');
 assert.equal(tile({unread:null}).sub,'받은 답·보고서·노션');
 assert.equal(tile({unread:3}).badge,3);
});
test('페이지를 열면 옛 지도 캐릭터가 뒤에 비치지 않고 AI 작업실 채팅도 페이지 칸을 채운다',()=>{const css=fs.readFileSync(path.join(__dirname,'..','css','hq-shell-v56.css'),'utf8');
 assert.match(css,/html\.hq-shell56 #viewMap #hqScene \.hq-role,html\.hq-shell56 #viewMap #hqScene \.hq-role \*\{visibility:hidden!important/);
 assert.match(css,/@media\(min-width:761px\)\{\s*html\.hq-shell56\.hq-v5-active #hqWorkspaceDialog\[open\]:has\(#hqWorkspaceBody #panel\)\{width:auto;max-width:none;height:auto;margin:0\}/);});
