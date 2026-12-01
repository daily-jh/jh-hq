/* Gemini original artwork; canonical coordinates follow the 856×330 floor crops. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.HQOfficeArt=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
var floors=['3f','2f','1f'],offsets={'3f':70,'2f':440,'1f':815},shaft=.824,corridor=.936,base='assets/plush-v34/';
var sourcePlan={w:896,h:1200,url:base+'2_floorplan_all_raw.webp'},compact={w:856,h:1014,band:330,gap:12};
var views={section:{image:'1_full_building_raw.webp',w:1200,h:896},plan:{image:'2_floorplan_all_raw.webp',w:compact.w,h:compact.h},'3f':{image:'2_floorplan_3f_raw.webp',w:856,h:330},'2f':{image:'2_floorplan_2f_raw.webp',w:856,h:330},'1f':{image:'2_floorplan_1f_raw.webp',w:856,h:330}};
Object.keys(views).forEach(function(k){views[k].url=base+views[k].image;});
var rooms={
 '3f':[{label:'대표실',x:.18,door:.272,range:[.04,.314]},{label:'대회의실',x:.45,door:.325,range:[.314,.575]},{label:'운영총괄실',x:.675,door:.745,range:[.575,.772]},{label:'LIFT·계단',x:.865,door:.824,range:[.772,1]}],
 '2f':[{label:'시스템실',x:.18,door:.284,range:[.04,.314]},{label:'QA검수·개발실',x:.48,door:.625,range:[.314,.655]},{label:'협업·라운지',x:.714,door:.706,range:[.655,.772]},{label:'LIFT·계단',x:.865,door:.824,range:[.772,1]}],
 '1f':[{label:'문서·자료실',x:.164,door:.251,range:[.04,.283]},{label:'전략·조사실',x:.397,door:.472,range:[.283,.51]},{label:'카페·휴식 라운지',x:.648,door:.748,range:[.51,.772]},{label:'LIFT·계단',x:.865,door:.824,range:[.772,1]}]};
var seats={
 '3f.ceo':[.195,.37],'3f.ops':[.623,.50],'3f.collab.1':[.71,.50],
 '3f.meet.1':[.45,.345],'3f.meet.2':[.502,.448],'3f.meet.3':[.512,.625],'3f.meet.4':[.45,.74],'3f.meet.5':[.386,.625],'3f.meet.6':[.387,.448],
 '3f.rest.1':[.605,.70],'3f.rest.2':[.66,.70],'3f.rest.3':[.715,.70],'3f.rest.4':[.71,.80],
 '2f.sys':[.16,.48],'2f.qa':[.46,.32],'2f.dev':[.54,.67],'2f.dev.2':[.55,.32],'2f.dev.3':[.478,.82],
 '2f.meet.1':[.386,.415],'2f.meet.2':[.39,.605],'2f.meet.3':[.495,.395],'2f.meet.4':[.595,.48],'2f.meet.5':[.51,.745],
 '2f.rest.1':[.688,.62],'2f.rest.2':[.73,.62],
 '1f.docs':[.145,.55],'1f.archive':[.407,.365],'1f.reception':[.415,.76],
 '1f.cafe.1':[.575,.37],'1f.cafe.2':[.635,.37],'1f.cafe.3':[.575,.60],'1f.cafe.4':[.692,.60],
 '1f.rest.1':[.656,.79],'1f.rest.2':[.705,.79],'1f.rest.3':[.742,.63],'1f.rest.4':[.744,.78]};
function seatPoint(f,id){var p=seats[id];return p?{x:p[0],y:p[1]}:{x:shaft,y:.79};}
function world(f,p){return{x:(20+856*p.x)/896,y:(offsets[f]+330*p.y)/1200,floor:f};}
function local(f,p){return{x:(p.x*896-20)/856,y:(p.y*1200-offsets[f])/330};}
function clamp(x){return Math.max(0,Math.min(1,x));}
// Preserve canonical route/seat coordinates. Only the view projection is compacted.
function compactY(y){var py=y*sourcePlan.h;for(var i=0;i<floors.length;i++){var start=offsets[floors[i]],top=i*(compact.band+compact.gap),end=start+compact.band;if(py<=end)return clamp((top+Math.max(0,py-start))/compact.h);if(i<floors.length-1&&py<offsets[floors[i+1]])return (top+compact.band+compact.gap*(py-end)/(offsets[floors[i+1]]-end))/compact.h;}return 1;}
function compactPoint(p){return{x:clamp((p.x*sourcePlan.w-20)/compact.w),y:compactY(p.y),visible:true};}
function sectionX(f,x){var controls=f==='3f'?[[0,.04],[.314,.34],[.575,.55],[.772,.76],[shaft,.835],[1,.94]]:f==='2f'?[[0,.04],[.314,.39],[.655,.60],[.772,.76],[shaft,.835],[1,.94]]:[[0,.04],[.283,.33],[.51,.50],[.772,.76],[shaft,.835],[1,.94]];for(var i=1;i<controls.length;i++){var a=controls[i-1],b=controls[i];if(x<=b[0])return a[1]+(b[1]-a[1])*clamp((x-a[0])/(b[0]-a[0]));}return .94;}
function sectionY(p){var points=[];floors.forEach(function(f,i){var baseline=[.375,.642,.905][i];points.push([world(f,{x:0,y:0}).y,baseline-.145],[world(f,{x:0,y:1}).y,baseline]);});for(var i=1;i<points.length;i++){var a=points[i-1],b=points[i];if(p.y<=b[0])return a[1]+(b[1]-a[1])*clamp((p.y-a[0])/(b[0]-a[0]));}return points[points.length-1][1];}
function floorOf(p){return floors.reduce(function(a,f){return Math.abs(local(a,p).y-.5)<=Math.abs(local(f,p).y-.5)?a:f;},floors[0]);}
function screen(view,p){if(view==='plan')return compactPoint(p);if(view==='section'){var f=floorOf(p),q=local(f,p);return{x:sectionX(f,q.x),y:sectionY(p),visible:true};}if(offsets[view]!==undefined){var q=local(view,p);return{x:clamp(q.x),y:clamp(q.y),visible:q.x>=-1e-8&&q.x<=1+1e-8&&q.y>=-1e-8&&q.y<=1+1e-8};}return{x:p.x,y:p.y,visible:true};}
function room(f,p){return rooms[f].find(function(r){return p.x>=r.range[0]&&p.x<r.range[1];})||rooms[f][rooms[f].length-1];}
function route(from,to){if(!offsets[from.floor]||!offsets[to.floor])return null;var out=[],origin=from.local||seatPoint(from.floor,from.seatId),target=to.local||seatPoint(to.floor,to.seatId),r1=room(from.floor,origin),r2=room(to.floor,target);
function push(f,p,k){var q=world(f,p);q.local={x:p.x,y:p.y};q.kind=k||'walk';var last=out[out.length-1];if(!last||last.x!==q.x||last.y!==q.y)out.push(q);}
function exit(f,p,r){push(f,{x:r.door,y:p.y});push(f,{x:r.door,y:corridor});}
function enter(f,p,r){push(f,{x:r.door,y:corridor});push(f,{x:r.door,y:p.y});push(f,p,'arrive');}
if(from.floor===to.floor&&r1===r2){push(to.floor,target,'arrive');return out;}
exit(from.floor,origin,r1);if(from.floor!==to.floor){push(from.floor,{x:shaft,y:corridor});push(from.floor,{x:shaft,y:.77});push(to.floor,{x:shaft,y:.77},'lift');push(to.floor,{x:shaft,y:corridor},'exit');}enter(to.floor,target,r2);return out;}
function labelPoints(view){var result=[];floors.forEach(function(f,i){if(offsets[view]!==undefined&&f!==view)return;var y=view==='section'?[.095,.405,.663][i]:view==='plan'?(i*(compact.band+compact.gap)+9)/compact.h:.035;rooms[f].forEach(function(r){var x=view==='section'?sectionX(f,r.x):view==='plan'?r.x:r.x;result.push({floor:f,x:x,y:y,label:r.label});});});return result;}
function floorLabel(view,f){var i=floors.indexOf(f);if(offsets[view]!==undefined)return{left:.012,top:.012};return{left:.012,top:view==='section'?[.035,.379,.645][i]:(i*(compact.band+compact.gap)+5)/compact.h};}
return{floors,views,sourcePlan,compact,offsets,rooms,seats,shaft,corridor,seatPoint,world,local,screen,route,labelPoints,floorLabel};
});
