'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),H=require('../js/hq-building-motion.js');
const Game=require('../js/hq-office-game-v40.js'),RT=require('../js/hq-office-runtime-v415.js');
const engine=fs.readFileSync(path.join(__dirname,'../js/hq-engine.js'),'utf8');
const layouts=Object.fromEntries(H.floors.map(f=>[f,JSON.parse(fs.readFileSync(path.join(__dirname,'../assets/plush-v3/layouts',f+'.json'),'utf8'))]));
/* V4.0 이후 방문 연출은 syncOverviewActor 하나가 아니라 엔진의 한 틱(requests→이동→tickSharedVisit)이
   소유한다. 그래서 격리 하네스도 엔진과 같은 순서로 틱을 돌린다:
   reconcileLift(요청 등록) → syncOverviewActor(목적지 반영) → stepOverview(이동) → tickSharedVisit(도착·복귀 판정).
   격리용 대체물은 엔진이 화면·서버에 쓰는 함수뿐이고(그리기/알림/DB), 규칙(H·Game·RT)은 실제 모듈을 쓴다. */
function runtime(mode){
  const start=engine.indexOf('  function nodeMap('),end=engine.indexOf('  /* ─────────────────────── 액터',start),from=engine.indexOf('  function overviewSnap('),to=engine.indexOf('  function buildingSpot(',from);
  assert(start>=0&&end>start&&from>=0&&to>from);
  return new Function('H','layouts','mode','HQOfficeRuntime','HQOfficeGame','HQOfficeArt',
    "var S={layouts:layouts,floor:'building',overviewTrip:null,overviewNext:0,selected:null,members:[],gameIntents:{},roleLive:true},A=new Map(),R=new Map(),D={tourStatus:{}};var window={HQPlushOffice:{motionLevel:()=>mode.value}},HQPlushOffice=window.HQPlushOffice,HQBuildingMotion=H,Game=HQOfficeGame;var liftQueue=HQOfficeRuntime.lift();"+
    "function seatOf(f,id){return layouts[f].seats.find(x=>x.id===id)}function setPos(a,x,y){a.pos={x,y}}function setPose(){}function seatPose(){return 'idle'}function poseState(a,s){return s}function evidenceOf(){return null}function announce(){}function syncActors(){}function scheduleChips(){}function updateBuildingCards(){}function allocate(){return {}}function renderDetail(){}function nowMs(){return 1000}function upperTraffic(){return null};"+
    /* 엔진 reconcileLift 의 건물 뷰 요청식(라우트 선두가 lift 인 액터를 대기열에 올린다)을 그대로 옮긴 것 */
    "function reconcileLift(now){var requests=[];A.forEach(function(a){if(a.ov&&a.ov.route.length&&a.ov.route[0].kind==='lift')requests.push({id:a.id,priority:a.ov.dest&&a.ov.dest.state==='meeting'?5:(S.gameIntents&&S.gameIntents[a.id])?3:0});});HQOfficeRuntime.reconcile(liftQueue,requests,now);}"+
    engine.slice(start,end)+engine.slice(from,to)+'return {S,A,overviewSnap,syncOverviewActor,beginOverviewTrip,stepOverview,tickSharedVisit,reconcileLift};')(H,layouts,mode,RT,Game,{local:(f,p)=>({x:p.x,y:p.y}),world:(f,p)=>({x:p.x,y:p.y})});
}
function actor(member){
  return {id:member.id,member:member,evidence:'decoration',node:{dataset:{},style:{},classList:{add(){},remove(){},toggle(){}}},homeDesired:{floor:'3f',seatId:'3f.ops',state:'working'}};
}
/* 엔진 한 틱과 같은 순서로 방문 연출을 돌린다. */
function tick(api,a,now){
  const trip=api.S.overviewTrip;if(!trip)return;
  api.reconcileLift(now);
  api.syncOverviewActor(a,trip.returning?a.homeDesired:trip.target);
  api.stepOverview(.05,now);
  api.tickSharedVisit(now);
}
test('explicit preview makes a complete elevator round trip for an eligible visitor and never changes work state',()=>{
 const mode={value:'full'},api=runtime(mode),member={id:'pickle2',name:'피클2',status:'online'},a=actor(member);
 api.A.set(a.id,a);api.overviewSnap(a,a.homeDesired);
 /* 자동 방문은 호출부에서 now<S.overviewNext 로 조이고, 수동 미리보기는 그 게이트를 지나 곧바로 시작한다.
    (V3.4 때는 beginOverviewTrip 안에 manual 검사가 있었고 지금은 호출부가 소유한다) */
 assert.ok(engine.includes('if(now<S.overviewNext)return;'));
 assert.equal(api.beginOverviewTrip(1000,true),true);
 const target=api.S.overviewTrip.target.floor;
 let floors=new Set(),lifts=0;
 for(let i=0;i<1500&&api.S.overviewTrip;i++){
   const now=1000+i*50;
   tick(api,a,now);
   floors.add(a.ov.floor);
   if(a.node.dataset.travel==='lift')lifts++;
 }
 assert.equal(api.S.overviewTrip,null);
 assert.ok(floors.has(target),'방문한 층을 실제로 지나야 한다: '+[...floors].join(','));
 assert.ok(floors.size>1,'층간 이동(엘리베이터)이 있어야 한다');
 assert.equal(a.ov.floor,'3f');
 assert.ok(lifts>0);
 assert.equal(a.member.status,'online');
 assert.equal(a.node.dataset.tour,undefined);
 mode.value='off';assert.equal(api.beginOverviewTrip(1000,true),false);
});
/* V4.1 규칙: 업무 중(busy)·회의 중 등은 자율 방문 대상이 아니다(방문은 유휴 직원만).
   아래는 그 차단이 실제 규칙(HQOfficeGame.mayVisit)에서 나오는지 확인한다 — 테스트용 예외를 만들지 않는다. */
test('busy or meeting members are never selected for a preview visit',()=>{
 for(const status of ['busy','meeting','approval','reporting','review','offline','waiting']){
   const mode={value:'full'},api=runtime(mode),a=actor({id:'pickle2',name:'피클2',status});
   api.A.set(a.id,a);api.overviewSnap(a,a.homeDesired);
   assert.equal(api.beginOverviewTrip(1000,true),false,status+' 상태는 방문 연출에 뽑히면 안 된다');
   assert.equal(api.S.overviewTrip,null);
 }
});
