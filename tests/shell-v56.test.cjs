'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),S=require('../js/hq-shell-v56.js');
function fakeBase(){const calls=[];let open=false,active='';return {calls,api:Object.freeze({open(n,s){calls.push(['open',n,s]);open=true;active=n;},close(){calls.push(['close']);open=false;},isOpen(){return open;},active(){return active;},scope(){return 'personal';},personalTargets:{gpt:{}}})};}
test('four top tabs keep the V6 menu order (상황판 replaces 내 업무)',()=>{assert.deepEqual(Object.values(S.TABS),['내 비서','상황판','AI 업무성과','자료실']);});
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
 assert.equal(S.viewFromHash('#files'),'reports');assert.equal(S.viewFromHash('#daily'),'aireport');assert.equal(S.viewFromHash('#work'),'daily');assert.equal(S.viewFromHash(''),'personalChat');assert.equal(S.viewFromHash('#live'),'personalChat');});
test('전체 메뉴 groups every former menu entry and shows live counts',()=>{const g=S.toolGroups({approval:2,qa:1,unread:4},[{href:'https://app.notion.com/p/x',label:'작업실'}]);const ids=g.flatMap(x=>x.items.map(i=>i.id||i.href));
 for(const id of ['work','approval','daily','aireport','memo','meeting','reports','system','chat','org','crew','quota'])assert.ok(ids.includes(id),id);
 assert.equal(g[0].items[1].sub,'결재 2 · 검수 1');assert.equal(S.viewFromHash('#menu'),'tools');assert.equal(S.hashFor('tools'),'#menu');
 const html=S.toolsHTML(S.toolGroups({},[{href:'https://a"b',label:'<x>'}]));assert.ok(!html.includes('<x>'));assert.ok(html.includes('&lt;x&gt;'));});
test('dark mode: shell tokens are redefined for data-theme=dark and the header gets a theme button',()=>{const css=fs.readFileSync(path.join(__dirname,'..','css','hq-shell-v56.css'),'utf8'),js=fs.readFileSync(path.join(__dirname,'..','js','hq-shell-v56.js'),'utf8');
 const dark=css.match(/html\.hq-shell56\[data-theme="dark"\]\{([^}]*)\}/);assert.ok(dark);for(const t of ['--g-ground','--g-surface','--g-label','--g-sep','--g-pri','--g-glass'])assert.ok(dark[1].includes(t+':'),t);
 assert.ok(!/background:rgba\(255,255,255,\.8/.test(css));assert.match(js,/hq-theme-btn/);assert.match(js,/'hq-theme'/);});
test('phones: work board lets lanes take their natural height',()=>{const css=fs.readFileSync(path.join(__dirname,'..','css','hq-shell-v56.css'),'utf8');assert.match(css,/#viewWork \.board--wide\{flex:none;overflow:visible;grid-template-rows:none/);});

test('every menu view has a canonical address; scope survives history',()=>{
 for(const name of ['daily','aireport','work','reports','approval','meeting','memo','system','chat','org','crew','quota','personal','personalChat'])for(const scope of ['personal','system','all']){
  const route=S.routeFromHash(S.hashFor(name,scope));assert.deepEqual(route,{name,scope},name+':'+scope);
 }
 assert.deepEqual(S.routeFromHash('#quota'),{name:'quota',scope:'system'});
 assert.deepEqual(S.routeFromHash('#files?scope=all'),{name:'reports',scope:'all'});
 assert.deepEqual(S.routeFromHash('#bad?scope=system'),{name:'personalChat',scope:'personal'});
 assert.deepEqual(S.routeFromHash('#quota?scope=bogus'),{name:'quota',scope:'system'});
});
test('unconfirmed counts never become zero and menu destinations remain reachable',()=>{
 const g=S.toolGroups({approval:2,qa:null},[]);
 assert.equal(g[0].items[1].sub,'결재 2 · 검수 미확인');
 assert.match(S.toolGroups({},[])[0].items[1].sub,/미확인/);
 const items=g.flatMap(x=>x.items),keys=items.map(x=>x.id||x.href);
 assert.equal(new Set(keys).size,keys.length);
 for(const x of items.filter(x=>x.id))assert.equal(S.viewFromHash(S.hashFor(x.id,x.scope||'personal')),x.id);
});
