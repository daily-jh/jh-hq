const test=require('node:test');
const assert=require('node:assert/strict');
const office=require('../js/hq-single-office-v5.js');
const roles=require('../js/hq-team-roles.js');
const collab=require('../js/hq-collab-v32.js');
const game=require('../js/hq-office-game-v40.js');
const roam=require('../js/hq-roam-v31.js');
const nav=require('../js/hq-single-nav-v5.js');
const layout=require('../assets/office/backgrounds/single/layout.json');
const now=Date.parse('2026-12-01T07:30:00Z');
const actor=id=>layout.actors.find(a=>a.id===id);
const gpt=actor('gpt'),role=actor('gpt.plan'),member={id:'gpt',status:'online'};
const task={id:'42',assigneeId:'gpt',title:'[gpt.plan] 업무',status:'doing',createdAt:new Date(now-1000).toISOString()};
const activity={status:'online',target:'home'};
const team=(a,items,known=true)=>office.teamWork(a,items,layout.actors,roles,known);
const may=(a,m,items,known=true,act=activity,e={kind:'none'})=>office.mayLifeVisit(a,m,items,roles,game,known,act,e);
const signal=(a,items,known=true)=>office.assignmentSignal(a,items,[],roles,collab,known,now);
test('regression: actual module exposes audit functions',()=>{
 assert.equal(typeof office.syncAuditMotion,'function');
 assert.equal(typeof office.auditMotionEvent,'function');
});
test('team membership requires explicit assigned role doing',()=>{
 assert.deepEqual(team(gpt,[task]),['gpt.plan']);
 assert.deepEqual(team(role,[task]),['gpt.plan']);
 assert.deepEqual(team(gpt,[task],false),[]);
 assert.deepEqual(team(gpt,[{...task,status:'todo'}]),[]);
});
test('life visits never interrupt active, queued, offline, meeting or unknown work',()=>{
 assert.ok(may(gpt,member,[]));
 assert.ok(!may(gpt,member,[task]));
 assert.ok(!may(gpt,member,[{...task,status:'todo'}]));
 assert.ok(!may(gpt,{...member,status:'offline'},[]));
 assert.ok(!may(gpt,member,[],true,{status:'meeting'}));
 // V5.7 (지훈 2026-12-01): with no verified server state, staging life runs for everyone but 지훈.
 assert.ok(may(gpt,member,[],false));
 assert.ok(!may(actor('jihun'),member,[],false));
 assert.ok(!may(gpt,member,[],true,activity,{kind:'sent'}));
});
test('fresh assignment bubbles match exact role and verified data',()=>{
 assert.equal(signal(role,[task]).emoji,'😊');
 assert.equal(signal(gpt,[task]).id,'task:42');
 assert.equal(signal(actor('gpt.ux'),[task]),null);
 assert.equal(signal(role,[{...task,createdAt:new Date(now-900001).toISOString()}]),null);
 assert.equal(signal(role,[task],false),null);
});
test('single-floor cafe and lounge waypoints route with legacy roam logic',()=>{
 const n=nav.build(layout),wp=id=>layout.waypoints.find(x=>x.id===id);
 for(const dest of ['wp_cafe_plaza','wp_lounge_entry'])assert.ok(office.safeRoute(layout,n,wp('wp_south_corridor'),wp(dest),[]));
 assert.equal(roam.pick({agents:[{id:'gpt',status:'online',seated:true}],seats:[{id:'cafe',kind:'rest'}],roaming:0,rand:0}).seatId,'cafe');
});
