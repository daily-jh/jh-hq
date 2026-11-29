/* Motion indicators supplement actual sprite loops; they never change job state.
   Pickle1 owns character locomotion/pose transitions. Only verified doing tasks animate. */
(function(root){
'use strict';
var NS='http://www.w3.org/2000/svg',ids=['gpt','pickle1','pickle2','gemini','notion'],types={gpt:'plan',pickle1:'type',pickle2:'review',gemini:'read',notion:'document'};
var labels={type:'키보드 작업',review:'검수',read:'자료 읽기',plan:'계획 정리',document:'문서 작업',meeting:'협업 회의'};
function derive(m,tasks,mode,connection){
 if(mode!=='office_api'||!m||!ids.includes(m.id)||!connection||connection.k!=='online')return null;
 var owned=(Array.isArray(tasks)?tasks:[]).filter(t=>t&&t.status==='doing'&&t.assigneeId===m.id&&t.id!=null);
 if(!owned.length)return null;
 // Visual theme is chosen from job family, not proof of the model's specific physical action.
 return {kind:types[m.id],count:owned.length,label:labels[types[m.id]],taskIds:owned.map(t=>String(t.id))};
}
function svgNode(tag,attrs,parent){
 var n=document.createElementNS(NS,tag);Object.keys(attrs||{}).forEach(k=>n.setAttribute(k,String(attrs[k])));if(parent)parent.appendChild(n);return n;
}
function icon(kind){
 var svg=svgNode('svg',{viewBox:'0 0 48 40','aria-hidden':'true',focusable:'false',class:'v3-work-motion-svg'});
 var base=svgNode('g',{fill:'none',stroke:'#294e42','stroke-width':2,'stroke-linecap':'round','stroke-linejoin':'round'},svg);
 if(kind==='type'){
  svgNode('rect',{x:8,y:5,width:32,height:20,rx:3,fill:'#e6f2ed'},base);
  svgNode('path',{d:'M4 29h40l2 6H2z',fill:'#d3dfd7'},base);
  [13,20,27,34].forEach((x,i)=>svgNode('path',{d:'M'+x+' 14h5',class:'v3-key-pulse v3-key-'+i,stroke:'#38836b'},base));
  svgNode('path',{d:'M11 32h4m4 0h4m4 0h4m4 0h3',class:'v3-key-tap'},base);
 }else if(kind==='review'){
  svgNode('rect',{x:12,y:3,width:24,height:34,rx:3,fill:'#f7f8ee'},base);
  svgNode('path',{d:'M19 3v4h10V3',fill:'#c3d6c8'},base);
  [14,22,30].forEach((y,i)=>{svgNode('path',{d:'M16 '+y+'l2 2 4 -5',class:'v3-review-tick v3-key-'+i,stroke:'#38836b'},base);svgNode('path',{d:'M25 '+y+'h6'},base)});
 }else if(kind==='read'){
  svgNode('path',{d:'M24 10Q12 4 5 9v22q9 -4 19 1 10 -5 19 -1V9Q34 4 24 10z',fill:'#f2ead7'},base);
  svgNode('path',{d:'M24 10v22M10 15l9 1m-9 5 9 1m10 -6 9 -1m-9 7 9 -1'},base);
  svgNode('path',{d:'M24 10Q28 5 35 7v22q-7 -1 -11 3z',fill:'#fff7e2',class:'v3-page-flip'},base);
 }else if(kind==='meeting'){
  svgNode('path',{d:'M4 6h24v15H14l-5 5v-5H4z',fill:'#e2efea',class:'v3-meeting-bubble'},base);
  svgNode('path',{d:'M23 19h21v14h-6v4l-5-4H23z',fill:'#e5eafa',class:'v3-meeting-bubble v3-key-2'},base);
  svgNode('path',{d:'M10 13h3m4 0h3m9 13h3m4 0h3'},base);
 }else{
  svgNode('rect',{x:10,y:3,width:28,height:34,rx:3,fill:'#eef2e2'},base);
  [12,18,24,30].forEach((y,i)=>svgNode('path',{d:'M16 '+y+'h'+(i%2===0?16:11),class:'v3-key-pulse v3-key-'+i,stroke:'#38836b'},base));
  svgNode('path',{d:'M29 31l3-5 9-9 3 3-9 9z',fill:'#d8af6c',class:'v3-pen-write'},base);
 }
 return svg;
}
function sync(members,tasks,mode,connection){
 var map=new Map((members||[]).map(m=>[m.id,m]));
 document.querySelectorAll('#hqScene .hq-actor[data-id]').forEach(function(n){
  var m=map.get(n.dataset.id),p=derive(m,tasks,mode,typeof connection==='function'?connection(n.dataset.id):null);
  var badge=n.querySelector('.v3-work-motion');
  if(!p){if(badge)badge.remove();return;}
  if(!badge){badge=document.createElement('span');badge.className='v3-work-motion';badge.setAttribute('aria-hidden','true');n.appendChild(badge);}
  if(badge.dataset.kind!==p.kind){badge.textContent='';badge.appendChild(icon(p.kind));badge.dataset.kind=p.kind;}
  badge.title=p.label+' · 실제 배정 진행 업무 '+p.count+'건 · 시각 연출';
 });
}
function preview(){
 var host=document.getElementById('v3WorkMotionPreview');if(!host)return;
 Object.keys(labels).forEach(function(k){var item=document.createElement('div');item.className='v3-motion-example';item.appendChild(icon(k));var name=document.createElement('span');name.textContent=labels[k];item.appendChild(name);host.appendChild(item)});
}
root.HQWorkMotionV3={derive:derive,sync:sync,icon:icon};
if(typeof document!=='undefined'){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',preview);else preview()}
})(window);
