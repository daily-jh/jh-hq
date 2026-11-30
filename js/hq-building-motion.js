(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.HQBuildingMotion=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
var floors=['3f','2f','1f'],g={left:.14,width:.83,top:.055,band:.312,depth:.265},shaft=.542;
function project(f,p){var i=floors.indexOf(f);if(i<0)throw Error('unknown floor');return{x:g.left+g.width*p.x,y:g.top+i*g.band+g.depth*p.y,floor:f};}
function entry(l){return l.entry||{x:.485,y:.62};}
function targetPoint(l,s){if(!s)return entry(l);if(l.id==='1f'&&s.owner==='notion')return{x:.17,y:.40};if(l.id==='1f'&&s.owner==='gemini')return{x:.39,y:.40};if(s.kind==='meeting'&&l.id==='3f'){var i=l.seats.filter(x=>x.kind==='meeting').findIndex(x=>x.id===s.id);if(i>=0)return{x:.69+(i%3)*.095,y:.20+Math.floor(i/3)*.22};}return{x:s.anchorX,y:s.anchorY};}
function uniqueMembers(ms){var m=new Map();(ms||[]).forEach(x=>{if(x&&x.id){var old=m.get(x.id);if(!old||Date.parse(x.updatedAt||0)>=Date.parse(old.updatedAt||0))m.set(x.id,x);}});return Array.from(m.values());}
function plan(ls,from,to,pathfinder){var a=ls[from.floor],b=ls[to.floor];if(!a||!b)return null;var out=[],seat=b.seats.find(s=>s.id===to.seatId),target=targetPoint(b,seat),pos=from.local||entry(a);
function push(f,p,k){var q=project(f,p);q.local={x:p.x,y:p.y};q.kind=k||'walk';var prev=out[out.length-1];if(!prev||prev.x!==q.x||prev.y!==q.y)out.push(q);}
function nearest(l,p){return (l.waypoints.nodes||[]).reduce((best,n)=>!best||Math.hypot(n.x-p.x,n.y-p.y)<Math.hypot(best.x-p.x,best.y-p.y)?n:best,null);}
function along(f,l,p,n){var pts=n&&pathfinder(l,p,n);if(!pts||!pts.length)return false;pts.forEach(q=>push(f,q));return true;}
if(from.floor!==to.floor){var en=entry(a),ex=entry(b),n=nearest(a,en);if(!along(from.floor,a,pos,n&&n.id))return null;push(from.floor,en);out.push({x:shaft,y:project(from.floor,en).y,floor:from.floor,local:en,kind:'lift'});out.push({x:shaft,y:project(to.floor,ex).y,floor:to.floor,local:ex,kind:'lift'});push(to.floor,ex,'exit');pos=ex;}
var n2=nearest(b,target);if(!along(to.floor,b,pos,seat&&seat.walkNode||n2&&n2.id))return null;if(seat)push(to.floor,{x:seat.groundX==null?seat.anchorX:seat.groundX,y:seat.groundY==null?seat.anchorY:seat.groundY});push(to.floor,target,'arrive');return out;}
function restTarget(ls,current,used){var f=current==='1f'?'3f':'1f',s=(ls[f].seats||[]).find(s=>s.kind==='rest'&&!s.owner&&!(used||[]).includes(s.id));return s?{floor:f,seatId:s.id,state:'rest'}:null;}
return{floors,geometry:g,shaft,project,entry,targetPoint,uniqueMembers,plan,restTarget};
});