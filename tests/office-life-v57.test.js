const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const life=require('../js/hq-office-life-v57.js');
const office=require('../js/hq-single-office-v5.js');
const nav=require('../js/hq-single-nav-v5.js');
const layout=require('../assets/office/backgrounds/single/layout.json');
const seq=(...xs)=>{let i=0;return()=>xs[i++%xs.length];};
test('life spots sit on open floor and the router can reach each one from a corridor',()=>{
 const n=nav.build(layout),from=layout.waypoints.find(w=>w.id==='wp_mid_center');
 const walled={...layout,obstacles:layout.obstacles.concat(life.WALLS),waypoints:layout.waypoints.concat(life.SPOTS.map(x=>({id:x.id,x:x.x,y:x.y})))},wn=nav.build(walled);
 assert.ok(life.SPOTS.length>=15);
 for(const s of life.SPOTS){
  assert.ok(s.x>0&&s.x<1&&s.y>0&&s.y<1,s.id);
  assert.ok(!layout.obstacles.some(o=>s.x>=o.bbox[0]&&s.x<=o.bbox[2]&&s.y>=o.bbox[1]&&s.y<=o.bbox[3]),s.id+' inside furniture');
  assert.ok(n.clear(s,s),s.id);
  assert.ok(office.safeRoute(walled,wn,from,s,[]),s.id+' unreachable');
 }
 for(const kind of ['cafe','lounge','chat','stroll'])assert.ok(life.SPOTS.some(s=>s.kind===kind),kind);
 const groups={};life.SPOTS.filter(s=>s.group).forEach(s=>groups[s.group]=(groups[s.group]||0)+1);
 assert.ok(Object.values(groups).every(n=>n===2));
});
test('plan sends two friends to facing spots or one character to a free spot',()=>{
 const pair=life.plan({candidates:['gpt','notion','gemini'],taken:[],visits:0,rand:seq(.1,.2,.3,.6)});
 assert.equal(pair.pair,true);assert.equal(pair.visits.length,2);assert.notEqual(pair.visits[0].id,pair.visits[1].id);
 assert.equal(life.spot(pair.visits[0].spot).group,life.spot(pair.visits[1].spot).group);
 const solo=life.plan({candidates:['gpt'],taken:[],visits:0,rand:seq(.2,.1)});
 assert.equal(solo.pair,false);assert.equal(solo.kind,'cafe');
 const taken=life.SPOTS.filter(s=>s.kind==='cafe').map(s=>s.id);
 const other=life.plan({candidates:['gpt'],taken,visits:0,rand:seq(.2,.1)});
 assert.ok(!taken.includes(other.visits[0].spot));
});
test('plan respects the visit cap, empty candidates and blocked spots',()=>{
 assert.equal(life.plan({candidates:['gpt'],visits:life.MAX_VISITS,rand:()=>.5}),null);
 assert.equal(life.plan({candidates:[],visits:0,rand:()=>.5}),null);
 assert.equal(life.plan({candidates:['gpt'],visits:0,rand:()=>.5,usable:()=>false}),null);
 const d=life.dwell('lounge',()=>0);assert.ok(d>=30000&&d<=60000);
});
test('every life badge is labelled as staging',()=>{
 for(const s of ['cafe','lounge','stroll','chat'])assert.match(life.badge(s,false,0).label,/연출/);
 assert.match(life.badge('cafe',true,0).label,/잡담 연출/);
 assert.equal(life.badge('out',false,0),null);
});
test('office loads the life module and runs life without a verified server',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8'),js=fs.readFileSync(path.join(__dirname,'..','js','hq-single-office-v5.js'),'utf8'),core=fs.readFileSync(path.join(__dirname,'..','js','hq-office-core-v6.js'),'utf8');
 /* V6 단층 오피스: single-office-v5 는 js/hq-office-core-v6.js 번들로 배포된다. 라이프 모듈은 그 앞에 와야 한다. */
 const lifeAt=html.indexOf('js/hq-office-life-v57.js'),coreAt=html.indexOf('js/hq-office-core-v6.js');
 assert.ok(lifeAt>0&&coreAt>0&&lifeAt<coreAt,'life module must load before the office core bundle');
 assert.ok(core.includes('/* Source: js/hq-single-office-v5.js */'),'오피스 번들에 단층 오피스 원본이 들어 있다');
 assert.match(js,/function lifeTick\(\)\{\n if\(!active\|\|!ready\|\|d\.hidden\)return;/);
 assert.ok(!/dataset\.liveStatus=['"]/.test(js.slice(js.indexOf('function lifeTick'),js.indexOf('function teamPoint'))),'life must not write liveStatus');
});
test('walks go around the 대회의실 glass, and meetings still reach the table',()=>{
 const walled={...layout,obstacles:layout.obstacles.concat(life.WALLS)},n=nav.build(walled),wp=id=>layout.waypoints.find(w=>w.id===id);
 assert.ok(!n.clear(wp('wp_mid_center'),wp('wp_conf_door')),'diagonal through the glass is blocked');
 for(const from of ['wp_mid_center','wp_ceo_door','wp_far_east','wp_mid_west'])assert.ok(office.safeRoute(walled,n,wp(from),wp('wp_conf_seat'),[]),from);
 for(const a of layout.actors)assert.ok(n.clear(a,a),a.id+' home is not inside a wall');
});
