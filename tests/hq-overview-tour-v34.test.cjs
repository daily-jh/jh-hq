'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),H=require('../js/hq-building-motion.js');
const engine=fs.readFileSync(path.join(__dirname,'../js/hq-engine.js'),'utf8');
const layouts=Object.fromEntries(H.floors.map(f=>[f,JSON.parse(fs.readFileSync(path.join(__dirname,'../assets/plush-v3/layouts',f+'.json'),'utf8'))]));
function runtime(mode){
  const start=engine.indexOf('  function nodeMap('),end=engine.indexOf('  /* ─────────────────────── 액터',start),from=engine.indexOf('  function overviewSnap('),to=engine.indexOf('  function buildingSpot(',from);
  assert(start>=0&&end>start&&from>=0&&to>from);
  return new Function('H','layouts','mode',
    "var S={layouts:layouts,floor:'building',overviewTrip:null,overviewNext:0,selected:null,members:[]},A=new Map(),D={tourStatus:{}};var window={HQPlushOffice:{motionLevel:()=>mode.value}},HQPlushOffice=window.HQPlushOffice,HQBuildingMotion=H;function seatOf(f,id){return layouts[f].seats.find(x=>x.id===id)}function setPos(a,x,y){a.pos={x,y}}function setPose(){}function seatPose(){return 'idle'}function poseState(a,s){return s}function announce(){}function scheduleChips(){}function updateBuildingCards(){}function allocate(){return {}}function renderDetail(){}function nowMs(){return 1000};"+
    engine.slice(start,end)+engine.slice(from,to)+'return {S,A,overviewSnap,syncOverviewActor,beginOverviewTrip,stepOverview};')(H,layouts,mode);
}
test('explicit preview makes a complete elevator round trip even with busy status, and never changes work state',()=>{
 const mode={value:'full'},api=runtime(mode),actor={id:'gpt',member:{id:'gpt',name:'GPT',status:'busy'},evidence:'verified',node:{dataset:{},style:{},classList:{add(){},remove(){}}},homeDesired:{floor:'3f',seatId:'3f.ops',state:'working'}};
 api.A.set(actor.id,actor);api.overviewSnap(actor,actor.homeDesired);assert.equal(api.beginOverviewTrip(1000,false),false);assert.equal(api.beginOverviewTrip(1000,true),true);
 let floors=new Set(),lifts=0;for(let i=0;i<1500&&api.S.overviewTrip;i++){api.syncOverviewActor(actor,actor.homeDesired);api.stepOverview(.05,1000+i*50);floors.add(actor.ov.floor);if(actor.node.dataset.travel==='lift')lifts++;}
 assert.equal(api.S.overviewTrip,null);assert(floors.has('1f'));assert.equal(actor.ov.floor,'3f');assert(lifts>0);assert.equal(actor.member.status,'busy');assert.equal(actor.node.dataset.tour,undefined);mode.value='off';assert.equal(api.beginOverviewTrip(1000,true),false);
});
