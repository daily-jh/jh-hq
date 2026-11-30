/* Explicit receipt inspection and authenticated actions. No polling, no automatic read/ACK. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQReceipts=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var ID=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/, states={pending:'미수신',delivered:'수신',seen:'열람',acked:'확인',accepted:'수락',rejected:'거절',completed:'완료'};
function validId(x){return ID.test(String(x||''));}
function parse(data,id){
 if(!data||String(data.message_id)!==String(id)||!Array.isArray(data.receipts))throw Error('수신 기록 응답을 확인할 수 없습니다.');
 return data.receipts.filter(function(r){return r&&typeof r.recipient==='string'&&Object.prototype.hasOwnProperty.call(states,r.state);});
}
function actions(row,canWrite){
 if(!row||!canWrite||row.state==='completed')return [];
 var out=[];if(!row.seen_at)out.push('seen');if(!row.acked_at)out.push('ack');
 if(row.work_status==='accepted')out.push('complete');
 else if(!row.work_status)out.push('accept','reject');
 return out;
}
function validateResult(data,id,actor,action){
 if(!data||String(data.message_id)!==String(id)||!data.receipt||data.receipt.recipient!==actor)return false;
 var r=data.receipt;
 if(action==='seen')return !!r.seen_at;
 if(data.actor!==actor||data.action!==action)return false;
 return action==='ack'?!!r.acked_at:r.work_status===({accept:'accepted',reject:'rejected',complete:'completed'})[action];
}
var dialog=null, epoch=0, pending=false;
function close(){epoch++;pending=false;if(dialog&&dialog.open)dialog.close();}
function open(opts){
 var id=String(opts.id||'');if(!validId(id))return opts.toast('서버 메시지 ID를 확인할 수 없습니다.');
 close();var gen=epoch,scope=opts.scope(),doc=root.document;if(!scope)return opts.toast('서버 연결이 필요합니다.');
 if(!dialog){dialog=doc.createElement('dialog');dialog.className='hq-receipt-dialog';dialog.style.cssText='max-width:min(92vw,560px);width:100%;max-height:82vh;overflow:auto;padding:20px;border-radius:14px;background:var(--panel,#fff);color:inherit;border:1px solid #94a3b8';doc.body.appendChild(dialog);dialog.addEventListener('close',function(){if(!dialog.open){epoch++;pending=false;}});}
 dialog.textContent='';
 function node(tag,txt,parent){var n=doc.createElement(tag);n.textContent=txt;(parent||dialog).appendChild(n);return n;}
 function button(txt,fn,parent){var b=node('button',txt,parent);b.type='button';b.className='btn btn--sm';b.addEventListener('click',fn);return b;}
 node('h3','메시지 #'+id+' · 수신 및 응답');
 button('닫기',close);
 var text=node('p',String(opts.text||'').slice(0,2000));text.style.whiteSpace='pre-wrap';text.style.overflowWrap='anywhere';
 var result=node('div','서버 기록 조회 중…');var foot=node('p','조회만으로 열람 또는 수락 처리하지 않습니다.');
 var buttons=node('div','');buttons.className='hq-workflow-actions';
 dialog.showModal();
 function live(){return gen===epoch&&scope===opts.scope()&&dialog.open;}
 function load(){
  if(!live())return;
  pending=true;buttons.textContent='';
  return opts.identity().then(function(who){
   if(!live())return;
   return opts.request('GET','/api/messages/'+encodeURIComponent(id)+'/receipts').then(function(data){
    if(!live())return;
    var rows=parse(data,id),actor=who&&who.actor,can=!!(who&&who.canWrite&&['owner','agent'].includes(who.role));
    result.textContent='';if(!rows.length)node('p','수신자 기록 없음 · 미수신으로 단정할 수 없습니다.',result);
    rows.forEach(function(r){node('p',opts.name(r.recipient)+' · '+states[r.state]+(r.acked_at?' · 확인됨':'')+(r.note?' · '+String(r.note):''),result);});
    var own=rows.find(function(r){return r.recipient===actor;});
    actions(own,can).forEach(function(action){
      button(({seen:'열람 확인',ack:'수신 확인',accept:'업무 수락',reject:'업무 거절',complete:'업무 완료'})[action],function(){
       if(!live()||pending||doc.hidden||!dialog.open)return;
       pending=true;Array.from(buttons.querySelectorAll('button')).forEach(function(b){b.disabled=true;});
       var token='ui:'+Date.now().toString(36)+':'+Math.random().toString(36).slice(2,12);
       var payload=action==='seen'?{source:'screen_render',client_event_id:token}:{action:action,idempotency_key:token};
       opts.identity().then(function(fresh){if(!live()||!fresh||fresh.actor!==actor||!fresh.canWrite)throw Error('인증이 변경되었습니다.');
         return opts.request('POST','/api/messages/'+encodeURIComponent(id)+'/'+(action==='seen'?'seen':'ack'),payload);
       }).then(function(d){if(!live())return;if(!validateResult(d,id,actor,action))throw Error('서버 기록 확인 실패. 다시 조회해 주세요.');foot.textContent='서버 기록 확인 완료';return load();}).catch(function(e){if(live()){foot.textContent='처리 미확인 · '+String(e.message||e);buttons.textContent='';button('다시 조회',load,buttons);}}).finally(function(){if(live())pending=false;});
      },buttons);
    });
    button('새로 조회',load,buttons);
   });
  }).catch(function(e){if(live()){result.textContent='수신 기록 미확인 · '+String(e.message||e);buttons.textContent='';button('다시 조회',load,buttons);}}).finally(function(){if(live())pending=false;});
 }
 load();
}
return Object.freeze({validId:validId,parse:parse,actions:actions,validateResult:validateResult,open:open,close:close});
});
