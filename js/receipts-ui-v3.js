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
function renderVerified(box,msg,d){
 if(!d||!Array.isArray(d.recipients)||!Array.isArray(d.events)||!root.HQReceiptsV3)throw Error('invalid receipt response');
 if(!d.recipients.every(function(v){return typeof v==='string'}))throw Error('invalid recipients');
 var s=root.HQReceiptsV3.summarize(msg,d.recipients,d.events);
 box.textContent='';
 textNode(box,'b','내용 확인·수락 응답 '+s.acknowledged+'/'+s.total+' · 미확인 '+s.unconfirmed);
 s.rows.forEach(function(r){textNode(box,'p',r.recipient+' · '+r.label+(r.ack_at?' · '+new Date(r.ack_at).toLocaleString('ko-KR'):''));});
 textNode(box,'small','확인은 결재 승인과 별개입니다.');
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
root.HQReceiptUIV3={bind:bind,explicitReplies:explicitReplies};
})(window);
