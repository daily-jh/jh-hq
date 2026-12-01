'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),S=require('../js/hq-shell-v56.js');
function fakeBase(){const calls=[];let open=false,active='';return {calls,api:Object.freeze({open(n,s){calls.push(['open',n,s]);open=true;active=n;},close(){calls.push(['close']);open=false;},isOpen(){return open;},active(){return active;},scope(){return 'personal';},personalTargets:{gpt:{}}})};}
test('four top tabs keep the V6 menu order',()=>{assert.deepEqual(Object.values(S.TABS),['내 비서','내 업무','일상 보고','내 자료']);});
test('closed workspace means the office map tab (내 비서) is current',()=>{assert.equal(S.tabFor(false,'work'),'personalChat');assert.equal(S.tabFor(true,'work'),'work');assert.equal(S.tabFor(true,''),'personalChat');});
test('personal chat focuses the fixed chat instead of opening a popup',()=>{const b=fakeBase(),h={chat:0,sync:0};const w=S.wrap(b.api,{chat(){h.chat++;},sync(){h.sync++;}});
 w.open('work','personal');assert.equal(w.isOpen(),true);assert.equal(w.active(),'work');
 w.open('personalChat','personal');assert.equal(w.isOpen(),false);assert.equal(w.active(),'personalChat');assert.equal(h.chat,1);
 assert.deepEqual(b.calls.map(c=>c[0]+':'+(c[1]||'')),['open:work','close:']);});
test('system and all-record chat still use the workspace',()=>{const b=fakeBase();const w=S.wrap(b.api,{chat(){},sync(){}});w.open('personalChat','all');assert.equal(w.isOpen(),true);w.open('chat','system');assert.equal(w.active(),'chat');});
test('wrapper keeps the rest of the HQWorkspace API',()=>{const b=fakeBase();const w=S.wrap(b.api,{chat(){},sync(){}});assert.equal(w.scope(),'personal');assert.equal(w.personalTargets,b.api.personalTargets);assert.equal(w.__shell56,true);assert.ok(Object.isFrozen(w));});
test('index loads the shell after the V5 stylesheet and before the app scripts',()=>{const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
 assert.ok(html.indexOf('css/hq-shell-v56.css')>html.indexOf('css/hq-single-office-v5.css'));assert.ok(html.indexOf('js/hq-shell-v56.js')<html.indexOf('js/app.js'));});
test('step 2 map cleanup: zone labels, idle sub-role tags and demo buttons hidden',()=>{const css=fs.readFileSync(path.join(__dirname,'..','css','hq-shell-v56.css'),'utf8');
 assert.match(css,/#v5Stage span\.v5-team\{display:none\}/);assert.match(css,/data-role-assignment\]:not\(\[data-role-assignment=doing\]\):not\(\[data-role-assignment=todo\]\)/);assert.match(css,/\.v54-camera button:not\(\[data-camera\]\)\{display:none\}/);});
test('step 4 phones: bottom tab bar and hidden closed chat sheet',()=>{const css=fs.readFileSync(path.join(__dirname,'..','css','hq-shell-v56.css'),'utf8');
 assert.match(css,/\.v54-dock-links\{position:fixed;left:0;right:0;bottom:0/);assert.match(css,/visibility:hidden;transition/);});
test('tabs have linkable addresses and the back button maps back to a tab',()=>{assert.equal(S.hashFor('work'),'#work');assert.equal(S.hashFor('reports'),'#files');assert.equal(S.hashFor('personalChat'),'');
 assert.equal(S.viewFromHash('#files'),'reports');assert.equal(S.viewFromHash('#daily'),'daily');assert.equal(S.viewFromHash(''),'personalChat');assert.equal(S.viewFromHash('#live'),'personalChat');});
