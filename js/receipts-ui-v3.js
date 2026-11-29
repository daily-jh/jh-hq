/* Draft UI: no invented reads or receipts. Existing ACK text is evidence only. */
(function(root){
'use strict';
function textNode(parent,tag,txt){var n=document.createElement(tag);n.textContent=txt;parent.appendChild(n);return n;}
function explicitReplies(message,messages){
 var id=String(message.id), re=new RegExp('^\\s*\\[ACK\\s+#'+id+'\\]','i');
 var map=new Map();
 (messages||[]).forEach(function(m){
   if(/^\d+$/.test(String(m.id))&&m.authorId!==message.authorId&&m.authorId!=='system'&&Date.parse(m.at)>=Date.parse(message.at)&&re.test(String(m.text||'')))map.set(m.authorId,m);
 });
 return Array.from(map.values());
}
function displayFallback(box,message,messages){
 box.textContent='';
 textNode(box,'p','정식 수신·열람 API 미연동/조회 실패 — 읽음이나 승인은 추정하지 않습니다.');
 var replies=explicitReplies(message,messages);
 textNode(box,'b','명시 확인 회신 '+replies.length+'건 (채팅 증빙, 개별 인증 여부 별도 검증)');
 replies.forEach(function(m){textNode(box,'p',m.authorId+' · '+new Date(m.at).toLocaleString('ko-KR')+' · #'+m.id);});
 if(!replies.length)textNode(box,'p','지정 형식의 확인 회신이 아직 없습니다.');
}
// Adapter for the actual v3/server-worker receipts.py response.
// Only data returned by the server; never mark an item seen from rendering this view.
function normalizeRows(msg,d){
 if(!d||String(d.message_id)!==String(msg.id)||!Array.isArray(d.recipients)||!Array.isArray(d.receipts))throw Error('invalid receipt response');
 var recipients=new Set(d.recipients);
 if(recipients.size!==d.recipients.length||d.recipients.some(x=>typeof x!=='string'||!x))throw Error('invalid recipients');
 var byId=new Map();
 d.receipts.forEach(function(r){
  if(!r||!recipients.has(r.recipient)||byId.has(r.recipient))throw Error('invalid receipt row');
  byId.set(r.recipient,r);
 });
 var labels={pending:'미확인',delivered:'수신',seen:'열람',acked:'내용 확인',accepted:'업무 수락',rejected:'수행 불가',completed:'업무 완료 회신'};
 function stamp(x){return typeof x==='string'&&Number.isFinite(Date.parse(x))?x:null}
 return d.recipients.map(function(id){
  var r=byId.get(id);
  if(!r)return {recipient:id,state:'unknown',label:'기록 미확인',confirmed:false,at:null,note:''};
  var ack=stamp(r.acked_at), work=stamp(r.work_updated_at), seen=stamp(r.seen_at),del=stamp(r.delivered_at);
  var validWork=work&&ack&&['accepted','rejected','completed'].includes(r.work_status);
  var state=validWork?r.work_status:ack?'acked':seen?'seen':del?'delivered':'pending';
  return {recipient:id,state:state,label:labels[state],confirmed:!!ack,at:validWork?work:ack||seen||del,note:typeof r.note==='string'?r.note:''};
 });
}
function renderVerified(box,msg,d){
 var rows=normalizeRows(msg,d);
 var confirmed=rows.filter(r=>r.confirmed).length;
 box.textContent='';
 textNode(box,'b','내용 확인·응답 '+confirmed+'/'+rows.length+' · 미확인 '+(rows.length-confirmed));
 rows.forEach(function(r){
  textNode(box,'p',r.recipient+' · '+r.label+(r.at?' · '+new Date(r.at).toLocaleString('ko-KR'):'')+(r.note?' · '+r.note:''));
 });
 textNode(box,'small','확인·업무 수락은 대표 결재 승인과 별개입니다. 업무 완료 회신은 독립 검수와 다릅니다.');
}
function bind(rootNode,messages){
 rootNode.querySelectorAll('[data-receipt-id]').forEach(function(el){
   var msg=messages.find(m=>String(m.id)===el.dataset.receiptId);
   if(!msg)return;
   var open=el.querySelector('[data-receipt-open]'),box=el.querySelector('.receipt-v3__detail');
   open.addEventListener('click',function(){
    if(!box.hidden){box.hidden=true;return;}
    box.hidden=false;box.textContent='수신 기록 조회 중…';
    HQDB.officeRequest('GET','/api/messages/'+encodeURIComponent(msg.id)+'/receipts').then(function(d){renderVerified(box,msg,d);}).catch(function(){displayFallback(box,msg,messages);});
   });
 });
}
root.HQReceiptUIV3={bind:bind,explicitReplies:explicitReplies,normalizeRows:normalizeRows};
})(window);
