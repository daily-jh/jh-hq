/* Independent server meeting panel: explicit declarations, never inferred AI attendance. */
(function(){
'use strict';
var path='/api/rooms/meeting/sessions',accounts={jihun:'대표',gpt:'GPT',pickle1:'피클1',pickle2:'피클2',claude:'Claude',notion:'Notion AI',gemini:'Gemini'};
var host,scope='',rows=[],selected='',identity=null,busy=false,supported=false,last=0,createToken='',createSignature='',lastData='',offset=0,nextOffset=null,total=0;
function current(){return HQDB.getMode()==='office_api'?String(HQDB.getConnectionGeneration()):'';}
function el(tag,parent,text){var n=document.createElement(tag);if(text)n.textContent=text;parent.appendChild(n);return n;}
function button(parent,text,fn){var b=el('button',parent,text);b.type='button';b.className='btn btn--sm';b.addEventListener('click',fn);return b;}
function status(text){host.querySelector('[data-ms-status]').textContent=text;}
function active(){return host&&host.getClientRects().length>0&&!document.hidden&&host.open;}
function reset(){scope=current();rows=[];selected='';identity=null;supported=false;last=0;lastData='';createToken='';createSignature='';offset=0;nextOffset=null;total=0;if(host){host.querySelector('[data-ms-title]').value='';host.querySelectorAll('[data-ms-invite]').forEach(function(n){n.checked=false;});var area=host.querySelector('[data-ms-content]');area.textContent='';area._sig=null;area._session='';area._actor=null;status('조회 전');}render();}
function setup(){
 host=document.getElementById('hqIndependentMeeting');if(!host)return;
 el('summary',host,'독립 서버 회의 · 입실·발언·결과');
 var p=el('p',host,'초대된 실제 계정의 서버 선언 기록입니다. AI가 실행·접속 중이라는 증거가 아닙니다. 사례관리 개인정보를 입력하지 마세요.');p.className='note';
 var line=el('div',host);line.className='hq-meeting-session-actions';
 button(line,'서버 조회',function(){load(true);});
 button(line,'이전 목록',function(){if(!busy&&offset>0){offset=Math.max(0,offset-30);load(true);}}).dataset.msPrev='1';
 button(line,'다음 목록',function(){if(!busy&&nextOffset!==null){offset=nextOffset;load(true);}}).dataset.msNext='1';var st=el('span',line,'조회 전');st.dataset.msStatus='1';st.setAttribute('role','status');
 var create=el('details',host);create.dataset.msCreate='1';el('summary',create,'새 회의 만들기 (대표)');
 var title=el('input',create);title.maxLength=160;title.placeholder='회의 제목';title.setAttribute('aria-label','새 회의 제목');title.dataset.msTitle='1';
 var invited=el('div',create);invited.className='hq-session-people';
 Object.keys(accounts).filter(id=>id!=='jihun').forEach(id=>{var label=el('label',invited),ck=el('input',label);ck.type='checkbox';ck.value=id;ck.dataset.msInvite='1';label.appendChild(document.createTextNode(accounts[id]));});
 button(create,'회의 생성',createMeeting).dataset.msWrite='1';
 var sel=el('select',host);sel.dataset.msSelect='1';sel.setAttribute('aria-label','독립 회의 선택');sel.addEventListener('change',function(){selected=sel.value;render();});
 var area=el('div',host);area.dataset.msContent='1';
 host.addEventListener('toggle',function(){if(active())load(true);});
 setInterval(function(){if(!host||!active())return;if(current()!==scope){reset();load(true);}else if(supported&&!busy&&Date.now()-last>=10000)load(false);},5000);
 document.addEventListener('visibilitychange',function(){if(active()&&supported)load(false);});
 HQDB.onStatus(function(){if(current()!==scope){reset();if(active()&&!busy)load(true);}});
 reset();
}
function render(){
 if(!host)return;
 var sel=host.querySelector('[data-ms-select]'),area=host.querySelector('[data-ms-content]'),create=host.querySelector('[data-ms-create]');
 create.hidden=!(supported&&identity&&identity.role==='owner'&&identity.canWrite);
 host.querySelector('[data-ms-write]').disabled=busy;
 host.querySelector('[data-ms-prev]').disabled=busy||!supported||offset===0;
 host.querySelector('[data-ms-next]').disabled=busy||!supported||nextOffset===null;
 sel.disabled=busy;
 var sig=JSON.stringify(rows.map(r=>[r.id,r.version,r.closed_at,r.title]));if(lastData!==sig){lastData=sig;sel.textContent='';rows.forEach(r=>{var o=el('option',sel,(r.closed_at?'종료 · ':'진행 · ')+r.title);o.value=r.id;});}
 if(!rows.some(r=>r.id===selected))selected=(rows.find(r=>!r.closed_at)||rows[0]||{}).id||'';
 sel.value=selected;sel.hidden=!rows.length;
 var r=rows.find(x=>x.id===selected),viewSig=JSON.stringify([r,identity&&identity.actor,busy,supported]);
 if(area._sig===viewSig)return;area._sig=viewSig;
 // Preserve draft only within the same session; never carry between role identities.
 var previous=area.querySelector('textarea'),draft=previous&&area._session===selected&&area._actor===(identity&&identity.actor)?previous.value:'';
 area._session=selected;area._actor=identity&&identity.actor;area.textContent='';
 if(!r){el('p',area,supported?'등록된 회의 없음':'독립 회의 서버 미확인');return;}
 el('h3',area,r.title+' · '+(r.closed_at?'종료 기록':'열린 회의 기록'));
 var invitedIds=Array.isArray(r.invited)?Array.from(new Set(r.invited.filter(id=>Object.prototype.hasOwnProperty.call(accounts,id)))):[];
 var joinedCount=invitedIds.filter(id=>r.people&&r.people[id]&&r.people[id].joined===true).length;
 var summary=el('section',area);summary.className='hq-collab-summary';summary.setAttribute('aria-label','회의 협업 기록');
 [['초대 계정',invitedIds.length+'명'],['입실 선언',joinedCount+'명'],['발언·이력',Number.isSafeInteger(r.event_count)&&r.event_count>=0?r.event_count+'건':'미확인'],['병렬 업무·인수인계','원장 미연결']].forEach(function(x){var c=el('div',summary);el('small',c,x[0]);el('b',c,x[1]);});
 var evidence=el('p',area,'입실 선언은 실제 AI 실행이나 참석 세션을 증명하지 않습니다. TEAM 하위 업무·의존성·검수 배정은 아직 연동되지 않았습니다.');evidence.className='note';
 button(area,'실행 관제 보기',function(){if(window.HQWorkspace&&window.HQAIReport&&HQAIReport.openExecution){HQWorkspace.open('aireport','personal');HQAIReport.openExecution();}}).disabled=!(window.HQWorkspace&&window.HQAIReport&&HQAIReport.openExecution);
 if(supported)button(area,'전체 회의 기록 JSON 저장',()=>exportMeeting(r.id)).disabled=busy;
 var seats=el('div',area);seats.className='hq-meeting-native-seats';
 invitedIds.forEach(id=>{var p=el('div',seats),joined=!!(r.people&&r.people[id]&&r.people[id].joined===true);p.className='hq-native-seat'+(joined?' is-joined':'');if(accounts[id]){var img=el('img',p);img.src='assets/avatars/'+id+'.png';img.alt='';img.loading='lazy';}el('b',p,accounts[id]||id);el('small',p,joined?'입실 선언':'미입실·퇴실');});
 if((r.event_count||0)>50)el('p',area,'최근 50건 표시 · 서버 저장 '+r.event_count+'건');
 var events=el('div',area);events.className='hq-native-log';events.setAttribute('aria-label','회의별 발언 및 기록');
 (r.events||[]).slice(-50).forEach(e=>{var p=el('p',events),label={join:'입실',leave:'퇴실',speak:'발언',close:'종료'}[e.action]||e.action;el('b',p,(accounts[e.actor]||e.actor)+' · '+label+' ');p.appendChild(document.createTextNode(String(e.text||'')+' · '+String(e.at||'')));});
 if(r.closed_at){el('p',area,'회의 결과: '+(r.result||'미기록'));return;}
 if(!supported||!identity||!identity.canWrite)return;
 var actions=el('div',area);actions.className='hq-meeting-session-actions';
 var joined=!!(r.people&&r.people[identity.actor]&&r.people[identity.actor].joined),invited=(r.invited||[]).includes(identity.actor);
 if(invited)button(actions,joined?'퇴실 선언':'입실 선언',()=>mutate(joined?'leave':'join','')).disabled=busy;
 var ta=el('textarea',area);ta.maxLength=2000;ta.rows=2;ta.placeholder='발언 또는 종료 결과';ta.setAttribute('aria-label','회의 발언 또는 결과');ta.value=draft;
 if(invited&&joined)button(actions,'발언 저장',()=>mutate('speak',ta.value)).disabled=busy;
 if(identity.role==='owner')button(actions,'종료·결과 저장',()=>{if(window.confirm('이 독립 회의를 종료하시겠습니까?'))mutate('close',ta.value);}).disabled=busy;
}
async function load(force){
 if(!host||busy)return;if(current()!==scope)reset();
 if(!scope){status('AWS 역할 키 연결 필요');return;}
 if(!force&&!supported)return;busy=true;var token=scope;status('조회 중');
 try{var who=await HQDB.officeIdentity();if(token!==current())return;if(!who||!['owner','agent'].includes(who.role))throw Error('역할 키 필요');
  var data=await HQDB.officeRequest('GET',path+'?offset='+offset+'&limit=30');if(token!==current())return;
  if(!data||data.contract!==1||!Array.isArray(data.sessions))throw Error('회의 API 계약 미확인');
  identity=who;rows=data.sessions;supported=true;nextOffset=Number.isInteger(data.next_offset)?data.next_offset:null;total=Number.isInteger(data.total)?data.total:rows.length;status('서버 기록 '+(rows.length?offset+1:0)+'–'+(offset+rows.length)+' / '+total+'건 · '+new Date().toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul'}));
 }catch(e){if(token===current()){supported=false;identity=null;rows=[];selected='';nextOffset=null;status(e.status===404?'독립 회의 API 미배포 또는 라우팅 미확인':e.status===401||e.status===403?'역할 키 권한 확인 필요':'독립 회의 연결 미확인');}}
 finally{busy=false;last=Date.now();if(token!==current()){reset();if(active())load(true);}else render();}
}
async function write(url,body){
 if(busy||!supported||!identity||!identity.canWrite||scope!==current())return false;
 busy=true;var token=scope;render();status('서버 저장 중');
 try{var data=await HQDB.officeRequest('POST',url,body);if(token!==current())return false;
  if(!data||!data.session)throw Error('저장 응답 미확인');
  var row=data.session;rows=[row].concat(rows.filter(x=>x.id!==row.id)).slice(0,30);selected=row.id;if(url===path)offset=0;status('서버 저장 확인');return true;
 }catch(e){if(token===current())status(e.status===409?'버전 변경 또는 회의 종료 · 서버 조회 후 재시도':'저장 실패 또는 응답 미확인 · 서버 조회 후 확인');return false;}
 finally{busy=false;last=Date.now();if(token!==current()){reset();if(active())load(true);}else render();}
}
async function createMeeting(){
 if(!identity||identity.role!=='owner')return;
 var title=host.querySelector('[data-ms-title]').value.trim(),invited=Array.from(host.querySelectorAll('[data-ms-invite]:checked')).map(n=>n.value);
 if(!title||!invited.length){status('제목과 초대할 실제 계정을 선택하세요.');return;}
 var sig=JSON.stringify([title,invited]);if(sig!==createSignature||!createToken){createSignature=sig;createToken=crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+'_'+Math.random().toString(36).slice(2);}
 if(await write(path,{title:title,invited:invited,request_id:createToken})){createToken='';createSignature='';host.querySelector('[data-ms-title]').value='';}
}
async function mutate(action,text){
 var r=rows.find(x=>x.id===selected);if(!r||r.closed_at)return;
 if(action==='speak'&&!text.trim()){status('발언을 입력하세요.');return;}
 if(await write(path+'/'+encodeURIComponent(r.id),{action:action,version:r.version,text:text||''})){var ta=host.querySelector('[data-ms-content] textarea');if(ta&&(action==='speak'||action==='close')&&ta.value===text)ta.value='';}
}
async function exportMeeting(id){
 if(busy||!supported||!identity||scope!==current()||!/^mtg_[0-9]+$/.test(id))return;
 busy=true;var token=scope;status('전체 기록 조회 중');
 try{
  var data=await HQDB.officeRequest('GET',path+'/'+encodeURIComponent(id));if(token!==current())return;
  if(!data||data.contract!==1||!data.session||data.session.id!==id||!Array.isArray(data.session.events))throw Error('전체 회의 응답 미확인');
  var record=Object.assign({},data.session);delete record.request_id;
  var url=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json;charset=utf-8'})),a=document.createElement('a');
  a.href=url;a.download='jhq-'+id+'.json';document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(url);},1000);
  status('전체 기록 파일 생성 · '+record.events.length+'건');
 }catch(e){if(token===current())status('전체 기록 조회 실패 · 서버 배포와 권한 확인');}
 finally{busy=false;if(token!==current()){reset();if(active())load(true);}else render();}
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',setup,{once:true});else setup();
})();