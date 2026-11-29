/* Pure presentation policy. Never authenticates or infers provider quota. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQEvidence=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
function classify(member,events,now,maxAge){
 now=Number(now);maxAge=maxAge==null?300000:Number(maxAge);
 if(!member||!member.id||member.status==='offline'||member.status==='waiting')return {state:'offline',verified:false};
 var valid=(Array.isArray(events)?events:[]).filter(function(e){
 if(!e||e.actor_id!==member.id||e.verified!==true||!e.id||!e.task_id)return false;
 var t=Date.parse(e.at);return Number.isFinite(t)&&Number.isFinite(now)&&Number.isFinite(maxAge)&&maxAge>=0&&t<=now&&now-t<=maxAge;
 }).sort(function(a,b){return Date.parse(b.at)-Date.parse(a.at);});
 var e=valid[0];
 if(e&&['running','meeting','review','reporting'].indexOf(e.state)>=0)return {state:e.state,verified:true,eventId:e.id,taskId:e.task_id};
 return {state:'standby',verified:false};
}
function reserve(seats,actor,seat){
 if(!actor||!seat||!seats||typeof seats!=='object')return null;
 var own=Object.prototype.hasOwnProperty;
 if(own.call(seats,seat)&&seats[seat]!==actor)return null;
 var next=Object.create(null);
 Object.keys(seats).forEach(function(k){if(seats[k]!==actor)next[k]=seats[k];});
 next[seat]=actor;return next;
}
return Object.freeze({classify:classify,reserve:reserve});
});
