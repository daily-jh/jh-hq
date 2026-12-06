/* Mobile keyboard/address-bar viewport adaptation. No state or API writes. */
(function(root){
'use strict';
function viewportSize(v){
 if(!v||!Number.isFinite(v.height)||v.height<=0||!Number.isFinite(v.offsetTop)||!Number.isFinite(v.scale)||Math.abs(v.scale-1)>.02)return null;
 return {height:Math.floor(v.height),top:Math.max(0,Math.round(v.offsetTop))};
}
if(typeof module==='object'&&module.exports){module.exports={viewportSize:viewportSize};return;}
var d=root.document,vv=root.visualViewport;if(!d||!vv)return;
var frame=0,media=root.matchMedia('(max-width:760px)');
function update(){
 frame=0;var style=d.documentElement.style,v=media.matches?viewportSize(vv):null;
 if(v){style.setProperty('--hq-chat-vv-height',v.height+'px');style.setProperty('--hq-chat-vv-top',v.top+'px');}
 else{style.removeProperty('--hq-chat-vv-height');style.removeProperty('--hq-chat-vv-top');}
}
function queue(){if(!frame)frame=root.requestAnimationFrame(update);}
vv.addEventListener('resize',queue,{passive:true});vv.addEventListener('scroll',queue,{passive:true});
root.addEventListener('resize',queue,{passive:true});if(media.addEventListener)media.addEventListener('change',queue);
update();
})(typeof window!=='undefined'?window:this);
