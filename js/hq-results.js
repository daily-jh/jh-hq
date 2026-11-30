/* Personal result library. Files live on the authenticated server, never GitHub or localStorage. */
(function(){
'use strict';
var $=function(id){return document.getElementById(id);},rows=[],epoch=0,busy=false,scope=null,canWrite=false,previewUrl=null,recentEpoch=0,taskFilter='',loaded=false;
function scopeNow(){var c=HQDB.getConfig();return HQDB.getMode()==='office_api'?JSON.stringify(c.office||{}):null;}
function status(t){$('homeArtifactsStatus').textContent=t;}
function norm(v){return String(v||'').normalize('NFKC').toLowerCase().trim();}
function kind(r){var n=norm(r.filename);return /\.(pdf|docx?|hwp[x]?|md|txt|rtf|pptx?)$/.test(n)?'document':/\.(xlsx?|csv|tsv|json)$/.test(n)?'sheet':/\.(png|jpe?g|webp|gif)$/.test(n)?'image':'other';}
function clearPreview(){if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;$('homeArtifactPreview').hidden=true;$('homeArtifactPreviewBody').textContent='';}
function validRows(data){if(!data||!Array.isArray(data.artifacts))throw Error('자료실 응답 형식 미확인');return data.artifacts.filter(function(r){return r&&/^art_\d+$/.test(String(r.id))&&typeof r.filename==='string';}).sort(function(a,b){return String(b.created_at||'').localeCompare(String(a.created_at||''));});}
function diagnose(e){return e&&e.status===401?'인증 필요 · 대표/비서 전용 역할 키로 연결하세요 (HTTP 401)':e&&e.status===403?'자료 접근 권한 없음 (HTTP 403)':e&&e.status===404?'자료실 API 경로 미확인 (HTTP 404)':'자료실 연결 미확인 · 서버 응답 확인 필요';}
function render(){
 var host=$('homeArtifactsList');host.textContent='';
 var q=norm($('homeArtifactsSearch').value),filter=$('homeArtifactsKind').value;
 var shown=HQWorkflow44.artifactTask(rows,taskFilter).filter(function(r){return (!filter||kind(r)===filter)&&q.split(/\s+/).every(function(w){return norm([r.filename,r.task_id,r.version].join(' ')).includes(w);});});
 if(!shown.length){var p=document.createElement('p');p.textContent=!loaded?'서버 자료 확인 전':q||filter||taskFilter?'조건에 맞는 결과물이 없습니다.':'등록된 서버 결과물이 없습니다.';host.appendChild(p);}
 shown.forEach(function(r){var row=document.createElement('div');row.className='hq-results-row';var detail=document.createElement('div'),title=document.createElement('b'),meta=document.createElement('small'),btn=document.createElement('button');title.textContent=r.filename||'파일';var type=document.createElement('span');type.className='hq-result-type';type.textContent=({document:'문서',sheet:'데이터',image:'이미지',other:'기타'})[kind(r)];detail.appendChild(type);meta.textContent=[r.task_id?'업무 '+r.task_id:'업무 미연결',r.version||'',Number.isFinite(r.size)?Math.ceil(r.size/1024)+' KB':'',r.created_at?String(r.created_at).slice(0,10):''].filter(Boolean).join(' · ');detail.append(title,meta);btn.type='button';btn.className='btn btn--sm';btn.textContent='다운로드';btn.addEventListener('click',function(){download(r,btn);});var acts=document.createElement('div');acts.className='hq-results-actions';if(canPreview(r)){var p=document.createElement('button');p.type='button';p.className='btn btn--sm';p.textContent='미리보기';p.addEventListener('click',function(){preview(r,p);});acts.appendChild(p);}acts.appendChild(btn);row.append(detail,acts);host.appendChild(row);});
}
function button(){ $('homeArtifactsSubmit').disabled=!canWrite||busy||scope!==scopeNow(); }
function load(){
 var n=++epoch;scope=scopeNow();rows=[];loaded=false;canWrite=false;clearPreview();button();render();
 if(!scope){status('서버 미연결 · 실제 결과물 등록 및 다운로드는 AWS 연결이 필요합니다.');return Promise.resolve();}
 var active=scope;status('서버 자료실 확인 중');
 return Promise.all([HQDB.officeRequest('GET','/api/artifacts'),HQDB.officeIdentity().catch(function(){return null;})]).then(function(result){
  if(n!==epoch||scopeNow()!==active)return;
  rows=validRows(result[0]);loaded=true;
  canWrite=!!(result[1]&&result[1].canWrite===true&&['owner','agent'].includes(result[1].role));
  status((taskFilter?'업무 #'+taskFilter+' · ':'')+'결과물 '+HQWorkflow44.artifactTask(rows,taskFilter).length+'개 · '+(canWrite?'등록 가능':'조회 전용'));render();button();
 }).catch(function(e){if(n!==epoch||scopeNow()!==active)return;rows=[];canWrite=false;render();button();status(diagnose(e));});
}
async function verifiedBlob(r,active){
 var blob=await HQDB.officeArtifactDownload(r.id);if(scopeNow()!==active)throw Error('서버 연결이 변경되었습니다.');
 if(Number.isFinite(r.size)&&r.size!==blob.size)throw Error('파일 크기 불일치');
 if(!/^[a-f0-9]{64}$/i.test(r.sha256||'')||!window.crypto||!crypto.subtle)throw Error('파일 무결성을 검증할 수 없습니다.');
 var hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))).map(function(b){return b.toString(16).padStart(2,'0');}).join('');if(hash!==r.sha256.toLowerCase())throw Error('파일 무결성 불일치');if(scopeNow()!==active)throw Error('서버 연결이 변경되었습니다.');return blob;
}
function canPreview(r){return /\.(txt|md|csv|tsv|json|png|jpe?g|webp|gif)$/i.test(r.filename)&&Number.isFinite(r.size)&&r.size<=5*1024*1024;}
async function preview(r,btn){var active=scope,n=epoch;if(!active||scopeNow()!==active||!canPreview(r))return;btn.disabled=true;clearPreview();try{var blob=await verifiedBlob(r,active);if(n!==epoch||scopeNow()!==active||!$('homeArtifactsDialog').open)return;var body=$('homeArtifactPreviewBody');if(kind(r)==='image'){var type=/\.png$/i.test(r.filename)?'image/png':/\.gif$/i.test(r.filename)?'image/gif':/\.webp$/i.test(r.filename)?'image/webp':'image/jpeg';previewUrl=URL.createObjectURL(new Blob([blob],{type:type}));var img=document.createElement('img');img.alt=r.filename;img.src=previewUrl;body.appendChild(img);}else{var val=await blob.text();if(n!==epoch||scopeNow()!==active)return;var pre=document.createElement('pre');pre.textContent=val;body.appendChild(pre);}$('homeArtifactPreviewTitle').textContent=r.filename;$('homeArtifactPreview').hidden=false;status('원본 SHA-256 검증 완료');}catch(e){status(e.message||'미리보기 실패');}finally{btn.disabled=false;}}
async function download(r,btn){
 var active=scope;if(!active||scopeNow()!==active||!rows.some(function(x){return x.id===r.id;})){status('서버 연결이 변경되었습니다. 새로고침하세요.');return;}
 btn.disabled=true;try{
  var blob=await verifiedBlob(r,active);if(!$('homeArtifactsDialog').open)return;
  var url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=r.filename.replace(/[\\/\x00-\x1f]/g,'_');document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(url);},30000);
  status('다운로드 요청 완료 · SHA-256 일치');
 }catch(e){status(e.message||'다운로드 실패');}finally{btn.disabled=false;}
}
function recent(){var n=++recentEpoch,active=scopeNow(),host=$('homeRecentList'),label=$('homeRecentStatus');host.textContent='';if(!active){label.textContent='AWS 연결 필요';return;}label.textContent='조회 중';HQDB.officeRequest('GET','/api/artifacts').then(function(d){if(n!==recentEpoch||active!==scopeNow())return;var list=validRows(d);label.textContent='서버 결과물 '+list.length+'개';list.slice(0,3).forEach(function(r){var b=document.createElement('button');b.type='button';b.className='hq-focus-task';b.textContent=r.filename+' · '+(r.version||'');b.addEventListener('click',function(){openLibrary(r.id);});host.appendChild(b);});}).catch(function(e){if(n===recentEpoch&&active===scopeNow())label.textContent=diagnose(e);});}
function openLibrary(ref,task){taskFilter=String(task||'');$('homeArtifactsTaskFilter').textContent=taskFilter?'업무 #'+taskFilter:'';$('homeArtifactsClearTask').hidden=!taskFilter;var dlg=$('homeArtifactsDialog');if(!dlg.open)dlg.showModal();$('homeArtifactsSearch').value='';$('homeArtifactsKind').value='';$('homeArtifactsTask').value=taskFilter;return load().then(function(){if(ref){var r=rows.find(function(x){return x.id===ref;});if(r){$('homeArtifactsSearch').value=r.filename;render();}else status('요청한 자료가 현재 권한의 서버 목록에 없습니다.');}});}
function init(){
 var dlg=$('homeArtifactsDialog');if(!dlg)return;
 $('homeArtifactsClearTask').addEventListener('click',function(){taskFilter='';$('homeArtifactsTaskFilter').textContent='';$('homeArtifactsClearTask').hidden=true;$('homeArtifactsTask').value='';if(loaded)status('서버 결과물 '+rows.length+'개 · '+(canWrite?'등록 가능':'조회 전용'));render();});
 $('homeArtifactsOpen').addEventListener('click',function(){openLibrary();});document.addEventListener('click',function(e){if(e.target.closest('[data-results-open]'))openLibrary();});$('homeResultsReload').addEventListener('click',recent);$('homeArtifactsKind').addEventListener('change',render);$('homeArtifactPreviewClose').addEventListener('click',clearPreview);$('homeArtifactsConnect').addEventListener('click',function(){dlg.close();document.getElementById('connBtn').click();});
 var lastScope=scopeNow();recent();HQDB.onStatus(function(){var next=scopeNow();if(next!==lastScope){lastScope=next;++recentEpoch;$('homeRecentList').textContent='';$('homeRecentStatus').textContent='서버 연결 변경 · 다시 조회하세요.';recent();if(dlg.open){++epoch;rows=[];loaded=false;canWrite=false;clearPreview();render();button();status('연결 변경 · 새로고침하세요.');}}});
 $('homeArtifactsClose').addEventListener('click',function(){dlg.close();});
 $('homeArtifactsRefresh').addEventListener('click',load);
 $('homeArtifactsSearch').addEventListener('input',render);
 dlg.addEventListener('close',function(){clearPreview();++epoch;rows=[];loaded=false;taskFilter='';scope=null;canWrite=false;render();button();$('homeArtifactsUpload').reset();});
 $('homeArtifactsUpload').addEventListener('submit',async function(e){
  e.preventDefault();if(!canWrite||busy||!scope||scopeNow()!==scope)return;
  var file=$('homeArtifactsFile').files[0];if(!file||!$('homeArtifactsConfirm').checked)return;
  var active=scope;busy=true;button();status('비공개 서버 등록 중');
  try{var a=await HQDB.officeArtifactUpload(file,$('homeArtifactsTask').value);if(scopeNow()!==active||!dlg.open)return;$('homeArtifactsUpload').reset();await load();recent();if(dlg.open&&scopeNow()===active)status('서버 등록 응답 확인 · '+a.id+' · '+a.filename);}
  catch(err){if(dlg.open&&scopeNow()===active)status(err.message||'등록 실패');}
  finally{busy=false;button();}
 });
}
window.HQResults={open:openLibrary,openTask:function(task){return openLibrary(null,task);},refreshRecent:recent};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();