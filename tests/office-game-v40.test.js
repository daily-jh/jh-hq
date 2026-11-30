'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const G=require('../js/hq-office-game-v40.js');
const T=require('../js/hq-team-roles.js');
const A=require('../js/hq-office-art-v34.js');
const now=Date.parse('2026-11-30T11:00:00Z');
const msg=(text,extra={})=>({id:'501',authorId:'jihun',at:new Date(now-1000).toISOString(),text,...extra});
test('work index uses confirmed recent owner messages and active tasks only',()=>{
 assert.equal(Object.keys(G.workIndex([],[msg('@전체 업무 점검')],now,T.instructions,true)).length,6);
 assert.equal(Object.keys(G.workIndex([],[msg('@전체 업무 점검')],now,T.instructions,false)).length,0);
 assert.equal(G.workIndex([{status:'doing',assigneeId:'pickle1'}],[msg('@피클1 점검')],now,T.instructions,true).pickle1,'working');
 assert.equal(Object.keys(G.workIndex([],[msg('@피클2 여행',{id:'msg_x'})],now,T.instructions,true)).length,0);
 assert.equal(Object.keys(G.workIndex([{status:'done',title:'여행',assigneeId:'pickle2',updatedAt:new Date(now).toISOString()}],[msg('@피클2 여행')],now,T.instructions,true)).length,0);
});
test('work and meetings take precedence over simulated leisure',()=>{
 assert.equal(G.activity({id:'gpt',status:'meeting'},'working',true),'meeting');
 assert.equal(G.mayVisit({id:'gpt',status:'idle'},'assigned',false),false);
 assert.equal(G.mayVisit({id:'gpt',status:'online',scenePlaceholder:true},null,false),false);
 assert.equal(G.mayVisit({id:'gpt',status:'idle'},null,false),true);
 assert.equal(G.nextVisitor(['c','a','b'],'b'),'c');
 assert.equal(G.nextVisitor(['a','b','c'],'c'),'a');
});
test('all six original staff routes reach work and return in plan coordinates',()=>{
 assert.equal(new Set(T.roles.map(r=>r.art)).size,6);
 for(const r of T.roles){
  const home={plan:r.planHome,legacy:r.home},work={plan:r.planWork,legacy:r.work};
  const npc=G.createNpc(home);
  const planner=(v,from,to)=>v==='plan'?A.route({floor:r.floor,local:from},{floor:r.floor,local:to}).map(p=>p.local):[to];
  G.setGoal(npc,'work',work,planner);
  assert.equal(npc.failed,false);
  G.advance(npc,.1,'full');
  const elapsed=npc.elapsed;
  G.setGoal(npc,'work',work,planner);
  assert.equal(npc.elapsed,elapsed);
  G.advance(npc,0,'off');
  assert.equal(npc.phase,'work');
  assert.ok(Math.abs(npc.positions.plan.x-work.plan.x)<.00001);
  G.setGoal(npc,'home',home,planner);
  G.advance(npc,0,'off');
  assert.equal(npc.phase,'home');
  assert.ok(Math.abs(npc.positions.plan.y-home.plan.y)<.00001);
 }
});
test('retargeting preserves location and unavailable routes fail closed',()=>{
 const home={plan:{x:.1,y:.1},legacy:{x:.1,y:.1}},work={plan:{x:.8,y:.8},legacy:{x:.8,y:.8}};
 const n=G.createNpc(home),planner=(v,from,to)=>[{x:from.x,y:to.y},to];
 G.setGoal(n,'work',work,planner);G.advance(n,.1,'full');
 const prev={...n.positions.plan};G.setGoal(n,'home',home,planner);
 assert.deepEqual(n.positions.plan,prev);assert.equal(n.phase,'returning');
 const blocked=G.createNpc(home);G.setGoal(blocked,'work',work,()=>null);
 assert.equal(blocked.phase,'blocked');assert.equal(blocked.positions.plan.x,.1);
});
