const test=require('node:test');
const assert=require('node:assert/strict');
const office=require('../js/hq-single-office-v5.js');
const nav=require('../js/hq-single-nav-v5.js');
const layout=require('../assets/office/backgrounds/single/layout.json');
const p=(x,y)=>({x,y});
const a=[p(.1,.3),p(.7,.3)],cross=[p(.4,.1),p(.4,.8)],parallel=[p(.1,.5),p(.7,.5)],far=[p(.8,.8),p(.9,.9)];
test('route reservations reject crossings, overlaps, near-parallel and touching paths',()=>{
 for(const other of [cross,[p(.1,.301),p(.7,.301)],[p(.7,.3),p(.8,.4)],[p(.2,.3),p(.5,.3)],[p(.3,.3)]])assert.ok(office.pathConflict(layout,a,other));
 for(const other of [parallel,far,[p(.3,.9)]])assert.ok(!office.pathConflict(layout,a,other));
});
test('at most two independent movements may reserve routes',()=>{
 assert.ok(office.canReservePath(layout,a,[],2));
 assert.ok(office.canReservePath(layout,parallel,[a],2));
 assert.ok(!office.canReservePath(layout,cross,[a],2));
 assert.ok(!office.canReservePath(layout,far,[a,parallel],2));
});
test('team conversation requires actual spatial proximity',()=>{
 assert.ok(office.teamNear(layout,p(.5,.5),p(.51,.51)));
 assert.ok(!office.teamNear(layout,p(.1,.1),p(.9,.9)));
});
test('all starting actors retain a route to cafe and lounge and some simultaneous pairs are safe',()=>{
 const n=nav.build(layout),wp=id=>layout.waypoints.find(x=>x.id===id);
 const routes=layout.actors.map(a=>({id:a.id,cafe:office.safeRoute(layout,n,a,wp('wp_cafe_plaza'),layout.actors.filter(x=>x.id!==a.id)),lounge:office.safeRoute(layout,n,a,wp('wp_lounge_entry'),layout.actors.filter(x=>x.id!==a.id))}));
 for(const r of routes){assert.ok(r.cafe);assert.ok(r.lounge);}
 assert.ok(routes.some(a=>routes.some(b=>a.id!==b.id&&office.canReservePath(layout,b.lounge,[a.cafe],2))));
});
