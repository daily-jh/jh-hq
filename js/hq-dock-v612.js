/* Lucian #208: magnify existing office dock controls without changing navigation. */
(function(){
'use strict';
var d=document, dock=null, frame=0, pointer=null;
var media=window.matchMedia('(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)');
function controls(){return dock?Array.from(dock.querySelectorAll('button[data-dock-view], .hq-board-tab')).filter(function(b){return b.getClientRects().length>0;}):[];}
function reset(){if(frame)cancelAnimationFrame(frame);frame=0;pointer=null;if(dock)dock.querySelectorAll('[data-dock-magnify]').forEach(function(b){b.style.removeProperty('--hq-dock-scale');b.removeAttribute('data-dock-magnify');});}
function render(){frame=0;if(!dock||!pointer||!media.matches)return;controls().forEach(function(b){var r=b.getBoundingClientRect(), dist=Math.abs(pointer.x-(r.left+r.width/2)), weight=Math.max(0,1-dist/Math.max(100,r.width*1.7));b.style.setProperty('--hq-dock-scale',String(1+weight*0.12));b.setAttribute('data-dock-magnify','');});}
function move(e){if(!media.matches||e.pointerType!=='mouse'){reset();return;}pointer={x:e.clientX};if(!frame)frame=requestAnimationFrame(render);}
function attach(){var next=d.querySelector('#hqSingleOffice .v54-dock-links');if(next===dock)return;if(dock){reset();dock.removeEventListener('pointermove',move);dock.removeEventListener('pointerleave',reset);}dock=next;if(dock){dock.addEventListener('pointermove',move,{passive:true});dock.addEventListener('pointerleave',reset);}}
if(media.addEventListener)media.addEventListener('change',reset);
window.addEventListener('blur',reset);d.addEventListener('visibilitychange',function(){if(d.hidden)reset();});
attach();new MutationObserver(attach).observe(d.getElementById('hqSingleOffice')||d.body,{childList:true,subtree:true});
})();