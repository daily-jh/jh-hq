'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const html=read('index.html'),app=read('js/app.js'),engine=read('js/hq-engine.js');
test('integrated scripts and styles load before scene',()=>{for(const s of ['hq-evidence-v31','hq-route-v31','plush-office-v3','hq-viewport-v31'])assert.ok(html.includes('js/'+s+'.js')&&html.indexOf('js/'+s+'.js')<html.indexOf('js/hq-engine.js'));
 /* V6: v31 스타일은 css/hq-workspace-core-v6.css 번들로 배포된다 — 원본이 번들에 들어 있는지 본다. */
 const css=read('css/hq-workspace-core-v6.css');assert.ok(html.indexOf('css/hq-workspace-core-v6.css')>0);
 for(const s of ['hq-viewport-v31.css','hq-workflow-v31.css'])assert.ok(css.includes('/* Source: css/'+s+' */'),s);});
test('viewport and legacy focus cannot stack',()=>{/* V4.5(45-follow)에서 mount 4번째 인자 onManual(=stopFollow)이 붙었다 — 현행 호출과 대조한다 */assert.ok(engine.includes('HQViewport.mount(D.stage,D.frame,D.tools,stopFollow)'));assert.ok(engine.includes('var allowFocus = !window.HQViewport'));assert.ok(!engine.includes('Array.isArray(window.HQ_LIVE_EVENTS)'));});
test('AWS load failure and reset never seed demo',()=>{assert.ok(app.includes("state = HQDB.getMode()==='office_api'?emptyOfficeState():seedState()"));assert.ok(app.includes('데모 초기화는 로컬 데모 모드에서만'));});
const source=app.slice(app.indexOf('  function auditRecord('),app.indexOf('  function pollServerAudit('));
const record=new Function('findMember',source+';return auditRecord;')(id=>({name:id}));
const event={event_id:'e1',occurred_at:'2026-11-30T00:00:00Z',actor:'gpt',aggregate_id:'r42',type:'report.qa'};
test('server audit links report without exposing payload',()=>{assert.equal(record({...event,payload:{secret:'secret'}}).reportId,'r42');assert.ok(!record({...event,payload:{secret:'secret'}}).text.includes('secret'));});
test('unknown or malformed events never imply actual work',()=>{assert.equal(record({...event,type:'job.started'}),null);assert.equal(record({...event,occurred_at:'bad'}),null);});
