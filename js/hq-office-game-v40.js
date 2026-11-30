/* V4 office game rules: visual-only goals and deterministic movement. No network, DOM, or writes. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.HQOfficeGame=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
var accounts=['jihun','gpt','pickle1','pickle2','claude','notion','gemini'];
var blocked=['busy','meeting','approval','reporting','review','offline','waiting'];
function workIndex(tasks,messages,now,parse,live){
 var out=Object.create(null);if(!live)return out;
 (tasks||[]).filter(t=>t&&t.status==='doing'&&accounts.includes(t.assigneeId)).forEach(t=>{out[t.assigneeId]='working';});
 (messages||[]).filter(m=>m&&m.id&&m.authorId==='jihun'&&!/^(msg_|srv_)/.test(String(m.id))&&Number.isFinite(Date.parse(m.at))&&now-Date.parse(m.at)>=0&&now-Date.parse(m.at)<=120000).forEach(m=>{
  var commands=parse(m)||{};Object.keys(commands).forEach(id=>{var norm=v=>String(v||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();var complete=(tasks||[]).some(t=>t&&t.status==='done'&&t.assigneeId===id&&norm(t.title)===norm(commands[id])&&Date.parse(t.updatedAt)>=Date.parse(m.at));if(accounts.includes(id)&&id!=='jihun'&&!out[id]&&!complete)out[id]='assigned';});
 });return out;
}
function activity(member,assignment,verified){
 if(!member||member.scenePlaceholder)return 'unknown';
 if(member.status==='meeting')return 'meeting';
 if(verified||['busy','approval','reporting','review'].includes(member.status)||assignment==='working')return 'work';
 if(assignment==='assigned')return 'assigned';
 if(['offline','waiting'].includes(member.status))return 'unknown';
 if(['idle','away'].includes(member.status))return 'rest';
 return 'idle';
}
function mayVisit(member,assignment,verified){
 return !!(member&&member.id!=='jihun'&&!member.scenePlaceholder&&!blocked.includes(member.status)&&['online','idle','away'].includes(member.status)&&!assignment&&!verified);
}
function nextVisitor(ids,last,preferred){var pool=Array.from(new Set(ids||[])).sort();if(!pool.length)return null;if(preferred&&pool.includes(preferred))return preferred;return pool.find(id=>id>String(last||''))||pool[0];}
function valid(p){return !!(p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1);}
function copy(p){return{x:p.x,y:p.y};}
function distance(a,b,aspect){return Math.hypot((b.x-a.x)*aspect,b.y-a.y);}
function pathTrack(start,points,aspect){
 if(!valid(start)||!Array.isArray(points)||!points.length||!points.every(valid))return null;
 var pts=[copy(start)],ends=[0],len=0;
 points.forEach(p=>{var d=distance(pts[pts.length-1],p,aspect);if(d>.00001){len+=d;pts.push(copy(p));ends.push(len);}});
 return {points:pts,ends:ends,length:len,aspect:aspect};
}
function sample(track,fraction){
 if(!track.length)return copy(track.points[0]);var d=Math.max(0,Math.min(1,fraction))*track.length;
 var i=1;while(i<track.ends.length-1&&track.ends[i]<d)i++;
 var a=track.points[i-1],b=track.points[i],k=(d-track.ends[i-1])/(track.ends[i]-track.ends[i-1]);
 return{x:a.x+(b.x-a.x)*k,y:a.y+(b.y-a.y)*k};
}
function createNpc(home){return {goal:'home',phase:'home',positions:{plan:copy(home.plan),legacy:copy(home.legacy)},tracks:null,elapsed:0,duration:0,failed:false};}
function setGoal(npc,goal,targets,planner){
 if(npc.goal===goal)return false;
 var a=pathTrack(npc.positions.plan,planner('plan',npc.positions.plan,targets.plan),2.5);
 var b=pathTrack(npc.positions.legacy,planner('legacy',npc.positions.legacy,targets.legacy),1.8);
 npc.goal=goal;npc.elapsed=0;npc.failed=!a||!b;
 if(npc.failed){npc.tracks=null;npc.phase='blocked';return true;}
 npc.tracks={plan:a,legacy:b};npc.duration=Math.max(a.length,b.length)/.32;
 npc.phase=goal==='home'?'returning':'moving';
 if(npc.duration<.001)advance(npc,0,'off');return true;
}
function advance(npc,dt,motion){
 if(!npc.tracks)return false;
 var fraction=motion==='off'||npc.duration<.001?1:Math.min(1,(npc.elapsed+Math.max(0,Math.min(.1,dt)))/npc.duration);
 npc.elapsed=fraction*npc.duration;
 npc.positions.plan=sample(npc.tracks.plan,fraction);npc.positions.legacy=sample(npc.tracks.legacy,fraction);
 if(fraction>=1){npc.tracks=null;npc.phase=npc.goal;}
 return true;
}
// Multi-floor visual journey. Two maps share the same itinerary; only the shaft uses a floor transition.
function journey(npc,floor){return {npc:npc,floor:floor,goal:'home',dest:null,stage:'arrived',lift:null,pending:null};}
function routeJourney(j,goal,dest,portals,planner){
 if(!dest||!portals[dest.floor]||!portals[j.floor]||!valid(dest.plan)||!valid(dest.legacy))return false;
 var same=j.goal===goal&&j.dest&&j.dest.floor===dest.floor&&j.dest.plan.x===dest.plan.x&&j.dest.plan.y===dest.plan.y&&j.dest.legacy.x===dest.legacy.x&&j.dest.legacy.y===dest.legacy.y;
 if(j.stage==='lift'){j.pending=same?null:{goal:goal,dest:dest};return !same;}
 if(same)return false;
 j.goal=goal;j.dest=dest;j.pending=null;
 j.stage=j.floor===dest.floor?'last':'portal';
 var target=j.stage==='portal'?portals[j.floor]:dest;
 j.npc.goal='route-reset';
 setGoal(j.npc,j.stage,target,function(v,a,b){return planner(j.floor,v,a,b);});
 if(j.npc.failed)j.stage='blocked';
 return true;
}
function stepJourney(j,dt,motion,portals,planner){
 if(j.stage==='arrived'||j.stage==='blocked')return false;
 if(j.stage==='lift'){
  var l=j.lift;l.elapsed=motion==='off'?l.duration:Math.min(l.duration,l.elapsed+Math.max(0,Math.min(.1,dt)));
  if(l.elapsed<l.duration)return true;
  j.floor=l.to;j.npc.positions={plan:copy(portals[j.floor].plan),legacy:copy(portals[j.floor].legacy)};j.lift=null;j.stage='arrived';
  var p=j.pending||{goal:j.goal,dest:j.dest};j.dest=null;routeJourney(j,p.goal,p.dest,portals,planner);return true;
 }
 advance(j.npc,dt,motion);
 if(j.npc.tracks)return true;
 if(j.npc.failed){j.stage='blocked';return true;}
 if(j.stage==='portal'){var floors=['3f','2f','1f'];j.lift={from:j.floor,to:j.dest.floor,elapsed:0,duration:1.15+Math.abs(floors.indexOf(j.floor)-floors.indexOf(j.dest.floor))*.8};j.stage='lift';return true;}
 j.stage='arrived';j.npc.phase=j.goal;return true;
}
function journeyPhase(j){return j.stage==='lift'?'lift':j.stage==='blocked'?'blocked':j.stage==='arrived'?j.goal:j.goal==='home'?'returning':'moving';}
function intent(assignment,rest){return assignment?'work':rest?'rest':'home';}
// Display-only spacing. Keep seat and route coordinates unchanged, and never hide staff.
function spread(items,width,height){
 var w=Math.max(1,width),h=Math.max(1,height),placed=[],out=Object.create(null);
 var sorted=items.filter(p=>p&&p.id&&Number.isFinite(p.x)&&Number.isFinite(p.y)).slice().sort((a,b)=>Number(!!b.fixed)-Number(!!a.fixed)||(b.priority||0)-(a.priority||0)||String(a.id).localeCompare(String(b.id)));
 sorted.forEach(p=>{
  var x=p.x*w,y=p.y*h,r=Math.max(8,Math.min(22,p.radius||13)),best=null,bestScore=-Infinity;
  var candidates=[[0,0]];if(!p.fixed)for(var d of [12,24,36])for(var k=0;k<8;k++)candidates.push([Math.cos(k*Math.PI/4)*d,Math.sin(k*Math.PI/4)*d]);
  for(var pair of candidates){var px=x+pair[0],py=y+pair[1];if(!p.fixed&&(px<r||px>w-r||py<r||py>h-r))continue;
   var clearance=placed.reduce((min,q)=>Math.min(min,Math.hypot(px-q.x,py-q.y)-r-q.r),Infinity);
   var score=clearance>=0?1000-Math.hypot(pair[0],pair[1]):clearance;
   if(score>bestScore){bestScore=score;best={x:px,y:py,dx:pair[0],dy:pair[1],crowded:clearance<0};}
   if(clearance>=0)break;
  }
  if(!best)best={x,y,dx:0,dy:0,crowded:true};placed.push({x:best.x,y:best.y,r});out[p.id]={dx:best.dx,dy:best.dy,crowded:best.crowded};
 });return out;
}
function phaseLabel(phase){return ({lift:'엘리베이터 이동 연출',handoff:'인계 방문 연출',home:'기본 위치',moving:'이동 중',work:'업무 위치',rest:'휴식 연출',returning:'복귀 중',blocked:'경로 미확인'})[phase]||'기본 위치';}
return {accounts,workIndex,activity,mayVisit,nextVisitor,valid,pathTrack,sample,createNpc,setGoal,advance,intent,spread,phaseLabel,journey,routeJourney,stepJourney,journeyPhase};
});