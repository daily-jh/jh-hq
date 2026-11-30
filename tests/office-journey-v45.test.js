'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const G=require('../js/hq-office-game-v40.js');
const T=require('../js/hq-team-roles.js');
const A=require('../js/hq-office-art-v34.js');
const V=require('../js/hq-viewport-v31.js');
const portals=Object.fromEntries(A.floors.map(f=>[f,{plan:{x:A.shaft,y:.77},legacy:{x:.48,y:.5}}]));
const planner=(floor,view,from,to)=>view==='plan'?A.route({floor,local:from},{floor,local:to}).map(p=>p.local):[to];
function finish(j){for(let i=0;i<20&&j.stage!=='arrived'&&j.stage!=='blocked';i++)G.stepJourney(j,0,'off',portals,planner);}
test('all independent staff visit another floor and return',()=>{
 for(const r of T.roles){const home={floor:r.floor,plan:r.planHome,legacy:r.home},rest={floor:'1f',plan:{x:.70,y:.86},legacy:{x:.73,y:.452}};
 const j=G.journey(G.createNpc(home),r.floor);
 G.routeJourney(j,'rest',rest,portals,planner);G.stepJourney(j,0,'off',portals,planner);
 assert.equal(j.stage,'lift');assert.equal(j.floor,r.floor);finish(j);assert.equal(j.floor,'1f');assert.equal(G.journeyPhase(j),'rest');
 G.routeJourney(j,'home',home,portals,planner);finish(j);assert.equal(j.floor,r.floor);assert.equal(G.journeyPhase(j),'home');assert.deepEqual(j.npc.positions.plan,home.plan);
 }
});
test('work preempts rest during elevator travel without teleporting',()=>{
 const r=T.roles[0],home={floor:r.floor,plan:r.planHome,legacy:r.home},rest={floor:'1f',plan:{x:.7,y:.86},legacy:{x:.73,y:.452}},work={floor:r.floor,plan:r.planWork,legacy:r.work};
 const j=G.journey(G.createNpc(home),r.floor);G.routeJourney(j,'rest',rest,portals,planner);G.stepJourney(j,0,'off',portals,planner);
 G.routeJourney(j,'work',work,portals,planner);assert.equal(j.floor,r.floor);assert.equal(j.stage,'lift');finish(j);assert.equal(j.floor,r.floor);assert.equal(G.journeyPhase(j),'work');
});
test('unavailable path stays blocked; camera remains bounded',()=>{
 const home={floor:'3f',plan:{x:.1,y:.1},legacy:{x:.1,y:.1}},j=G.journey(G.createNpc(home),'3f');
 G.routeJourney(j,'rest',{floor:'1f',plan:{x:.7,y:.8},legacy:{x:.7,y:.8}},portals,()=>null);
 assert.equal(j.stage,'blocked');assert.equal(j.floor,'3f');
 const cam=V.bound({z:1.65,x:999,y:-999},{w:300,h:400,frameW:300,frameH:400});
 assert.ok(cam.x<=98&&cam.y>=-130);
});
