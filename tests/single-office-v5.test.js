const assert=require('node:assert/strict');
const test=require('node:test');
const v5=require('../js/hq-single-office-v5.js');
test('Seoul time and fixed three moods',()=>{assert.equal(v5.seoulHour(new Date('2026-12-01T00:00:00Z')),9);assert.equal(v5.mood(6),'morning');assert.equal(v5.mood(11),'day');assert.equal(v5.mood(18),'evening');assert.equal(v5.mood(0),'evening');});
test('approved 4:3 master only; no placeholder asset or duplicate actor',()=>{let c={approved:true,width:1600,height:1200,image:'assets/office/backgrounds/single/master.webp',actors:[{id:'gpt',name:'GPT',image:'assets/avatar-gpt.png',x:.5,y:.5,h:.1}],labels:[]};assert.equal(v5.valid(c),true);assert.equal(v5.valid({...c,approved:false}),false);assert.equal(v5.valid({...c,width:1500}),false);assert.equal(v5.valid({...c,image:'https://example.com/a.webp'}),false);assert.equal(v5.valid({...c,actors:[...c.actors,...c.actors]}),false);assert.equal(v5.valid({...c,actors:[{...c.actors[0],x:1.1}]}),false);});
