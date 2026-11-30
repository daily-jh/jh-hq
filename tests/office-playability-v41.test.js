'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const G=require('../js/hq-office-game-v40.js');
const T=require('../js/hq-team-roles.js');
test('fixed desks remain fixed and nearby staff get bounded display offsets',()=>{
 const points=[{id:'gpt',x:.5,y:.5,fixed:true,radius:13},{id:'gpt.plan',x:.5,y:.5,radius:12,priority:20},{id:'gpt.ux',x:.5,y:.5,radius:12}];
 const before=JSON.stringify(points),result=G.spread(points,700,500);
 assert.equal(result.gpt.dx,0);assert.equal(result.gpt.dy,0);
 assert.ok(Math.hypot(result['gpt.plan'].dx,result['gpt.plan'].dy)>=25);
 assert.ok(Object.values(result).every(p=>Math.hypot(p.dx,p.dy)<=36.00001));
 assert.equal(JSON.stringify(points),before);
 assert.deepEqual(G.spread(points.slice().reverse(),700,500),result);
});
test('dense maps do not drop any of the thirteen characters',()=>{
 const points=Array.from({length:13},(_,i)=>({id:String(i),x:.5,y:.5}));
 assert.equal(Object.keys(G.spread(points,80,80)).length,13);
});
test('all six independent roles belong to an existing signed team',()=>{
 assert.equal(new Set(T.roles.map(r=>r.art)).size,6);
 assert.ok(T.roles.every(r=>T.signs[r.floor].some(s=>s.text===r.team)));
 assert.equal(Object.values(T.signs).flat().length,9);
});
