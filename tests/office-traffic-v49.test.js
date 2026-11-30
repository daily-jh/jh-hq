'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const N=require('../js/hq-office-nav-v47.js');
const G=require('../js/hq-office-game-v40.js');
const band={min:.88,max:.99},R=.026;
const p=(x,y=.936)=>({x,y});
test('swept segment prevents tunneling and overlapping actors can separate',()=>{
 assert.equal(N.mayStep(p(.1),p(.9),[p(.5)],1,R),false);
 assert.equal(N.mayStep(p(.49),p(.51),[p(.5)],1,R),false);
 assert.equal(N.mayStep(p(.49),p(.46),[p(.5)],1,R),true);
 assert.equal(N.mayStep(p(.1),p(.2),[p(.5)],1,R),true);
});
for(const ar of [1.8,2.5])for(const gap of [.025,.026,.027,.029,.03,.04,.06])for(const sign of [-1,1]){
 test('near head-on: '+ar+'/'+gap+'/'+sign,()=>{
  const start=p(.4),blocker=p(.4+sign*gap/ar),end=p(.4+sign*.2),tail=p(.4+sign*.3);
  const route=N.trafficPath(start,[end,tail],[blocker],[],ar,R,band);
  assert.ok(route&&route.changed);
  assert.deepEqual(route.points.slice(-2),[end,tail]);
  assert.ok(route.points.every((q,i)=>N.mayStep(i?route.points[i-1]:start,q,[blocker],ar,R)));
  assert.ok(route.points.every(q=>q.y>=band.min&&q.y<=band.max));
 });
}
test('occupied destination and unregistered room paths wait rather than cross',()=>{
 assert.equal(N.trafficPath(p(.2),[p(.6)],[p(.6)],[],2.5,R,band),null);
 assert.equal(N.trafficPath(p(.2,.5),[p(.6,.5)],[p(.4,.5)],[],2.5,R,band),null);
});
test('clear route remains identical and registered obstacles are not crossed',()=>{
 const start=p(.2),end=p(.6),obstacle={x:.3,y:.90,w:.05,h:.02};
 assert.deepEqual(N.trafficPath(start,[end],[],[obstacle],2.5,R,band),{points:[end],changed:false});
 const route=N.trafficPath(start,[end],[p(.4)],[obstacle],2.5,R,band);
 assert.ok(route&&route.points.every((q,i)=>!N.crosses(i?route.points[i-1]:start,q,obstacle)));
});
test('retry cooldown resets after movement',()=>{
 let c=N.recoveryClock(null,true,0);
 assert.equal(c.attempt,false);
 c=N.recoveryClock(c,true,1199);assert.equal(c.attempt,false);
 c=N.recoveryClock(c,true,1200);assert.equal(c.attempt,true);
 c=N.recoveryClock(c,true,2699);assert.equal(c.attempt,false);
 c=N.recoveryClock(c,true,2700);assert.equal(c.attempt,true);
 c=N.recoveryClock(c,false,2701);assert.equal(c.since,null);
 c=N.recoveryClock(c,true,2702);assert.equal(c.attempt,false);
});
test('remaining path preserves pending turns and no completed waypoint',()=>{
 const track=G.pathTrack(p(.1),[p(.2),p(.3),p(.4)],1);
 assert.deepEqual(N.remaining(track,1,2),[p(.3),p(.4)]);
 assert.deepEqual(N.remaining(track,2,2),[]);
});
test('recovery progresses along a checked track to the original destination',()=>{
 const start=p(.4),blocker=p(.4+.026/2.5),dest=p(.7);
 const route=N.trafficPath(start,[dest],[blocker],[],2.5,R,band);
 const track=G.pathTrack(start,route.points,2.5);
 let prev=start;
 for(let i=1;i<=200;i++){
  let next=G.sample(track,i/200);
  assert.ok(N.mayStep(prev,next,[blocker],2.5,R));
  prev=next;
 }
 assert.ok(Math.abs(prev.x-dest.x)<1e-9&&Math.abs(prev.y-dest.y)<1e-9);
});

for(const ar of [1.8,2.5])for(const dt of [.016,.033,.1]){
 test('two moving actors pass: '+ar+'/'+dt,()=>{
  const a={p:p(.25),dest:p(.75)},b={p:p(.75),dest:p(.25)};
  for(const r of [a,b]){r.track=G.pathTrack(r.p,[r.dest],ar);r.elapsed=0;r.duration=r.track.length/.32;}
  let recovered=0;
  for(let i=1;i<Math.ceil(30/dt);i++){
   for(const [r,o] of [[a,b],[b,a]]){
    if(r.elapsed>=r.duration)continue;
    let next=G.sample(r.track,Math.min(1,(r.elapsed+dt)/r.duration)),blocked=!N.mayStep(r.p,next,[o.p],ar,R);
    r.clock=N.recoveryClock(r.clock,blocked,i*dt*1000);
    if(blocked&&r.clock.attempt){
     const route=N.trafficPath(r.p,N.remaining(r.track,r.elapsed,r.duration),[o.p],[],ar,R,band);
     if(route&&route.changed){r.track=G.pathTrack(r.p,route.points,ar);r.elapsed=0;r.duration=r.track.length/.32;recovered++;next=G.sample(r.track,Math.min(1,dt/r.duration));blocked=!N.mayStep(r.p,next,[o.p],ar,R);}
    }
    if(!blocked){r.p=next;r.elapsed=Math.min(r.duration,r.elapsed+dt);}
    assert.ok(Math.hypot((a.p.x-b.p.x)*ar,a.p.y-b.p.y)>=R-1e-9);
   }
   if(a.elapsed>=a.duration&&b.elapsed>=b.duration)break;
  }
  assert.ok(recovered>0&&a.elapsed>=a.duration&&b.elapsed>=b.duration);
  assert.ok(Math.abs(a.p.x-a.dest.x)<1e-9&&Math.abs(b.p.x-b.dest.x)<1e-9);
 });
}
