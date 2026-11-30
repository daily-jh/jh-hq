/* V3.1 office camera. Presentation only; never changes layout or actor state. */
(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.HQViewport=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  var MIN=1,MAX=3;
  function clamp(v,a,b){return Math.min(b,Math.max(a,v));}
  function bound(cam,view){
    var z=clamp(Number(cam.z)||1,MIN,MAX);
    var mx=Math.max(0,(view.frameW*z-view.w)/2);
    var my=Math.max(0,(view.frameH*z-view.h)/2);
    return {z:z,x:z===1?0:clamp(Number(cam.x)||0,-mx,mx),y:z===1?0:clamp(Number(cam.y)||0,-my,my)};
  }
  function zoom(cam,z,anchor,view){
    z=clamp(z,MIN,MAX);
    var r=z/cam.z;
    return bound({z:z,x:anchor.x+(cam.x-anchor.x)*r,y:anchor.y+(cam.y-anchor.y)*r},view);
  }
  function mount(stage,frame,tools,onManual){
    if(!stage||!frame||!tools||stage.dataset.cameraMounted)return;
    stage.dataset.cameraMounted='1';
    var cam={z:1,x:0,y:0}, points=new Map(), gesture=null, moved=false,suppressUntil=0;
    var group=document.createElement('div');group.className='hq-camera';
    group.setAttribute('role','group');group.setAttribute('aria-label','사무실 화면 확대 및 이동');
    function button(label,title,action){
      var b=document.createElement('button');b.type='button';b.textContent=label;
      b.title=title;b.setAttribute('aria-label',title);b.addEventListener('click',action);group.appendChild(b);return b;
    }
    function manual(){if(typeof onManual==='function')onManual();}
    var minus=button('−','축소',function(){manual();change(cam.z-.5);});
    var reset=button('100%','기본 배율로 복귀',function(){manual();cam={z:1,x:0,y:0};paint();});
    var plus=button('+','확대',function(){manual();change(cam.z+.5);});
    tools.appendChild(group);
    function view(){return {w:stage.clientWidth,h:stage.clientHeight,frameW:frame.offsetWidth,frameH:frame.offsetHeight};}
    function center(p){var r=stage.getBoundingClientRect();return {x:p.x-r.left-r.width/2,y:p.y-r.top-r.height/2};}
    function paint(){
      cam=bound(cam,view());
      frame.style.scale=cam.z===1?'':String(cam.z);
      frame.style.translate=cam.z===1?'':cam.x+'px '+cam.y+'px';
      stage.dataset.cameraZoom=cam.z>1?'1':'0';
      reset.textContent=Math.round(cam.z*100)+'%';
      minus.disabled=cam.z<=MIN;plus.disabled=cam.z>=MAX;
    }
    function change(z){cam=zoom(cam,z,{x:0,y:0},view());paint();}
    function point(e){return {x:e.clientX,y:e.clientY};}
    function pair(){
      var p=Array.from(points.values());if(p.length<2)return null;
      return {distance:Math.max(1,Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y)),mid:center({x:(p[0].x+p[1].x)/2,y:(p[0].y+p[1].y)/2})};
    }
    stage.addEventListener('pointerdown',function(e){
      if(cam.z===1||e.button!==0||points.size>=2)return;
      points.set(e.pointerId,point(e));
      if(points.size===1){moved=false;gesture={start:point(e),cam:Object.assign({},cam)};}
      else{var p=pair();gesture={pair:p,cam:Object.assign({},cam)};moved=true;}
    });
    stage.addEventListener('pointermove',function(e){
      if(!points.has(e.pointerId)||!gesture)return;
      points.set(e.pointerId,point(e));
      if(points.size===2&&gesture.pair){
        var p=pair(),g=gesture;
        var next=zoom(g.cam,g.cam.z*p.distance/g.pair.distance,g.pair.mid,view());
        cam=bound({z:next.z,x:next.x+p.mid.x-g.pair.mid.x,y:next.y+p.mid.y-g.pair.mid.y},view());
      }else if(points.size===1&&gesture.start){
        var dx=e.clientX-gesture.start.x,dy=e.clientY-gesture.start.y;
        if(!moved&&Math.hypot(dx,dy)<7)return;
        moved=true;cam=bound({z:gesture.cam.z,x:gesture.cam.x+dx,y:gesture.cam.y+dy},view());
      }
      if(moved){manual();try{stage.setPointerCapture(e.pointerId);}catch(err){}paint();}
    });
    function finish(e){
      if(!points.has(e.pointerId))return;
      points.delete(e.pointerId);
      if(moved)suppressUntil=Date.now()+350;
      if(points.size===1)gesture={start:Array.from(points.values())[0],cam:Object.assign({},cam)};
      else{gesture=null;moved=false;}
    }
    window.addEventListener('pointerup',finish);window.addEventListener('pointercancel',finish);
    stage.addEventListener('click',function(e){if(Date.now()<suppressUntil){e.preventDefault();e.stopImmediatePropagation();}},true);
    stage.addEventListener('keydown',function(e){
      if(cam.z===1||e.target!==stage)return;
      var d={ArrowLeft:[40,0],ArrowRight:[-40,0],ArrowUp:[0,40],ArrowDown:[0,-40]}[e.key];
      if(!d)return;manual();e.preventDefault();cam.x+=d[0];cam.y+=d[1];paint();
    });
    stage.tabIndex=0;stage.setAttribute('aria-label','사무실 지도. 확대 후 드래그하거나 방향키로 이동');
    if(typeof ResizeObserver!=='undefined')new ResizeObserver(paint).observe(stage);
    if(typeof MutationObserver!=='undefined')new MutationObserver(function(){
      cam={z:1,x:0,y:0};points.clear();gesture=null;paint();
    }).observe(stage,{attributes:true,attributeFilter:['data-floor','data-art-view','data-plan-large']});
    paint();
    return {focus:function(p,z){if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)||points.size)return;var v=view(),scale=clamp(z||1.65,MIN,MAX);if(!v.w||!v.h||!v.frameW||!v.frameH)return;cam=bound({z:scale,x:(.5-p.x)*v.frameW*scale,y:(.5-p.y)*v.frameH*scale},v);paint();}};
  }
  return Object.freeze({bound:bound,zoom:zoom,mount:mount});
});
