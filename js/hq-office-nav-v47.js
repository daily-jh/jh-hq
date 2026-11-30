/* V4.7 navigation: geometry from registered rectangles only; presentation, never server state. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQOfficeNav=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
function point(p){return p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1;}
function rects(items){return (items||[]).filter(r=>r&&[r.x,r.y,r.w,r.h].every(Number.isFinite)&&r.w>0&&r.h>0).map(r=>({x:r.x,y:r.y,w:r.w,h:r.h}));}
function inside(p,r){return p.x>r.x+1e-8&&p.x<r.x+r.w-1e-8&&p.y>r.y+1e-8&&p.y<r.y+r.h-1e-8;}
function crosses(a,b,r){
 // Liang-Barsky clipping of open rectangle (touching boundary is permitted).
 var lo=0,hi=1,eps=1e-7;
 for(var v of [[a.x,b.x-a.x,r.x+eps,r.x+r.w-eps],[a.y,b.y-a.y,r.y+eps,r.y+r.h-eps]]){
  if(v[2]>=v[3])return false;
  if(Math.abs(v[1])<1e-12){if(v[0]<=v[2]||v[0]>=v[3])return false;continue;}
  var t1=(v[2]-v[0])/v[1],t2=(v[3]-v[0])/v[1];lo=Math.max(lo,Math.min(t1,t2));hi=Math.min(hi,Math.max(t1,t2));if(lo>=hi)return false;
 }
 return hi>lo;
}
function clear(a,b,rs,first,last){return rs.every(r=>!crosses(a,b,r)||(first&&inside(a,r)&&!inside(b,r))||(last&&inside(b,r)&&!inside(a,r)));}
function dist(a,b,ar){return Math.hypot((a.x-b.x)*ar,a.y-b.y);}
function detour(a,b,rs,ar,first,last){
 if(clear(a,b,rs,first,last))return [b];
 var nodes=[a,b],pad=.006;
 rs.forEach(r=>{[[r.x-pad,r.y-pad],[r.x+r.w+pad,r.y-pad],[r.x+r.w+pad,r.y+r.h+pad],[r.x-pad,r.y+r.h+pad]].forEach(x=>{var p={x:x[0],y:x[1]};if(point(p)&&!rs.some(q=>inside(p,q)))nodes.push(p);});});
 var d=nodes.map(()=>Infinity),prev=[],done=new Set();d[0]=0;
 while(done.size<nodes.length){var i=-1;for(var k=0;k<nodes.length;k++)if(!done.has(k)&&(i<0||d[k]<d[i]))i=k;if(i<0||!Number.isFinite(d[i]))break;if(i===1){var out=[];while(i!==0){out.unshift(nodes[i]);i=prev[i];}return out;}done.add(i);
  for(var j=1;j<nodes.length;j++){if(done.has(j)||j===i||!clear(nodes[i],nodes[j],rs,first&&i===0,last&&j===1))continue;var n=d[i]+dist(nodes[i],nodes[j],ar);if(n<d[j]){d[j]=n;prev[j]=i;}}
 }
 return null;
}
function repair(start,path,obstacles,ar){
 if(!point(start)||!Array.isArray(path)||!path.length||!path.every(point))return null;
 var rs=rects(obstacles);if(!rs.length)return path.slice();
 ar=Number.isFinite(ar)&&ar>0?ar:1;
 var target=path[path.length-1],points=path.slice(0,-1).filter(p=>!rs.some(r=>inside(p,r))&&dist(start,p,ar)>1e-8).concat([target]),out=[],from=start;
 for(var i=0;i<points.length;i++){var to=points[i];if(dist(from,to,ar)<1e-8){if(i===points.length-1&&!out.length)out.push(to);continue;}var next=detour(from,to,rs,ar,i===0,i===points.length-1);if(!next)return null;out.push(...next);from=to;}
 return out.length?out:[target];
}
// Let an already overlapping pair separate; otherwise do not enter another foot radius.
function mayStep(from,to,others,ar,radius){
 if(!point(from)||!point(to))return false;
 ar=Number.isFinite(ar)&&ar>0?ar:1;radius=radius||.026;if(dist(from,to,ar)<1e-8)return true;
 return (others||[]).every(p=>{
  if(!point(p))return true;
  var dx=(to.x-from.x)*ar,dy=to.y-from.y,px=(from.x-p.x)*ar,py=from.y-p.y;
  var before=Math.hypot(px,py),dot=px*dx+py*dy,after=dist(to,p,ar);
  if(before<radius)return dot>=-1e-10&&after>before+1e-7;
  var t=Math.max(0,Math.min(1,-dot/(dx*dx+dy*dy)));
  return Math.hypot(px+t*dx,py+t*dy)>=radius-1e-9;
 });
}
function direction(from,to,ar){var dx=(to.x-from.x)*ar,dy=to.y-from.y;if(Math.hypot(dx,dy)<1e-7)return null;return Math.abs(dy)>Math.abs(dx)*.85?(dy>0?'walk/front':'walk/back'):(dx<0?'walk/left':'walk/right');}

// Dynamic recovery: only alter the first obstructed leg, keeping all later waypoints and destination.
// Plan detours are limited to the existing corridor band; no invented room collision geometry.
function trafficPath(start,path,others,obstacles,ar,radius,band){
 if(!point(start)||!Array.isArray(path)||!path.length||!path.every(point))return null;
 ar=Number.isFinite(ar)&&ar>0?ar:1;radius=radius||.026;
 var target=path[0],near=(others||[]).filter(p=>point(p)&&!mayStep(start,target,[p],ar,radius));
 if(!near.length)return {points:path.slice(),changed:false};
 if(near.some(p=>dist(p,target,ar)<radius+.003))return null;
 if(band&&(start.y<band.min||start.y>band.max||target.y<band.min||target.y>band.max))return null;
 var fixed=rects(obstacles),pad=radius+.003;
 var dynamic=(others||[]).filter(p=>point(p)&&dist(start,p,ar)<dist(start,target,ar)+.12).map(p=>({x:p.x-pad/ar,y:p.y-pad,w:2*pad/ar,h:2*pad}));
 if(band)fixed=fixed.concat([{x:0,y:0,w:1,h:band.min},{x:0,y:band.max,w:1,h:1-band.max}]);
 var rs=fixed.concat(dynamic);
 function safe(candidate){
  if(!candidate||candidate.length<2)return false;
  var prev=start;
  for(var i=0;i<candidate.length;i++){
   var p=candidate[i];
   if(band&&(p.y<band.min||p.y>band.max))return false;
   if(!clear(prev,p,fixed,i===0,i===candidate.length-1&&path.length===1)||!mayStep(prev,p,others,ar,radius))return false;
   prev=p;
  }
  return true;
 }
 var candidate=detour(start,target,rs,ar,true,path.length===1);
 // At near-touch distance the shortest corner can still point toward the blocker.
 // Take a perpendicular clearance step before solving the rest of the same leg.
 if(!safe(candidate)){
  candidate=null;
  var dx=(target.x-start.x)*ar,dy=target.y-start.y,len=Math.hypot(dx,dy);
  if(len<1e-8)return null;
  for(var d of [.04,.055,.075]){
   for(var sign of [1,-1]){
    var side={x:start.x-sign*dy/len*d/ar,y:start.y+sign*dx/len*d};
    if(!point(side)||(band&&(side.y<band.min||side.y>band.max)))continue;
    if(!clear(start,side,fixed,true,false)||!mayStep(start,side,others,ar,radius))continue;
    var tail=detour(side,target,rs,ar,true,path.length===1),trial=tail&&[side].concat(tail);
    if(safe(trial)){candidate=trial;break;}
   }
   if(candidate)break;
  }
 }
 if(!candidate)return null;
 return {points:candidate.concat(path.slice(1)),changed:true};
}
function remaining(track,elapsed,duration){
 if(!track||!Array.isArray(track.points)||!track.points.length)return [];
 var d=track.length*Math.max(0,Math.min(1,elapsed/Math.max(.001,duration)));
 return track.points.filter((p,i)=>i>0&&track.ends[i]>d+1e-8);
}
// Reattempt only after a continuous wait and at bounded intervals; never advance through occupied space.
function recoveryClock(state,blocked,now){
 if(!blocked)return {since:null,next:0,attempt:false};
 var since=state&&state.since!=null?state.since:now;
 var next=state&&state.next||since+1200,attempt=now>=next;
 return {since:since,next:attempt?now+1500:next,attempt:attempt};
}
return {rects,inside,crosses,clear,repair,mayStep,direction,trafficPath,remaining,recoveryClock};
});