const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../js/hq-office-v6.js');
const actor = (id,left,top,width=20,height=20,off=false) => ({id,off,rect:{left,top,right:left+width,bottom:top+height,width,height}});
test('proximity picks the nearest visible sprite within screen pixel tolerance',()=>{
  const items=[actor('gpt',10,10),actor('claude',40,10),actor('hidden',32,10,5,20,true)];
  assert.equal(V.nearbyActor(items,33,20,7),'gpt');
  assert.equal(V.nearbyActor(items,38,20,7),'claude');
  assert.equal(V.nearbyActor(items,0,0,7),null);
  assert.equal(V.nearbyActor(items,33,20,2),null);
});
test('pointer identity, drag excursion, and release distance protect against accidental commands',()=>{
  const p={pointerId:3,x:10,y:10,dragged:false};
  assert.equal(V.isPickTap(p,{pointerId:3,clientX:14,clientY:14}),true);
  assert.equal(V.isPickTap(p,{pointerId:4,clientX:10,clientY:10}),false);
  assert.equal(V.isPickTap({...p,dragged:true},{pointerId:3,clientX:10,clientY:10}),false);
  assert.equal(V.isPickTap(p,{pointerId:3,clientX:25,clientY:10}),false);
});
test('hover and selection synchronize sprite and nameplate, clearing old target',()=>{
  function node(){const set=new Set();return {set,classList:{add:c=>set.add(c),remove:c=>set.delete(c)},setAttribute(){}};}
  const a={el:node(),chip:node()},b={el:node(),chip:node()};
  const s={state:{a,b}};
  V.Scene.prototype.markActor.call(s,'hover','a');
  V.Scene.prototype.markActor.call(s,'hover','b');
  assert.equal(a.el.set.has('v6-hover'),false);
  assert.equal(b.chip.set.has('v6-hover'),true);
  V.Scene.prototype.markActor.call(s,'selected','b');
  assert.equal(b.el.set.has('v6-selected'),true);
  V.Scene.prototype.markActor.call(s,'selected',null);
  assert.equal(b.chip.set.has('v6-selected'),false);
});
