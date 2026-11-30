'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const A=require('../js/hq-office-art-v34.js');
const N=require('../js/hq-office-nav-v47.js');
const R=require('../js/hq-team-roles.js');
const G=require('../js/hq-office-geometry-v410.js');
const points=A.floors.flatMap(f=>Object.entries(A.seats).filter(([id])=>id.startsWith(f+'.')).map(([id,v])=>({id,floor:f,local:{x:v[0],y:v[1]}})).concat(R.roles.filter(r=>r.floor===f).flatMap(r=>[{id:r.id+'.home',floor:f,local:r.planHome},{id:r.id+'.work',floor:f,local:r.planWork}]),[{id:f+'.portal',floor:f,local:{x:A.shaft,y:.77}},{id:f+'.corridor',floor:f,local:{x:.4,y:A.corridor}}]));
points.push({id:'lounge',floor:'1f',local:{x:.7,y:.86}});
function near(a,b){return Math.abs(a.x-b.x)<1e-8&&Math.abs(a.y-b.y)<1e-8;}
test('49 calibrated rectangles; IDs unique per floor, bounded and positive',()=>{
 assert.deepEqual(A.floors.map(f=>G.obstacles(f).length),[14,16,19]);
 for(const f of A.floors){const rs=G.obstacles(f);assert.equal(new Set(rs.map(r=>r.id)).size,rs.length);for(const r of rs)assert.ok(r.x>=0&&r.y>=0&&r.w>0&&r.h>0&&r.x+r.w<=1+1e-8&&r.y+r.h<=1+1e-8);}
});
for(const from of points)for(const to of points){if(from===to)continue;test(from.id+' -> '+to.id,()=>{
 const route=G.route(from,to);assert.ok(route&&route.length);
 let floor=from.floor,prev=from.local,lifts=0,first=true;
 for(let i=0;i<route.length;i++){
  const q=route[i];
  if(q.kind==='lift'){assert.ok(q.floor!==floor&&near(prev,q.local)&&Math.abs(q.local.x-A.shaft)<1e-8);floor=q.floor;prev=q.local;lifts++;first=true;continue;}
  assert.equal(q.floor,floor);
  const rs=G.obstacles(floor),last=i===route.length-1||route[i+1].kind==='lift';
  assert.ok(N.clear(prev,q.local,rs.filter(r=>r.kind==='wall'),false,false));
  assert.ok(N.clear(prev,q.local,rs.filter(r=>r.kind==='furniture'),first,last));
  first=false;prev=q.local;
 }
 assert.equal(floor,to.floor);assert.ok(near(prev,to.local));assert.equal(lifts,from.floor===to.floor?0:1);
});}
test('invalid wall endpoint is rejected, not treated as a seat',()=>{assert.equal(G.segment('3f',{x:268/856,y:.5},[{x:.45,y:.7}]),null);assert.equal(G.segment('3f',{x:.45,y:.7},[{x:268/856,y:.5}]),null);});
test('same-room desk obstruction is repaired with a detour',()=>{const from={x:.10,y:.5},to={x:.29,y:.5};const route=G.segment('3f',from,[to]);assert.ok(route.length>1);});
test('invalid floors and out-of-range endpoints fail closed',()=>{assert.equal(G.route({floor:'9f'},{floor:'3f'}),null);assert.equal(G.segment('1f',{x:-.1,y:.5},[{x:.5,y:.5}]),null);});
