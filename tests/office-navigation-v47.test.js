'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const N=require('../js/hq-office-nav-v47.js');
const box={x:.3,y:.3,w:.4,h:.4},p={x:.1,y:.5},q={x:.9,y:.5};
test('registered obstacle is bypassed without crossing the interior',()=>{
 assert.equal(N.crosses(p,q,box),true);
 const route=N.repair(p,[q],[box],1);
 assert.ok(route.length>1);
 assert.ok(route.every((v,i)=>N.clear(i?route[i-1]:p,v,[box],false,false)));
 assert.deepEqual(route.at(-1),q);
});
test('explicit desk or seat endpoints can exit or enter their own obstacle',()=>{
 const seat={x:.4,y:.4};
 assert.ok(N.repair(seat,[seat,q],[box],1));
 assert.ok(N.repair(q,[seat],[box],1));
 assert.equal(N.repair(p,[{x:2,y:.2}],[box],1),null);
});
test('local traffic permits separation and waits instead of closing the gap',()=>{
 assert.equal(N.mayStep(p,p,[p],1),true);
 assert.equal(N.mayStep({x:.1,y:.1},{x:.12,y:.1},[{x:.13,y:.1}],1,.026),false);
 assert.equal(N.mayStep({x:.1,y:.1},{x:.09,y:.1},[{x:.101,y:.1}],1,.026),true);
});
test('all four walking directions use original poses',()=>{
 assert.equal(N.direction(p,q,1),'walk/right');
 assert.equal(N.direction(q,p,1),'walk/left');
 assert.equal(N.direction(p,{x:.1,y:.9},1),'walk/front');
 assert.equal(N.direction(p,{x:.1,y:.1},1),'walk/back');
 assert.equal(N.direction(p,p,1),null);
});
