/* V3 receipt presentation. Delivery is not reading, and ACK is not approval. */
(function(root){
'use strict';
var labels={pending:'미확인',delivered:'수신',read:'열람 확인',acknowledged:'내용 확인',accepted:'업무 수락',declined:'수행 불가',approved:'결재 승인',rejected:'결재 반려'};
function project(message,recipient,events){
 var rows=(events||[]).filter(e=>e&&String(e.message_id)===String(message.id)&&e.actor_id===recipient&&e.authenticated===true&&e.source==='server'&&Number.isFinite(Date.parse(e.at)));
 var latest=(kind)=>rows.filter(e=>e.kind===kind).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))[0]||null;
 var delivery=latest('delivered'),read=latest('read'),ack=latest('acknowledged'),decision=rows.filter(e=>e.kind==='accepted'||e.kind==='declined').sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))[0]||null;
 var state=decision?decision.kind:ack?'acknowledged':read?'read':delivery?'delivered':'pending';
 return {recipient,state,label:labels[state],delivery_at:delivery&&delivery.at,read_at:read&&read.at,ack_at:ack&&ack.at,decision_at:decision&&decision.at};
}
function summarize(message,recipients,events){
 var rows=[...new Set(recipients||[])].map(r=>project(message,r,events));
 return {total:rows.length,acknowledged:rows.filter(r=>r.ack_at||r.decision_at).length,unconfirmed:rows.filter(r=>!r.ack_at&&!r.decision_at).length,rows};
}
var api={project,summarize};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.HQReceiptsV3=api;
})(typeof window!=='undefined'?window:globalThis);
