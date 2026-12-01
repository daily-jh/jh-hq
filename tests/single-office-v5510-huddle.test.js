const test=require('node:test');
const assert=require('node:assert/strict');
const office=require('../js/hq-single-office-v5.js');
const roles=require('../js/hq-team-roles.js');
const nav=require('../js/hq-single-nav-v5.js');
const layout=require('../assets/office/backgrounds/single/layout.json');
const now=Date.parse('2026-12-01T07:45:00Z');
const task=(role,parent,status='doing')=>({id:role,title:'['+role+'] 작업',assigneeId:parent,status,createdAt:new Date(now-1000).toISOString(),updatedAt:new Date(now-500).toISOString()});
const tasks=[task('gpt.plan','gpt'),task('gpt.ux','gpt'),task('claude.fe','claude'),task('claude.be','claude')];
const members=[{id:'gpt',status:'online'},{id:'claude',status:'busy'}];
const h=(items=tasks,ms=members,mt={},verified=true)=>office.teamHuddles(layout.actors,items,ms,roles,mt,verified);
test('only two explicit doing roles of same verified connected account gather',()=>{
 const groups=h();assert.equal(Object.keys(groups).length,6);assert.notEqual(groups.gpt.room,groups.claude.room);
 assert.ok(!h([tasks[0]]).gpt);
 assert.ok(!h([tasks[0],{...tasks[1],status:'todo'}]).gpt);
 assert.ok(!h(tasks,[{id:'gpt',status:'offline'}]).gpt);
 assert.ok(!h(tasks,members,{events:{gpt:{joined:true}}}).gpt);
 assert.deepEqual(h(tasks,members,{},false),{});
});
test('each participant has distinct route-tested room point',()=>{
 const n=nav.build(layout),slots=new Set();
 for(const [id,g] of Object.entries(h())){const p=office.huddleSlot(layout,g.room,g.index);assert.ok(p);slots.add(JSON.stringify(p));assert.ok(office.safeRoute(layout,n,layout.actors.find(a=>a.id===id),p,layout.actors.filter(a=>a.id!==id)));}
 assert.equal(slots.size,6);assert.equal(office.huddleSlot(layout,'zone_meeting_a',4),null);
});
test('fresh task priority and completion reactions reflect actual records',()=>{
 const t=tasks[0];assert.equal(office.reactionForTask(t,now).emoji,'😊');
 assert.equal(office.reactionForTask({...t,priority:'high'},now).emoji,'⚡');
 assert.equal(office.reactionForTask({...t,status:'done'},now).emoji,'✅');
 assert.equal(office.reactionForTask({...t,createdAt:new Date(now-900001).toISOString()},now),null);
 assert.equal(office.reactionForTask({...t,createdAt:new Date(now+1).toISOString()},now),null);
});
