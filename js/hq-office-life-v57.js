/* V5.7 office life: places where characters rest, chat and stroll, read off the single-office
 * background (cafe tables, lounge sofa, window side, hallway). Pure planning only: it never
 * writes server state, never sets liveStatus/roleAssignment, and every result is staging. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQOfficeLife=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
/* Foot points in background space (0..1). kind decides the pose: cafe=rest/drink, lounge=rest/sofa,
 * chat=rest/talk, stroll=idle. Spots sharing a group face each other, so two characters can talk there. */
var SPOTS=Object.freeze([
 {id:'life_cafe_bar',kind:'cafe',x:.312,y:.852,label:'카페 테이블'},
 {id:'life_cafe_b1',kind:'cafe',x:.19,y:.905,group:'cafe_b',label:'카페 테이블'},
 {id:'life_cafe_b2',kind:'cafe',x:.262,y:.925,group:'cafe_b',label:'카페 테이블'},
 {id:'life_cafe_c1',kind:'cafe',x:.326,y:.912,group:'cafe_c',label:'카페 테이블'},
 {id:'life_cafe_c2',kind:'cafe',x:.4,y:.918,group:'cafe_c',label:'카페 테이블'},
 {id:'life_sofa_1',kind:'lounge',x:.862,y:.775,group:'sofa',label:'라운지 소파'},
 {id:'life_sofa_2',kind:'lounge',x:.905,y:.775,group:'sofa',label:'라운지 소파'},
 {id:'life_armchair',kind:'lounge',x:.922,y:.875,label:'라운지 안락의자'},
 {id:'life_pouf',kind:'lounge',x:.78,y:.85,label:'라운지 쿠션'},
 {id:'life_window_1',kind:'chat',x:.8,y:.405,group:'window',label:'창가'},
 {id:'life_window_2',kind:'chat',x:.845,y:.4,group:'window',label:'창가'},
 {id:'life_hall_1',kind:'chat',x:.712,y:.6,group:'hall',label:'복도'},
 {id:'life_hall_2',kind:'chat',x:.757,y:.612,group:'hall',label:'복도'},
 {id:'life_west_1',kind:'chat',x:.205,y:.49,group:'west',label:'자료실 앞'},
 {id:'life_west_2',kind:'chat',x:.25,y:.505,group:'west',label:'자료실 앞'},
 {id:'life_south',kind:'stroll',x:.6,y:.9,label:'남쪽 통로'},
 {id:'life_plant',kind:'stroll',x:.375,y:.81,label:'화분 옆'},
 {id:'life_window_e',kind:'stroll',x:.93,y:.43,label:'창밖 구경'},
 {id:'life_center',kind:'stroll',x:.53,y:.505,label:'중앙 통로'}
]);
/* Glass walls of the 대회의실 as thin floor boxes (door gap on the west side), so walks go around the
 * room instead of through it. Added to the router at runtime; layout.json is not changed. */
var WALLS=Object.freeze([
 {id:'wall_conf_north',label:'대회의실 북측 유리벽',bbox:[.435,.595,.68,.605]},
 {id:'wall_conf_west',label:'대회의실 서측 유리벽',bbox:[.4,.6,.41,.64]},
 {id:'wall_conf_east',label:'대회의실 동측 유리벽',bbox:[.685,.6,.695,.8]},
 {id:'wall_conf_south',label:'대회의실 남측 유리벽',bbox:[.42,.8,.68,.812]}
]);
var DWELL={cafe:[25000,45000],lounge:[30000,60000],chat:[16000,30000],stroll:[7000,14000]};
var MAX_VISITS=4;
function spot(id){return SPOTS.find(function(s){return s.id===id;})||null;}
function dwell(kind,rand){var r=DWELL[kind]||DWELL.stroll,x=Math.max(0,Math.min(.999,rand()));return Math.round(r[0]+(r[1]-r[0])*x);}
function pickOne(list,rand){return list.length?list[Math.min(list.length-1,Math.floor(Math.max(0,rand())*list.length))]:null;}
/* Next outing for idle characters, or null. candidates: ids at their desk with nothing real to do.
 * taken: spot ids already used or reserved. usable(spot): false for spots that are blocked right now. */
function plan(o){
 var rand=o&&typeof o.rand==='function'?o.rand:Math.random,candidates=(o&&Array.isArray(o.candidates)?o.candidates:[]).slice(),taken=new Set(o&&o.taken||[]),visits=o&&Number.isFinite(o.visits)?o.visits:0;
 var usable=o&&typeof o.usable==='function'?o.usable:function(){return true;};
 if(visits>=MAX_VISITS||!candidates.length)return null;
 var free=SPOTS.filter(function(s){return !taken.has(s.id)&&usable(s);});
 if(candidates.length>=2&&visits+2<=MAX_VISITS&&rand()<.45){
  var groups={};free.forEach(function(s){if(s.group)(groups[s.group]=groups[s.group]||[]).push(s);});
  var open=Object.keys(groups).filter(function(g){return groups[g].length>=2;}).sort();
  var g=pickOne(open,rand);
  if(g){var a=pickOne(candidates,rand);candidates.splice(candidates.indexOf(a),1);var b=pickOne(candidates,rand);var kind=groups[g][0].kind;
   return {pair:true,kind:kind,dwell:dwell(kind==='chat'?'chat':kind,rand),visits:[{id:a,spot:groups[g][0].id},{id:b,spot:groups[g][1].id}]};}
 }
 var r=rand(),kind=r<.38?'cafe':r<.7?'lounge':'stroll';
 var choices=free.filter(function(s){return s.kind===kind;});if(!choices.length)choices=free.filter(function(s){return s.kind!=='chat';});
 var s=pickOne(choices,rand);if(!s)return null;
 return {pair:false,kind:s.kind,dwell:dwell(s.kind,rand),visits:[{id:pickOne(candidates,rand),spot:s.id}]};
}
/* Seconds until the next outing is considered: busy offices wait longer. */
function nextDelay(visits,rand){var r=Math.max(0,Math.min(1,rand()));return Math.round((visits>=3?9000:visits>=1?5000:2500)+r*4000);}
/* Life badge for a character, by state. All labels say it is staging. */
function badge(state,talking,now){
 if(state==='chat'||talking)return Math.floor(now/2600)%2?{emoji:'💬',label:'잡담 연출 · 실제 대화 기록 아님'}:{emoji:'😄',label:'잡담 연출 · 실제 대화 기록 아님'};
 if(state==='cafe')return {emoji:'☕',label:'카페 휴식 연출 · 실제 휴식 여부와 별도'};
 if(state==='lounge')return {emoji:'🛋️',label:'라운지 휴식 연출 · 실제 휴식 여부와 별도'};
 if(state==='stroll')return {emoji:'👀',label:'산책 연출'};
 return null;
}
return Object.freeze({SPOTS:SPOTS,WALLS:WALLS,MAX_VISITS:MAX_VISITS,spot:spot,dwell:dwell,plan:plan,nextDelay:nextDelay,badge:badge});
});
