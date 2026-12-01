/* V5 geometry — no path through a supplied obstacle, no speculative detour. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQSingleNav=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
function point(p){return p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1;}
function box(b){return Array.isArray(b)&&b.length===4&&b.every(function(n){return Number.isFinite(n)&&n>=0&&n<=1;})&&b[0]<b[2]&&b[1]<b[3];}
function intersects(a,b,r){
 var lo=0,hi=1;
 for(var i=0;i<2;i++){var x=i?a.y:a.x,y=i?b.y:b.x,d=y-x,l=r[i],h=r[i+2];if(Math.abs(d)<1e-12){if(x<l||x>h)return false;continue;}var t=(l-x)/d,u=(h-x)/d;lo=Math.max(lo,Math.min(t,u));hi=Math.min(hi,Math.max(t,u));if(lo>hi)return false;}return true;
}
function build(c){
 if(!Array.isArray(c.waypoints)||!Array.isArray(c.edges)||!Array.isArray(c.obstacles))return null;
 var nodes=new Map(),adj=new Map(),seen=new Set(),obs=c.obstacles;
 if(!obs.every(function(o){return o&&box(o.bbox);}))return null;
 for(var p of c.waypoints){if(!point(p)||typeof p.id!=='string'||!p.id||nodes.has(p.id))return null;nodes.set(p.id,p);adj.set(p.id,[]);}
 function clear(a,b){return point(a)&&point(b)&&!obs.some(function(o){return intersects(a,b,o.bbox);});}
 function dist(a,b){return Math.hypot((a.x-b.x)*c.width,(a.y-b.y)*c.height);}
 var blocked=[];
 for(var e of c.edges){if(!Array.isArray(e)||e.length!==2||e[0]===e[1]||!nodes.has(e[0])||!nodes.has(e[1]))return null;var k=e.slice().sort().join('|');if(seen.has(k))return null;seen.add(k);var a=nodes.get(e[0]),b=nodes.get(e[1]);if(!clear(a,b)){blocked.push(e);continue;}adj.get(a.id).push(b.id);adj.get(b.id).push(a.id);}
 function route(start,targetId){
  if(!point(start)||!nodes.has(targetId)||!clear(start,start)||!clear(nodes.get(targetId),nodes.get(targetId)))return null;
  // Attach only to the nearest visible waypoint, not arbitrary shortcut edges.
  var choices=Array.from(nodes.values()).filter(function(p){return adj.get(p.id).length&&clear(start,p);}).sort(function(a,b){return dist(start,a)-dist(start,b);});
  if(!choices.length)return null;var first=choices[0].id,queue=new Set(nodes.keys()),cost=new Map([[first,0]]),prev=new Map();
  while(queue.size){var cur=null,best=Infinity;queue.forEach(function(id){var v=cost.get(id);if(v!==undefined&&v<best){best=v;cur=id;}});if(cur===null)break;queue.delete(cur);if(cur===targetId){var path=[nodes.get(cur)];while(prev.has(cur)){cur=prev.get(cur);path.unshift(nodes.get(cur));}return [start].concat(path);}for(var next of adj.get(cur)){if(!queue.has(next))continue;var n=best+dist(nodes.get(cur),nodes.get(next));if(n<(cost.get(next)??Infinity)){cost.set(next,n);prev.set(next,cur);}}}return null;
 }
 return {blocked:blocked,clear:clear,route:route,reachable:function(id){return nodes.has(id)&&adj.get(id).length>0;}};
}
return Object.freeze({intersects:intersects,build:build});
});
