const test=require('node:test');
const assert=require('node:assert/strict');
const office=require('../js/hq-single-office-v5.js');
const layout=require('../assets/office/backgrounds/single/layout.json');
const mask={id:'desk1',depthY:.4,polygon:[[.1,.1],[.2,.1],[.2,.2],[.1,.2]]};
const seat={actor:'gpt',target:'home',x:.2,y:.3};
const config=(layers=[mask],seats=[seat],approved=true)=>({occlusion:{approved,layers,seats}});
test('only approved measured foreground layers activate',()=>{
 assert.deepEqual(office.foregroundPlan(layout),[]);
 assert.deepEqual(office.foregroundPlan(config([mask],[seat],false)),[]);
 assert.equal(office.foregroundPlan(config())[0].clip,'polygon(10.000% 10.000%,20.000% 10.000%,20.000% 20.000%,10.000% 20.000%)');
 assert.equal(office.foregroundPlan(config([mask,mask])).length,1);
 for(const invalid of [{...mask,depthY:2},{...mask,polygon:[[.1,.1],[2,.1],[.2,.2]]},{...mask,polygon:[[.1,.1],[.2,.2],[.3,.3]]}])assert.deepEqual(office.foregroundPlan(config([invalid])),[]);
});
test('only one unambiguous approved seat per actor and target',()=>{
 assert.deepEqual(office.measuredSeat(config(),'gpt','home'),{x:.2,y:.3});
 assert.equal(office.measuredSeat(layout,'gpt','home'),null);
 assert.equal(office.measuredSeat(config(),'claude','home'),null);
 assert.equal(office.measuredSeat(config([mask],[seat,seat]),'gpt','home'),null);
});
test('keyboard camera commands are restricted to explicit keys',()=>{
 for(const [key,want] of [['+','in'],['-','out'],['0','reset'],['f','fill'],['ArrowLeft','left'],['Escape',null]])assert.equal(office.cameraKey(key),want);
 assert.equal(typeof office.teamHuddles,'function');assert.equal(typeof office.syncAuditMotion,'function');
});
