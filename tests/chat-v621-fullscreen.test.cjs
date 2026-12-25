'use strict';
/* V6.21 — fullscreen chat: tab order, focus return, reading position, index meta line. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const C=require('../js/hq-chat-v65.js'),js=read('js/hq-chat-v65.js'),css=read('css/hq-v65.css'),html=read('index.html');

test('question index keeps its right-hand grid slot but precedes the log in the DOM',()=>{assert.match(js,/chat\.classList\.add\('v620-wide'\);log\.before\(side\)/);assert.ok(!/chat\.append\(side\)/.test(js),'aside must not be appended after the log');assert.match(css,/\.v620-wide>\.v620-chat-side\{grid-column:2;grid-row:2/);assert.match(css,/#homeChatLog\{grid-column:1;grid-row:2/);});

test('user close (ESC / scrim) returns focus to the toggle, initial state does not',()=>{assert.match(js,/e\.key==='Escape'&&isFull\(\).*setFull\(false,\{focus:true\}\)/);assert.match(js,/scrim\.addEventListener\('click',function\(\)\{setFull\(false,\{focus:true\}\);\}\)/);assert.match(js,/setFull\(false,\{\}\);/);assert.match(js,/if\(!on&&opts&&opts\.focus\)focusToggle\(\)/);assert.match(js,/ae\.closest\('#hqShellChat'\)\)return/);});

test('closing keeps the reading position instead of jumping to the newest message',()=>{assert.ok(!/log\.scrollTop=log\.scrollHeight/.test(js));assert.match(js,/anchor=log\?captureAnchor\(log\):null/);assert.match(js,/applyAnchor\(log,anchor\)/);assert.match(js,/requestAnimationFrame/);});

test('index item adds one waiting/time line built from the card meta',()=>{assert.match(js,/line\.className='v620-toc-meta'/);assert.match(js,/row\.line=threadLine\(\{status:status,waiting:row\.waiting,answered:row\.answered,time:row\.time,today:today\}\)/);assert.match(css,/\.v620-toc-meta\{[^}]*nowrap[^}]*ellipsis/);});

test('index items grow to show all three lines instead of clipping to 44px',()=>{assert.match(css,/\.v620-thread-index button\{[^}]*align-self:start/);assert.match(css,/\.v620-thread-index button span\{[^}]*max-height:2\.8em[^}]*overflow:hidden/);assert.match(css,/\.v620-thread-index\{[^}]*grid-auto-rows:max-content/);});

test('thread line shows waiting people and the latest time',()=>{
 assert.equal(C.threadLine({status:'진행 중',waiting:2,answered:1,time:'2026-12-05 03:12',today:'2026-12-05'}),'응답 대기 2명 · 03:12');
 assert.equal(C.threadLine({status:'진행 중',waiting:0,answered:3,time:'2026-12-05 03:12',today:'2026-12-05'}),'답 3명 · 03:12');
 assert.equal(C.threadLine({status:'진행 중',waiting:0,answered:0,time:'2026-12-05 03:12',today:'2026-12-05'}),'답 없음 · 03:12');
 assert.equal(C.threadLine({status:'완료',waiting:0,answered:2,time:'2026-12-04 22:40',today:'2026-12-05'}),'완료 · 12-04 22:40');
 assert.equal(C.threadLine({status:'보류',waiting:0,answered:0,time:'2025-12-31 09:05',today:'2026-12-05'}),'보류 · 2025-12-31 09:05');
 assert.equal(C.threadLine({status:'진행 중',waiting:0,answered:0,time:''}),'답 없음');
});

test('short clock keeps today short and older days dated',()=>{
 assert.equal(C.shortClock('2026-12-05 03:12','2026-12-05'),'03:12');
 assert.equal(C.shortClock('2026-12-04 22:40','2026-12-05'),'12-04 22:40');
 assert.equal(C.shortClock('2025-12-31 09:05','2026-12-05'),'2025-12-31 09:05');
});

test('scroll restore clamps into the scrollable range',()=>{
 assert.equal(C.clampScroll(5820,8013,731),5820);
 assert.equal(C.clampScroll(9999,8013,731),7282);
 assert.equal(C.clampScroll(-40,8013,731),0);
 assert.equal(C.clampScroll(120,400,731),0);
 assert.equal(C.clampScroll('x',8013,731),0);
});

test('cache busting moves with the new version',()=>{
 assert.match(html,/css\/hq-v65\.css\?v=6\.21/);
 assert.match(html,/js\/hq-chat-v65\.js\?v=679-quick/);
 assert.ok(html.indexOf('hq-chat-v65.js')>html.indexOf('hq-v65.css'));
});
