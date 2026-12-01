const test=require('node:test');
const assert=require('node:assert/strict');
const v7=require('../js/hq-office-v7.js');
const world=v7.buildWorld(),grid=v7.buildGrid(world);
const cellFree=p=>{const cx=Math.floor(p.x/20),cy=Math.floor(p.y/20);return !grid.g[cy*grid.cols+cx];};

test('all 13 characters have exactly one desk seat',()=>{
 assert.equal(v7.CAST.length,13);
 for(const c of v7.CAST){
  const seats=world.seats.filter(s=>s.id==='desk:'+c.id);
  assert.equal(seats.length,1,c.id);
 }
});

test('desk seats are computed from their desk, chair sits behind, desk hides the legs',()=>{
 for(const [owner,x,y] of v7.DESKS){
  const seat=world.seats.find(s=>s.id==='desk:'+owner);
  const desk=world.furniture.find(f=>f.type==='work_desk'&&f.owner===owner);
  const chair=world.furniture.find(f=>f.type==='office_chair'&&Math.abs(f.x-(x-4))<1&&Math.abs(f.y-(y-40))<1);
  assert.ok(desk&&chair,owner);
  assert.ok(Math.abs(seat.x-x)<12,owner+' seat x drifts from desk');
  assert.ok(seat.y<y-30&&seat.y>y-70,owner+' seat y not behind the desk');
  assert.ok(chair.z<seat.z&&seat.z<desk.z,owner+' layer order chair<character<desk');
  assert.ok(seat.tagY>y-1,owner+' nameplate on desk front');
 }
});

test('desks in a row keep nameplates apart',()=>{
 const rows={};for(const [o,x,y] of v7.DESKS)(rows[y]=rows[y]||[]).push(x);
 for(const xs of Object.values(rows)){xs.sort((a,b)=>a-b);for(let i=1;i<xs.length;i++)assert.ok(xs[i]-xs[i-1]>=110);}
});

test('every seat and spot is reachable from the entrance on open floor',()=>{
 for(const s of world.seats.concat(world.spots)){
  const dest=s.approach||s;
  assert.ok(cellFree(dest),s.id+' approach is blocked');
  const path=v7.findPath(grid,v7.ENTRANCE,dest);
  assert.ok(path&&path.length>=2,s.id+' unreachable');
 }
});

test('meeting rooms have enough seats for the leads stand-up',()=>{
 const leads=v7.CAST.filter(c=>c.lead||c.human).length;
 const big=world.seats.filter(s=>s.kind==='big').length+world.spots.filter(s=>s.kind==='big-stand').length;
 assert.ok(big>=leads);
});

test('daily routine: arrive, stand-up, lunch, leave, night duty',()=>{
 const day='2026-12-02';
 const helpers=v7.CAST.filter(c=>c.parent);
 for(const c of helpers){
  assert.equal(v7.routine(c.id,day,3*60).phase,'home',c.id+' should be home at 03:00');
  assert.equal(v7.routine(c.id,day,11*60).phase,'work',c.id);
  assert.equal(v7.routine(c.id,day,12*60+40).phase,'lunch',c.id);
  assert.notEqual(v7.routine(c.id,day,10*60+5).phase,'standup',c.id+' helpers skip the leads stand-up');
  assert.equal(v7.routine(c.id,day,20*60).phase,'home',c.id);
 }
 for(const id of ['gpt','pickle1','pickle2','claude','notion','gemini','jihun'])assert.equal(v7.routine(id,day,10*60+5).phase,'standup',id);
 const night=v7.CAST.filter(c=>v7.routine(c.id,day,2*60).phase==='night').map(c=>c.id);
 assert.ok(night.includes('pickle1')&&night.includes('pickle2')&&night.length===4,night.join());
 assert.equal(v7.routine('jihun',day,2*60).phase,'home');
 // shifts are deterministic per day
 assert.deepEqual(v7.shift('gpt.ux',day),v7.shift('gpt.ux',day));
 const s=v7.shift('gpt.ux',day);assert.ok(s.arrive>=520&&s.arrive<560&&s.leave>=1080&&s.leave<1150);
});

test('break picker always returns a known activity',()=>{
 const known=new Set(['work','chat','coffee','lounge','print','window','visit-room']);
 for(let i=0;i<100;i++){assert.ok(known.has(v7.pickBreak(i/100,'work')));assert.ok(known.has(v7.pickBreak(i/100,'night')));}
});

test('real status needs verified server data; decoration never invents it',()=>{
 const c=v7.CAST.find(x=>x.id==='claude');
 assert.equal(v7.realStatus(c,[{id:'claude',status:'busy'}],[],false).status,'unknown');
 assert.equal(v7.realStatus(c,[{id:'claude',status:'busy'}],[],true).status,'busy');
 const helper=v7.CAST.find(x=>x.id==='claude.fe');
 assert.equal(v7.realStatus(helper,[{id:'claude',status:'busy'}],[],true).status,'unknown');
});
