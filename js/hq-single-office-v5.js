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
 loadBackground(config,key).then(function(img){if(!active||mood(seoulHour(new Date()))!==next)return;if(!img.isConnected)stage.prepend(img);stage.querySelectorAll('.v5-art').forEach(function(a){a.hidden=a!==img;});shell.dataset.mood=next;syncForeground(config,img);}).catch(function(){/* Retain the last verified image on a failed mood transition. */});
}
function layoutTags(){
 if(!active||!ready||tagLayoutQueued)return;tagLayoutQueued=true;root.requestAnimationFrame(function(){tagLayoutQueued=false;if(!active||!ready)return;
 var r=stage.getBoundingClientRect(),placed=[],tags=Array.from(stage.querySelectorAll('.v5-team,.v5-name')),bodies=Array.from(stage.querySelectorAll('.v5-actor img')).map(function(img){return {id:img.parentNode.dataset.actor,rect:img.getBoundingClientRect()};});
 function overlaps(a,b){return a.left<b.right+2&&a.right>b.left-2&&a.top<b.bottom+2&&a.bottom>b.top-2;}
 tags.forEach(function(el){el.style.translate='none';});
 tags.forEach(function(el){var b=el.getBoundingClientRect(),dx=Math.max(r.left+3-b.left,Math.min(0,r.right-3-b.right)),dy=Math.max(r.top+3-b.top,Math.min(0,r.bottom-3-b.bottom)),step=b.height+3;
  var best={left:b.left+dx,right:b.right+dx,top:b.top+dy,bottom:b.bottom+dy},found=false;
  var offsets=[0,1,-1,2,-2,3,-3,4,-4],baseDx=dx,baseDy=dy;
  // Prefer original vertical placements, then search horizontal escape routes.
  for(var xi=0;xi<offsets.length&&!found;xi++){for(var yi=0;yi<offsets.length;yi++){
   var tx=baseDx+offsets[xi]*Math.max(12,b.width/2+3),ty=baseDy+offsets[yi]*step;
   var candidate={left:b.left+tx,right:b.right+tx,top:b.top+ty,bottom:b.bottom+ty};
   if(candidate.left<r.left+2||candidate.right>r.right-2||candidate.top<r.top+2||candidate.bottom>r.bottom-2)continue;
   if(placed.some(function(p){return overlaps(candidate,p);})||bodies.some(function(p){return p.id!==el.dataset.actor&&overlaps(candidate,p.rect);}))continue;
   dx=tx;dy=ty;best=candidate;found=true;break;
  }}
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
function updatePoses(){if(!active||!ready)return;var now=Date.now();actors.forEach(function(node){var a=node._depth,img=node.querySelector('img'),key=poseKey(node.dataset.liveStatus,node._walkKey);if(!node._walkKey&&node.dataset.roleAssignment==='doing')key='work/type';if(!node._walkKey&&node.dataset.life==='order')key='idle/front';else if(!node._walkKey&&node.dataset.life==='cafe')key='rest/drink';else if(!node._walkKey&&node.dataset.life==='lounge')key='rest/sofa';if(!node._walkKey&&node.dataset.huddle&&node._destination===node._desiredTarget&&!moving.has(node.dataset.actor))key=a.parent?'work/sit':'work/present';var seat=seatPresentation(config,a.id,node._destination,positions.get(a.id),node.dataset.liveStatus,moving.has(a.id));if(seat&&(!config.occlusion.alpha||stage.dataset.foreground==='alpha')){key=seat.pose;node.style.setProperty('--actor-height',seat.h*100+'cqh');node.dataset.seatFacing=seat.facing;node.dataset.seated='true';}else if(node.dataset.seated){node.style.setProperty('--actor-height',a.h*(a.id==='claude'?.82:1)*100+'cqh');delete node.dataset.seated;delete node.dataset.seatFacing;}if(!node._walkKey&&node._eventPoseUntil>now&&!['meeting','offline','waiting'].includes(node.dataset.liveStatus))key=node._eventPose;updateLifeBadge(node,now);var url=poseUrl(a,key,now);if(img.getAttribute('src')!==url){img.src=url;}node.dataset.pose=key;});}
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
 clearHandoff();recordReaction(event.from,'📄','인계 요청에 연결 회신 기록 · 실제 파일 수령 아님','work/read');recordReaction(event.to,'📨','연결 회신 기록 · 실제 파일 전달 아님','work/handoff');handoffSeen.add(event.id);if(handoffSeen.size>100)handoffSeen.delete(handoffSeen.values().next().value);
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
 var accounts=['jihun','gpt','pickle1','pickle2','claude','notion','gemini'],spec={'artifact.created':['자료 등록','wp_mid_west'],'report.created':['보고 등록','wp_ceo_door'],'report.approved':['결재 승인','wp_ceo_door'],'report.reject':['결재 반려','wp_ceo_door'],'report.supplement':['보완 요청','wp_ceo_door']};
 return (Array.isArray(events)?events:[]).filter(function(e){
 if(!e||!Object.prototype.hasOwnProperty.call(spec,e.type)||!accounts.includes(e.actor)||!/^evt_\d+_\d+$/.test(String(e.event_id||''))||!Number.isSafeInteger(e.seq)||e.seq<1)return false;
 if(!(e.type==='artifact.created'?/^art_\d+$/:/^rpt_\d+$/).test(String(e.aggregate_id||'')))return false;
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
 clearAuditMotion();recordReaction(e.actor,e.type==='report.approved'?'✅':e.type==='report.reject'?'↩️':e.type==='report.supplement'?'📝':'📄',e.label+' 기록',e.type==='artifact.created'?'work/handoff':'work/review');auditMotionSeen.add(e.id);if(auditMotionSeen.size>100)auditMotionSeen.delete(auditMotionSeen.values().next().value);
 var el=d.createElement('span');el.className='v557-audit-motion';el.textContent=e.label;el.setAttribute('aria-hidden','true');
 Object.assign(el.style,{position:'absolute',left:p.x*100+'%',top:Math.max(.03,p.y-.10)*100+'%',zIndex:'1498',pointerEvents:'none',transform:'translate(-50%,-50%)',padding:'3px 7px',borderRadius:'7px',background:'#fff8e7',color:'#805828',font:'700 clamp(9px,1.4cqh,14px) system-ui',whiteSpace:'nowrap',boxShadow:'0 2px 8px #0003'});
 stage.append(el);auditMotionGlyph=el;
 if(typeof el.animate!=='function'){clearAuditMotion();return;}
 var reduce=root.matchMedia('(prefers-reduced-motion: reduce)').matches;
 var anim=el.animate(reduce?[{opacity:1},{opacity:1},{opacity:0}]:[{left:p.x*100+'%',top:Math.max(.03,p.y-.10)*100+'%',opacity:0},{opacity:1,offset:.15},{left:target.x*100+'%',top:Math.max(.03,target.y-.04)*100+'%',opacity:1,offset:.8},{left:target.x*100+'%',top:Math.max(.03,target.y-.04)*100+'%',opacity:0}],{duration:reduce?900:2200,easing:'ease-in-out'});
 auditMotionAnimation=anim;anim.onfinish=function(){if(auditMotionGlyph===el){auditMotionGlyph=null;auditMotionAnimation=null;}el.remove();};
}
/* V5.5.8: single-floor life, reusing 3F roaming decisions; never writes server state. */
var lifeVisits=new Map(),lifeNext=0,lifeEnabled=true,assignmentSeen=new Set(),lifeButton=null;
var lifeSeats=[{id:'wp_cafe_plaza',kind:'rest',label:'사내 카페'},{id:'wp_lounge_entry',kind:'rest',label:'휴게 라운지'}];
function teamWork(a,list,all,roles,verified){
 if(!verified||!a||!roles)return [];
 var parent=a.parent||a.id;
 return (all||[]).filter(function(x){return x.parent===parent&&actorTasks(x,list,roles).some(function(t){return t.status==='doing';});}).map(function(x){return x.id;});
}
function mayLifeVisit(a,m,list,roles,game,verified,act,evidence){
 if(!verified||!a||!m||m.scenePlaceholder||!game||a.id==='jihun'||!act||!['online','idle','away','unknown'].includes(act.status))return false;
 if(actorTasks(a,list,roles).some(function(t){return t.status==='doing'||t.status==='todo';}))return false;
 return game.mayVisit(m,null,evidence&&['sent','reply'].includes(evidence.kind));
}
function assignmentSignal(a,list,messages,roles,collab,verified,now){
 if(!verified)return null;
 var own=actorTasks(a,list,roles).map(function(t){return reactionForTask(t,now);}).filter(Boolean).sort(function(x,y){return y.at-x.at;});
 if(own.length)return own[0];
 var e=actorEvidence(a,[],messages,roles,collab,true,now);
 if(e.kind==='sent'&&now-e.at<=900000)return {id:'message:'+e.at+':'+e.text,emoji:'💡',label:'새 업무 지시 기록 · 캐릭터 반응 연출'};
 if(e.kind==='reply'&&now-e.at<=900000)return {id:'reply:'+e.at+':'+e.text,emoji:'💬',label:'연결 회신 기록'};
 return null;
}
function lifeBadge(node,emoji,label,kind){
 var el=node.querySelector('.v558-bubble');if(!el){el=d.createElement('span');el.className='v558-bubble';el.setAttribute('role','img');node.append(el);}
 el.textContent=emoji;el.title=label;el.setAttribute('aria-label',label);el.dataset.kind=kind;
}
function showAssignment(node,signal){
 if(!signal)return;var key=node.dataset.actor+':'+signal.id;if(assignmentSeen.has(key))return;
 assignmentSeen.add(key);if(assignmentSeen.size>500)assignmentSeen.delete(assignmentSeen.values().next().value);
 lifeBadge(node,signal.emoji,signal.label,'assignment');node._bubbleUntil=Date.now()+4200;
}
function updateLifeBadge(node,now){
 var badge=node.querySelector('.v558-bubble');if(node._bubbleUntil>now)return;
 var state=node.dataset.life,team=node.dataset.teamWork;
 if(state==='out'){lifeBadge(node,'🚶','휴게공간 이동 연출','life');}
 else if(state==='order'){lifeBadge(node,'🧾','카페 주문 연출 · 실제 주문 아님','life');}
 else if(state==='cafe'){lifeBadge(node,'☕','카페 이용 연출 · 실제 휴식 여부와 별도','life');}
 else if(state==='lounge'){lifeBadge(node,'🛋️','라운지 이용 연출 · 실제 휴식 여부와 별도','life');}
 else if(state==='return'){lifeBadge(node,'↩','자리 복귀 연출','life');}
 else if(node.dataset.huddle&&node._destination===node._desiredTarget&&!moving.has(node.dataset.actor)){lifeBadge(node,Math.floor(now/2200)%3===1?'💬':'📋','팀 브리핑 연출 · 실제 회의 참석 기록 아님','team');}
 else if(team==='true'){var talking=activeTeamConversation(node)&&Math.floor(now/2200)%3===1;lifeBadge(node,talking?'💬':'🤝',talking?'팀 대화 연출 · 실제 대화 기록 아님':'같은 계정의 역할 업무 진행 기록 · 독립 동시 실행 아님','team');}
 else if(badge)badge.remove();
}
function lifeTick(){
 if(!active||!ready||!known||d.hidden)return;
 var now=Date.now(),roam=root.HQAutoRoam,game=root.HQOfficeGame;if(!roam||!game)return;
 var changed=false;
 lifeVisits.forEach(function(v,id){
 var n=actors.get(id);
 if(!n||!lifeEnabled||!n._lifeEligible||now-v.started>90000||v.phase==='out'&&!moving.has(id)&&n.dataset.travelBlocked==='true'){
 lifeVisits.delete(id);if(n){delete n.dataset.life;n._destination=null;}changed=true;return;}
 if(v.phase==='out'&&!moving.has(id)&&n._destination===v.target){v.phase=v.target==='wp_cafe_plaza'?'order':'stay';v.until=now+(v.phase==='order'?2500:roam.dwell(Math.random));changed=true;}
 else if(v.phase==='order'&&now>=v.until){v.phase='stay';v.until=now+roam.dwell(Math.random);changed=true;}
 else if(v.phase==='stay'&&now>=v.until){v.phase='return';n._destination=null;changed=true;}
 else if(v.phase==='return'&&!moving.has(id)&&n._destination===n._baseTarget){lifeVisits.delete(id);delete n.dataset.life;changed=true;}
 });
 if(changed)renderActors();
 if(!lifeEnabled||moving.size>=2||lifeVisits.size>=2||now<lifeNext)return;
 lifeNext=now+roam.nextDelay(Math.random);
 var candidates=[],occupied={},reserved={};
 lifeVisits.forEach(function(v){reserved[v.target]=v.id;});
 actors.forEach(function(n,id){if(n._lifeEligible&&!lifeVisits.has(id)&&!moving.has(id)&&n._destination===n._baseTarget)candidates.push({id:id,status:'online',seated:true,seatId:n._baseTarget});var p=positions.get(id);lifeSeats.forEach(function(s){var w=config.waypoints.find(function(w){return w.id===s.id;});if(p&&w&&Math.hypot((p.x-w.x)*config.width,(p.y-w.y)*config.height)<24)occupied[s.id]=id;});});
 var pick=roam.pick({agents:candidates,seats:lifeSeats,occupied:occupied,reserved:reserved,roaming:lifeVisits.size,rand:Math.random});
 if(!pick)return;var node=actors.get(pick.agentId);if(node._baseTarget===pick.seatId)return;
 lifeVisits.set(pick.agentId,{id:pick.agentId,target:pick.seatId,phase:'out',started:now});node._destination=null;renderActors();
}
function lifeActivity(node,act){
 node._baseTarget=act.target||'home';
 var visit=lifeVisits.get(node.dataset.actor);
 if(visit&&node._lifeEligible&&lifeEnabled){
 if(visit.phase==='return'){node.dataset.life='return';return node._baseTarget;}
 node.dataset.life=visit.phase==='out'?'out':visit.phase==='order'?'order':visit.target==='wp_cafe_plaza'?'cafe':'lounge';return visit.target;
 }
 if(visit){lifeVisits.delete(node.dataset.actor);node._destination=null;}
 delete node.dataset.life;return act.target;
}
function teamPoint(id,role){
 var other=actors.get(role);if(!other)return null;
 var anchor=roleWorkPoint(config,navigation,other._depth)||other._depth;
 var start=positions.get(id),occupied=Array.from(positions.entries()).filter(function(x){return x[0]!==id;}).map(function(x){return x[1];});
 var options=[[.045,0],[-.045,0],[0,.06],[0,-.06],[.04,.04],[-.04,.04],[.04,-.04],[-.04,-.04]];
 for(var v of options){var p={x:anchor.x+v[0],y:anchor.y+v[1]};if(p.x>.03&&p.x<.97&&p.y>.08&&p.y<.97&&navigation.clear(p,p)&&safeRoute(config,navigation,start,p,occupied))return p;}
 return null;
}
/* V5.5.10: team huddles are visual projections of concurrent role assignments,
 * never declarations of actual meeting attendance or model execution. */
function teamHuddles(all,list,members,roles,meeting,verified){
 var groups={};if(!verified||!roles)return groups;
 var roomByParent={gpt:'zone_meeting_a',claude:'zone_meeting_b'};
 Object.keys(roomByParent).forEach(function(parent){
 var m=(members||[]).find(function(x){return x.id===parent;});
 if(!m||m.scenePlaceholder||!['online','busy','idle'].includes(m.status))return;
 if(meeting&&meeting.events&&meeting.events[parent]&&meeting.events[parent].joined)return;
 var a=(all||[]).find(function(x){return x.id===parent;});if(!a)return;
 var children=teamWork(a,list,all,roles,true);
 if(children.length<2)return;
 var ids=[parent].concat(children.slice(0,2));
 ids.forEach(function(id,i){groups[id]={room:roomByParent[parent],parent:parent,index:i};});
 });return groups;
}
function huddleSlot(c,room,index){
 var z=(c.zones||[]).find(function(x){return x.id===room;});
 if(!z||!['zone_meeting_a','zone_meeting_b'].includes(room)||!Number.isInteger(index)||index<0||index>2)return null;
 var b=z.bbox;return {x:b[0]+(b[2]-b[0])*[.25,.5,.75][index],y:b[1]+(b[3]-b[1])*.78};
}
function huddleTarget(group){return group?'huddle:'+group.room+':'+group.index:null;}
function refreshHuddleLabels(groups){
 if(!stage)return;['zone_meeting_a','zone_meeting_b'].forEach(function(room){
 var el=stage.querySelector('[data-huddle-room="'+room+'"]');if(!el)return;
 var assigned=Object.keys(groups).filter(function(id){return groups[id].room===room;});
 var arrived=assigned.filter(function(id){var n=actors.get(id);return n&&n._destination===huddleTarget(groups[id])&&!moving.has(id);});
 el.textContent=el.dataset.baseLabel+(assigned.length?' · 협업 '+arrived.length+'/'+assigned.length:'');
 el.title=assigned.length?'진행 중 역할 업무 기반 팀 브리핑 연출 · 실제 회의 참석 기록 아님':el.dataset.baseLabel;
 });
}
function reactionForTask(task,now){
 if(!task||!task.id)return null;
 var done=task.status==='done',at=Date.parse(done?task.updatedAt:task.createdAt||task.updatedAt);
 if(!Number.isFinite(at)||at>now||now-at>900000||!['todo','doing','done'].includes(task.status))return null;
 var high=/^(urgent|critical|p0|긴급|high|p1|높음|상)$/i.test(String(task.priority||''));
 return {id:(done?'done:':'task:')+task.id,emoji:done?'✅':high?'⚡':'😊',label:done?'업무 완료 기록':high?'우선 업무 배정 기록 · 반응 연출':'업무 배정 기록 · 캐릭터 반응 연출',at:at};
}
function recordReaction(id,emoji,label,pose){
 var node=actors.get(id);if(!node)return;
 lifeBadge(node,emoji,label,'assignment');node._bubbleUntil=Date.now()+4200;
 node._eventPose=pose;node._eventPoseUntil=Date.now()+2600;
}
function refreshMeetingLabel(projection){if(!stage)return;var label=stage.querySelector('[data-main-meeting]');if(!label)return;label.textContent='대회의실'+(projection.known&&projection.request?' · 입실 '+projection.joined.length+'명':'');label.title=projection.known?'회의 요청별 입실 선언 기록 · 실제 모델 접속과 별도':'회의 상태 미확인';}
function requestActorCommand(a){var w=root.HQWorkspace,t=commandTarget(a,root.HQTeamRoles,w&&w.personalAccounts);if(!t)return false;if(detail&&detail.open)detail.close();d.dispatchEvent(new root.CustomEvent('hq:actor-command',{detail:t}));return true;}
function refreshDetail(){if(!detail||!selectedActor)return;var a=config.actors.find(function(a){return a.id===selectedActor;});if(!a)return;var m=members.find(function(m){return m.id===(a.parent||a.id);}),list=known?actorTasks(a,tasks,root.HQTeamRoles):[];detail.querySelector('h2').textContent=a.name;var cmd=detail.querySelector('[data-actor-command]');if(cmd){cmd.hidden=!commandTarget(a,root.HQTeamRoles,root.HQWorkspace&&root.HQWorkspace.personalAccounts);}detail.querySelector('.v54-detail-status').textContent=!known?'서버 상태 미확인':a.parent?'상위 계정 '+(m?m.name:a.parent)+' · '+(roleState(list)==='doing'?'업무보드 진행 중':roleState(list)==='todo'?'업무 배정 대기':'확인된 역할 업무 없음')+' · 독립 실행 아님':m&&!m.scenePlaceholder?'상태: '+(m.status||'미확인'):'상태 미확인';var evidence=actorEvidence(a,tasks,briefMessages,root.HQTeamRoles,root.HQCollab,known,Date.now()),ev=detail.querySelector('.v55-actor-evidence');if(ev){ev.textContent=evidence.label+(evidence.text?' · '+evidence.text:'');}var host=detail.querySelector('ul');host.replaceChildren();list.filter(function(t){return t.status==='doing'||t.status==='todo';}).slice(0,8).forEach(function(t){var li=d.createElement('li');li.textContent=(t.status==='doing'?'진행 · ':'할 일 · ')+(root.HQTeamRoles?root.HQTeamRoles.stripRoleTag(t.title):String(t.title||''));host.append(li);});if(!host.children.length){var li=d.createElement('li');li.textContent=known?'확인된 진행·대기 업무 없음':'연결 후 확인 가능';host.append(li);}}
function openDetail(id){selectedActor=id;if(!detail){detail=d.createElement('dialog');detail.className='v54-actor-detail';detail.setAttribute('aria-labelledby','v54DetailTitle');var title=d.createElement('h2');title.id='v54DetailTitle';var status=d.createElement('p');status.className='v54-detail-status';var evidence=d.createElement('p');evidence.className='v55-actor-evidence';var list=d.createElement('ul');var actions=d.createElement('div');var cmd=d.createElement('button');cmd.type='button';cmd.dataset.actorCommand='true';cmd.textContent='업무 지시';cmd.addEventListener('click',function(){var a=config.actors.find(function(a){return a.id===selectedActor;});requestActorCommand(a);});actions.append(cmd);['업무 보드','닫기'].forEach(function(label,i){var b=d.createElement('button');b.type='button';b.textContent=label;b.addEventListener('click',function(){detail.close();if(i===0&&root.HQWorkspace)root.HQWorkspace.open('work','personal');});actions.append(b);});detail.append(title,status,evidence,list,actions);shell.append(detail);detail.addEventListener('close',function(){selectedActor=null;});}refreshDetail();if(!detail.open)detail.showModal();}
function renderActors(){if(!ready)return;renderHandoff();renderAuditMotion();if(!known){lifeVisits.clear();lifeNext=0;actors.forEach(function(n){n._bubbleUntil=0;delete n.dataset.life;n._eventPoseUntil=0;});}var meeting=meetingProjection(briefMessages,root.HQWorkflow44,known);refreshMeetingLabel(meeting);var huddles=teamHuddles(config.actors,tasks,members,root.HQTeamRoles,meeting,known);actors.forEach(function(node,id){var m=members.find(function(x){return x.id===id;}),a=node._depth,status=node.querySelector('.v5-status'),act=meetingActivity(a,m,tasks,root.HQTeamRoles,known,meeting);var parent=members.find(function(x){return x.id===(a.parent||a.id);});var team=teamWork(a,tasks,config.actors,root.HQTeamRoles,known);node.dataset.teamWork=String(team.length>0&&(a.parent?team.includes(a.id):act.status==='busy'));if(!a.parent&&team.length&&act.status==='busy')act=Object.assign({},act,{target:'team:'+team[0]});var huddle=huddles[id];if(huddle&&act.status==='busy'){act=Object.assign({},act,{target:huddleTarget(huddle)});node.dataset.huddle=huddle.room;}else delete node.dataset.huddle;var baseEvidence=actorEvidence(a,tasks,briefMessages,root.HQTeamRoles,root.HQCollab,known,Date.now());node._lifeEligible=mayLifeVisit(a,parent,tasks,root.HQTeamRoles,root.HQOfficeGame,known,act,baseEvidence)&&team.length===0&&!huddle;act=Object.assign({},act,{target:lifeActivity(node,act)});node._desiredTarget=act.target;node.dataset.liveStatus=act.status;showAssignment(node,assignmentSignal(a,tasks,briefMessages,root.HQTeamRoles,root.HQCollab,known,Date.now()));updateLifeBadge(node,Date.now());node._name.dataset.liveStatus=act.status;var evidence=actorEvidence(a,tasks,briefMessages,root.HQTeamRoles,root.HQCollab,known,Date.now());node._name.dataset.evidence=evidence.kind;node._name.title=evidence.label+(evidence.text?' · '+evidence.text:'');if(a.parent){var assigned=known?roleState(actorTasks(a,tasks,root.HQTeamRoles)):'unknown';node.dataset.roleAssignment=assigned;node._name.dataset.roleAssignment=assigned;}if(!act.target)node._destination=null;if(active&&act.target&&!moving.has(id)&&node._destination!==act.target){if(moveActor(id,act.target,true))node._destination=act.target;}status.textContent=a.parent?'가상 역할 · 업무보드 배정 기준':!known?'상태 미확인':act.status==='busy'?'업무 진행 표시 · 실제 실행 별도 확인':'상태: '+act.status;});refreshHuddleLabels(huddles);}
function loadBackground(c,key){
 if(images.has(key))return Promise.resolve(images.get(key));
 if(pendingImages.has(key))return pendingImages.get(key);
 var sources=c.backgrounds||{day:c.image};
 var p=new Promise(function(resolve,reject){var img=d.createElement('img');img.className='v5-art';img.alt='단층 비서실 오피스 전체 평면도';img.dataset.time=key;img.decoding='async';img.onload=function(){if(img.naturalWidth!==c.width||img.naturalHeight!==c.height){reject(Error('background dimensions'));return;}images.set(key,img);resolve(img);};img.onerror=function(){reject(Error('background load'));};img.src=sources[key];});
 pendingImages.set(key,p);p.then(function(){pendingImages.delete(key);},function(){pendingImages.delete(key);});return p;
}
/* Opt-in measured furniture layers. No inferred masks or seat coordinates.
 * The background itself is clipped using verified source-space polygons. */
function foregroundPlan(c){
 var oc=c&&c.occlusion;if(!oc||oc.approved!==true||!Array.isArray(oc.layers))return [];
 var ids=new Set();return oc.layers.slice(0,40).filter(function(l){
 if(!l||typeof l.id!=='string'||!/^[a-z0-9_-]{1,48}$/.test(l.id)||ids.has(l.id)||!finite(l.depthY)||l.depthY<0||l.depthY>1||!Array.isArray(l.polygon)||l.polygon.length<3||l.polygon.length>40)return false;
 if(!l.polygon.every(function(p){return Array.isArray(p)&&p.length===2&&p.every(function(v){return finite(v)&&v>=0&&v<=1;});}))return false;
 var area=0;l.polygon.forEach(function(p,i){var q=l.polygon[(i+1)%l.polygon.length];area+=p[0]*q[1]-q[0]*p[1];});if(Math.abs(area)<.00001)return false;ids.add(l.id);return true;
 }).map(function(l){return {id:l.id,depthY:l.depthY,clip:'polygon('+l.polygon.map(function(p){return (p[0]*100).toFixed(3)+'% '+(p[1]*100).toFixed(3)+'%';}).join(',')+')'};});
}
function measuredSeat(c,id,target){
 var oc=c&&c.occlusion;if(!oc||oc.approved!==true||!Array.isArray(oc.seats))return null;
 var found=oc.seats.filter(function(p){return p&&p.actor===id&&p.target===target&&finite(p.x)&&finite(p.y)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1;});
 if(found.length!==1)return null;return {x:found[0].x,y:found[0].y};
}
/* V5.5.13 canonical alpha-mask adapter. Explicit approval and matching dimensions required.
 * A single full-canvas alpha map is intersected with each measured furniture rectangle.
 * Use the active mood background as the color source, so noon colors never overwrite evening. */
function alphaForegroundPlan(c){
 var o=c&&c.occlusion,a=o&&o.alpha;if(!o||o.approved!==true||!a||a.approved!==true||a.semantics!=='foreground-alpha'||a.units!=='normalized-xyxy'||a.width!==c.width||a.height!==c.height||a.alignedAllMoods!==true||a.image!=='assets/office/backgrounds/single/foreground_desks_mask.png'||!Array.isArray(a.layers)||!a.layers.length||a.layers.length>40)return [];
 var seen=new Set(),out=[];
 for(var l of a.layers){
 if(!l||typeof l.id!=='string'||!/^[a-z0-9_-]{1,48}$/.test(l.id)||seen.has(l.id)||!finite(l.occludeBelowY)||l.occludeBelowY<0||l.occludeBelowY>1||!Array.isArray(l.bbox)||l.bbox.length!==4||!l.bbox.every(function(v){return finite(v)&&v>=0&&v<=1;}))return [];
 var b=l.bbox;if(b[0]>=b[2]||b[1]>=b[3])return [];
 seen.add(l.id);out.push({id:l.id,bbox:b.slice(),depthY:l.occludeBelowY,image:a.image,clip:'inset('+[b[1],1-b[2],1-b[3],b[0]].map(function(v){return (v*100).toFixed(3)+'%';}).join(' ')+')'});
 }
 return out;
}
function alphaCoverage(pixels,w,h,plan){
 if(!pixels||!Number.isInteger(w)||!Number.isInteger(h)||w<=0||h<=0||pixels.length!==w*h*4||!Array.isArray(plan)||!plan.length)return false;
 // Each measured rectangle must contain both foreground and transparent pixels.
 // No foreground pixels may escape the union of the measured rectangles.
 var rects=plan.map(function(l){var b=l.bbox;return {x1:Math.max(0,Math.ceil(b[0]*w-.5)),x2:Math.min(w-1,Math.floor(b[2]*w-.5)),y1:Math.max(0,Math.ceil(b[1]*h-.5)),y2:Math.min(h-1,Math.floor(b[3]*h-.5)),total:0,opaque:0};});
 for(var y=0;y<h;y++)for(var x=0;x<w;x++){
 var v=pixels[(y*w+x)*4+3],inside=false;
 for(var r of rects){if(x<r.x1||x>r.x2||y<r.y1||y>r.y2)continue;inside=true;r.total++;if(v>0)r.opaque++;}
 if(v>0&&!inside)return false;
 }
 return rects.every(function(r){return r.total>0&&r.opaque>0&&r.opaque<r.total;});
}
var alphaCheck=null,alphaSignature='',foregroundGeneration=0,lastForegroundImage=null;
function verifyAlpha(c,plan){
 if(!plan.length)return Promise.resolve(false);
 var signature=JSON.stringify([c.width,c.height,plan]);if(alphaCheck&&alphaSignature===signature)return alphaCheck;
 alphaSignature=signature;
 alphaCheck=new Promise(function(resolve){
 var img=d.createElement('img');img.onerror=function(){resolve(false);};
 img.onload=function(){try{
 if(img.naturalWidth!==c.width||img.naturalHeight!==c.height){resolve(false);return;}
 var canvas=d.createElement('canvas');canvas.width=c.width;canvas.height=c.height;
 var ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx){resolve(false);return;}
 ctx.drawImage(img,0,0);resolve(alphaCoverage(ctx.getImageData(0,0,c.width,c.height).data,c.width,c.height,plan));
 }catch(e){resolve(false);}};img.src=plan[0].image;
 });return alphaCheck;
}
function seatPresentation(c,id,target,p,status,isMoving){
 if(isMoving||!p||!['busy','meeting','approval','review','reporting'].includes(status))return null;
 var oc=c&&c.occlusion;if(!oc||oc.approved!==true||!Array.isArray(oc.seats)||!measuredSeat(c,id,target))return null;
 var s=oc.seats.find(function(s){return s.actor===id&&s.target===target;});
 if(!s||!finite(s.h)||s.h<.04||s.h>.25||!['work/sit','work/type'].includes(s.sitPose)||!['front','back','left','right','three-quarter'].includes(s.facing))return null;
 if(Math.hypot((s.x-p.x)*c.width,(s.y-p.y)*c.height)>1)return null;
 var masks=foregroundPlan(c).concat(alphaForegroundPlan(c));
 if(typeof s.maskId!=='string'||!masks.some(function(l){return l.id===s.maskId;}))return null;
 return {h:s.h,pose:s.sitPose,facing:s.facing,maskId:s.maskId};
}
function syncForeground(c,img){
 if(!stage||!img||lastForegroundImage===img&&stage.dataset.foreground==='alpha')return;lastForegroundImage=img;var generation=++foregroundGeneration;stage.querySelectorAll('.v5511-foreground').forEach(function(n){n.remove();});
 function append(l,alpha){var layer=img.cloneNode(false);layer.removeAttribute('id');layer.removeAttribute('data-time');layer.className='v5511-foreground';layer.hidden=false;layer.alt='';layer.setAttribute('aria-hidden','true');layer.style.clipPath=l.clip;layer.style.zIndex=String(10+Math.round(l.depthY*1000));
 if(alpha){var url='url("'+l.image+'")';layer.style.maskImage=url;layer.style.webkitMaskImage=url;layer.style.maskSize='100% 100%';layer.style.webkitMaskSize='100% 100%';layer.style.maskRepeat='no-repeat';layer.style.webkitMaskRepeat='no-repeat';layer.style.maskMode='alpha';}stage.append(layer);}
 var plan=alphaForegroundPlan(c);
 if(!plan.length){foregroundPlan(c).forEach(function(l){append(l,false);});stage.dataset.foreground='polygon-or-inactive';return;}
 stage.dataset.foreground='checking';verifyAlpha(c,plan).then(function(ok){if(generation!==foregroundGeneration||!active)return;
 if(ok){plan.forEach(function(l){append(l,true);});stage.dataset.foreground='alpha';actors.forEach(function(n,id){var p=positions.get(id),seat=measuredSeat(c,id,n._desiredTarget);if(seat&&p&&!moving.has(id)&&Math.hypot((p.x-seat.x)*c.width,(p.y-seat.y)*c.height)>1)n._destination=null;});if(ready)renderActors();}
 else{foregroundPlan(c).forEach(function(l){append(l,false);});stage.dataset.foreground='alpha-unavailable';}
 });
}
function cameraKey(key){
 return ({'+':'in','=':'in','-':'out','_':'out','0':'reset','f':'fill','F':'fill','ArrowLeft':'left','ArrowRight':'right','ArrowUp':'up','ArrowDown':'down'})[key]||null;
}
function depth(a,y){return String(10+Math.round(y*1000)+(finite(a.zBias)?Math.max(-50,Math.min(50,a.zBias)):0));}
function addLayer(c){
 if(loading||ready||!active)return;loading=true;
 var key=c.backgrounds?mood(seoulHour(new Date())):'day';
 loadBackground(c,key).then(function(img){
  loading=false;if(!active)return;
  stage.replaceChildren(img);syncForeground(c,img);navigation=root.HQSingleNav&&root.HQSingleNav.build(c);stage.dataset.photoMoods=c.backgrounds?'true':'false';shell.dataset.mood=key;
  if(!c.backgrounds){var light=d.createElement('div');light.className='v5-light';light.setAttribute('aria-hidden','true');stage.append(light);}
  c.labels.forEach(function(l){var z=(c.zones||[]).find(function(z){return z.name===l.text;}),view=z&&zoneView(z.action),el=d.createElement(view?'button':'span');el.className='v5-team';el.textContent=l.text;if(z&&z.id==='zone_main_conf')el.dataset.mainMeeting='true';if(z&&['zone_meeting_a','zone_meeting_b'].includes(z.id)){el.dataset.huddleRoom=z.id;el.dataset.baseLabel=l.text;}el.style.left=l.x*100+'%';el.style.top=l.y*100+'%';if(view){el.type='button';el.classList.add('v54-zone-link');el.setAttribute('aria-label',l.text+' · '+(z.action==='rest'?'비서 상태 확인':'관련 업무 열기'));el.addEventListener('click',function(){if(root.HQWorkspace)root.HQWorkspace.open(view,'personal');});}stage.append(el);});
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
/* V5.5.9: reserve complete trajectories, not merely actor endpoints. */
function pathConflict(c,a,b,clearance){
 if(!a||!b||!a.length||!b.length)return false;
 var limit=Number(clearance)||24,pt=function(p){return {x:p.x*c.width,y:p.y*c.height};};
 function dist(p,u,v){var dx=v.x-u.x,dy=v.y-u.y,len=dx*dx+dy*dy,t=len?Math.max(0,Math.min(1,((p.x-u.x)*dx+(p.y-u.y)*dy)/len)):0;return Math.hypot(p.x-u.x-t*dx,p.y-u.y-t*dy);}
 function cross(a,b,c){return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);}
 function near(a,b,c,d){var x=cross(a,b,c),y=cross(a,b,d),z=cross(c,d,a),w=cross(c,d,b);if(x*y<0&&z*w<0)return true;return Math.min(dist(a,c,d),dist(b,c,d),dist(c,a,b),dist(d,a,b))<limit;}
 var aa=a.map(pt),bb=b.map(pt);if(aa.length===1)aa.push(aa[0]);if(bb.length===1)bb.push(bb[0]);
 for(var i=1;i<aa.length;i++)for(var j=1;j<bb.length;j++)if(near(aa[i-1],aa[i],bb[j-1],bb[j]))return true;
 return false;
}
function canReservePath(c,path,others,max){return !!path&&Array.isArray(others)&&others.length<(max||2)&&!others.some(function(p){return pathConflict(c,path,p,24);});}
function teamNear(c,a,b){return !!(c&&a&&b&&Math.hypot((a.x-b.x)*c.width,(a.y-b.y)*c.height)<=118+1e-9);}
function activeTeamConversation(node){
 if(!known||node.dataset.teamWork!=='true'||node._walkKey||moving.has(node.dataset.actor))return false;
 var a=node._depth,parent=a.parent||a.id,own=positions.get(a.id);
 return Array.from(actors.values()).some(function(n){return n!==node&&n.dataset.teamWork==='true'&&!moving.has(n.dataset.actor)&&(n._depth.parent||n._depth.id)===parent&&teamNear(config,own,positions.get(n.dataset.actor));});
}
function moveActor(id,target,useSlot){
 if(!active||!ready||!navigation||moving.size>=2||moving.has(id)||!actors.has(id))return false;
 var start=positions.get(id),node=actors.get(id),end=(useSlot&&(!config.occlusion||!config.occlusion.alpha||stage.dataset.foreground==='alpha')&&measuredSeat(config,id,target))||(target==='home'?node._depth:target==='role-work'?roleWorkPoint(config,navigation,node._depth):target.startsWith('huddle:')?huddleSlot(config,target.split(':')[1],Number(target.split(':')[2])):target.startsWith('team:')?(teamPoint(id,target.slice(5))||roleWorkPoint(config,navigation,node._depth)):useSlot&&arrivalSlot(id,target)||config.waypoints.find(function(w){return w.id===target;}));if(!end)return false;var occupied=Array.from(positions.entries()).filter(function(p){return p[0]!==id;}).map(function(p){return p[1];});var path=safeRoute(config,navigation,start,end,occupied);if(!path){node.dataset.travelBlocked='true';return false;}delete node.dataset.travelBlocked;if(path.length===1)return true;if(!canReservePath(config,path,Array.from(moving.values()),2)){node.dataset.travelWaiting='true';return false;}delete node.dataset.travelWaiting;
 var i=1,from=start,started=null;moving.set(id,path);node.dataset.moving='true';
 function frame(now){if(!active||(useSlot&&(!known||node._desiredTarget!==target))){moving.delete(id);delete node.dataset.moving;node._walkKey=null;node._destination=null;if(active&&known)root.requestAnimationFrame(renderActors);return;}var to=path[i];if(!to){moving.delete(id);delete node.dataset.moving;node._walkKey=null;if(useSlot&&known&&config.occlusion&&config.occlusion.alpha&&stage.dataset.foreground==='alpha'){var seat=measuredSeat(config,id,target),p=positions.get(id);if(seat&&p&&Math.hypot((seat.x-p.x)*config.width,(seat.y-p.y)*config.height)>1)node._destination=null;}updatePoses();renderActors();return;}if(started===null){started=now;node._walkKey=walkKey(from,to);}var len=Math.hypot((to.x-from.x)*config.width,(to.y-from.y)*config.height),duration=root.matchMedia('(prefers-reduced-motion: reduce)').matches?1:Math.max(180,len/110*1000),t=Math.min(1,(now-started)/duration),p={x:from.x+(to.x-from.x)*t,y:from.y+(to.y-from.y)*t};positions.set(id,p);node.style.left=p.x*100+'%';node.style.top=p.y*100+'%';node.style.zIndex=depth(node._depth||{},p.y);if(node._name){node._name.style.left=node.style.left;node._name.style.top=node.style.top;layoutTags();}if(t===1){from=to;started=null;i++;}root.requestAnimationFrame(frame);}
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
 shell.append(controls);viewport.tabIndex=0;viewport.setAttribute('aria-label','오피스 맵: 방향키 이동, +/− 확대, 0 초기화, F 채우기');viewport.addEventListener('keydown',function(e){if(e.target!==viewport||e.altKey||e.ctrlKey||e.metaKey||!active)return;var k=cameraKey(e.key);if(!k)return;e.preventDefault();if(k==='in')size(scale*1.2);else if(k==='out')size(scale/1.2);else if(k==='reset'){mode=viewport.clientWidth<viewport.clientHeight?'fill':'fit';size(1);}else if(k==='fill'){mode=mode==='fill'?'fit':'fill';size(1);}else if(k==='left')viewport.scrollLeft-=80;else if(k==='right')viewport.scrollLeft+=80;else if(k==='up')viewport.scrollTop-=80;else if(k==='down')viewport.scrollTop+=80;});viewport.addEventListener('wheel',function(e){if(!active)return;e.preventDefault();size(scale*Math.exp(-e.deltaY*.0015),{x:e.clientX,y:e.clientY});},{passive:false});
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
 });controls.append(button);lifeButton=d.createElement('button');lifeButton.type='button';lifeButton.textContent='생활 연출';lifeButton.setAttribute('aria-pressed','true');lifeButton.title='업무 없는 캐릭터의 카페·라운지 이동 연출';lifeButton.addEventListener('click',function(){lifeEnabled=!lifeEnabled;lifeButton.setAttribute('aria-pressed',String(lifeEnabled));if(!lifeEnabled){lifeVisits.forEach(function(v,id){var n=actors.get(id);if(n)n._destination=null;});lifeVisits.clear();}lifeNext=Date.now();renderActors();});controls.append(lifeButton);
}
function init(){
 shell=d.getElementById('hqSingleOffice');stage=d.getElementById('v5Stage');launcher=d.getElementById('v5Chat');app=d.getElementById('app');
 if(!shell||!stage||!launcher||!app)return;setupDock();setupBrief();setupCamera();setupMotionPreview();
 var back=d.getElementById('v5PendingBack');if(back)back.addEventListener('click',function(){root.location.reload();});
 launcher.addEventListener('click',function(){root.HQWorkspace.open('personalChat','personal');});


 var oldJump=d.getElementById('chatJump');if(oldJump)oldJump.addEventListener('click',function(){if(active)root.HQWorkspace.open('personalChat','all');});
 choose();
 updateMood();root.setInterval(updateMood,60000);if(root.HQPlushOffice)root.HQPlushOffice.load().then(updatePoses).catch(function(){});root.setInterval(updatePoses,140);root.setInterval(lifeTick,1000);d.addEventListener('visibilitychange',function(){if(!d.hidden)updateMood();});
 root.fetch('assets/office/backgrounds/single/layout.json?v=5.4',{cache:'no-cache'}).then(function(r){if(!r.ok)throw Error('layout unavailable');return r.json();}).then(function(c){if(valid(c)){config=c;if(c.approved===true){addLayer(config);}else showPending('오피스 레이아웃 승인 대기');}else showPending('단층 레이아웃 검증 대기');}).catch(function(){showPending('단층 레이아웃을 불러오지 못했습니다.');});
}
if(d){if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',init);else init();}
return Object.freeze({alphaForegroundPlan:alphaForegroundPlan,alphaCoverage:alphaCoverage,seatPresentation:seatPresentation,foregroundPlan:foregroundPlan,measuredSeat:measuredSeat,cameraKey:cameraKey,teamHuddles:teamHuddles,huddleSlot:huddleSlot,reactionForTask:reactionForTask,pathConflict:pathConflict,canReservePath:canReservePath,teamNear:teamNear,auditMotionEvent:auditMotionEvent,syncAuditMotion:syncAuditMotion,teamWork:teamWork,mayLifeVisit:mayLifeVisit,assignmentSignal:assignmentSignal,linkedHandoff:linkedHandoff,meetingProjection:meetingProjection,meetingActivity:meetingActivity,actorEvidence:actorEvidence,commandTarget:commandTarget,actorActivity:actorActivity,personalRecords:personalRecords,briefData:briefData,stableFrame:stableFrame,dockCounts:dockCounts,dockViews:function(){return Array.from(new Set(dockPrimary.concat(dockSecondary,dockSystem).map(function(x){return x[0];})));},safeRoute:safeRoute,roleWorkPoint:roleWorkPoint,actorTasks:actorTasks,roleState:roleState,poseKey:poseKey,walkKey:walkKey,zoneView:zoneView,arrivalSlot:arrivalSlot,destination:destination,mood:mood,seoulHour:seoulHour,valid:valid,sync:sync,moveActor:moveActor,isActive:function(){return active;}});
});
