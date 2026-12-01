/* V5 single-office shell: one existing workspace dialog, no duplicate API or state. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQSingleOffice=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var d=root.document, shell, stage, launcher, app, config=null, active=false, members=[], known=false, actors=new Map(), ready=false, navigation=null, positions=new Map(), moving=new Map(), mapView=null, loading=false, images=new Map(), pendingImages=new Map(), tagLayoutQueued=false, tasks=[], selectedActor=null, detail=null;
function mood(hour){return hour>=6&&hour<11?'morning':hour>=11&&hour<18?'day':'evening';}
function seoulHour(date){return Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Seoul',hour:'2-digit',hourCycle:'h23'}).format(date));}
function finite(v){return typeof v==='number'&&Number.isFinite(v);}
function localImage(path,prefix){return typeof path==='string'&&path.startsWith(prefix)&&/^[a-zA-Z0-9_./-]+\.(png|webp|svg|jpg|jpeg)$/.test(path)&&!path.includes('..');}
function valid(c,allowPreview){
 if(!c||(c.approved!==true&&!(allowPreview===true&&c.previewReady===true&&c.approved===false))||!Number.isInteger(c.width)||!Number.isInteger(c.height)||c.height<=0||c.width<=0||c.width*3!==c.height*4||!localImage(c.image,'assets/office/backgrounds/single/')||!Array.isArray(c.actors)||!Array.isArray(c.labels))return false;
 if(c.backgrounds&&(!['morning','day','evening'].every(function(k){return localImage(c.backgrounds[k],'assets/office/backgrounds/single/');})||c.backgrounds.day!==c.image))return false;
 var ids=new Set();return c.actors.every(function(a){if(!a||typeof a.id!=='string'||!a.id||ids.has(a.id)||typeof a.name!=='string'||!localImage(a.image,'assets/')||!finite(a.x)||!finite(a.y)||!finite(a.h)||a.x<0||a.x>1||a.y<0||a.y>1||a.h<=0||a.h>.25||a.y<a.h)return false;ids.add(a.id);return true;})&&c.labels.every(function(l){return l&&typeof l.text==='string'&&finite(l.x)&&finite(l.y)&&l.x>=0&&l.x<=1&&l.y>=0&&l.y<=1;});
}
function showPending(message){var p=stage.querySelector('.v5-pending');if(p){var text=p.querySelector('span');if(text)text.textContent=message;else p.textContent=message;}}
function updateMood(){
 if(!shell)return;var next=mood(seoulHour(new Date()));if(!active||!ready||!config){shell.dataset.mood=next;return;}
 var key=config.backgrounds?next:'day';
 loadBackground(config,key).then(function(img){if(!active||mood(seoulHour(new Date()))!==next)return;if(!img.isConnected)stage.prepend(img);stage.querySelectorAll('.v5-art').forEach(function(a){a.hidden=a!==img;});shell.dataset.mood=next;}).catch(function(){/* Retain the last verified image on a failed mood transition. */});
}
function layoutTags(){
 if(!active||!ready||tagLayoutQueued)return;tagLayoutQueued=true;root.requestAnimationFrame(function(){tagLayoutQueued=false;if(!active||!ready)return;
 var r=stage.getBoundingClientRect(),placed=[],tags=Array.from(stage.querySelectorAll('.v5-team,.v5-name'));
 function overlaps(a,b){return a.left<b.right+2&&a.right>b.left-2&&a.top<b.bottom+2&&a.bottom>b.top-2;}
 tags.forEach(function(el){el.style.translate='none';});
 tags.forEach(function(el){var b=el.getBoundingClientRect(),dx=Math.max(r.left+3-b.left,Math.min(0,r.right-3-b.right)),dy=Math.max(r.top+3-b.top,Math.min(0,r.bottom-3-b.bottom)),step=b.height+3;
  var best={left:b.left+dx,right:b.right+dx,top:b.top+dy,bottom:b.bottom+dy},found=false;
  for(var i=0;i<9;i++){var off=i===0?0:(i%2?1:-1)*Math.ceil(i/2)*step,top=b.top+dy+off,candidate={left:best.left,right:best.right,top:top,bottom:top+b.height};if(candidate.top>=r.top+2&&candidate.bottom<=r.bottom-2&&!placed.some(function(p){return overlaps(candidate,p);})){dy+=off;best=candidate;found=true;break;}}
  el.style.translate=dx+'px '+dy+'px';placed.push(best);
 });
 });
}
function setActive(on){
 if(!shell||!app)return;
 active=!!on;shell.hidden=!active;app.inert=active;d.documentElement.classList.toggle('hq-v5-active',active);
 if(active){if(mapView)mapView.resize();updateMood();renderActors();if(config&&!ready&&!loading)addLayer(config);layoutTags();if(launcher&&!(root.HQWorkspace&&root.HQWorkspace.isOpen()))launcher.focus({preventScroll:true});}
}
function choose(){var url=new URL(root.location.href);if(url.searchParams.has('office')){url.searchParams.delete('office');root.history.replaceState(root.history.state,'',url.href);}setActive(true);}
function sync(list,serverKnown,taskList,messageList){members=Array.isArray(list)?list:[];known=serverKnown===true;tasks=Array.isArray(taskList)?taskList:[];briefMessages=Array.isArray(messageList)?messageList:[];renderActors();refreshDetail();refreshDock();refreshBrief();}
function zoneView(action){return ({approval:'approval',meeting:'meeting',tasks:'work',reports:'reports',rest:'crew'})[action]||null;}
function destination(m){if(!m||m.scenePlaceholder)return null;if(m.status==='meeting')return 'wp_conf_seat';if(m.status==='idle'||m.status==='away')return 'wp_lounge_entry';if(m.status==='busy'||m.status==='online'||m.status==='approval'||m.status==='reporting'||m.status==='review')return 'home';return null;}
/* Stable per-member arrival positions, not a claim of physically measured seats. */
var liveOrder=['jihun','gpt','pickle1','pickle2','claude','notion','gemini'];
function arrivalSlot(id,target){var i=liveOrder.indexOf(id);if(i<0)return null;var list=target==='wp_conf_seat'?[[.43,.78],[.47,.79],[.51,.80],[.55,.79],[.59,.80],[.63,.79],[.67,.78]]:target==='wp_lounge_entry'?[[.73,.85],[.77,.88],[.81,.85],[.85,.88],[.89,.85],[.93,.88],[.96,.85]]:null;return list?{x:list[i][0],y:list[i][1]}:null;}
/* Reuse the existing, verified plush catalogue. No new image paths guessed. */
function poseKey(status,motion){if(motion)return motion;if(status==='busy')return 'work/type';if(status==='meeting')return 'work/sit';if(status==='idle'||status==='away')return 'rest/sofa';if(status==='approval'||status==='review'||status==='reporting')return 'work/read';return 'idle/front';}
function walkKey(a,b){var dx=(b.x-a.x)*4/3,dy=b.y-a.y;return Math.abs(dx)>Math.abs(dy)?(dx<0?'walk/left':'walk/right'):(dy<0?'walk/back':'walk/front');}
/* Notion/Gemini work/type frame 01 differs in costume and camera. Pin inspected frame 04. */
function stableFrame(agent,resolved,index){if((agent==='notion'||agent==='gemini')&&resolved&&resolved.group!=='walk'){return resolved.key==='work/type'&&resolved.seq.length>=4?3:0;}return index;}
var failedSprites=new Set();
function poseUrl(a,key,now){var plush=root.HQPlushOffice,match=a.image.match(/^assets\/plush-v3\/characters\/([^/]+)\//);if(match&&plush&&plush.ready()){var resolved=plush.resolve(match[1],key);if(resolved){var index=stableFrame(match[1],resolved,plush.frameIndex(resolved,now));var url=resolved.seq[index];if(localImage(url,'assets/plush-v3/')&&!failedSprites.has(url))return url;}}if(a.id==='claude'){var frame=({'work/type':'working/desk-01','work/sit':'working/desk-01','work/read':'idle/stand-tablet-01','rest/sofa':'rest/sofa-01','walk/left':'walk/walk-side-01','walk/right':'walk/walk-side-01','walk/front':'walk/walk-side-01','walk/back':'walk/walk-back-01'})[key];if(frame){var url='assets/characters/claude/'+frame+'.webp';if(!failedSprites.has(url))return url;}}return a.image;}
function updatePoses(){if(!active||!ready)return;var now=Date.now();actors.forEach(function(node){var a=node._depth,img=node.querySelector('img'),key=poseKey(node.dataset.liveStatus,node._walkKey);if(!node._walkKey&&node.dataset.roleAssignment==='doing')key='work/type';var url=poseUrl(a,key,now);if(img.getAttribute('src')!==url){img.src=url;}node.dataset.pose=key;});}
/* Only explicit role tags belonging to the parent count as role assignments. */
function actorTasks(a,list,roles){return (Array.isArray(list)?list:[]).filter(function(t){if(!t||t.assigneeId!==(a.parent||a.id))return false;if(!a.parent)return true;return !!roles&&roles.roleOfTitle(t.title)===a.id;});}
function roleState(list){return list.some(function(t){return t.status==='doing';})?'doing':list.some(function(t){return t.status==='todo';})?'todo':'unknown';}
/* Route a clicked role to its real parent account, never to a sprite filename. */
function commandTarget(a,roles,accounts){if(!a||!accounts)return null;var id=a.parent||a.id;if(!Object.prototype.hasOwnProperty.call(accounts,id))return null;var role=a.parent&&roles&&roles.accountOfRole(a.id)===id?a.id:null;if(a.parent&&!role)return null;return {account:id,role:role};}
function actorActivity(a,m,list,roles,verified){if(!verified)return {status:'unknown',target:null};var work=actorTasks(a,list,roles),doing=roleState(work)==='doing';if(a.parent)return {status:doing?'busy':'unknown',target:doing?'role-work':'home'};if(!m||m.scenePlaceholder)return {status:'unknown',target:null};if(m.status==='meeting'||m.status==='approval'||m.status==='review'||m.status==='reporting')return {status:m.status,target:destination(m)};if(doing||m.status==='busy')return {status:'busy',target:'role-work'};return {status:m.status||'unknown',target:destination(m)||(['offline','waiting'].includes(m.status)?'home':null)};}
/* Workflow evidence is separate from physical presence and actual model execution. */
function actorEvidence(a,list,messages,roles,collab,verified,now){
 if(!verified)return {kind:'unknown',label:'서버 상태 미확인',text:''};
 var own=actorTasks(a,list,roles),current=own.filter(function(t){return t.status==='doing'||t.status==='todo';});
 if(current.length){var t=current.find(function(t){return t.status==='doing';})||current[0];return {kind:t.status,label:t.status==='doing'?'업무 진행':'배정 대기',text:String(t.title||''),count:current.length};}
 var parent=a.parent||a.id,valid=function(m){return m&&m.id&&!/^(msg_|srv_)/.test(String(m.id))&&Number.isFinite(Date.parse(m.at))&&Date.parse(m.at)<=now&&now-Date.parse(m.at)<=86400000;};
 var candidates=own.filter(function(t){return t.status==='done'&&Number.isFinite(Date.parse(t.updatedAt))&&Date.parse(t.updatedAt)<=now&&now-Date.parse(t.updatedAt)<=86400000;}).map(function(t){return {kind:'done',label:'완료 기록',text:String(t.title||''),at:Date.parse(t.updatedAt)};});
 if(roles&&collab){var recent=(messages||[]).filter(valid),index=collab.replyIndex(recent);
 recent.filter(function(m){return m.authorId==='jihun'&&/^\s*\[개인 업무\]/.test(m.text||'');}).forEach(function(m){
 var instructions=roles.instructions(m),body=instructions[parent];if(!body)return;
 if(a.parent){var role=roles.roleOfTitle(m.text)||roles.roleOfTitle(body);if(role!==a.id||roles.accountOfRole(role)!==parent)return;}
 var replies=(index[String(m.id)]||[]).filter(function(x){return x.authorId===parent&&Date.parse(x.at)>=Date.parse(m.at);});
 var reply=replies.sort(function(x,y){return Date.parse(y.at)-Date.parse(x.at);})[0];
 candidates.push(reply?{kind:'reply',label:'연결 회신',text:String(reply.text||'').slice(0,240),at:Date.parse(reply.at)}:{kind:'sent',label:'지시 기록',text:String(body).slice(0,240),at:Date.parse(m.at)});
 });}
 candidates.sort(function(x,y){return y.at-x.at;});return candidates[0]||{kind:'none',label:'최근 업무 기록 없음',text:''};
}
/* Requests alone never move an actor. Reuse the existing explicit meeting declarations. */
function meetingProjection(messages,workflow,verified){var result={known:!!verified,request:null,joined:[],events:{}};if(!verified||!workflow||typeof workflow.sessions!=='function')return result;var sessions=workflow.sessions(messages||[]);var current=sessions[0];if(!current)return result;result.request=current.id;Object.keys(current.people).forEach(function(id){var p=current.people[id],closed=current.closed;result.events[id]={joined:!closed&&p.joined,at:closed&&p.joined?closed.at:p.at};if(!closed&&p.joined)result.joined.push(id);});return result;}
function meetingActivity(a,m,list,roles,verified,projection){var base=actorActivity(a,m,list,roles,verified);if(!verified||a.parent||!m||m.scenePlaceholder)return base;var e=projection&&projection.events[a.id];if(!e)return base;var at=Date.parse(e.at),memberAt=Date.parse(m.updatedAt);if(Number.isFinite(memberAt)&&Number.isFinite(at)&&memberAt>at)return base;if(e.joined)return {status:'meeting',target:'wp_conf_seat'};if(m.status==='meeting')return actorActivity(a,Object.assign({},m,{status:'waiting'}),list,roles,verified);return base;}
/* V5.5.6: explicit, linked handoff records only; no inferred receipt or file transfer. */
function linkedHandoff(messages,roles,collab,verified,now){
 if(!verified||!roles||!collab||!Number.isFinite(now))return null;
 var accounts=['jihun','gpt','pickle1','pickle2','claude','notion','gemini'],seen=new Set();
 var recent=(Array.isArray(messages)?messages:[]).filter(function(m){if(!m||!accounts.includes(m.authorId)||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(String(m.id||''))||/^(msg_|srv_)/.test(String(m.id))||seen.has(String(m.id)))return false;var at=Date.parse(m.at);if(!Number.isFinite(at)||at>now||now-at>86400000)return false;seen.add(String(m.id));return true;});
 var index=collab.replyIndex(recent),events=[];
 recent.forEach(function(m){
 var body=String(m.text||'').replace(/^\s*\[(?:개인 업무|시스템 개편|시스템 업무)\]\s*/,'').trim();
 var match=/^(?:@[^\s]+\s+)*(?:\[업무 #([A-Za-z0-9._:-]{1,120})\]\s+)?\[업무 인계\](?:\s|$)/.exec(body);
 if(!match)return;
 var recipients=Array.from(new Set(Object.keys(roles.instructions(m)).filter(function(id){return accounts.includes(id)&&id!==m.authorId;})));
 if(recipients.length!==1||/@\s*(전체|everyone|all)(?![A-Za-z0-9_])/i.test(body))return;
 var to=recipients[0];
 (index[String(m.id)]||[]).forEach(function(reply){var at=Date.parse(reply.at);if(reply.authorId!==to||at<Date.parse(m.at)||now-at>900000)return;
 events.push({id:String(reply.id),request:String(m.id),from:m.authorId,to:to,task:match[1]||null,at:at});});
 });
 events.sort(function(a,b){return b.at-a.at||a.id.localeCompare(b.id);});return events[0]||null;
}
var handoffSeen=new Set(),handoffGlyph=null,handoffAnimation=null;
function clearHandoff(){if(handoffAnimation){handoffAnimation.cancel();handoffAnimation=null;}if(handoffGlyph){handoffGlyph.remove();handoffGlyph=null;}}
function renderHandoff(){
 if(!active||!known){clearHandoff();return;}
 var event=linkedHandoff(briefMessages,root.HQTeamRoles,root.HQCollab,known,Date.now());
 if(!event||handoffSeen.has(event.id)||!actors.has(event.from)||!actors.has(event.to))return;
 var from=positions.get(event.to),to=positions.get(event.from);if(!from||!to)return;
 clearHandoff();handoffSeen.add(event.id);if(handoffSeen.size>100)handoffSeen.delete(handoffSeen.values().next().value);
 var el=d.createElement('span');el.textContent='인계 회신';el.setAttribute('aria-hidden','true');el.className='v556-handoff-motion';
 Object.assign(el.style,{position:'absolute',left:from.x*100+'%',top:Math.max(.03,from.y-.06)*100+'%',zIndex:'1499',pointerEvents:'none',transform:'translate(-50%,-50%)',padding:'3px 7px',borderRadius:'7px',background:'#fffdf1',color:'#245b4c',font:'700 clamp(9px,1.4cqh,14px) system-ui',whiteSpace:'nowrap',boxShadow:'0 2px 8px #0003'});
 stage.append(el);handoffGlyph=el;
 var reduce=root.matchMedia('(prefers-reduced-motion: reduce)').matches;
 if(typeof el.animate!=='function'){clearHandoff();return;}
 var anim=el.animate(reduce?[{opacity:1},{opacity:1},{opacity:0}]:[{left:from.x*100+'%',top:Math.max(.03,from.y-.06)*100+'%',opacity:0},{opacity:1,offset:.15},{left:to.x*100+'%',top:Math.max(.03,to.y-.06)*100+'%',opacity:1,offset:.8},{left:to.x*100+'%',top:Math.max(.03,to.y-.06)*100+'%',opacity:0}],{duration:reduce?900:2200,easing:'ease-in-out'});
 handoffAnimation=anim;anim.onfinish=function(){if(handoffGlyph===el){handoffGlyph=null;handoffAnimation=null;}el.remove();};
}
/* V5.5.7: display actual audit records, not inferred delivery or approval. */
function auditMotionEvent(events,verified,now){
 if(!verified||!Number.isFinite(now))return null;
 var accounts=['jihun','gpt','pickle1','pickle2','claude','notion','gemini'],spec={'artifact.created':['자료 등록','wp_mid_west','art_'],'report.created':['보고 등록','wp_ceo_door','rpt_'],'report.approved':['결재 승인','wp_ceo_door','rpt_'],'report.reject':['결재 반려','wp_ceo_door','rpt_'],'report.supplement':['보완 요청','wp_ceo_door','rpt_']};
 return (Array.isArray(events)?events:[]).filter(function(e){
 if(!e||!Object.prototype.hasOwnProperty.call(spec,e.type)||!accounts.includes(e.actor)||!/^evt_\d+_\d+$/.test(String(e.event_id||''))||!Number.isSafeInteger(e.seq)||e.seq<1)return false;
 if(!new RegExp('^'+spec[e.type][2]+'\\d+{if(!stage)return;var label=stage.querySelector('[data-main-meeting]');if(!label)return;label.textContent='대회의실'+(projection.known&&projection.request?' · 입실 '+projection.joined.length+'명':'');label.title=projection.known?'회의 요청별 입실 선언 기록 · 실제 모델 접속과 별도':'회의 상태 미확인';}
function requestActorCommand(a){var w=root.HQWorkspace,t=commandTarget(a,root.HQTeamRoles,w&&w.personalAccounts);if(!t)return false;if(detail&&detail.open)detail.close();d.dispatchEvent(new root.CustomEvent('hq:actor-command',{detail:t}));return true;}
function refreshDetail(){if(!detail||!selectedActor)return;var a=config.actors.find(function(a){return a.id===selectedActor;});if(!a)return;var m=members.find(function(m){return m.id===(a.parent||a.id);}),list=known?actorTasks(a,tasks,root.HQTeamRoles):[];detail.querySelector('h2').textContent=a.name;var cmd=detail.querySelector('[data-actor-command]');if(cmd){cmd.hidden=!commandTarget(a,root.HQTeamRoles,root.HQWorkspace&&root.HQWorkspace.personalAccounts);}detail.querySelector('.v54-detail-status').textContent=!known?'서버 상태 미확인':a.parent?'상위 계정 '+(m?m.name:a.parent)+' · '+(roleState(list)==='doing'?'업무보드 진행 중':roleState(list)==='todo'?'업무 배정 대기':'확인된 역할 업무 없음')+' · 독립 실행 아님':m&&!m.scenePlaceholder?'상태: '+(m.status||'미확인'):'상태 미확인';var evidence=actorEvidence(a,tasks,briefMessages,root.HQTeamRoles,root.HQCollab,known,Date.now()),ev=detail.querySelector('.v55-actor-evidence');if(ev){ev.textContent=evidence.label+(evidence.text?' · '+evidence.text:'');}var host=detail.querySelector('ul');host.replaceChildren();list.filter(function(t){return t.status==='doing'||t.status==='todo';}).slice(0,8).forEach(function(t){var li=d.createElement('li');li.textContent=(t.status==='doing'?'진행 · ':'할 일 · ')+(root.HQTeamRoles?root.HQTeamRoles.stripRoleTag(t.title):String(t.title||''));host.append(li);});if(!host.children.length){var li=d.createElement('li');li.textContent=known?'확인된 진행·대기 업무 없음':'연결 후 확인 가능';host.append(li);}}
function openDetail(id){selectedActor=id;if(!detail){detail=d.createElement('dialog');detail.className='v54-actor-detail';detail.setAttribute('aria-labelledby','v54DetailTitle');var title=d.createElement('h2');title.id='v54DetailTitle';var status=d.createElement('p');status.className='v54-detail-status';var evidence=d.createElement('p');evidence.className='v55-actor-evidence';var list=d.createElement('ul');var actions=d.createElement('div');var cmd=d.createElement('button');cmd.type='button';cmd.dataset.actorCommand='true';cmd.textContent='업무 지시';cmd.addEventListener('click',function(){var a=config.actors.find(function(a){return a.id===selectedActor;});requestActorCommand(a);});actions.append(cmd);['업무 보드','닫기'].forEach(function(label,i){var b=d.createElement('button');b.type='button';b.textContent=label;b.addEventListener('click',function(){detail.close();if(i===0&&root.HQWorkspace)root.HQWorkspace.open('work','personal');});actions.append(b);});detail.append(title,status,evidence,list,actions);shell.append(detail);detail.addEventListener('close',function(){selectedActor=null;});}refreshDetail();if(!detail.open)detail.showModal();}
function renderActors(){if(!ready)return;renderHandoff();renderAuditMotion();var meeting=meetingProjection(briefMessages,root.HQWorkflow44,known);refreshMeetingLabel(meeting);actors.forEach(function(node,id){var m=members.find(function(x){return x.id===id;}),a=node._depth,status=node.querySelector('.v5-status'),act=meetingActivity(a,m,tasks,root.HQTeamRoles,known,meeting);node._desiredTarget=act.target;node.dataset.liveStatus=act.status;node._name.dataset.liveStatus=act.status;var evidence=actorEvidence(a,tasks,briefMessages,root.HQTeamRoles,root.HQCollab,known,Date.now());node._name.dataset.evidence=evidence.kind;node._name.title=evidence.label+(evidence.text?' · '+evidence.text:'');if(a.parent){var assigned=known?roleState(actorTasks(a,tasks,root.HQTeamRoles)):'unknown';node.dataset.roleAssignment=assigned;node._name.dataset.roleAssignment=assigned;}if(!act.target)node._destination=null;if(active&&act.target&&!moving.has(id)&&node._destination!==act.target){if(moveActor(id,act.target,true))node._destination=act.target;}status.textContent=a.parent?'가상 역할 · 업무보드 배정 기준':!known?'상태 미확인':act.status==='busy'?'업무 진행 표시 · 실제 실행 별도 확인':'상태: '+act.status;});}
function loadBackground(c,key){
 if(images.has(key))return Promise.resolve(images.get(key));
 if(pendingImages.has(key))return pendingImages.get(key);
 var sources=c.backgrounds||{day:c.image};
 var p=new Promise(function(resolve,reject){var img=d.createElement('img');img.className='v5-art';img.alt='단층 비서실 오피스 전체 평면도';img.dataset.time=key;img.decoding='async';img.onload=function(){if(img.naturalWidth!==c.width||img.naturalHeight!==c.height){reject(Error('background dimensions'));return;}images.set(key,img);resolve(img);};img.onerror=function(){reject(Error('background load'));};img.src=sources[key];});
 pendingImages.set(key,p);p.then(function(){pendingImages.delete(key);},function(){pendingImages.delete(key);});return p;
}
function depth(a,y){return String(10+Math.round(y*1000)+(finite(a.zBias)?Math.max(-50,Math.min(50,a.zBias)):0));}
function addLayer(c){
 if(loading||ready||!active)return;loading=true;
 var key=c.backgrounds?mood(seoulHour(new Date())):'day';
 loadBackground(c,key).then(function(img){
  loading=false;if(!active)return;
  stage.replaceChildren(img);navigation=root.HQSingleNav&&root.HQSingleNav.build(c);stage.dataset.photoMoods=c.backgrounds?'true':'false';shell.dataset.mood=key;
  if(!c.backgrounds){var light=d.createElement('div');light.className='v5-light';light.setAttribute('aria-hidden','true');stage.append(light);}
  c.labels.forEach(function(l){var z=(c.zones||[]).find(function(z){return z.name===l.text;}),view=z&&zoneView(z.action),el=d.createElement(view?'button':'span');el.className='v5-team';el.textContent=l.text;if(z&&z.id==='zone_main_conf')el.dataset.mainMeeting='true';el.style.left=l.x*100+'%';el.style.top=l.y*100+'%';if(view){el.type='button';el.classList.add('v54-zone-link');el.setAttribute('aria-label',l.text+' · '+(z.action==='rest'?'비서 상태 확인':'관련 업무 열기'));el.addEventListener('click',function(){if(root.HQWorkspace)root.HQWorkspace.open(view,'personal');});}stage.append(el);});
  c.actors.forEach(function(a){if(actors.has(a.id))return;var el=d.createElement('div');el.className='v5-actor';el.dataset.actor=a.id;el.setAttribute('role','button');el.tabIndex=0;el.setAttribute('aria-label',a.name+' 업무 지시');function selectActor(){if(!requestActorCommand(a))openDetail(a.id);}el.addEventListener('click',selectActor);el.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();selectActor();}});if(a.parent)el.dataset.roleParent=a.parent;el.style.left=a.x*100+'%';el.style.top=a.y*100+'%';el.style.setProperty('--actor-height',a.h*(a.id==='claude'?.82:1)*100+'cqh');el.style.zIndex=depth(a,a.y);el._depth=a;var img=d.createElement('img');img.alt='';img.draggable=false;img.onload=function(){delete el.dataset.spriteError;layoutTags();};img.onerror=function(){var failed=img.getAttribute('src');failedSprites.add(failed);if(failed!==a.image){img.src=a.image;}else el.dataset.spriteError='true';};img.src=a.image;var tag=d.createElement('button');tag.type='button';tag.className='v5-name';tag.textContent=a.name;tag.setAttribute('aria-label',a.name+' 업무 상세');tag.addEventListener('click',function(){openDetail(a.id);});var st=d.createElement('span');st.className='v5-status';el.append(img,st);stage.append(el);tag.dataset.actor=a.id;tag.style.left=a.x*100+'%';tag.style.top=a.y*100+'%';stage.append(tag);el._name=tag;actors.set(a.id,el);positions.set(a.id,{x:a.x,y:a.y});});
  ready=true;renderActors();updateMood();layoutTags();
  if(root.ResizeObserver){var ro=new root.ResizeObserver(layoutTags);ro.observe(stage);}
 }).catch(function(){loading=false;showPending('마스터 이미지 로드 또는 해상도 검증 실패');});
}
/* Foot-point clearance, not a full sprite bounding-box collision claim. */
function safeRoute(c,nav,start,end,occupied){
 var w=c.width,h=c.height,clearance=18;
 function dist(a,b){return Math.hypot((a.x-b.x)*w,(a.y-b.y)*h);}
 function clear(a,b){if(!nav.clear(a,b))return false;return occupied.every(function(o){var ax=(a.x-o.x)*w,ay=(a.y-o.y)*h,dx=(b.x-a.x)*w,dy=(b.y-a.y)*h,len=dx*dx+dy*dy,dot=ax*dx+ay*dy;if(Math.hypot(ax,ay)<clearance)return dot>=0&&dist(b,o)>dist(a,o);var t=len?Math.max(0,Math.min(1,-dot/len)):0;return Math.hypot(ax+t*dx,ay+t*dy)>=clearance;});}
 if(dist(start,end)<1)return [start];
 var nodes=new Map(c.waypoints.map(function(p){return [p.id,p];}));nodes.set('@start',start);nodes.set('@end',end);
 var adj=new Map(Array.from(nodes.keys()).map(function(k){return [k,[]];}));
 function link(a,b){if(clear(nodes.get(a),nodes.get(b)))adj.get(a).push(b);}
 c.edges.forEach(function(e){link(e[0],e[1]);link(e[1],e[0]);});
 c.waypoints.forEach(function(p){link('@start',p.id);link(p.id,'@end');});
 if(dist(start,end)<=90)link('@start','@end');
 var costs=new Map([['@start',0]]),prev=new Map(),pending=new Set(nodes.keys());
 while(pending.size){var cur=null,best=Infinity;pending.forEach(function(k){if((costs.get(k)??Infinity)<best){cur=k;best=costs.get(k);}});if(cur===null)break;pending.delete(cur);if(cur==='@end'){var result=[end];while(prev.has(cur)){cur=prev.get(cur);result.unshift(nodes.get(cur));}return result;}adj.get(cur).forEach(function(next){if(!pending.has(next))return;var cost=best+dist(nodes.get(cur),nodes.get(next));if(cost<(costs.get(next)??Infinity)){costs.set(next,cost);prev.set(next,cur);}});}
 return null;
}
function roleWorkPoint(c,nav,a){var others=c.actors.filter(function(p){return p.id!==a.id;});var offsets=[[.035,0],[-.035,0],[0,.045],[0,-.045],[.03,.035],[-.03,.035],[.03,-.035],[-.03,-.035]];for(var v of offsets){var p={x:a.x+v[0],y:a.y+v[1]};if(p.x>=.05&&p.x<=.95&&p.y>=.10&&p.y<=.95&&nav.clear(a,p)&&others.every(function(o){return Math.hypot((p.x-o.x)*c.width,(p.y-o.y)*c.height)>=32;}))return p;}return null;}
function moveActor(id,target,useSlot){
 if(!active||!ready||!navigation||moving.size>0||!actors.has(id))return false;
 var start=positions.get(id),node=actors.get(id),end=target==='home'?node._depth:target==='role-work'?roleWorkPoint(config,navigation,node._depth):useSlot&&arrivalSlot(id,target)||config.waypoints.find(function(w){return w.id===target;});if(!end)return false;var occupied=Array.from(positions.entries()).filter(function(p){return p[0]!==id;}).map(function(p){return p[1];});var path=safeRoute(config,navigation,start,end,occupied);if(!path){node.dataset.travelBlocked='true';return false;}delete node.dataset.travelBlocked;if(path.length===1)return true;
 var i=1,from=start,started=null;moving.set(id,true);node.dataset.moving='true';
 function frame(now){if(!active||(useSlot&&(!known||node._desiredTarget!==target))){moving.delete(id);delete node.dataset.moving;node._walkKey=null;node._destination=null;if(active&&known)root.requestAnimationFrame(renderActors);return;}var to=path[i];if(!to){moving.delete(id);delete node.dataset.moving;node._walkKey=null;updatePoses();renderActors();return;}if(started===null){started=now;node._walkKey=walkKey(from,to);}var len=Math.hypot((to.x-from.x)*config.width,(to.y-from.y)*config.height),duration=root.matchMedia('(prefers-reduced-motion: reduce)').matches?1:Math.max(180,len/110*1000),t=Math.min(1,(now-started)/duration),p={x:from.x+(to.x-from.x)*t,y:from.y+(to.y-from.y)*t};positions.set(id,p);node.style.left=p.x*100+'%';node.style.top=p.y*100+'%';node.style.zIndex=depth(node._depth||{},p.y);if(node._name){node._name.style.left=node.style.left;node._name.style.top=node.style.top;layoutTags();}if(t===1){from=to;started=null;i++;}root.requestAnimationFrame(frame);}
 root.requestAnimationFrame(frame);return true;
}
/* V5.4 camera: use scrollable, scaled 4:3 stage rather than stretching the art. */
function setupCamera(){
 var viewport=d.getElementById('v5MapViewport');if(!viewport)return;
 var controls=d.createElement('div');controls.className='v54-camera';controls.setAttribute('role','group');controls.setAttribute('aria-label','오피스 화면 조절');
 var scale=1,mode='fit',drag=null,pointers=new Map(),pinch=null;
 function size(next,anchor){
  var w=viewport.clientWidth,h=viewport.clientHeight;if(!w||!h)return;
  var old=stage.getBoundingClientRect(),vr=viewport.getBoundingClientRect(),cx=anchor?anchor.x:vr.left+w/2,cy=anchor?anchor.y:vr.top+h/2;
  var nx=old.width?Math.max(0,Math.min(1,(cx-old.left)/old.width)):.5,ny=old.height?Math.max(0,Math.min(1,(cy-old.top)/old.height)):.5;
  scale=Math.max(1,Math.min(3,next));var base=mode==='fill'?Math.max(w,h*4/3):Math.min(w,h*4/3),sw=base*scale,sh=sw*3/4;
  stage.style.width=sw+'px';stage.style.height=sh+'px';stage.style.marginLeft=Math.max(0,(w-sw)/2)+'px';stage.style.marginTop=Math.max(0,(h-sh)/2)+'px';
  viewport.scrollLeft=nx*sw+Math.max(0,(w-sw)/2)-(cx-vr.left);viewport.scrollTop=ny*sh+Math.max(0,(h-sh)/2)-(cy-vr.top);layoutTags();
  controls.querySelector('[data-camera=fit]').setAttribute('aria-pressed',String(mode==='fit'));controls.querySelector('[data-camera=fill]').setAttribute('aria-pressed',String(mode==='fill'));
  controls.querySelector('[data-camera=level]').textContent=Math.round(scale*100)+'%';
 }
 function add(key,label,fn){var b=d.createElement('button');b.type='button';b.dataset.camera=key;b.textContent=label;b.addEventListener('click',fn);controls.append(b);return b;}
 add('fit','전체',function(){mode='fit';size(1);});add('fill','채우기',function(){mode='fill';size(1);});add('out','−',function(){size(scale/1.2);});
 var level=d.createElement('output');level.dataset.camera='level';level.textContent='100%';controls.append(level);add('in','+',function(){size(scale*1.2);});add('reset','초기화',function(){mode=viewport.clientWidth<viewport.clientHeight?'fill':'fit';size(1);});
 shell.append(controls);viewport.addEventListener('wheel',function(e){if(!active)return;e.preventDefault();size(scale*Math.exp(-e.deltaY*.0015),{x:e.clientX,y:e.clientY});},{passive:false});
 viewport.addEventListener('pointerdown',function(e){if(!active||e.button!==0||e.target.closest('button,[role=button]'))return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});viewport.setPointerCapture(e.pointerId);if(pointers.size===1)drag={x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};else if(pointers.size===2){var p=Array.from(pointers.values());pinch={distance:Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y),scale:scale};drag=null;}});
 viewport.addEventListener('pointermove',function(e){if(!pointers.has(e.pointerId))return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pinch&&pointers.size===2){var p=Array.from(pointers.values());if(pinch.distance>0)size(pinch.scale*Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y)/pinch.distance,{x:(p[0].x+p[1].x)/2,y:(p[0].y+p[1].y)/2});}else if(drag&&pointers.size===1){viewport.scrollLeft=drag.left+drag.x-e.clientX;viewport.scrollTop=drag.top+drag.y-e.clientY;}});
 function end(e){pointers.delete(e.pointerId);pinch=null;drag=null;}viewport.addEventListener('pointerup',end);viewport.addEventListener('pointercancel',end);viewport.addEventListener('lostpointercapture',end);
 var initialized=false;function resize(){if(!active||!viewport.clientWidth)return;if(!initialized){mode=viewport.clientWidth<viewport.clientHeight?'fill':'fit';initialized=true;}size(scale);}
 if(root.ResizeObserver)new root.ResizeObserver(resize).observe(viewport);root.addEventListener('resize',resize);mapView={resize:resize};
}
/* Explicit visual movement preview: not a claim of real work or presence. */
/* Compact navigation: the office is the home view, not the only way to access work. */
var dock, dockMore;
var dockPrimary=[['personalChat','내 비서'],['work','내 업무'],['daily','일상 보고'],['reports','내 자료']];
var dockSecondary=[['approval','결재함'],['meeting','회의실'],['memo','메모']];
var dockSystem=[['system','시스템 작업실 열기'],['chat','개발 협의 채팅'],['work','시스템 업무 보드'],['reports','개발 자료실'],['org','조직·역할'],['crew','비서 현황'],['quota','AI 한도']];
function personalRecords(list,taskList,messageList,workspace){if(!workspace||typeof workspace.classifier!=='function')return [];var classify=workspace.classifier(taskList,messageList);return list.filter(function(r){return classify(r)==='personal';});}
function personalTasks(){return personalRecords(tasks,tasks,briefMessages,root.HQWorkspace);}
function personalMessages(){return personalRecords(briefMessages,tasks,briefMessages,root.HQWorkspace);}
function dockCounts(list,verified){if(!verified)return null;return (Array.isArray(list)?list:[]).reduce(function(c,t){if(t&&t.status==='todo')c.todo++;else if(t&&t.status==='doing')c.doing++;return c;},{todo:0,doing:0});}
function refreshDock(){if(!dock)return;var c=dockCounts(personalTasks(),known);dock.querySelector('.v54-dock-status').textContent=c?'진행 '+c.doing+' · 할 일 '+c.todo:'서버 상태 미확인';}
function setupDock(){
 dock=d.createElement('nav');dock.className='v54-work-dock';dock.setAttribute('aria-label','비서실 주요 업무');
 var brand=d.createElement('div');brand.className='v54-dock-brand';var name=d.createElement('strong');name.textContent='JH-HQ';var status=d.createElement('small');status.className='v54-dock-status';brand.append(name,status);
 var links=d.createElement('div');links.className='v54-dock-links';
 function link(item,scope){var b=d.createElement('button');b.type='button';b.textContent=item[1];b.dataset.dockView=item[0];b.addEventListener('click',function(){if(dockMore)dockMore.open=false;if(root.HQWorkspace)root.HQWorkspace.open(item[0],scope||'personal');});return b;}
 dockPrimary.forEach(function(item){links.append(link(item));});
 dockMore=d.createElement('details');dockMore.className='v54-dock-more';var summary=d.createElement('summary');summary.textContent='메뉴';var panel=d.createElement('div');panel.className='v54-dock-panel';dockPrimary.forEach(function(item){var b=link(item);b.classList.add('v54-mobile-shortcut');panel.append(b);});dockSecondary.forEach(function(item){panel.append(link(item));});var systemGroup=d.createElement('details');systemGroup.className='v55-system-group';var systemHeading=d.createElement('summary');systemHeading.textContent='시스템 개발 및 보완';systemGroup.append(systemHeading);dockSystem.forEach(function(item){systemGroup.append(link(item,'system'));});panel.append(systemGroup);dockMore.append(summary,panel);
 dock.append(brand,links,dockMore);shell.append(dock);refreshDock();
 d.addEventListener('pointerdown',function(e){if(dockMore.open&&!dockMore.contains(e.target))dockMore.open=false;});
 d.addEventListener('keydown',function(e){if(e.key==='Escape'&&dockMore.open){dockMore.open=false;summary.focus();}});
}
/* Read-only briefing from the existing synchronized snapshot. */
var briefPanel,briefToggle,briefMessages=[],briefSignature='';
function briefData(list,messages,verified){if(!verified)return null;var open=(Array.isArray(list)?list:[]).filter(function(t){return t&&(t.status==='doing'||t.status==='todo');}).sort(function(a,b){return (a.status==='doing'?0:1)-(b.status==='doing'?0:1)||String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||''));});var recent=(Array.isArray(messages)?messages:[]).filter(function(m){return m&&m.id&&typeof m.text==='string'&&m.text.trim()&&m.at;}).sort(function(a,b){return String(b.at).localeCompare(String(a.at));});return {counts:dockCounts(list,true),tasks:open.slice(0,5),messages:recent.slice(0,4)};}
function briefTime(at){var x=new Date(at);return Number.isFinite(x.getTime())?new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(x):'';}
function refreshBrief(){if(!briefPanel)return;var data=briefData(personalTasks(),personalMessages(),known),sig=JSON.stringify([data,members.map(function(m){return [m.id,m.name];})]);if(sig===briefSignature)return;briefSignature=sig;var counts=briefPanel.querySelector('.v54-brief-counts'),taskHost=briefPanel.querySelector('.v54-brief-tasks'),msgHost=briefPanel.querySelector('.v54-brief-messages');counts.textContent=data?'진행 '+data.counts.doing+'건 · 할 일 '+data.counts.todo+'건':'서버 상태 미확인';function name(id){var m=members.find(function(m){return m.id===id;});return m?m.name:id||'미배정';}function line(host,title,sub){var item=d.createElement('li'),b=d.createElement('strong'),small=d.createElement('small');b.textContent=title;small.textContent=sub;item.append(b,small);host.append(item);}taskHost.replaceChildren();msgHost.replaceChildren();if(!data){line(taskHost,'연결 후 확인 가능','');line(msgHost,'연결 후 확인 가능','');return;}data.tasks.forEach(function(t){line(taskHost,String(t.title||'업무'),(t.status==='doing'?'진행 중':'할 일')+' · '+name(t.assigneeId));});data.messages.forEach(function(m){line(msgHost,String(m.text).slice(0,180),name(m.authorId)+' · '+briefTime(m.at));});if(!data.tasks.length)line(taskHost,'진행·대기 업무 없음','');if(!data.messages.length)line(msgHost,'확인된 메시지 없음','');}
function setBrief(on,restoreFocus){if(!briefPanel||!briefToggle)return;briefPanel.hidden=!on;briefToggle.setAttribute('aria-expanded',String(on));shell.classList.toggle('v54-brief-open',on);if(!on&&restoreFocus)briefToggle.focus({preventScroll:true});if(mapView)mapView.resize();}
function setupBrief(){briefPanel=d.createElement('aside');briefPanel.id='v54HomeBrief';briefPanel.className='v54-home-brief';briefPanel.setAttribute('aria-label','홈 업무 요약');var title=d.createElement('h2');title.textContent='내 업무 브리핑';var header=d.createElement('header');header.className='v54-brief-heading';var close=d.createElement('button');close.type='button';close.textContent='닫기';close.setAttribute('aria-label','업무 브리핑 닫기');close.addEventListener('click',function(){setBrief(false,true);});header.append(title,close);var counts=d.createElement('p');counts.className='v54-brief-counts';var quick=d.createElement('div');quick.className='v54-brief-quick';function jump(label,view){var b=d.createElement('button');b.type='button';b.textContent=label;b.addEventListener('click',function(){if(root.HQWorkspace)root.HQWorkspace.open(view,'all');});return b;}quick.append(jump('빠른 업무 지시','personalChat'),jump('업무 등록·관리','work'));function section(label,cls,link,view){var sec=d.createElement('section'),head=d.createElement('header'),h=d.createElement('h3'),list=d.createElement('ul');h.textContent=label;head.append(h,jump(link,view));list.className=cls;sec.append(head,list);return sec;}briefPanel.append(header,counts,quick,section('진행·대기 업무','v54-brief-tasks','전체 보기','work'),section('최근 내 업무 대화','v54-brief-messages','대화 열기','personalChat'));shell.append(briefPanel);briefToggle=d.createElement('button');briefToggle.type='button';briefToggle.textContent='브리핑';briefToggle.className='v54-brief-toggle';briefToggle.setAttribute('aria-controls',briefPanel.id);briefToggle.addEventListener('click',function(){setBrief(briefPanel.hidden);});dock.insertBefore(briefToggle,dockMore);setBrief(root.matchMedia('(min-width:1100px)').matches);briefPanel.addEventListener('keydown',function(e){if(e.key==='Escape'&&!(root.HQWorkspace&&root.HQWorkspace.isOpen())){e.stopPropagation();setBrief(false,true);}});refreshBrief();}
function setupMotionPreview(){
 var controls=shell.querySelector('.v54-camera');if(!controls)return;
 var button=d.createElement('button');button.type='button';button.textContent='이동 시연';button.setAttribute('aria-label','캐릭터 이동 시연: 실제 업무 상태와 무관');
 button.addEventListener('click',function(){
  if(!ready||!navigation)return;
  var candidates=config.actors.filter(function(a){return !moving.has(a.id);});if(!candidates.length)return;
  var a=candidates.find(function(a){return a.id==='gpt';})||candidates[0],home={x:a.x,y:a.y};
  var p=positions.get(a.id),target=p&&Math.hypot(p.x-home.x,p.y-home.y)<.001?'wp_conf_seat':'home';
  moveActor(a.id,target);
 });controls.append(button);
}
function init(){
 shell=d.getElementById('hqSingleOffice');stage=d.getElementById('v5Stage');launcher=d.getElementById('v5Chat');app=d.getElementById('app');
 if(!shell||!stage||!launcher||!app)return;setupDock();setupBrief();setupCamera();setupMotionPreview();
 var back=d.getElementById('v5PendingBack');if(back)back.addEventListener('click',function(){root.location.reload();});
 launcher.addEventListener('click',function(){root.HQWorkspace.open('personalChat','personal');});


 var oldJump=d.getElementById('chatJump');if(oldJump)oldJump.addEventListener('click',function(){if(active)root.HQWorkspace.open('personalChat','all');});
 choose();
 updateMood();root.setInterval(updateMood,60000);if(root.HQPlushOffice)root.HQPlushOffice.load().then(updatePoses).catch(function(){});root.setInterval(updatePoses,140);d.addEventListener('visibilitychange',function(){if(!d.hidden)updateMood();});
 root.fetch('assets/office/backgrounds/single/layout.json?v=5.4',{cache:'no-cache'}).then(function(r){if(!r.ok)throw Error('layout unavailable');return r.json();}).then(function(c){if(valid(c)){config=c;if(c.approved===true){addLayer(config);}else showPending('오피스 레이아웃 승인 대기');}else showPending('단층 레이아웃 검증 대기');}).catch(function(){showPending('단층 레이아웃을 불러오지 못했습니다.');});
}
if(d){if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',init);else init();}
return Object.freeze({auditMotionEvent:auditMotionEvent,syncAuditMotion:syncAuditMotion,linkedHandoff:linkedHandoff,meetingProjection:meetingProjection,meetingActivity:meetingActivity,actorEvidence:actorEvidence,commandTarget:commandTarget,actorActivity:actorActivity,personalRecords:personalRecords,briefData:briefData,stableFrame:stableFrame,dockCounts:dockCounts,dockViews:function(){return Array.from(new Set(dockPrimary.concat(dockSecondary,dockSystem).map(function(x){return x[0];})));},safeRoute:safeRoute,roleWorkPoint:roleWorkPoint,actorTasks:actorTasks,roleState:roleState,poseKey:poseKey,walkKey:walkKey,zoneView:zoneView,arrivalSlot:arrivalSlot,destination:destination,mood:mood,seoulHour:seoulHour,valid:valid,sync:sync,moveActor:moveActor,isActive:function(){return active;}});
});
).test(String(e.aggregate_id||'')))return false;
 if(['report.approved','report.reject','report.supplement'].includes(e.type)&&e.actor!=='jihun')return false;
 var at=Date.parse(e.occurred_at);return Number.isFinite(at)&&at<=now&&now-at<=600000;
 }).map(function(e){return {id:String(e.event_id),actor:e.actor,type:e.type,label:spec[e.type][0],target:spec[e.type][1],at:Date.parse(e.occurred_at),seq:e.seq};}).sort(function(a,b){return b.at-a.at||b.seq-a.seq;})[0]||null;
}
var auditMotionPending=null,auditMotionSeen=new Set(),auditMotionGlyph=null,auditMotionAnimation=null;
function clearAuditMotion(){if(auditMotionAnimation){auditMotionAnimation.cancel();auditMotionAnimation=null;}if(auditMotionGlyph){auditMotionGlyph.remove();auditMotionGlyph=null;}}
function syncAuditMotion(events,verified){
 if(!verified){auditMotionPending=null;clearAuditMotion();return;}
 var next=auditMotionEvent(events,true,Date.now());
 if(next&&(!auditMotionPending||next.at>auditMotionPending.at||next.at===auditMotionPending.at&&next.seq>auditMotionPending.seq))auditMotionPending=next;
 renderAuditMotion();
}
function renderAuditMotion(){
 if(!active||!known){clearAuditMotion();return;}
 var e=auditMotionPending;if(!ready||!e||Date.now()-e.at>600000||auditMotionSeen.has(e.id)||!actors.has(e.actor))return;
 var p=positions.get(e.actor),target=config.waypoints.find(function(w){return w.id===e.target;});if(!p||!target)return;
 clearAuditMotion();auditMotionSeen.add(e.id);if(auditMotionSeen.size>100)auditMotionSeen.delete(auditMotionSeen.values().next().value);
 var el=d.createElement('span');el.className='v557-audit-motion';el.textContent=e.label;el.setAttribute('aria-hidden','true');
 Object.assign(el.style,{position:'absolute',left:p.x*100+'%',top:Math.max(.03,p.y-.10)*100+'%',zIndex:'1498',pointerEvents:'none',transform:'translate(-50%,-50%)',padding:'3px 7px',borderRadius:'7px',background:'#fff8e7',color:'#805828',font:'700 clamp(9px,1.4cqh,14px) system-ui',whiteSpace:'nowrap',boxShadow:'0 2px 8px #0003'});
 stage.append(el);auditMotionGlyph=el;
 if(typeof el.animate!=='function'){clearAuditMotion();return;}
 var reduce=root.matchMedia('(prefers-reduced-motion: reduce)').matches;
 var anim=el.animate(reduce?[{opacity:1},{opacity:1},{opacity:0}]:[{left:p.x*100+'%',top:Math.max(.03,p.y-.10)*100+'%',opacity:0},{opacity:1,offset:.15},{left:target.x*100+'%',top:Math.max(.03,target.y-.04)*100+'%',opacity:1,offset:.8},{left:target.x*100+'%',top:Math.max(.03,target.y-.04)*100+'%',opacity:0}],{duration:reduce?900:2200,easing:'ease-in-out'});
 auditMotionAnimation=anim;anim.onfinish=function(){if(auditMotionGlyph===el){auditMotionGlyph=null;auditMotionAnimation=null;}el.remove();};
}
function refreshMeetingLabel(projection){if(!stage)return;var label=stage.querySelector('[data-main-meeting]');if(!label)return;label.textContent='대회의실'+(projection.known&&projection.request?' · 입실 '+projection.joined.length+'명':'');label.title=projection.known?'회의 요청별 입실 선언 기록 · 실제 모델 접속과 별도':'회의 상태 미확인';}
function requestActorCommand(a){var w=root.HQWorkspace,t=commandTarget(a,root.HQTeamRoles,w&&w.personalAccounts);if(!t)return false;if(detail&&detail.open)detail.close();d.dispatchEvent(new root.CustomEvent('hq:actor-command',{detail:t}));return true;}
function refreshDetail(){if(!detail||!selectedActor)return;var a=config.actors.find(function(a){return a.id===selectedActor;});if(!a)return;var m=members.find(function(m){return m.id===(a.parent||a.id);}),list=known?actorTasks(a,tasks,root.HQTeamRoles):[];detail.querySelector('h2').textContent=a.name;var cmd=detail.querySelector('[data-actor-command]');if(cmd){cmd.hidden=!commandTarget(a,root.HQTeamRoles,root.HQWorkspace&&root.HQWorkspace.personalAccounts);}detail.querySelector('.v54-detail-status').textContent=!known?'서버 상태 미확인':a.parent?'상위 계정 '+(m?m.name:a.parent)+' · '+(roleState(list)==='doing'?'업무보드 진행 중':roleState(list)==='todo'?'업무 배정 대기':'확인된 역할 업무 없음')+' · 독립 실행 아님':m&&!m.scenePlaceholder?'상태: '+(m.status||'미확인'):'상태 미확인';var evidence=actorEvidence(a,tasks,briefMessages,root.HQTeamRoles,root.HQCollab,known,Date.now()),ev=detail.querySelector('.v55-actor-evidence');if(ev){ev.textContent=evidence.label+(evidence.text?' · '+evidence.text:'');}var host=detail.querySelector('ul');host.replaceChildren();list.filter(function(t){return t.status==='doing'||t.status==='todo';}).slice(0,8).forEach(function(t){var li=d.createElement('li');li.textContent=(t.status==='doing'?'진행 · ':'할 일 · ')+(root.HQTeamRoles?root.HQTeamRoles.stripRoleTag(t.title):String(t.title||''));host.append(li);});if(!host.children.length){var li=d.createElement('li');li.textContent=known?'확인된 진행·대기 업무 없음':'연결 후 확인 가능';host.append(li);}}
function openDetail(id){selectedActor=id;if(!detail){detail=d.createElement('dialog');detail.className='v54-actor-detail';detail.setAttribute('aria-labelledby','v54DetailTitle');var title=d.createElement('h2');title.id='v54DetailTitle';var status=d.createElement('p');status.className='v54-detail-status';var evidence=d.createElement('p');evidence.className='v55-actor-evidence';var list=d.createElement('ul');var actions=d.createElement('div');var cmd=d.createElement('button');cmd.type='button';cmd.dataset.actorCommand='true';cmd.textContent='업무 지시';cmd.addEventListener('click',function(){var a=config.actors.find(function(a){return a.id===selectedActor;});requestActorCommand(a);});actions.append(cmd);['업무 보드','닫기'].forEach(function(label,i){var b=d.createElement('button');b.type='button';b.textContent=label;b.addEventListener('click',function(){detail.close();if(i===0&&root.HQWorkspace)root.HQWorkspace.open('work','personal');});actions.append(b);});detail.append(title,status,evidence,list,actions);shell.append(detail);detail.addEventListener('close',function(){selectedActor=null;});}refreshDetail();if(!detail.open)detail.showModal();}
function renderActors(){if(!ready)return;renderHandoff();var meeting=meetingProjection(briefMessages,root.HQWorkflow44,known);refreshMeetingLabel(meeting);actors.forEach(function(node,id){var m=members.find(function(x){return x.id===id;}),a=node._depth,status=node.querySelector('.v5-status'),act=meetingActivity(a,m,tasks,root.HQTeamRoles,known,meeting);node._desiredTarget=act.target;node.dataset.liveStatus=act.status;node._name.dataset.liveStatus=act.status;var evidence=actorEvidence(a,tasks,briefMessages,root.HQTeamRoles,root.HQCollab,known,Date.now());node._name.dataset.evidence=evidence.kind;node._name.title=evidence.label+(evidence.text?' · '+evidence.text:'');if(a.parent){var assigned=known?roleState(actorTasks(a,tasks,root.HQTeamRoles)):'unknown';node.dataset.roleAssignment=assigned;node._name.dataset.roleAssignment=assigned;}if(!act.target)node._destination=null;if(active&&act.target&&!moving.has(id)&&node._destination!==act.target){if(moveActor(id,act.target,true))node._destination=act.target;}status.textContent=a.parent?'가상 역할 · 업무보드 배정 기준':!known?'상태 미확인':act.status==='busy'?'업무 진행 표시 · 실제 실행 별도 확인':'상태: '+act.status;});}
function loadBackground(c,key){
 if(images.has(key))return Promise.resolve(images.get(key));
 if(pendingImages.has(key))return pendingImages.get(key);
 var sources=c.backgrounds||{day:c.image};
 var p=new Promise(function(resolve,reject){var img=d.createElement('img');img.className='v5-art';img.alt='단층 비서실 오피스 전체 평면도';img.dataset.time=key;img.decoding='async';img.onload=function(){if(img.naturalWidth!==c.width||img.naturalHeight!==c.height){reject(Error('background dimensions'));return;}images.set(key,img);resolve(img);};img.onerror=function(){reject(Error('background load'));};img.src=sources[key];});
 pendingImages.set(key,p);p.then(function(){pendingImages.delete(key);},function(){pendingImages.delete(key);});return p;
}
function depth(a,y){return String(10+Math.round(y*1000)+(finite(a.zBias)?Math.max(-50,Math.min(50,a.zBias)):0));}
function addLayer(c){
 if(loading||ready||!active)return;loading=true;
 var key=c.backgrounds?mood(seoulHour(new Date())):'day';
 loadBackground(c,key).then(function(img){
  loading=false;if(!active)return;
  stage.replaceChildren(img);navigation=root.HQSingleNav&&root.HQSingleNav.build(c);stage.dataset.photoMoods=c.backgrounds?'true':'false';shell.dataset.mood=key;
  if(!c.backgrounds){var light=d.createElement('div');light.className='v5-light';light.setAttribute('aria-hidden','true');stage.append(light);}
  c.labels.forEach(function(l){var z=(c.zones||[]).find(function(z){return z.name===l.text;}),view=z&&zoneView(z.action),el=d.createElement(view?'button':'span');el.className='v5-team';el.textContent=l.text;if(z&&z.id==='zone_main_conf')el.dataset.mainMeeting='true';el.style.left=l.x*100+'%';el.style.top=l.y*100+'%';if(view){el.type='button';el.classList.add('v54-zone-link');el.setAttribute('aria-label',l.text+' · '+(z.action==='rest'?'비서 상태 확인':'관련 업무 열기'));el.addEventListener('click',function(){if(root.HQWorkspace)root.HQWorkspace.open(view,'personal');});}stage.append(el);});
  c.actors.forEach(function(a){if(actors.has(a.id))return;var el=d.createElement('div');el.className='v5-actor';el.dataset.actor=a.id;el.setAttribute('role','button');el.tabIndex=0;el.setAttribute('aria-label',a.name+' 업무 지시');function selectActor(){if(!requestActorCommand(a))openDetail(a.id);}el.addEventListener('click',selectActor);el.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();selectActor();}});if(a.parent)el.dataset.roleParent=a.parent;el.style.left=a.x*100+'%';el.style.top=a.y*100+'%';el.style.setProperty('--actor-height',a.h*(a.id==='claude'?.82:1)*100+'cqh');el.style.zIndex=depth(a,a.y);el._depth=a;var img=d.createElement('img');img.alt='';img.draggable=false;img.onload=function(){delete el.dataset.spriteError;layoutTags();};img.onerror=function(){var failed=img.getAttribute('src');failedSprites.add(failed);if(failed!==a.image){img.src=a.image;}else el.dataset.spriteError='true';};img.src=a.image;var tag=d.createElement('button');tag.type='button';tag.className='v5-name';tag.textContent=a.name;tag.setAttribute('aria-label',a.name+' 업무 상세');tag.addEventListener('click',function(){openDetail(a.id);});var st=d.createElement('span');st.className='v5-status';el.append(img,st);stage.append(el);tag.dataset.actor=a.id;tag.style.left=a.x*100+'%';tag.style.top=a.y*100+'%';stage.append(tag);el._name=tag;actors.set(a.id,el);positions.set(a.id,{x:a.x,y:a.y});});
  ready=true;renderActors();updateMood();layoutTags();
  if(root.ResizeObserver){var ro=new root.ResizeObserver(layoutTags);ro.observe(stage);}
 }).catch(function(){loading=false;showPending('마스터 이미지 로드 또는 해상도 검증 실패');});
}
/* Foot-point clearance, not a full sprite bounding-box collision claim. */
function safeRoute(c,nav,start,end,occupied){
 var w=c.width,h=c.height,clearance=18;
 function dist(a,b){return Math.hypot((a.x-b.x)*w,(a.y-b.y)*h);}
 function clear(a,b){if(!nav.clear(a,b))return false;return occupied.every(function(o){var ax=(a.x-o.x)*w,ay=(a.y-o.y)*h,dx=(b.x-a.x)*w,dy=(b.y-a.y)*h,len=dx*dx+dy*dy,dot=ax*dx+ay*dy;if(Math.hypot(ax,ay)<clearance)return dot>=0&&dist(b,o)>dist(a,o);var t=len?Math.max(0,Math.min(1,-dot/len)):0;return Math.hypot(ax+t*dx,ay+t*dy)>=clearance;});}
 if(dist(start,end)<1)return [start];
 var nodes=new Map(c.waypoints.map(function(p){return [p.id,p];}));nodes.set('@start',start);nodes.set('@end',end);
 var adj=new Map(Array.from(nodes.keys()).map(function(k){return [k,[]];}));
 function link(a,b){if(clear(nodes.get(a),nodes.get(b)))adj.get(a).push(b);}
 c.edges.forEach(function(e){link(e[0],e[1]);link(e[1],e[0]);});
 c.waypoints.forEach(function(p){link('@start',p.id);link(p.id,'@end');});
 if(dist(start,end)<=90)link('@start','@end');
 var costs=new Map([['@start',0]]),prev=new Map(),pending=new Set(nodes.keys());
 while(pending.size){var cur=null,best=Infinity;pending.forEach(function(k){if((costs.get(k)??Infinity)<best){cur=k;best=costs.get(k);}});if(cur===null)break;pending.delete(cur);if(cur==='@end'){var result=[end];while(prev.has(cur)){cur=prev.get(cur);result.unshift(nodes.get(cur));}return result;}adj.get(cur).forEach(function(next){if(!pending.has(next))return;var cost=best+dist(nodes.get(cur),nodes.get(next));if(cost<(costs.get(next)??Infinity)){costs.set(next,cost);prev.set(next,cur);}});}
 return null;
}
function roleWorkPoint(c,nav,a){var others=c.actors.filter(function(p){return p.id!==a.id;});var offsets=[[.035,0],[-.035,0],[0,.045],[0,-.045],[.03,.035],[-.03,.035],[.03,-.035],[-.03,-.035]];for(var v of offsets){var p={x:a.x+v[0],y:a.y+v[1]};if(p.x>=.05&&p.x<=.95&&p.y>=.10&&p.y<=.95&&nav.clear(a,p)&&others.every(function(o){return Math.hypot((p.x-o.x)*c.width,(p.y-o.y)*c.height)>=32;}))return p;}return null;}
function moveActor(id,target,useSlot){
 if(!active||!ready||!navigation||moving.size>0||!actors.has(id))return false;
 var start=positions.get(id),node=actors.get(id),end=target==='home'?node._depth:target==='role-work'?roleWorkPoint(config,navigation,node._depth):useSlot&&arrivalSlot(id,target)||config.waypoints.find(function(w){return w.id===target;});if(!end)return false;var occupied=Array.from(positions.entries()).filter(function(p){return p[0]!==id;}).map(function(p){return p[1];});var path=safeRoute(config,navigation,start,end,occupied);if(!path){node.dataset.travelBlocked='true';return false;}delete node.dataset.travelBlocked;if(path.length===1)return true;
 var i=1,from=start,started=null;moving.set(id,true);node.dataset.moving='true';
 function frame(now){if(!active||(useSlot&&(!known||node._desiredTarget!==target))){moving.delete(id);delete node.dataset.moving;node._walkKey=null;node._destination=null;if(active&&known)root.requestAnimationFrame(renderActors);return;}var to=path[i];if(!to){moving.delete(id);delete node.dataset.moving;node._walkKey=null;updatePoses();renderActors();return;}if(started===null){started=now;node._walkKey=walkKey(from,to);}var len=Math.hypot((to.x-from.x)*config.width,(to.y-from.y)*config.height),duration=root.matchMedia('(prefers-reduced-motion: reduce)').matches?1:Math.max(180,len/110*1000),t=Math.min(1,(now-started)/duration),p={x:from.x+(to.x-from.x)*t,y:from.y+(to.y-from.y)*t};positions.set(id,p);node.style.left=p.x*100+'%';node.style.top=p.y*100+'%';node.style.zIndex=depth(node._depth||{},p.y);if(node._name){node._name.style.left=node.style.left;node._name.style.top=node.style.top;layoutTags();}if(t===1){from=to;started=null;i++;}root.requestAnimationFrame(frame);}
 root.requestAnimationFrame(frame);return true;
}
/* V5.4 camera: use scrollable, scaled 4:3 stage rather than stretching the art. */
function setupCamera(){
 var viewport=d.getElementById('v5MapViewport');if(!viewport)return;
 var controls=d.createElement('div');controls.className='v54-camera';controls.setAttribute('role','group');controls.setAttribute('aria-label','오피스 화면 조절');
 var scale=1,mode='fit',drag=null,pointers=new Map(),pinch=null;
 function size(next,anchor){
  var w=viewport.clientWidth,h=viewport.clientHeight;if(!w||!h)return;
  var old=stage.getBoundingClientRect(),vr=viewport.getBoundingClientRect(),cx=anchor?anchor.x:vr.left+w/2,cy=anchor?anchor.y:vr.top+h/2;
  var nx=old.width?Math.max(0,Math.min(1,(cx-old.left)/old.width)):.5,ny=old.height?Math.max(0,Math.min(1,(cy-old.top)/old.height)):.5;
  scale=Math.max(1,Math.min(3,next));var base=mode==='fill'?Math.max(w,h*4/3):Math.min(w,h*4/3),sw=base*scale,sh=sw*3/4;
  stage.style.width=sw+'px';stage.style.height=sh+'px';stage.style.marginLeft=Math.max(0,(w-sw)/2)+'px';stage.style.marginTop=Math.max(0,(h-sh)/2)+'px';
  viewport.scrollLeft=nx*sw+Math.max(0,(w-sw)/2)-(cx-vr.left);viewport.scrollTop=ny*sh+Math.max(0,(h-sh)/2)-(cy-vr.top);layoutTags();
  controls.querySelector('[data-camera=fit]').setAttribute('aria-pressed',String(mode==='fit'));controls.querySelector('[data-camera=fill]').setAttribute('aria-pressed',String(mode==='fill'));
  controls.querySelector('[data-camera=level]').textContent=Math.round(scale*100)+'%';
 }
 function add(key,label,fn){var b=d.createElement('button');b.type='button';b.dataset.camera=key;b.textContent=label;b.addEventListener('click',fn);controls.append(b);return b;}
 add('fit','전체',function(){mode='fit';size(1);});add('fill','채우기',function(){mode='fill';size(1);});add('out','−',function(){size(scale/1.2);});
 var level=d.createElement('output');level.dataset.camera='level';level.textContent='100%';controls.append(level);add('in','+',function(){size(scale*1.2);});add('reset','초기화',function(){mode=viewport.clientWidth<viewport.clientHeight?'fill':'fit';size(1);});
 shell.append(controls);viewport.addEventListener('wheel',function(e){if(!active)return;e.preventDefault();size(scale*Math.exp(-e.deltaY*.0015),{x:e.clientX,y:e.clientY});},{passive:false});
 viewport.addEventListener('pointerdown',function(e){if(!active||e.button!==0||e.target.closest('button,[role=button]'))return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});viewport.setPointerCapture(e.pointerId);if(pointers.size===1)drag={x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};else if(pointers.size===2){var p=Array.from(pointers.values());pinch={distance:Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y),scale:scale};drag=null;}});
 viewport.addEventListener('pointermove',function(e){if(!pointers.has(e.pointerId))return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pinch&&pointers.size===2){var p=Array.from(pointers.values());if(pinch.distance>0)size(pinch.scale*Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y)/pinch.distance,{x:(p[0].x+p[1].x)/2,y:(p[0].y+p[1].y)/2});}else if(drag&&pointers.size===1){viewport.scrollLeft=drag.left+drag.x-e.clientX;viewport.scrollTop=drag.top+drag.y-e.clientY;}});
 function end(e){pointers.delete(e.pointerId);pinch=null;drag=null;}viewport.addEventListener('pointerup',end);viewport.addEventListener('pointercancel',end);viewport.addEventListener('lostpointercapture',end);
 var initialized=false;function resize(){if(!active||!viewport.clientWidth)return;if(!initialized){mode=viewport.clientWidth<viewport.clientHeight?'fill':'fit';initialized=true;}size(scale);}
 if(root.ResizeObserver)new root.ResizeObserver(resize).observe(viewport);root.addEventListener('resize',resize);mapView={resize:resize};
}
/* Explicit visual movement preview: not a claim of real work or presence. */
/* Compact navigation: the office is the home view, not the only way to access work. */
var dock, dockMore;
var dockPrimary=[['personalChat','내 비서'],['work','내 업무'],['daily','일상 보고'],['reports','내 자료']];
var dockSecondary=[['approval','결재함'],['meeting','회의실'],['memo','메모']];
var dockSystem=[['system','시스템 작업실 열기'],['chat','개발 협의 채팅'],['work','시스템 업무 보드'],['reports','개발 자료실'],['org','조직·역할'],['crew','비서 현황'],['quota','AI 한도']];
function personalRecords(list,taskList,messageList,workspace){if(!workspace||typeof workspace.classifier!=='function')return [];var classify=workspace.classifier(taskList,messageList);return list.filter(function(r){return classify(r)==='personal';});}
function personalTasks(){return personalRecords(tasks,tasks,briefMessages,root.HQWorkspace);}
function personalMessages(){return personalRecords(briefMessages,tasks,briefMessages,root.HQWorkspace);}
function dockCounts(list,verified){if(!verified)return null;return (Array.isArray(list)?list:[]).reduce(function(c,t){if(t&&t.status==='todo')c.todo++;else if(t&&t.status==='doing')c.doing++;return c;},{todo:0,doing:0});}
function refreshDock(){if(!dock)return;var c=dockCounts(personalTasks(),known);dock.querySelector('.v54-dock-status').textContent=c?'진행 '+c.doing+' · 할 일 '+c.todo:'서버 상태 미확인';}
function setupDock(){
 dock=d.createElement('nav');dock.className='v54-work-dock';dock.setAttribute('aria-label','비서실 주요 업무');
 var brand=d.createElement('div');brand.className='v54-dock-brand';var name=d.createElement('strong');name.textContent='JH-HQ';var status=d.createElement('small');status.className='v54-dock-status';brand.append(name,status);
 var links=d.createElement('div');links.className='v54-dock-links';
 function link(item,scope){var b=d.createElement('button');b.type='button';b.textContent=item[1];b.dataset.dockView=item[0];b.addEventListener('click',function(){if(dockMore)dockMore.open=false;if(root.HQWorkspace)root.HQWorkspace.open(item[0],scope||'personal');});return b;}
 dockPrimary.forEach(function(item){links.append(link(item));});
 dockMore=d.createElement('details');dockMore.className='v54-dock-more';var summary=d.createElement('summary');summary.textContent='메뉴';var panel=d.createElement('div');panel.className='v54-dock-panel';dockPrimary.forEach(function(item){var b=link(item);b.classList.add('v54-mobile-shortcut');panel.append(b);});dockSecondary.forEach(function(item){panel.append(link(item));});var systemGroup=d.createElement('details');systemGroup.className='v55-system-group';var systemHeading=d.createElement('summary');systemHeading.textContent='시스템 개발 및 보완';systemGroup.append(systemHeading);dockSystem.forEach(function(item){systemGroup.append(link(item,'system'));});panel.append(systemGroup);dockMore.append(summary,panel);
 dock.append(brand,links,dockMore);shell.append(dock);refreshDock();
 d.addEventListener('pointerdown',function(e){if(dockMore.open&&!dockMore.contains(e.target))dockMore.open=false;});
 d.addEventListener('keydown',function(e){if(e.key==='Escape'&&dockMore.open){dockMore.open=false;summary.focus();}});
}
/* Read-only briefing from the existing synchronized snapshot. */
var briefPanel,briefToggle,briefMessages=[],briefSignature='';
function briefData(list,messages,verified){if(!verified)return null;var open=(Array.isArray(list)?list:[]).filter(function(t){return t&&(t.status==='doing'||t.status==='todo');}).sort(function(a,b){return (a.status==='doing'?0:1)-(b.status==='doing'?0:1)||String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||''));});var recent=(Array.isArray(messages)?messages:[]).filter(function(m){return m&&m.id&&typeof m.text==='string'&&m.text.trim()&&m.at;}).sort(function(a,b){return String(b.at).localeCompare(String(a.at));});return {counts:dockCounts(list,true),tasks:open.slice(0,5),messages:recent.slice(0,4)};}
function briefTime(at){var x=new Date(at);return Number.isFinite(x.getTime())?new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(x):'';}
function refreshBrief(){if(!briefPanel)return;var data=briefData(personalTasks(),personalMessages(),known),sig=JSON.stringify([data,members.map(function(m){return [m.id,m.name];})]);if(sig===briefSignature)return;briefSignature=sig;var counts=briefPanel.querySelector('.v54-brief-counts'),taskHost=briefPanel.querySelector('.v54-brief-tasks'),msgHost=briefPanel.querySelector('.v54-brief-messages');counts.textContent=data?'진행 '+data.counts.doing+'건 · 할 일 '+data.counts.todo+'건':'서버 상태 미확인';function name(id){var m=members.find(function(m){return m.id===id;});return m?m.name:id||'미배정';}function line(host,title,sub){var item=d.createElement('li'),b=d.createElement('strong'),small=d.createElement('small');b.textContent=title;small.textContent=sub;item.append(b,small);host.append(item);}taskHost.replaceChildren();msgHost.replaceChildren();if(!data){line(taskHost,'연결 후 확인 가능','');line(msgHost,'연결 후 확인 가능','');return;}data.tasks.forEach(function(t){line(taskHost,String(t.title||'업무'),(t.status==='doing'?'진행 중':'할 일')+' · '+name(t.assigneeId));});data.messages.forEach(function(m){line(msgHost,String(m.text).slice(0,180),name(m.authorId)+' · '+briefTime(m.at));});if(!data.tasks.length)line(taskHost,'진행·대기 업무 없음','');if(!data.messages.length)line(msgHost,'확인된 메시지 없음','');}
function setBrief(on,restoreFocus){if(!briefPanel||!briefToggle)return;briefPanel.hidden=!on;briefToggle.setAttribute('aria-expanded',String(on));shell.classList.toggle('v54-brief-open',on);if(!on&&restoreFocus)briefToggle.focus({preventScroll:true});if(mapView)mapView.resize();}
function setupBrief(){briefPanel=d.createElement('aside');briefPanel.id='v54HomeBrief';briefPanel.className='v54-home-brief';briefPanel.setAttribute('aria-label','홈 업무 요약');var title=d.createElement('h2');title.textContent='내 업무 브리핑';var header=d.createElement('header');header.className='v54-brief-heading';var close=d.createElement('button');close.type='button';close.textContent='닫기';close.setAttribute('aria-label','업무 브리핑 닫기');close.addEventListener('click',function(){setBrief(false,true);});header.append(title,close);var counts=d.createElement('p');counts.className='v54-brief-counts';var quick=d.createElement('div');quick.className='v54-brief-quick';function jump(label,view){var b=d.createElement('button');b.type='button';b.textContent=label;b.addEventListener('click',function(){if(root.HQWorkspace)root.HQWorkspace.open(view,'all');});return b;}quick.append(jump('빠른 업무 지시','personalChat'),jump('업무 등록·관리','work'));function section(label,cls,link,view){var sec=d.createElement('section'),head=d.createElement('header'),h=d.createElement('h3'),list=d.createElement('ul');h.textContent=label;head.append(h,jump(link,view));list.className=cls;sec.append(head,list);return sec;}briefPanel.append(header,counts,quick,section('진행·대기 업무','v54-brief-tasks','전체 보기','work'),section('최근 내 업무 대화','v54-brief-messages','대화 열기','personalChat'));shell.append(briefPanel);briefToggle=d.createElement('button');briefToggle.type='button';briefToggle.textContent='브리핑';briefToggle.className='v54-brief-toggle';briefToggle.setAttribute('aria-controls',briefPanel.id);briefToggle.addEventListener('click',function(){setBrief(briefPanel.hidden);});dock.insertBefore(briefToggle,dockMore);setBrief(root.matchMedia('(min-width:1100px)').matches);briefPanel.addEventListener('keydown',function(e){if(e.key==='Escape'&&!(root.HQWorkspace&&root.HQWorkspace.isOpen())){e.stopPropagation();setBrief(false,true);}});refreshBrief();}
function setupMotionPreview(){
 var controls=shell.querySelector('.v54-camera');if(!controls)return;
 var button=d.createElement('button');button.type='button';button.textContent='이동 시연';button.setAttribute('aria-label','캐릭터 이동 시연: 실제 업무 상태와 무관');
 button.addEventListener('click',function(){
  if(!ready||!navigation)return;
  var candidates=config.actors.filter(function(a){return !moving.has(a.id);});if(!candidates.length)return;
  var a=candidates.find(function(a){return a.id==='gpt';})||candidates[0],home={x:a.x,y:a.y};
  var p=positions.get(a.id),target=p&&Math.hypot(p.x-home.x,p.y-home.y)<.001?'wp_conf_seat':'home';
  moveActor(a.id,target);
 });controls.append(button);
}
function init(){
 shell=d.getElementById('hqSingleOffice');stage=d.getElementById('v5Stage');launcher=d.getElementById('v5Chat');app=d.getElementById('app');
 if(!shell||!stage||!launcher||!app)return;setupDock();setupBrief();setupCamera();setupMotionPreview();
 var back=d.getElementById('v5PendingBack');if(back)back.addEventListener('click',function(){root.location.reload();});
 launcher.addEventListener('click',function(){root.HQWorkspace.open('personalChat','personal');});


 var oldJump=d.getElementById('chatJump');if(oldJump)oldJump.addEventListener('click',function(){if(active)root.HQWorkspace.open('personalChat','all');});
 choose();
 updateMood();root.setInterval(updateMood,60000);if(root.HQPlushOffice)root.HQPlushOffice.load().then(updatePoses).catch(function(){});root.setInterval(updatePoses,140);d.addEventListener('visibilitychange',function(){if(!d.hidden)updateMood();});
 root.fetch('assets/office/backgrounds/single/layout.json?v=5.4',{cache:'no-cache'}).then(function(r){if(!r.ok)throw Error('layout unavailable');return r.json();}).then(function(c){if(valid(c)){config=c;if(c.approved===true){addLayer(config);}else showPending('오피스 레이아웃 승인 대기');}else showPending('단층 레이아웃 검증 대기');}).catch(function(){showPending('단층 레이아웃을 불러오지 못했습니다.');});
}
if(d){if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',init);else init();}
return Object.freeze({linkedHandoff:linkedHandoff,meetingProjection:meetingProjection,meetingActivity:meetingActivity,actorEvidence:actorEvidence,commandTarget:commandTarget,actorActivity:actorActivity,personalRecords:personalRecords,briefData:briefData,stableFrame:stableFrame,dockCounts:dockCounts,dockViews:function(){return Array.from(new Set(dockPrimary.concat(dockSecondary,dockSystem).map(function(x){return x[0];})));},safeRoute:safeRoute,roleWorkPoint:roleWorkPoint,actorTasks:actorTasks,roleState:roleState,poseKey:poseKey,walkKey:walkKey,zoneView:zoneView,arrivalSlot:arrivalSlot,destination:destination,mood:mood,seoulHour:seoulHour,valid:valid,sync:sync,moveActor:moveActor,isActive:function(){return active;}});
});
