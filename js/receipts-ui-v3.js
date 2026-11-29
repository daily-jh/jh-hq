/* Draft UI: no invented reads or receipts. Existing ACK text is evidence only. */
(function(root){
'use strict';
function textNode(parent,tag,txt){var n=document.createElement(tag);n.textContent=txt;parent.appendChild(n);return n;}
function explicitReplies(message,messages){
 var id=String(message.id);
 if(!/^\d+$/.test(id)||!Number.isFinite(Date.parse(message.at)))return [];
 var re=new RegExp('^\\s*\\[(?:ACK|업무 확인)\\s+#'+id+'\\]','i'),map=new Map();
 (messages||[]).forEach(function(m){
   if(m&&/^\d+$/.test(String(m.id))&&m.authorId&&m.authorId!==message.authorId&&m.authorId!=='system'&&m.room===message.room&&Date.parse(m.at)>=Date.parse(message.at)&&re.test(String(m.text||'')))map.set(m.authorId,m);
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
function actionsFor(identity,msg,rows){
 if(!identity||!['agent','owner'].includes(identity.role)||identity.actor===msg.authorId)return [];
 var own=rows.find(r=>r.recipient===identity.actor);
 if(!own||own.state==='unknown'||own.state==='completed')return [];
 if(own.state==='accepted'||own.state==='rejected')return [];
 return own.confirmed?['accept','reject']:['ack','accept','reject'];
}
function attachActions(box,msg,d){
 var rows=normalizeRows(msg,d);
 HQDB.officeIdentity().then(function(identity){
  if(!box.isConnected||box.hidden)return;
  var actions=actionsFor(identity,msg,rows);if(!actions.length)return;
  var controls=textNode(box,'div','');controls.className='receipt-v3__actions';
  var note=document.createElement('input');note.type='text';note.maxLength=300;note.placeholder='수행 불가 사유 (선택)';note.setAttribute('aria-label','수행 불가 사유');controls.appendChild(note);
  var feedback=textNode(controls,'p','');feedback.setAttribute('role','status');
  var names={ack:'내용 확인',accept:'업무 수락',reject:'수행 불가'};
  actions.forEach(function(action){
   var b=textNode(controls,'button',names[action]);b.type='button';b.className='btn btn--sm btn--ghost';
   b.addEventListener('click',function(){
    var buttons=controls.querySelectorAll('button');buttons.forEach(x=>x.disabled=true);
    feedback.textContent='서버에 확인 기록 저장 중…';
    var path='/api/messages/'+encodeURIComponent(msg.id);
    HQDB.officeIdentity().then(function(current){
     if(!current||current.actor!==identity.actor||current.role!==identity.role)throw Error('계정 변경');
     return HQDB.officeRequest('POST',path+'/ack',{action:action,idempotency_key:'v3-'+msg.id+'-'+identity.actor+'-'+action,note:action==='reject'?note.value.trim():undefined});
    }).then(function(){return HQDB.officeRequest('GET',path+'/receipts')}).then(function(fresh){
     var own=normalizeRows(msg,fresh).find(r=>r.recipient===identity.actor);
     if(!own||!own.confirmed||(action==='accept'&&own.state!=='accepted')||(action==='reject'&&own.state!=='rejected'))throw Error('저장 확인 실패');
     renderVerified(box,msg,fresh);attachActions(box,msg,fresh);
    }).catch(function(){feedback.textContent='저장 여부를 확인하지 못했습니다. 확인 내역을 닫았다 다시 열어 저장 결과를 확인해 주세요.';buttons.forEach(x=>x.disabled=false)});
   });
  });
 }).catch(function(){if(box.isConnected)textNode(box,'small','개별 인증이 확인되지 않아 회신 버튼을 표시하지 않습니다.')});
}
function bind(rootNode,messages){
 rootNode.querySelectorAll('[data-receipt-id]').forEach(function(el){
   var msg=messages.find(m=>String(m.id)===el.dataset.receiptId);
   if(!msg)return;
   el._receiptMessages=messages;
   if(el._receiptBound)return;
   el._receiptBound=true;
   var open=el.querySelector('[data-receipt-open]'),box=el.querySelector('.receipt-v3__detail');
   open.addEventListener('click',function(){
    if(!box.hidden){box.hidden=true;return;}
    box.hidden=false;box.textContent='수신 기록 조회 중…';
    HQDB.officeRequest('GET','/api/messages/'+encodeURIComponent(msg.id)+'/receipts').then(function(d){renderVerified(box,msg,d);attachActions(box,msg,d);}).catch(function(){displayFallback(box,msg,el._receiptMessages||messages);});
   });
 });
}
root.HQReceiptUIV3={bind:bind,explicitReplies:explicitReplies,normalizeRows:normalizeRows,actionsFor:actionsFor};
})(window);
