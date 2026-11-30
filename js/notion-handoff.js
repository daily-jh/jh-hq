/* Notion handoff: explicit user action, saved message ID only, no automatic AI invocation. */
(function(root){
'use strict';
var storageKey='jhq-notion-workspace-url-v1',defaultUrl='https://app.notion.com/p/41d2747d09b881789415eadbeb236814';
function validUrl(raw){
 try{var u=new URL(String(raw||'').trim());if(u.protocol!=='https:'||u.username||u.password||u.port||!(['app.notion.com','www.notion.so','notion.so'].includes(u.hostname)||/^[a-z0-9-]+\.notion\.site$/i.test(u.hostname)))return null;
 if(u.searchParams&&Array.from(u.searchParams.keys()).some(function(k){return /key|token|secret|password|auth|signature|credential/i.test(k);}))return null;
 if(u.hash&&/(?:[?&#]|^#)[^=&]*(?:key|token|secret|password|auth|signature|credential)[^=&]*=/i.test(u.hash))return null;
 return u.href;}catch(e){return null;}
}
function workspace(){try{return validUrl(localStorage.getItem(storageKey))||defaultUrl;}catch(e){return defaultUrl;}}
function qualifies(m,mode){
 return !!(mode==='office_api'&&m&&/^[1-9]\d{0,15}$/.test(String(m.id))&&m.room==='lounge'&&m.authorId!=='notion'&&m.authorId!=='system'&&
 ((Array.isArray(m.mentions)&&m.mentions.includes('notion'))||/@\s*(노션|노티|notion)(?![A-Za-z0-9_])/i.test(String(m.text||''))));
}
function promptText(id){if(!/^[1-9]\d{0,15}$/.test(String(id)))return '';return '비서실 메시지 #'+id+'를 조회하고 노티에게 지정된 요청인지 확인해 주세요. 기존 요청 접수·전달 스킬로 처리하고, 실제 결과와 남은 일을 비서실에 보고해 주세요.';}
function markup(m,mode){
 if(!qualifies(m,mode))return '';
 return '<div class="notion-handoff"><button type="button" data-notion-copy="'+String(m.id)+'">노션 작업 요청 복사</button><a href="https://app.notion.com/" target="_blank" rel="noopener noreferrer" data-notion-open>노션에서 작업하기 ↗</a><small>직접 열고 노티에게 실행을 요청하세요. 자동 실행은 아닙니다.</small><span role="status" class="notion-handoff-status"></span></div>';
}
function init(){
 var set=document.getElementById('notionWorkspaceSet'),dlg=document.getElementById('hqNotionSettings'),input=document.getElementById('hqNotionUrl'),feedback=document.getElementById('hqNotionFeedback'),form=document.getElementById('hqNotionForm'),lastTrigger=null;
 function refresh(){var url=workspace();document.querySelectorAll('[data-notion-open]').forEach(function(a){a.href=url;});document.querySelectorAll('[data-notion-state]').forEach(function(n){n.textContent=url===defaultUrl?'기본 TASK 주소':'사용자 지정 주소';});}
 function edit(trigger){lastTrigger=trigger;input.value=workspace();feedback.textContent='';input.removeAttribute('aria-invalid');if(!dlg.open)dlg.showModal();input.focus();}
 if(set)set.addEventListener('click',function(){edit(set);});
 document.querySelectorAll('[data-notion-settings]').forEach(function(b){b.addEventListener('click',function(){edit(b);});});
 dlg.addEventListener('close',function(){if(lastTrigger&&lastTrigger.isConnected)lastTrigger.focus({preventScroll:true});});
 dlg.querySelector('[data-notion-cancel]').addEventListener('click',function(){dlg.close();});
 dlg.querySelector('[data-notion-reset]').addEventListener('click',function(){input.value=defaultUrl;feedback.textContent='기본 TASK 주소로 변경하려면 저장하세요.';input.removeAttribute('aria-invalid');});
 form.addEventListener('submit',function(e){e.preventDefault();var url=input.value.trim()?validUrl(input.value):defaultUrl;
  if(!url){input.setAttribute('aria-invalid','true');feedback.textContent='올바른 HTTPS Notion 페이지 주소를 입력해 주세요. 인증정보가 포함된 링크는 저장할 수 없습니다.';input.focus();return;}
  try{localStorage.setItem(storageKey,url);refresh();dlg.close();}catch(e){feedback.textContent='이 브라우저에서 저장할 수 없습니다. 저장 권한을 확인해 주세요.';}
 });
 input.addEventListener('input',function(){input.removeAttribute('aria-invalid');feedback.textContent='';});
 refresh();
 document.addEventListener('click',function(e){
  var a=e.target.closest('[data-notion-open]');
  if(a){a.href=workspace();return;}
  var b=e.target.closest('[data-notion-copy]');
  if(!b)return;
  var value=promptText(b.dataset.notionCopy);if(!value)return;
  var status=b.closest('.notion-handoff').querySelector('.notion-handoff-status');
  if(!navigator.clipboard||!navigator.clipboard.writeText){window.prompt('아래 요청 문장을 복사해 주세요.',value);return;}
  navigator.clipboard.writeText(value).then(function(){status.textContent='요청 번호와 실행 문장 복사 완료';}).catch(function(){window.prompt('아래 요청 문장을 복사해 주세요.',value);});
 });
}
root.HQNotionHandoff={qualifies:qualifies,promptText:promptText,validUrl:validUrl,workspace:workspace,markup:markup};
if(typeof document!=='undefined'){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();}
})(window);
