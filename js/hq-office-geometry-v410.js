/* V4.10: manually calibrated conservative cores on the original 856x330 floor crops.
 * The front route is the existing virtual circulation strip, not a photographed corridor.
 * Chairs, shadows and movable decorations are deliberately excluded. */
(function(root,factory){
 if(typeof module==='object'&&module.exports)module.exports=factory(require('./hq-office-art-v34.js'),require('./hq-office-nav-v47.js'));
 else root.HQOfficeGeometry=factory(root.HQOfficeArt,root.HQOfficeNav);
})(typeof globalThis!=='undefined'?globalThis:this,function(Art,Nav){
'use strict';
var W=856,H=330;
var furniture={
 '3f':[
 ['ceo-desk',116,141,219,186],['ceo-storage',57,47,259,72],
 ['ceo-front-storage',119,272,205,284],['meeting-table',345,130,428,207],['ops-desk-left',501,100,565,136],['ops-desk-right',579,100,647,136]
 ],
 '2f':[
 ['server-top',57,46,150,82],['server-left',59,124,101,249],['server-desk',150,115,206,223],
 ['dev-top-left',335,53,405,82],['dev-top-right',443,53,501,82],['dev-left',286,95,315,222],
 ['dev-center',413,130,503,201],['dev-bottom',377,270,503,294]
 ],
 '1f':[
 ['archive-top',82,39,195,64],['archive-left',56,72,87,280],['archive-desk',140,134,175,216],
 ['archive-right',219,128,234,289],['strategy-table',308,128,390,200],
 ['cafe-top-storage',450,40,561,61],['cafe-counter',450,107,562,135],['cafe-table-left',480,207,501,231],['cafe-table-right',583,198,606,219],
 ['cafe-sofa-right',621,173,647,236],['cafe-sofa-bottom',557,255,618,281]
 ]};
var divisions={'3f':[268,493,660],'2f':[268,556,660],'1f':[241,438,660]};
function rect(id,kind,x1,y1,x2,y2){return{id:id,kind:kind,x:x1/W,y:y1/H,w:(x2-x1)/W,h:(y2-y1)/H};}
function obstacles(f){
 if(!furniture[f])return [];
 var result=[rect('north-boundary','wall',0,0,W,33),rect('west-boundary','wall',0,0,40,330),rect('east-boundary','wall',817,0,W,330)];
 divisions[f].forEach(function(x,i){result.push(rect('partition-'+i,'wall',x-3,32,x+3,285));});
 // Physical elevator housing and stairs; visual lift transfer uses the existing separate shaft waypoint.
 result.push(rect('lift-housing','wall',672,35,749,120));
 result.push(rect('stair-core','wall',f==='3f'?757:742,120,797,f==='3f'?235:224));
 furniture[f].forEach(function(v){result.push(rect(v[0],'furniture',v[1],v[2],v[3],v[4]));});
 return result;
}
function valid(p){return p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1;}
function near(a,b){return Math.abs(a.x-b.x)<1e-8&&Math.abs(a.y-b.y)<1e-8;}
function segment(f,from,points){
 if(!furniture[f]||!valid(from)||!points.length||!points.every(valid))return null;
 var rs=obstacles(f),walls=rs.filter(r=>r.kind==='wall'),end=points[points.length-1];
 if(walls.some(r=>Nav.inside(from,r)||Nav.inside(end,r)))return null;
 var path=Nav.repair(from,points,rs,W/H);if(!path)return null;
 var prev=from;
 for(var i=0;i<path.length;i++){
  var q=path[i];
  if(!Nav.clear(prev,q,walls,false,false)||!Nav.clear(prev,q,rs.filter(r=>r.kind==='furniture'),i===0,i===path.length-1))return null;
  prev=q;
 }
 return path;
}
function route(from,to){
 if(!from||!to||!furniture[from.floor]||!furniture[to.floor])return null;
 var raw=Art.route(from,to);if(!raw||!raw.length)return null;
 var floor=from.floor,start=from.local||Art.seatPoint(floor,from.seatId),out=[],group=[];
 function push(f,p,kind){var q=Art.world(f,p);q.local={x:p.x,y:p.y};q.kind=kind;out.push(q);}
 function flush(){
  if(!group.length)return true;
  var last=group[group.length-1],path=segment(floor,start,group.map(p=>p.local));if(!path)return false;
  path.forEach((p,i)=>push(floor,p,i===path.length-1?last.kind:'walk'));
  start=last.local;group=[];return true;
 }
 for(var i=0;i<raw.length;i++){
  var p=raw[i];if(p.kind==='lift'){
   if(!flush()||!near(start,p.local))return null;
   floor=p.floor;start=p.local;push(floor,start,'lift');
  }else{
   if(p.floor!==floor)return null;group.push(p);
  }
 }
 return flush()?out:null;
}
return{obstacles,segment,route};
});