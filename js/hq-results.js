/* Personal result library. Files live on the authenticated server, never GitHub or localStorage. */
(function(){
'use strict';
var $=function(id){return document.getElementById(id);},rows=[],epoch=0,busy=false,scope=null,canWrite=false;
function scopeNow(){var c=HQDB.getConfig();return HQDB.getMode()==='office_api'?JSON.stringify(c.office||{}):null;}
function status(t){$('homeArtifactsStatus').textContent=t;}
function render(){
 var host=$('homeArtifactsList');host.textContent='';
 var q=$('homeArtifactsSearch').value.trim().toLowerCase();
 var shown=rows.filter(function(r){return [r.filename,r.task_id,r.version].join(' ').toLowerCase().includes(q);});
 if(!shown.length){var p=document.createElement('p');p.textContent=q?'검색 결과가 없습니다.':'표시할 서버 결과물이 없습니다.';host.appendChild(p);}
 shown.forEach(function(r){var row=document.createElement('div');row.className='hq-results-row';var detail=document.createElement('div'),title=document.createElement('b'),meta=document.createElement('small'),btn=document.createElement('button');title.textContent=r.filename||'파일';meta.textContent=[r.task_id?'업무 '+r.task_id:'업무 미연결',r.version||'',Number.isFinite(r.size)?Math.ceil(r.size/1024)+' KB':'',r.created_at?String(r.created_at).slice(0,10):''].filter(Boolean).join(' · ');detail.append(title,meta);btn.type='button';btn.className='btn btn--sm';btn.textContent='다운로드';btn.addEventListener('click',function(){download(r,btn);});row.append(detail,btn);host.appendChild(row);});
}
function button(){ $('homeArtifactsSubmit').disabled=!canWrite||busy||scope!==scopeNow(); }
function load(){
 var n=++epoch;scope=scopeNow();rows=[];canWrite=false;button();render();
 if(!scope){status('서버 미연결 · 실제 결과물 등록 및 다운로드는 AWS 연결이 필요합니다.');return Promise.resolve();}
 var active=scope;status('서버 자료실 확인 중');
 return Promise.all([HQDB.officeRequest('GET','/api/artifacts'),HQDB.officeIdentity().catch(function(){return null;})]).then(function(result){
  if(n!==epoch||scopeNow()!==active)return;
  if(!result[0]||!Array.isArray(result[0].artifacts))throw Error('자료실 응답 형식 미확인');
  rows=result[0].artifacts.filter(function(r){return r&&/^art_\d+$/.test(String(r.id))&&typeof r.filename==='string';});
  canWrite=!!(result[1]&&result[1].canWrite===true&&['owner','agent'].includes(result[1].role));
  status('서버 결과물 '+rows.length+'개 · '+(canWrite?'등록 가능':'조회 전용'));render();button();
 }).catch(function(e){if(n!==epoch||scopeNow()!==active)return;rows=[];canWrite=false;render();button();status('자료실 연결 미확인 · '+(e.status?'HTTP '+e.status:'서버 응답 확인 필요'));});
}
async function download(r,btn){
 var active=scope;if(!active||scopeNow()!==active||!rows.some(function(x){return x.id===r.id;})){status('서버 연결이 변경되었습니다. 새로고침하세요.');return;}
 btn.disabled=true;try{
  var blob=await HQDB.officeArtifactDownload(r.id);
  if(scopeNow()!==active)throw Error('서버 연결이 변경되었습니다.');
  if(Number.isFinite(r.size)&&r.size!==blob.size)throw Error('파일 크기 불일치');
  var verified=false;
  if(/^[a-f0-9]{64}$/i.test(r.sha256||'')&&window.crypto&&crypto.subtle){
   var hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))).map(function(b){return b.toString(16).padStart(2,'0');}).join('');
   if(hash!==r.sha256.toLowerCase())throw Error('파일 무결성 불일치');verified=true;
  }
  if(scopeNow()!==active)throw Error('서버 연결이 변경되었습니다.');
  var url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=r.filename.replace(/[\\/\x00-\x1f]/g,'_');document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(url);},30000);
  status('다운로드 요청 완료'+(verified?' · SHA-256 일치':''));
 }catch(e){status(e.message||'다운로드 실패');}finally{btn.disabled=false;}
}
function init(){
 var dlg=$('homeArtifactsDialog');if(!dlg)return;
 $('homeArtifactsOpen').addEventListener('click',function(){if(!dlg.open)dlg.showModal();load();});
 $('homeArtifactsClose').addEventListener('click',function(){dlg.close();});
 $('homeArtifactsRefresh').addEventListener('click',load);
 $('homeArtifactsSearch').addEventListener('input',render);
 dlg.addEventListener('close',function(){++epoch;rows=[];scope=null;canWrite=false;render();button();$('homeArtifactsUpload').reset();});
 $('homeArtifactsUpload').addEventListener('submit',async function(e){
  e.preventDefault();if(!canWrite||busy||!scope||scopeNow()!==scope)return;
  var file=$('homeArtifactsFile').files[0];if(!file||!$('homeArtifactsConfirm').checked)return;
  var active=scope;busy=true;button();status('비공개 서버 등록 중');
  try{var a=await HQDB.officeArtifactUpload(file,$('homeArtifactsTask').value);if(scopeNow()!==active||!dlg.open)return;$('homeArtifactsUpload').reset();await load();if(dlg.open&&scopeNow()===active)status('서버 등록 응답 확인 · '+a.id+' · '+a.filename);}
  catch(err){if(dlg.open&&scopeNow()===active)status(err.message||'등록 실패');}
  finally{busy=false;button();}
 });
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();