/* Deterministic route planner for validated waypoint graphs. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQRoute=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
function route(nodes,edges,start,goal,blocked){
 const map=new Map(nodes.map(n=>[n.id,n])), deny=new Set(blocked||[]);
 if(!map.has(start)||!map.has(goal)||deny.has(start)||deny.has(goal))return null;
 const adj=new Map(nodes.map(n=>[n.id,[]]));
 for(const e of edges){if(!map.has(e.from)||!map.has(e.to)||!Number.isFinite(e.cost)||e.cost<0)continue;adj.get(e.from).push([e.to,e.cost]);if(e.bidirectional===true)adj.get(e.to).push([e.from,e.cost]);}
 const dist=new Map([[start,0]]),prev=new Map(),open=new Set([start]),closed=new Set();
 while(open.size){let u;for(const v of open)if(u===undefined||dist.get(v)<dist.get(u))u=v;
 open.delete(u);if(u===goal){const path=[u];while(prev.has(u)){u=prev.get(u);path.unshift(u);}return {path,cost:dist.get(goal)};}
 closed.add(u);for(const [v,w] of adj.get(u)){if(deny.has(v)||closed.has(v))continue;const d=dist.get(u)+w;if(!dist.has(v)||d<dist.get(v)){dist.set(v,d);prev.set(v,u);open.add(v);}}
 }return null;
}
return Object.freeze({route});
});
