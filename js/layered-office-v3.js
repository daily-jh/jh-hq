/* Reference composition validator. Metadata checks only; actual artwork and collision QA remain required. */
(function(root){
'use strict';
function assert(ok,msg){if(!ok)throw Error(msg)}
function unique(rows,key){var m=new Map();rows.forEach(r=>{assert(r&&typeof r[key]==='string'&&r[key]&&!m.has(r[key]),'duplicate/missing '+key);m.set(r[key],r)});return m}
function coord(v){return typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1}
function point(p){return p&&coord(p.x)&&coord(p.y)}
function validate(scene,assets){
 assert(scene&&Array.isArray(scene.objects)&&Array.isArray(scene.actors),'invalid scene');
 var catalog=unique(assets,'id'),objects=unique(scene.objects,'id'),actors=unique(scene.actors,'id'),seats=new Map(),seatUse=new Map();
 var bg=catalog.get(scene.background);
 assert(bg&&bg.kind==='shell'&&bg.approved===true&&bg.containsMovableFurniture===false&&bg.containsActor===false,'background must be approved empty shell');
 var items=[];
 objects.forEach(o=>{
  assert(point(o.ground),'invalid object anchor');
  var art=catalog.get(o.asset);
  assert(art&&art.kind==='furniture'&&art.approved===true&&art.containsActor===false,'invalid furniture asset');
  assert(Array.isArray(art.variants),'furniture variants missing');
  var v=art.variants.find(x=>x.direction===o.direction);
  assert(v,'unsupported furniture direction');
  assert((typeof v.whole==='string'&&!v.back&&!v.front)||(!v.whole&&typeof v.back==='string'&&typeof v.front==='string'&&v.back!==v.front),'exclusive whole or back/front required');
  assert(Array.isArray(o.seats),'missing seats');
  o.seats.forEach(s=>{
   assert(s&&typeof s.id==='string'&&s.id&&!seats.has(s.id)&&point(s.anchor),'invalid or duplicate seat');
   seats.set(s.id,{object:o,seat:s});
  });
  items.push({id:o.id,kind:'furniture',groundY:o.ground.y,parts:v.whole?[v.whole]:[v.back,v.front],mode:v.whole?'whole':'split'});
 });
 actors.forEach(a=>{
  var art=catalog.get(a.asset);
  assert(art&&art.kind==='actor'&&art.approved===true&&art.containsFurniture===false,'actor must not contain furniture');
  assert(point(a.ground)&&['walking','standing','reserved','seated','leaving'].includes(a.state),'invalid actor state');
  if(a.state==='seated'||a.state==='reserved'||a.state==='leaving'){
   assert(seats.has(a.seatId)&&!seatUse.has(a.seatId),'invalid or occupied seat');
   seatUse.set(a.seatId,a.id);
  }else assert(!a.seatId,'standing or walking actor cannot occupy seat');
  var seated=a.state==='seated'||a.state==='leaving';
  var s=seated?seats.get(a.seatId):null;
  items.push({id:a.id,kind:'actor',groundY:s?s.seat.anchor.y:a.ground.y,asset:a.asset,seatId:seated?a.seatId:null,objectId:s?s.object.id:null});
 });
 return {items:items,seatCount:seats.size,reservations:seatUse.size,objectCount:objects.size,actorCount:actors.size};
}
function canMove(scene,objectId){
 if(!scene.objects.some(o=>o.id===objectId))return false;
 var o=scene.objects.find(o=>o.id===objectId),ids=new Set(o.seats.map(s=>s.id));
 return !scene.actors.some(a=>ids.has(a.seatId));
}
root.HQLayeredOfficeV3={validate,canMove};
})(window);
