/* Notion handoff: explicit user action, saved message ID only, no automatic AI invocation. */
(function(root){
'use strict';
var storageKey='jhq-notion-workspace-url-v1',defaultUrl='https://app.notion.com/';
function validUrl(raw){
 try{var u=new URL(String(raw||'').trim());if(u.protocol!=='https:'||u.username||u.password||u.port||!['app.notion.com','www.notion.so','notion.so'].includes(u.hostname))return null;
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
 var set=document.getElementById('notionWorkspaceSet');
 if(set)set.addEventListener('click',function(){
  var raw=window.prompt('개인 노션 작업실의 HTTPS 페이지 주소를 넣어 주세요. 비워 두면 노션 기본 화면을 엽니다. 주소는 이 브라우저에만 저장됩니다.',workspace());
  if(raw===null)return;
  var url=raw.trim()?validUrl(raw):defaultUrl;
  if(!url){window.alert('올바른 Notion 페이지 주소를 입력해 주세요.');return;}
  try{localStorage.setItem(storageKey,url);set.textContent='노션 작업실 주소 설정 완료';}catch(e){window.alert('이 브라우저에서 주소를 저장하지 못했습니다.');}
 });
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
root.HQNotionHandoff={qualifies:qualifies,promptText:promptText,validUrl:validUrl,markup:markup};
if(typeof document!=='undefined'){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();}
})(window);
