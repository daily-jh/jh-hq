/* Generated V6 workspace core. Do not edit directly. Sources: js/hq-single-nav-v5.js, js/hq-single-office-v5.js, js/hq-office-work-v6.js, js/hq-office-v6.js, js/hq-office-v6-live.js */

/* Source: js/hq-single-nav-v5.js */
/* V5 geometry — no path through a supplied obstacle, no speculative detour. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQSingleNav=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
function point(p){return p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1;}
function box(b){return Array.isArray(b)&&b.length===4&&b.every(function(n){return Number.isFinite(n)&&n>=0&&n<=1;})&&b[0]<b[2]&&b[1]<b[3];}
function intersects(a,b,r){
 var lo=0,hi=1;
 for(var i=0;i<2;i++){var x=i?a.y:a.x,y=i?b.y:b.x,d=y-x,l=r[i],h=r[i+2];if(Math.abs(d)<1e-12){if(x<l||x>h)return false;continue;}var t=(l-x)/d,u=(h-x)/d;lo=Math.max(lo,Math.min(t,u));hi=Math.min(hi,Math.max(t,u));if(lo>hi)return false;}return true;
}
function build(c){
 if(!Array.isArray(c.waypoints)||!Array.isArray(c.edges)||!Array.isArray(c.obstacles))return null;
 var nodes=new Map(),adj=new Map(),seen=new Set(),obs=c.obstacles;
 if(!obs.every(function(o){return o&&box(o.bbox);}))return null;
 for(var p of c.waypoints){if(!point(p)||typeof p.id!=='string'||!p.id||nodes.has(p.id))return null;nodes.set(p.id,p);adj.set(p.id,[]);}
 function clear(a,b){return point(a)&&point(b)&&!obs.some(function(o){return intersects(a,b,o.bbox);});}
 function dist(a,b){return Math.hypot((a.x-b.x)*c.width,(a.y-b.y)*c.height);}
 var blocked=[];
 for(var e of c.edges){if(!Array.isArray(e)||e.length!==2||e[0]===e[1]||!nodes.has(e[0])||!nodes.has(e[1]))return null;var k=e.slice().sort().join('|');if(seen.has(k))return null;seen.add(k);var a=nodes.get(e[0]),b=nodes.get(e[1]);if(!clear(a,b)){blocked.push(e);continue;}adj.get(a.id).push(b.id);adj.get(b.id).push(a.id);}
 function route(start,targetId){
  if(!point(start)||!nodes.has(targetId)||!clear(start,start)||!clear(nodes.get(targetId),nodes.get(targetId)))return null;
  // Attach only to the nearest visible waypoint, not arbitrary shortcut edges.
  var choices=Array.from(nodes.values()).filter(function(p){return adj.get(p.id).length&&clear(start,p);}).sort(function(a,b){return dist(start,a)-dist(start,b);});
  if(!choices.length)return null;var first=choices[0].id,queue=new Set(nodes.keys()),cost=new Map([[first,0]]),prev=new Map();
  while(queue.size){var cur=null,best=Infinity;queue.forEach(function(id){var v=cost.get(id);if(v!==undefined&&v<best){best=v;cur=id;}});if(cur===null)break;queue.delete(cur);if(cur===targetId){var path=[nodes.get(cur)];while(prev.has(cur)){cur=prev.get(cur);path.unshift(nodes.get(cur));}return [start].concat(path);}for(var next of adj.get(cur)){if(!queue.has(next))continue;var n=best+dist(nodes.get(cur),nodes.get(next));if(n<(cost.get(next)??Infinity)){cost.set(next,n);prev.set(next,cur);}}}return null;
 }
 return {blocked:blocked,clear:clear,route:route,reachable:function(id){return nodes.has(id)&&adj.get(id).length>0;}};
}
return Object.freeze({intersects:intersects,build:build});
});

;

/* Source: js/hq-single-office-v5.js */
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
  for(var i=0;i<9;i++){var off=i===0?0:(i%2?1:-1)*Math.ceil(i/2)*step,top=b.top+dy+off,candidate={left:best.left,right:best.right,top:top,bottom:top+b.height};if(candidate.top>=r.top+2&&candidate.bottom<=r.bottom-2&&!placed.some(function(p){return overlaps(candidate,p);})&&!bodies.some(function(p){return p.id!==el.dataset.actor&&overlaps(candidate,p.rect);})){dy+=off;best=candidate;found=true;break;}}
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
function arrivalSlot(id,target){var i=id==='muse'?7:liveOrder.indexOf(id);if(i<0)return null;var list=target==='wp_conf_seat'?[[.43,.78],[.47,.79],[.51,.80],[.55,.79],[.59,.80],[.63,.79],[.67,.78],[.39,.78]]:target==='wp_lounge_entry'?[[.73,.85],[.77,.88],[.81,.85],[.85,.88],[.89,.85],[.93,.88],[.96,.85],[.75,.91]]:null;return list?{x:list[i][0],y:list[i][1]}:null;}
/* Reuse the existing, verified plush catalogue. No new image paths guessed. */
function poseKey(status,motion){if(motion)return motion;if(status==='busy')return 'work/type';if(status==='meeting')return 'work/sit';if(status==='idle'||status==='away')return 'rest/sofa';if(status==='approval'||status==='review'||status==='reporting')return 'work/read';return 'idle/front';}
function walkKey(a,b){var dx=(b.x-a.x)*4/3,dy=b.y-a.y;return Math.abs(dx)>Math.abs(dy)?(dx<0?'walk/left':'walk/right'):(dy<0?'walk/back':'walk/front');}
/* Notion/Gemini work/type frame 01 differs in costume and camera. Pin inspected frame 04. */
function stableFrame(agent,resolved,index){if((agent==='notion'||agent==='gemini')&&resolved&&resolved.group!=='walk'){return resolved.key==='work/type'&&resolved.seq.length>=4?3:0;}return index;}
var failedSprites=new Set();
function poseUrl(a,key,now){var plush=root.HQPlushOffice,match=a.image.match(/^assets\/plush-v3\/characters\/([^/]+)\//);if(match&&plush&&plush.ready()){var resolved=plush.resolve(match[1],key);if(resolved){var index=stableFrame(match[1],resolved,plush.frameIndex(resolved,now));var url=resolved.seq[index];if(localImage(url,'assets/plush-v3/')&&!failedSprites.has(url))return url;}}if(a.id==='claude'){var frame=({'work/type':'working/desk-01','work/sit':'working/desk-01','work/read':'idle/stand-tablet-01','rest/sofa':'rest/sofa-01','walk/left':'walk/walk-side-01','walk/right':'walk/walk-side-01','walk/front':'walk/walk-side-01','walk/back':'walk/walk-back-01'})[key];if(frame){var url='assets/characters/claude/'+frame+'.webp';if(!failedSprites.has(url))return url;}}return a.image;}
function updatePoses(){if(!active||!ready)return;var now=Date.now();actors.forEach(function(node){var a=node._depth,img=node.querySelector('img'),key=poseKey(node.dataset.liveStatus,node._walkKey);if(!node._walkKey&&node.dataset.roleAssignment==='doing')key='work/type';if(!node._walkKey&&node.dataset.life==='order')key='idle/front';else if(!node._walkKey&&node.dataset.life==='cafe')key='rest/drink';else if(!node._walkKey&&node.dataset.life==='lounge')key='rest/sofa';if(!node._walkKey&&node.dataset.huddle&&node._destination===node._desiredTarget&&!moving.has(node.dataset.actor))key=a.parent?'work/sit':'work/present';if(!node._walkKey&&node._eventPoseUntil>now&&!['meeting','offline','waiting'].includes(node.dataset.liveStatus))key=node._eventPose;updateLifeBadge(node,now);var url=poseUrl(a,key,now);if(img.getAttribute('src')!==url){img.src=url;}node.dataset.pose=key;});}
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
/* V5.7: life spots come from HQOfficeLife (cafe tables, lounge sofa, window, hallway). They are
 * added to the waypoint list once so the existing router can reach them. */
function lifeSpots(){var L=root.HQOfficeLife;if(!L||!config||!Array.isArray(config.waypoints))return null;if(!config._lifeSpots){var ids=new Set(config.waypoints.map(function(w){return w.id;}));L.SPOTS.forEach(function(s){if(!ids.has(s.id))config.waypoints.push({id:s.id,name:s.label,x:s.x,y:s.y,life:true});});if(Array.isArray(config.obstacles)&&Array.isArray(L.WALLS))L.WALLS.forEach(function(w){if(!config.obstacles.some(function(o){return o.id===w.id;}))config.obstacles.push({id:w.id,label:w.label,bbox:w.bbox.slice(),life:true});});config._lifeSpots=true;}return L;}
function teamWork(a,list,all,roles,verified){
 if(!verified||!a||!roles)return [];
 var parent=a.parent||a.id;
 return (all||[]).filter(function(x){return x.parent===parent&&actorTasks(x,list,roles).some(function(t){return t.status==='doing';});}).map(function(x){return x.id;});
}
function mayLifeVisit(a,m,list,roles,game,verified,act,evidence){
 /* V5.7: with no verified server state nothing real is known, so every character except 지훈 may
  * stage office life. Staging never changes liveStatus or roleAssignment. */
 if(!verified)return !!a&&a.id!=='jihun';
 if(!a||!m||m.scenePlaceholder||!game||a.id==='jihun'||!act||!['online','idle','away','unknown'].includes(act.status))return false;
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
 var state=node.dataset.life,team=node.dataset.teamWork,L=root.HQOfficeLife,visit=lifeVisits.get(node.dataset.actor);
 if(L&&visit&&visit.kind&&visit.phase==='stay'){var mate=visit.pair&&lifeVisits.get(visit.pair),b=L.badge(state,!!(mate&&mate.phase==='stay'),now);if(b){lifeBadge(node,b.emoji,b.label,'life');return;}}
 if(state==='out'){lifeBadge(node,'🚶','휴게공간 이동 연출','life');}
 else if(state==='order'){lifeBadge(node,'🧾','카페 주문 연출 · 실제 주문 아님','life');}
 else if(state==='cafe'){lifeBadge(node,'☕','카페 이용 연출 · 실제 휴식 여부와 별도','life');}
 else if(state==='lounge'){lifeBadge(node,'🛋️','라운지 이용 연출 · 실제 휴식 여부와 별도','life');}
 else if(state==='return'){lifeBadge(node,'↩','자리 복귀 연출','life');}
 else if(node.dataset.huddle&&node._destination===node._desiredTarget&&!moving.has(node.dataset.actor)){lifeBadge(node,Math.floor(now/2200)%3===1?'💬':'📋','팀 브리핑 연출 · 실제 회의 참석 기록 아님','team');}
 else if(team==='true'){var talking=activeTeamConversation(node)&&Math.floor(now/2200)%3===1;lifeBadge(node,talking?'💬':'🤝',talking?'팀 대화 연출 · 실제 대화 기록 아님':'같은 계정의 역할 업무 진행 기록 · 독립 동시 실행 아님','team');}
 else if(badge)badge.remove();
}
/* V5.7: runs with or without verified server state. Outings (solo or two friends) go to
 * HQOfficeLife spots; every state is staging and never touches liveStatus or roleAssignment. */
function lifeTick(){
 if(!active||!ready||d.hidden)return;
 var now=Date.now(),L=lifeSpots();if(!L)return;
 var reduce=root.matchMedia&&root.matchMedia('(prefers-reduced-motion: reduce)').matches,changed=false,pending=false;
 lifeVisits.forEach(function(v,id){
 var n=actors.get(id);
 if(!n||!lifeEnabled||!n._lifeEligible||v.phase==='out'&&!moving.has(id)&&n.dataset.travelBlocked==='true'){
 lifeVisits.delete(id);if(n){delete n.dataset.life;n._destination=null;}changed=true;return;}
 if(v.phase!=='return'&&now-v.started>v.limit){v.phase='return';n._destination=null;changed=true;return;}
 if(v.phase==='out'&&!moving.has(id)&&n._destination===v.target){v.phase='stay';v.until=Math.max(v.until,now+8000);changed=true;}
 else if(v.phase==='stay'&&now>=v.until){var mate=v.pair&&lifeVisits.get(v.pair);if(mate&&mate.phase==='out'&&now-v.started<v.limit-30000)v.until=now+4000;else{v.phase='return';n._destination=null;changed=true;}}
 else if(v.phase==='return'&&!moving.has(id)&&n._destination===n._baseTarget){lifeVisits.delete(id);delete n.dataset.life;n._lifeRestUntil=now+20000;changed=true;}
 if(lifeVisits.has(id)&&v.phase!=='stay'&&!moving.has(id))pending=true;
 });
 /* Staging poses: at the desk with nothing known → typing; two friends at a chat spot → talking. */
 actors.forEach(function(n,id){var v=lifeVisits.get(id),pose=null;
 if(v&&v.phase==='stay'&&v.kind==='chat'){var mate=v.pair&&lifeVisits.get(v.pair);if(mate&&mate.phase==='stay')pose='rest/talk';}
 else if(!v&&!known&&!moving.has(id)&&n._destination==='home')pose='work/type';
 /* Verified but no real work: sit relaxed at the desk instead of standing on it (not a work claim). */
 else if(!v&&known&&!moving.has(id)&&n._destination==='home'&&['online','unknown'].includes(n.dataset.liveStatus)&&n.dataset.roleAssignment!=='doing')pose='rest/chair';
 if(pose&&(n._stagePose||!(n._eventPoseUntil>now))){n._eventPose=pose;n._eventPoseUntil=now+1600;n._stagePose=true;}
 else if(!pose&&n._stagePose){n._eventPoseUntil=0;n._stagePose=false;}});
 if(changed||pending)renderActors();
 if(!lifeEnabled||reduce||now<lifeNext)return;
 lifeNext=now+L.nextDelay(lifeVisits.size,Math.random);
 var taken=[],candidates=[];lifeVisits.forEach(function(v){taken.push(v.target);});
 actors.forEach(function(n,id){if(n._lifeEligible&&!lifeVisits.has(id)&&!moving.has(id)&&n._destination===n._baseTarget&&!(n._lifeRestUntil>now))candidates.push(id);});
 var plan=L.plan({candidates:candidates,taken:taken,visits:lifeVisits.size,rand:Math.random,usable:function(p){return !navigation||navigation.clear(p,p);}});
 if(!plan)return;
 plan.visits.forEach(function(x,i){var n=actors.get(x.id);if(!n)return;lifeVisits.set(x.id,{id:x.id,target:x.spot,kind:plan.kind,phase:'out',started:now,until:now+plan.dwell,limit:plan.dwell+70000,pair:plan.pair?plan.visits[1-i].id:null});n._destination=null;});
 renderActors();
}
function lifeActivity(node,act){
 node._baseTarget=act.target||'home';
 var visit=lifeVisits.get(node.dataset.actor);
 if(visit&&node._lifeEligible&&lifeEnabled){
 if(visit.phase==='return'){node.dataset.life='return';return node._baseTarget;}
 if(visit.phase==='out'){node.dataset.life='out';return visit.target;}
 node.dataset.life=['cafe','lounge','chat'].includes(visit.kind)?visit.kind:'stroll';return visit.target;
 }
 if(visit){lifeVisits.delete(node.dataset.actor);node._destination=null;}
 delete node.dataset.life;return act.target||(known?null:'home');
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
function renderActors(){if(!ready)return;renderHandoff();renderAuditMotion();if(!known){actors.forEach(function(n){n._bubbleUntil=0;if(!n._stagePose)n._eventPoseUntil=0;});}var meeting=meetingProjection(briefMessages,root.HQWorkflow44,known);refreshMeetingLabel(meeting);var huddles=teamHuddles(config.actors,tasks,members,root.HQTeamRoles,meeting,known);actors.forEach(function(node,id){var m=members.find(function(x){return x.id===id;}),a=node._depth,status=node.querySelector('.v5-status'),act=meetingActivity(a,m,tasks,root.HQTeamRoles,known,meeting);var parent=members.find(function(x){return x.id===(a.parent||a.id);});var team=teamWork(a,tasks,config.actors,root.HQTeamRoles,known);node.dataset.teamWork=String(team.length>0&&(a.parent?team.includes(a.id):act.status==='busy'));if(!a.parent&&team.length&&act.status==='busy')act=Object.assign({},act,{target:'team:'+team[0]});var huddle=huddles[id];if(huddle&&act.status==='busy'){act=Object.assign({},act,{target:huddleTarget(huddle)});node.dataset.huddle=huddle.room;}else delete node.dataset.huddle;var baseEvidence=actorEvidence(a,tasks,briefMessages,root.HQTeamRoles,root.HQCollab,known,Date.now());node._lifeEligible=mayLifeVisit(a,parent,tasks,root.HQTeamRoles,root.HQOfficeGame,known,act,baseEvidence)&&team.length===0&&!huddle;act=Object.assign({},act,{target:lifeActivity(node,act)});node._desiredTarget=act.target;node.dataset.liveStatus=act.status;showAssignment(node,assignmentSignal(a,tasks,briefMessages,root.HQTeamRoles,root.HQCollab,known,Date.now()));updateLifeBadge(node,Date.now());node._name.dataset.liveStatus=act.status;var evidence=actorEvidence(a,tasks,briefMessages,root.HQTeamRoles,root.HQCollab,known,Date.now());node._name.dataset.evidence=evidence.kind;node._name.title=evidence.label+(evidence.text?' · '+evidence.text:'');if(a.parent){var assigned=known?roleState(actorTasks(a,tasks,root.HQTeamRoles)):'unknown';node.dataset.roleAssignment=assigned;node._name.dataset.roleAssignment=assigned;}if(!act.target)node._destination=null;if(active&&act.target&&!moving.has(id)&&node._destination!==act.target){if(moveActor(id,act.target,known&&!node.dataset.life))node._destination=act.target;}status.textContent=a.parent?'가상 역할 · 업무보드 배정 기준':!known?'상태 미확인':act.status==='busy'?'업무 진행 표시 · 실제 실행 별도 확인':'상태: '+act.status;});refreshHuddleLabels(huddles);}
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
function syncForeground(c,img){
 if(!stage||!img)return;stage.querySelectorAll('.v5511-foreground').forEach(function(n){n.remove();});
 foregroundPlan(c).forEach(function(l){var layer=img.cloneNode(false);layer.removeAttribute('id');layer.removeAttribute('data-time');layer.className='v5511-foreground';layer.hidden=false;layer.alt='';layer.setAttribute('aria-hidden','true');layer.style.clipPath=l.clip;layer.style.zIndex=String(10+Math.round(l.depthY*1000));stage.append(layer);});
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
function teamNear(c,a,b){return !!(c&&a&&b&&Math.hypot((a.x-b.x)*c.width,(a.y-b.y)*c.height)<=118);}
function activeTeamConversation(node){
 if(!known||node.dataset.teamWork!=='true'||node._walkKey||moving.has(node.dataset.actor))return false;
 var a=node._depth,parent=a.parent||a.id,own=positions.get(a.id);
 return Array.from(actors.values()).some(function(n){return n!==node&&n.dataset.teamWork==='true'&&!moving.has(n.dataset.actor)&&(n._depth.parent||n._depth.id)===parent&&teamNear(config,own,positions.get(n.dataset.actor));});
}
function moveActor(id,target,useSlot){
 if(!active||!ready||!navigation||moving.size>=2||moving.has(id)||!actors.has(id))return false;
 var start=positions.get(id),node=actors.get(id),end=(useSlot&&measuredSeat(config,id,target))||(target==='home'?node._depth:target==='role-work'?roleWorkPoint(config,navigation,node._depth):target.startsWith('huddle:')?huddleSlot(config,target.split(':')[1],Number(target.split(':')[2])):target.startsWith('team:')?(teamPoint(id,target.slice(5))||roleWorkPoint(config,navigation,node._depth)):useSlot&&arrivalSlot(id,target)||config.waypoints.find(function(w){return w.id===target;}));if(!end)return false;var occupied=Array.from(positions.entries()).filter(function(p){return p[0]!==id;}).map(function(p){return p[1];});var path=safeRoute(config,navigation,start,end,occupied);if(!path){node.dataset.travelBlocked='true';return false;}delete node.dataset.travelBlocked;if(path.length===1)return true;if(!canReservePath(config,path,Array.from(moving.values()),2)){node.dataset.travelWaiting='true';return false;}delete node.dataset.travelWaiting;
 var i=1,from=start,started=null;moving.set(id,path);node.dataset.moving='true';
 function frame(now){if(!active||(useSlot&&(!known||node._desiredTarget!==target))){moving.delete(id);delete node.dataset.moving;node._walkKey=null;node._destination=null;if(active&&known)root.requestAnimationFrame(renderActors);return;}var to=path[i];if(!to){moving.delete(id);delete node.dataset.moving;node._walkKey=null;updatePoses();renderActors();return;}if(started===null){started=now;node._walkKey=walkKey(from,to);}var len=Math.hypot((to.x-from.x)*config.width,(to.y-from.y)*config.height),duration=root.matchMedia('(prefers-reduced-motion: reduce)').matches?1:Math.max(180,len/110*1000),t=Math.min(1,(now-started)/duration),p={x:from.x+(to.x-from.x)*t,y:from.y+(to.y-from.y)*t};positions.set(id,p);node.style.left=p.x*100+'%';node.style.top=p.y*100+'%';node.style.zIndex=depth(node._depth||{},p.y);if(node._name){node._name.style.left=node.style.left;node._name.style.top=node.style.top;layoutTags();}if(t===1){from=to;started=null;i++;}root.requestAnimationFrame(frame);}
 root.requestAnimationFrame(frame);return true;
}
/* V5.4 camera: use scrollable, scaled 4:3 stage rather than stretching the art. */
function setupCamera(){
 var viewport=d.getElementById('v5MapViewport');if(!viewport)return;
 var controls=d.createElement('div');controls.className='v54-camera';controls.setAttribute('role','group');controls.setAttribute('aria-label','오피스 화면 조절');
 var scale=1,mode='fit',drag=null,pointers=new Map(),pinch=null;
 /* V6.23 — 좁은 화면에서는 하단에 떠 있는 조작(카메라·이동 카드·독)이 지도 위를 덮지 않도록
    그 높이만큼 지도 영역을 비워 둔다. 데스크톱 배치는 그대로 둔다. */
 function narrow(){return root.matchMedia?root.matchMedia('(max-width:600px)').matches:false;}
 function bottomReserve(){
  if(!narrow())return 0;
  var shellEl=viewport.parentNode,vr=viewport.getBoundingClientRect(),reserve=0;
  ['.v54-camera','.v6-shift-bar','.v54-dock-links','.v54-home-brief'].forEach(function(sel){
   Array.prototype.forEach.call(document.querySelectorAll('#hqSingleOffice '+sel),function(el){
    var st=root.getComputedStyle?root.getComputedStyle(el):null;
    if(!el.getClientRects().length||(st&&st.display==='none'))return;
    var r=el.getBoundingClientRect();if(!r.height)return;
    if(r.top>=vr.bottom||r.bottom<=vr.top)return;
    reserve=Math.max(reserve,vr.bottom-Math.min(r.top,vr.bottom)+8);
   });
  });
  return Math.min(reserve,vr.height*0.6);
 }
 var lastGeometry = '';
 function geometry(){return [viewport.clientWidth,viewport.clientHeight,bottomReserve()].join('/');}
 function size(next,anchor){
  var w=viewport.clientWidth,h=viewport.clientHeight;if(!w||!h)return;
  lastGeometry=geometry();
  var reserve=bottomReserve(),usable=Math.max(120,h-reserve);
  var old=stage.getBoundingClientRect(),vr=viewport.getBoundingClientRect(),cx=anchor?anchor.x:vr.left+w/2,cy=anchor?anchor.y:vr.top+usable/2;
  var nx=old.width?Math.max(0,Math.min(1,(cx-old.left)/old.width)):.5,ny=old.height?Math.max(0,Math.min(1,(cy-old.top)/old.height)):.5;
  scale=Math.max(1,Math.min(3,next));/* 첫 화면의 작은 지도는 언제나 칸을 채운다. */
  var cl=d.documentElement.classList,fitmode=cl.contains('look-home')&&!cl.contains('look-map-big')?'fill':mode,base=fitmode==='fill'?Math.max(w,usable*4/3):Math.min(w,usable*4/3),sw=base*scale,sh=sw*3/4;
  stage.style.width=sw+'px';stage.style.height=sh+'px';stage.style.marginLeft=Math.max(0,(w-sw)/2)+'px';
  stage.style.marginTop=(reserve?Math.max(0,(usable-sh)/2):Math.max(0,(h-sh)/2))+'px';
  if(!anchor){viewport.scrollLeft=Math.max(0,(sw-w)/2);viewport.scrollTop=Math.max(0,(sh-usable)/2);}
  else {viewport.scrollLeft=nx*sw+Math.max(0,(w-sw)/2)-(cx-vr.left);viewport.scrollTop=ny*sh+Math.max(0,(usable-sh)/2)-(cy-vr.top);}
  layoutTags();
  controls.querySelector('[data-camera=fit]').setAttribute('aria-pressed',String(mode==='fit'));controls.querySelector('[data-camera=fill]').setAttribute('aria-pressed',String(mode==='fill'));
  controls.querySelector('[data-camera=level]').textContent=Math.round(scale*100)+'%';
 }
 stage.addEventListener('hq:locate',function(event){
  var point=event.detail;
  if(!point || !Number.isFinite(point.x) || !Number.isFinite(point.y))return;
  initialized=true; mode='fill';
  size(Math.max(1.65,scale));
  var usable=viewport.clientHeight-bottomReserve();
  viewport.scrollTo({left:point.x*stage.clientWidth-viewport.clientWidth/2,
   top:point.y*stage.clientHeight-usable/2,
   behavior:root.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
 });
 function add(key,label,fn){var b=d.createElement('button');b.type='button';b.dataset.camera=key;b.textContent=label;b.addEventListener('click',fn);controls.append(b);return b;}
 add('fit','전체',function(){mode='fit';size(1);});add('fill','채우기',function(){mode='fill';size(1);});add('out','−',function(){size(scale/1.2);});
 var level=d.createElement('output');level.dataset.camera='level';level.textContent='100%';controls.append(level);add('in','+',function(){size(scale*1.2);});add('reset','초기화',function(){mode='fit';size(1);});
 shell.append(controls);viewport.tabIndex=0;viewport.setAttribute('aria-label','오피스 맵: 방향키 이동, +/− 확대, 0 초기화, F 채우기');viewport.addEventListener('keydown',function(e){if(e.target!==viewport||e.altKey||e.ctrlKey||e.metaKey||!active)return;var k=cameraKey(e.key);if(!k)return;e.preventDefault();if(k==='in')size(scale*1.2);else if(k==='out')size(scale/1.2);else if(k==='reset'){mode='fit';size(1);}else if(k==='fill'){mode=mode==='fill'?'fit':'fill';size(1);}else if(k==='left')viewport.scrollLeft-=80;else if(k==='right')viewport.scrollLeft+=80;else if(k==='up')viewport.scrollTop-=80;else if(k==='down')viewport.scrollTop+=80;});viewport.addEventListener('wheel',function(e){if(!active)return;e.preventDefault();size(scale*Math.exp(-e.deltaY*.0015),{x:e.clientX,y:e.clientY});},{passive:false});
 viewport.addEventListener('pointerdown',function(e){if(!active||e.button!==0||e.target.closest('button,[role=button]'))return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});viewport.setPointerCapture(e.pointerId);if(pointers.size===1)drag={x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};else if(pointers.size===2){var p=Array.from(pointers.values());pinch={distance:Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y),scale:scale};drag=null;}});
 viewport.addEventListener('pointermove',function(e){if(!pointers.has(e.pointerId))return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pinch&&pointers.size===2){var p=Array.from(pointers.values());if(pinch.distance>0)size(pinch.scale*Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y)/pinch.distance,{x:(p[0].x+p[1].x)/2,y:(p[0].y+p[1].y)/2});}else if(drag&&pointers.size===1){viewport.scrollLeft=drag.left+drag.x-e.clientX;viewport.scrollTop=drag.top+drag.y-e.clientY;}});
 function end(e){pointers.delete(e.pointerId);pinch=null;drag=null;}viewport.addEventListener('pointerup',end);viewport.addEventListener('pointercancel',end);viewport.addEventListener('lostpointercapture',end);
 var initialized=false;function resize(){if(!active||!viewport.clientWidth)return;if(!initialized){mode=defaultMode();initialized=true;}
  // Late startup probes must not recenter a map the user has already positioned.
  else if(lastGeometry===geometry())return;
  size(scale);}
 /* V6.23: 세로 폰에서는 지도가 화면 높이를 채우도록(가로는 지도 안에서만 이동) 시작한다.
    빈 띠 없이 읽히고, [전체] 버튼은 한눈에 보기(fit)로 돌아간다. */
 function defaultMode(){return narrow()&&root.matchMedia&&root.matchMedia('(orientation:portrait)').matches?'fill':'fit';}
 if(root.ResizeObserver){new root.ResizeObserver(resize).observe(viewport);['.v54-camera','.v6-shift-bar','.v54-dock-links'].forEach(function(sel){var el=document.querySelector('#hqSingleOffice '+sel);if(el&&el!==viewport)new root.ResizeObserver(resize).observe(el);});}
 root.addEventListener('resize',resize);root.addEventListener('orientationchange',function(){root.setTimeout(resize,250);});
 [300,1200,3000].forEach(function(t){root.setTimeout(resize,t);});
 mapView={resize:resize};
}
/* Explicit visual movement preview: not a claim of real work or presence. */
/* Compact navigation: the office is the home view, not the only way to access work. */
var dock, dockMore;
var dockPrimary=[['personalChat','내 비서'],['daily','오늘'],['asks','맡긴 일'],['reports','결과함']];
var dockSecondary=[['approval','결재함'],['meeting','회의실'],['memo','메모']];
var dockSystem=[['system','시스템 작업실 열기'],['chat','AI 작업실 채팅'],['work','AI 작업 보드'],['aireport','AI 업무성과'],['reports','개발 자료실'],['org','조직·역할'],['crew','비서 현황'],['quota','AI 한도']];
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
 root.fetch('assets/office/backgrounds/single/layout.json?v=684',{cache:'no-cache'}).then(function(r){if(!r.ok)throw Error('layout unavailable');return r.json();}).then(function(c){if(valid(c)){config=c;if(c.approved===true){addLayer(config);}else showPending('오피스 레이아웃 승인 대기');}else showPending('단층 레이아웃 검증 대기');}).catch(function(){showPending('단층 레이아웃을 불러오지 못했습니다.');});
}
if(d){if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',init);else init();}
return Object.freeze({foregroundPlan:foregroundPlan,measuredSeat:measuredSeat,cameraKey:cameraKey,teamHuddles:teamHuddles,huddleSlot:huddleSlot,reactionForTask:reactionForTask,pathConflict:pathConflict,canReservePath:canReservePath,teamNear:teamNear,auditMotionEvent:auditMotionEvent,syncAuditMotion:syncAuditMotion,teamWork:teamWork,mayLifeVisit:mayLifeVisit,assignmentSignal:assignmentSignal,linkedHandoff:linkedHandoff,meetingProjection:meetingProjection,meetingActivity:meetingActivity,actorEvidence:actorEvidence,commandTarget:commandTarget,actorActivity:actorActivity,personalRecords:personalRecords,briefData:briefData,stableFrame:stableFrame,dockCounts:dockCounts,dockViews:function(){return Array.from(new Set(dockPrimary.concat(dockSecondary,dockSystem).map(function(x){return x[0];})));},safeRoute:safeRoute,roleWorkPoint:roleWorkPoint,actorTasks:actorTasks,roleState:roleState,poseKey:poseKey,walkKey:walkKey,zoneView:zoneView,arrivalSlot:arrivalSlot,destination:destination,mood:mood,seoulHour:seoulHour,valid:valid,sync:sync,moveActor:moveActor,isActive:function(){return active;}});
});

;

/* Source: js/hq-office-work-v6.js */
/* 비서실의 실제 기록 → 오피스맵에서 보여 줄 업무 상태.
   질문 카드·업무·서버 상태 글에 적힌 것만 쓴다. 확인할 수 없는 일(예: 읽는 중)은 만들어 내지 않는다.
   derive(): { actorId: [{state,label,key,title,at,until,...}] } — 앞에 있을수록 우선. 화면은 until 이 지난 것을 건너뛴다. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HQOfficeWork = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var MIN = 60000;
  var RANK = { writing: 0, debate: 1, handoff: 2, received: 3, answered: 4, failed: 4, doing: 5, stopped: 6, waiting: 7 };
  var LABEL = { writing: '답 쓰는 중', debate: '토론 중', handoff: '일 넘기는 중', received: '질문 받음', answered: '답변 완료',
    failed: '답 실패', doing: '업무 진행', stopped: '멈춤', waiting: '회신 대기' };
  /* 이 시간이 지나면 더는 그 일을 하는 중이라고 보지 않는다. */
  var KEEP = { writing: 10 * MIN, debate: 15 * MIN, handoff: 2 * MIN, received: 90000, answered: 3 * MIN, failed: 10 * MIN };
  var BUSY_FRESH = 30 * MIN;
  var WRITING_RE = /^#(\S+) 답변 작성 중/, STOP_RE = /^멈춤 · /, HANDOFF_RE = /\[인계→([a-z0-9-]{1,20})\]\s*$/;
  var IDLE_TASK_RE = /대기 중|미완료 작업 없음/;
  function time(v) { var t = Date.parse(v); return Number.isFinite(t) ? t : null; }

  /* 서버의 '업무 중'은 끝나도 지워지지 않는 일이 많다. 최근에 갱신됐고 쉬는 중이라는 글이 없을 때만 믿는다. */
  function busyIsCurrent(m, now) {
    var at = time(m && m.updatedAt);
    return !!m && at != null && now - at < BUSY_FRESH && !IDLE_TASK_RE.test(m.task || '') && !STOP_RE.test(m.task || '');
  }

  /* o: { cards, tasks, members, now, demo, waiting(card)→[id], skip(card,id)→bool, active(card)→bool, asked(text)→[id], isFail(text), target(account,title)→actorId, debateMax } */
  function derive(o) {
    var out = Object.create(null), now = o.now, writing = {};
    var target = o.target || function (id) { return id; };
    function add(account, title, state, rec) {
      if (!account) return;
      var id = target(account, title || '');
      rec.state = state; rec.title = title || ''; rec.demo = !!o.demo;
      if (!rec.label) rec.label = LABEL[state];
      if (rec.until == null) rec.until = KEEP[state] && rec.at != null ? rec.at + KEEP[state] : Infinity;
      if (rec.until <= now) return;
      (out[id] || (out[id] = [])).push(rec);
    }
    (o.members || []).forEach(function (m) {
      var task = String(m && m.task || ''), hit = WRITING_RE.exec(task), at = time(m && m.updatedAt);
      if (hit && m.status === 'working') writing[m.id] = { ref: hit[1], at: at };
      else if (STOP_RE.test(task)) add(m.id, '', 'stopped', { key: 'stop-' + m.id, at: at, note: task });
    });
    (o.cards || []).forEach(function (c) {
      if (c.cancelled) return;
      var title = c.text || '', entries = c.entries || [], q = c.question;
      var asks = (q ? [{ message: q, seq: -1, kind: 'ask' }] : []).concat(entries.filter(function (e) { return e.kind !== 'answer' && e.kind !== 'summary'; }));
      var answers = entries.filter(function (e) { return e.kind === 'answer' || e.kind === 'summary'; });
      if (c.summary && answers.indexOf(c.summary) < 0) answers = answers.concat(c.summary);
      function lastAsk(id) { return asks.filter(function (e) { return o.asked(e.message.text).indexOf(id) >= 0; }).pop() || null; }
      function lastAnswer(id) { return answers.filter(function (e) { return String(e.message.authorId) === id; }).pop() || null; }
      var ids = {};
      asks.concat(answers).forEach(function (e) { ids[String(e.message.id)] = 1; });

      Object.keys(writing).forEach(function (id) {
        var w = writing[id];
        if (!ids[w.ref] || w.used) return;
        w.used = true;
        var ask = lastAsk(id);
        add(id, title, 'writing', { key: 'write-' + w.ref, at: w.at, debate: talking(), label: ask && ask.kind === 'summary-request' ? '종합 쓰는 중' : undefined });
      });
      /* 토론: 지훈이 연 뒤 결론이 나거나 정해진 횟수를 채울 때까지, 마지막 글이 최근일 때만 */
      function debaters() {
        var head = /^(?:\[개인 업무\]\s*)?\[토론 #[^\]·]+·\s*([^\]]+)\]/.exec(String(c.debate.message.text || '').replace(/^\s*(?:@\S+\s+)+/, ''));
        var names = o.debateNames || {}, list = Object.keys(names).filter(function (id) { return head && head[1].split('→').some(function (n) { return n.trim() === names[id]; }); });
        if (list.length < 2) list = o.asked(c.debate.message.text).slice(0, 2);
        answers.forEach(function (e) { var id = String(e.message.authorId); if (e.debate && list.indexOf(id) < 0) list.push(id); });
        return list;
      }
      function lastDebateAt() {
        return answers.reduce(function (t, e) { return e.debate && e.seq > c.debate.seq ? Math.max(t, time(e.message.at) || 0) : t; }, time(c.debate.message.at) || 0);
      }
      function talking() { return !!(c.debate && !c.debate.concluded && c.debate.turns < (o.debateMax || 6) && now - lastDebateAt() < KEEP.debate); }
      var active = !o.active || o.active(c);
      if (active && talking()) {
        var pair = debaters();
        pair.forEach(function (id) { add(id, title, 'debate', { key: 'debate-' + c.id, at: lastDebateAt(), debate: true, peers: pair.filter(function (p) { return p !== id; }) }); });
      }
      /* 막 올린 답: 넘김 · 완료 · 실패 */
      (c.answeredBy || []).forEach(function (id) {
        var a = lastAnswer(id); if (!a) return;
        var at = time(a.message.at), ask = lastAsk(id), hand = HANDOFF_RE.exec(String(a.message.text || '').trim());
        if (at == null || (ask && ask.seq > a.seq)) return;
        if (o.isFail(a.text)) add(id, title, 'failed', { key: 'fail-' + a.message.id, at: at });
        else if (hand) {
          add(id, title, 'handoff', { key: 'hand-' + a.message.id, at: at, peer: target(hand[1], title) });
        } else add(id, title, 'answered', { key: 'done-' + a.message.id, at: at, label: a.kind === 'summary' ? '종합 완료' : a.conclusion ? '결론 냄' : undefined });
      });
      if (!active || !q) return;
      /* 아직 답이 없는 사람: 첫 질문(카드의 대기 목록) + 답한 뒤에 다시 물은 것 */
      var pend = o.waiting(c).slice();
      (c.answeredBy || []).forEach(function (id) {
        var ask = lastAsk(id), a = lastAnswer(id);
        if (ask && a && ask.seq > a.seq && pend.indexOf(id) < 0 && !o.skip(c, id)) pend.push(id);
      });
      pend.forEach(function (id) {
        var ask = lastAsk(id) || { message: q, kind: 'ask' }, at = time(ask.message.at), team = o.asked(ask.message.text).length > 1;
        if (ask.kind === 'debate' && talking()) return;
        var handed = /^\[회신 #[^\]]+\]\s*\[인계 · /.test(String(ask.message.text || '').replace(/^\[개인 업무\]\s*/, '').trim());
        var sum = ask.kind === 'summary-request', key = 'ask-' + ask.message.id;
        if (at != null) add(id, title, 'received', { key: key, at: at, team: team, label: handed ? '인계 받음' : sum ? '종합 요청 받음' : undefined });
        add(id, title, 'waiting', { key: key, at: at, team: team });
      });
    });
    Object.keys(writing).forEach(function (id) {
      if (!writing[id].used) add(id, '', 'writing', { key: 'write-' + writing[id].ref, at: writing[id].at });
    });
    (o.tasks || []).forEach(function (t) {
      if (t.status === 'doing' && t.assigneeId) add(t.assigneeId, t.title, 'doing', { key: 'task-' + t.id, at: null });
    });
    Object.keys(out).forEach(function (id) {
      out[id].sort(function (a, b) { return RANK[a.state] - RANK[b.state] || (b.at || 0) - (a.at || 0); });
    });
    return out;
  }
  function pick(list, now) {
    for (var i = 0; i < (list || []).length; i++) if (list[i].until > now) return list[i];
    return null;
  }
  return Object.freeze({ derive: derive, pick: pick, busyIsCurrent: busyIsCurrent, LABEL: LABEL, KEEP: KEEP });
});

;

/* Source: js/hq-office-v6.js */
/*!
 * HQ Office Map v6 — 목업 (mockup)
 *  · assets/office/layout-slots.json 59개 바닥 슬롯 기반 점유 (58석 + 사내카페 고정 NPC 1석)
 *  · 1슬롯 1명 · 점유 중이면 같은 존의 빈 다음 슬롯 · 정원 초과 시 복도/출입구 대기
 *  · 서울 시간 일과 연출 (rnd #666 시간표) — 실제 상태(working/busy/meeting/approval)가 항상 우선
 *  · 캐릭터당 흰 상태칩 1개 (모델/역할 아이콘 + 이름 + 상태 한 단어) · 말풍선 화면 전체 동시 1개
 *  · 사내카페 고정 NPC '바리스타' (08:30~19:00, 상태 칩·%·업무/결재 집계 제외, 이름표만)
 *  · ?office=debug (또는 ?debug=1) 로 59개 슬롯 점·id·존 경계 오버레이
 *
 * main 미병합 목업입니다. DOM 상태를 서버에 쓰지 않습니다.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HQOfficeV6 = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var VERSION = '6.0.0-mockup.1';
  var TIME_ZONE = 'Asia/Seoul';
  var MAP_W = 1448, MAP_H = 1086;
  var LEADERS = ['jihun', 'gpt', 'pickle1', 'pickle2', 'claude', 'notion', 'gemini'];
  var NIGHT_CORE = ['pickle1', 'pickle2'];
  var NIGHT_AI = [['claude', 'notion'], ['gemini', 'gpt']];
  var TEAMS = [
    { id: 'gpt', label: '이음 기획·디자인팀', members: ['gpt', 'gpt.plan', 'gpt.ux'], room: 'small_a' },
    { id: 'claude', label: '클로 개발팀', members: ['claude', 'claude.fe', 'claude.be'], room: 'small_a' },
    { id: 'pickle1', label: '아리 인프라팀', members: ['pickle1', 'pickle1.infra'], room: 'small_b' },
    { id: 'pickle2', label: '피클 운영지원팀', members: ['pickle2', 'pickle2.life'], room: 'small_b' }
  ];
  var EMOTION = {
    approval: ['결재', 'review', '결재를 기다리고 있어요. 📋'],
    quota_limited: ['한도 소진', 'blocked', '사용 한도에 도달했어요. ⏸️'],
    qa_passed: ['검수 통과', 'done', '검수를 통과했어요! 😊'],
    qa_failed: ['검수 보완', 'blocked', '보완할 항목을 확인했어요. 🔎'],
    responding: ['응답 중', 'working', '답변을 작성하고 있어요. ✍️']
  };
  var LIVE_LABEL = {
    quota_limited: '한도 소진', qa_passed: '검수 통과', qa_failed: '검수 보완', responding: '응답 중',
    working: '업무', busy: '업무', doing: '업무', reporting: '보고', review: '검토',
    meeting: '회의', approval: '결재', idle: '대기', away: '자리 비움', offline: '오프라인'
  };
  /* 상태 칩은 '상태 한 단어'만 쓴다 — '연출·' 접두와 % 는 칩 글자에서 뺀다(툴팁으로만). */
  var STATUS_WORD = {
    '업무': '업무', '보고': '보고', '검토': '검토', '회의': '회의', '결재': '결재',
    '대기': '대기', '자리 비움': '외출', '오프라인': '오프라인', '퇴근': '퇴근',
    '점심': '점심', '아침 회의': '회의', '팀 회의': '회의', '야간 당직': '당직',
    '커피': '커피', '휴식': '휴식', '자료': '자료', '자료 확인': '자료', '환기': '환기',
    '잡담': '잡담', '대화': '잡담'
  };
  /* 상태 칩을 숨길 계정 — '피클2 일상지원'은 이름표가 겹치고 정보량이 낮아 칩을 띄우지 않는다. */
  var CHIP_HIDDEN = { 'pickle2.life': true };
  /* 사내카페 고정 NPC — AI 가 아니며 상태 칩·%·업무/결재 집계에서 제외한다. */
  var BARISTA = {
    id: 'barista', name: '바리스타', slotId: 'npc.barista',
    from: 510, to: 1140,                 /* 08:30~19:00 근무 */
    orderSlots: ['cafe.order.2'],        /* 주문 슬롯 2에 손님이 오면 서빙 */
    serveMs: 2400, serveFrameMs: 300,
    art: 'assets/plush-v3/characters/barista/',
    idle: 'idle/front/01.webp',
    serve: ['cafe/serve-tray/01.webp', 'cafe/serve-latte/01.webp', 'cafe/hold-mug/01.webp'],
    height: 0.100
  };
  function baristaOnDuty(minute) {
    var m = ((minute % 1440) + 1440) % 1440;
    return m >= BARISTA.from && m < BARISTA.to;
  }
  function statusWord(label) {
    var s = String(label == null ? '업무' : label).trim();
    if (STATUS_WORD[s]) return STATUS_WORD[s];
    if (s.indexOf('회의') >= 0) return '회의';
    if (s.indexOf('당직') >= 0) return '당직';
    if (s.indexOf('점심') >= 0) return '점심';
    if (s.indexOf('커피') >= 0) return '커피';
    if (s.indexOf('잡담') >= 0 || s.indexOf('대화') >= 0) return '잡담';
    if (s.indexOf('자료') >= 0) return '자료';
    return s.split(/[·,/]/)[0] || '업무';
  }
  var PHASE_LABEL = {
    night: '야간 당직', prework: '출근 전', arrive: '출근', work: '업무',
    lead_meeting: '리드 아침 회의', lunch: '점심', team_meeting: '팀 회의',
    leave: '퇴근', off: '퇴근 완료'
  };
  /* rnd #666 시간표. from 포함 ~ to 미포함 (분). */
  var ROUTINE = [
    { from: 0, to: 480, phase: 'night' },        // 00:00~08:00 야간 당직
    { from: 480, to: 520, phase: 'prework' },    // 08:00~08:40 출근 전
    { from: 520, to: 560, phase: 'arrive' },     // 08:40~09:20 개인별 랜덤 출근
    { from: 560, to: 600, phase: 'work' },       // 09:20~10:00 전원 업무존
    { from: 600, to: 615, phase: 'lead_meeting' },// 10:00~10:15 리드 7명 아침 회의
    { from: 615, to: 720, phase: 'work' },       // 10:15~12:00
    { from: 720, to: 775, phase: 'lunch' },      // 12:00~12:55
    { from: 775, to: 900, phase: 'work' },       // 12:55~15:00
    { from: 900, to: 920, phase: 'team_meeting' },// 15:00~15:20 팀 회의
    { from: 920, to: 1080, phase: 'work' },      // 15:20~18:00
    { from: 1080, to: 1150, phase: 'leave' },    // 18:00~19:10 개인별 랜덤 퇴근
    { from: 1150, to: 1320, phase: 'off' },      // 19:10~22:00
    { from: 1320, to: 1440, phase: 'night' }     // 22:00~08:00 야간 당직
  ];

  /* ── utils ─────────────────────────────────────────────── */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hhmm(minute) {
    var m = ((Math.round(minute) % 1440) + 1440) % 1440;
    return pad(Math.floor(m / 60)) + ':' + pad(m % 60);
  }
  function parseMinute(text) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim());
    if (!m) return null;
    var h = Number(m[1]), mi = Number(m[2]);
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  }
  function hash(text) {
    var h = 2166136261;
    for (var i = 0; i < String(text).length; i++) { h ^= String(text).charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function seeded(seed, index) { return (hash(seed + ':' + index) % 10000) / 10000; }
  function kstMinute(date) {
    try {
      var p = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date || new Date());
      var h = 0, m = 0;
      p.forEach(function (x) { if (x.type === 'hour') h = Number(x.value); if (x.type === 'minute') m = Number(x.value); });
      return h * 60 + m;
    } catch (e) { var d = date || new Date(); return d.getHours() * 60 + d.getMinutes(); }
  }
  function kstDayKey(date) {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(date || new Date()); }
    catch (e) { return '1970-01-01'; }
  }
  function phaseAt(minute) {
    var m = ((minute % 1440) + 1440) % 1440;
    for (var i = 0; i < ROUTINE.length; i++) if (m >= ROUTINE[i].from && m < ROUTINE[i].to) return ROUTINE[i];
    return ROUTINE[0];
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function dist(ax, ay, bx, by) { return Math.hypot((ax - bx) * MAP_W, (ay - by) * MAP_H); }

  /* ── 일과 → 목적지 ─────────────────────────────────────── */
  function buildContext(config, slots, dayKey) {
    var desk = {}, confSlot = {}, slotById = {};
    slots.forEach(function (s) {
      slotById[s.id] = s;
      if (s.member) {
        if (s.zone === 'work' || s.zone === 'ceo' || s.zone === 'ops') desk[s.member] = s;
        if (s.zone === 'main_conf') confSlot[s.member] = s;
      }
    });
    var team = TEAMS[hash(dayKey + ':team') % TEAMS.length];
    var nightAi = NIGHT_AI[hash(dayKey + ':night') % NIGHT_AI.length];
    var arrival = {}, leave = {};
    (config.actors || []).forEach(function (a) {
      arrival[a.id] = 520 + (hash(dayKey + ':arrive:' + a.id) % 41);      // 08:40~09:20
      leave[a.id] = 1080 + (hash(dayKey + ':leave:' + a.id) % 71);        // 18:00~19:10
    });
    return {
      config: config, slots: slots, slotById: slotById, desk: desk, confSlot: confSlot,
      team: team, nightAi: nightAi, arrival: arrival, leave: leave, dayKey: dayKey,
      sessions: teamSessions(dayKey)
    };
  }
  /* 팀 단위 작업 세션(연출): 업무 시간 중 팀이 돌아가며 소회의실·대회의실로 가서 같이 일한다.
     세 번째 세션마다 대회의실, 나머지는 팀 전용 소회의실. 날짜별로 팀 순서가 바뀐다. */
  var SESSION_TIMES = [[630, 655], [675, 700], [800, 830], [850, 875], [960, 990], [1010, 1035], [1050, 1075]];
  function teamSessions(dayKey) {
    var base = hash(dayKey + ':sessions') % TEAMS.length;
    return SESSION_TIMES.map(function (t, i) {
      var team = TEAMS[(base + i) % TEAMS.length];
      var big = i % 3 === 2;
      return { from: t[0], to: t[1], team: team, room: big ? 'main_conf' : team.room, label: big ? '팀 작업' : '팀 회의' };
    });
  }
  function sessionFor(id, minute, ctx) {
    var list = ctx.sessions || [];
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if (minute >= s.from && minute < s.to && s.team.members.indexOf(id) >= 0) return s;
    }
    return null;
  }
  function workIntent(id, ctx) {
    var s = ctx.desk[id];
    if (s) return { zone: s.zone, kind: 'work', slotId: s.id, label: '업무' };
    return { zone: 'work', kind: 'work', label: '업무' };
  }
  function routineIntent(id, minute, ctx) {
    var phase = phaseAt(minute).phase;
    if (phase === 'night') {
      if (NIGHT_CORE.indexOf(id) >= 0) return workIntent(id, ctx);
      if (ctx.nightAi.indexOf(id) >= 0) return { zone: 'lounge', kind: 'rest', label: '야간 당직' };
      return null;
    }
    /* 피클1·피클2는 상시 운영 담당: 출근 전·퇴근 후에도 자리를 지켜 빈 사무실이 되지 않게 한다. */
    var core = NIGHT_CORE.indexOf(id) >= 0;
    if (phase === 'prework') return core ? workIntent(id, ctx) : null;
    if (phase === 'arrive') return (core || minute >= ctx.arrival[id]) ? workIntent(id, ctx) : null;
    if (phase === 'work') {
      var ses = sessionFor(id, minute, ctx);
      if (ses) return { zone: ses.room, kind: 'meeting', label: ses.label, team: ses.team.id };
      return workIntent(id, ctx);
    }
    if (phase === 'lead_meeting') {
      if (LEADERS.indexOf(id) < 0) return workIntent(id, ctx);
      var s = ctx.confSlot[id];
      return s ? { zone: 'main_conf', kind: 'meeting', slotId: s.id, label: '아침 회의' }
               : { zone: 'main_conf', kind: 'meeting', label: '아침 회의' };
    }
    if (phase === 'lunch') {
      var toCafe = hash(ctx.dayKey + ':lunch:' + id) % 2 === 0;
      return { zone: toCafe ? 'cafe' : 'lounge', kind: toCafe ? 'cafe' : 'rest', label: '점심' };
    }
    if (phase === 'team_meeting') {
      if (ctx.team.members.indexOf(id) >= 0) return { zone: ctx.team.room, kind: 'meeting', label: '팀 회의' };
      return workIntent(id, ctx);
    }
    if (phase === 'leave') return (core || minute < ctx.leave[id]) ? workIntent(id, ctx) : null;
    return core ? workIntent(id, ctx) : null; // off: 상시 운영만 남음
  }
  /* ── 소품·이벤트 아이콘 (assets/plush-v3/props, 피클1 알파 정리본) ──────────── */
  var PROP_DIR = 'assets/plush-v3/props/';
  var MICRO_PROP = { research: 'folder', note: 'notebook', tea: 'mug', snack: 'donuts', coffee: 'takeaway-cup', lounge: 'mug', print: 'folder', window: 'phone', chat: 'notebook', report: 'clipboard' };
  var MICRO_EVENT = { coffee: 'break', lounge: 'break', print: 'memo', window: 'location', chat: 'chat', report: 'report', reply: 'talk' };
  /* 손에 드는 소품: 지금 하는 일을 한눈에 보이게. 자기 책상 업무 중에는 모니터가 있으니 없음. */
  function propFor(id, intent, temp, phase) {
    if (temp && MICRO_PROP[temp.action]) return MICRO_PROP[temp.action];
    if (!intent) return null;
    if (intent.visit) return { handoff: 'folder', answered: 'clipboard', received: 'notebook' }[intent.work] || null;
    if (intent.kind === 'meeting') return null; /* 탁자에 앉아 있으니 노트북을 공중에 띄우지 않는다 */
    if (intent.label === '결재') return 'paper-stack';
    if (intent.zone === 'cafe') return phase === 'lunch' ? 'tray' : 'latte';
    if (intent.zone === 'lounge') return phase === 'lunch' ? 'donuts' : 'mug';
    if (phase === 'night' && intent.kind === 'work' && id === 'pickle1') return 'flashlight';
    return null;
  }
  function propUrl(id) { return id ? PROP_DIR + id + '.webp' : ''; }
  function eventUrl(id) { return id ? PROP_DIR + 'event/' + id + '.webp' : ''; }
  /* 대표의 수동 출근/퇴근 버튼(연출). 'in' = 아직 안 온 사람도 자리로, 'out' = 상시 운영만 남기고 퇴근.
     점심·회의처럼 이미 정해진 일과는 'in' 에서도 그대로 둔다. 실제 상태는 resolveIntent 에서 여전히 우선. */
  function shiftIntent(id, staged, mode, ctx) {
    if (mode === 'brief') return { zone: 'main_conf', kind: 'meeting', label: '소집' };
    if (mode === 'desk') return workIntent(id, ctx);
    if (mode === 'break') { var cafe = hash(ctx.dayKey + ':break:' + id) % 2 === 0; return { zone: cafe ? 'cafe' : 'lounge', kind: cafe ? 'cafe' : 'rest', label: '휴식' }; }
    if (mode === 'in') return staged || workIntent(id, ctx);
    if (mode === 'out') return NIGHT_CORE.indexOf(id) >= 0 ? workIntent(id, ctx) : null;
    return staged;
  }
  /* 실제 상태가 연출보다 우선. unknown/auto 이면 연출안을 그대로 쓴다. */
  function resolveIntent(id, live, staged, ctx) {
    if (!live || live === 'auto' || live === 'unknown') return staged;
    if (live === 'offline') return null;
    if (live === 'meeting') return { zone: 'main_conf', kind: 'meeting', label: LIVE_LABEL.meeting, real: true };
    if (live === 'approval') { return { zone: 'ceo', kind: 'work', label: LIVE_LABEL.approval, real: true }; }
    if (live === 'idle') return { zone: 'lounge', kind: 'rest', label: LIVE_LABEL.idle, real: true };
    if (live === 'away') return { zone: 'cafe', kind: 'rest', label: LIVE_LABEL.away, real: true };
    /* 실제로 업무 중이면 팀 작업 세션 자리(회의실)에서 일해도 된다 — 상태 글자는 실제 값. */
    if (staged && staged.team) return { zone: staged.zone, kind: 'meeting', label: LIVE_LABEL[live] || '업무', team: staged.team, real: true };
    var s = ctx.desk[id];
    return s ? { zone: s.zone, kind: 'work', slotId: s.id, label: LIVE_LABEL[live] || '업무', real: true }
             : { zone: 'work', kind: 'work', label: LIVE_LABEL[live] || '업무', real: true };
  }

  /* ── 1슬롯 1명 점유 엔진 ───────────────────────────────── */
  function zoneMap(slots) {
    var m = {};
    slots.forEach(function (s) {
      /* 고정 NPC 자리는 사람이 쓰는 좌석이 아니다 — 배정 대상에서 뺀다. */
      if (s.kind === 'npc') return;
      (m[s.zone] || (m[s.zone] = [])).push(s);
    });
    return m;
  }
  function zoneCenter(list) {
    var x = 0, y = 0;
    list.forEach(function (s) { x += s.x; y += s.y; });
    return { x: x / list.length, y: y / list.length };
  }
  function nearestSlot(list, p, taken, forId) {
    var best = null, bestD = Infinity;
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if (taken[s.id]) continue;
      /* 남의 책상에는 앉지 않는다(대표실 결재 때 지훈 자리를 차지하던 문제). 회의 좌석은 서로 빌려 쓴다. */
      if (s.kind === 'work' && s.member && s.member !== forId) continue;
      var d = dist(s.x, s.y, p.x, p.y);
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }
  /**
   * intents: {actorId: {zone, kind, slotId?, label}}
   * prev: {actorId: {x,y, slotId}}
   * 반환: {actorId: {slot, overflow, intendedZone}}
   */
  function assignSlots(actors, intents, slots, prev, byZone) {
    var map = byZone || zoneMap(slots);
    var taken = {}, out = {};
    var pool = actors.filter(function (a) { return intents && intents[a.id]; });
    pool.sort(function (a, b) {
      var ai = LEADERS.indexOf(a.id), bi = LEADERS.indexOf(b.id);
      var ap = intents[a.id].slotId ? 0 : 1, bp = intents[b.id].slotId ? 0 : 1;
      if (ap !== bp) return ap - bp;
      if (ai !== bi) return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
      return String(a.id).localeCompare(String(b.id));
    });
    function place(a, slot, overflow) {
      taken[slot.id] = a.id;
      out[a.id] = { slot: slot, overflow: !!overflow, intendedZone: intents[a.id].zone };
    }
    /* 1) 지난 틱에 쓰던 슬롯을 그대로 유지 (떨림 방지) */
    pool.forEach(function (a) {
      var want = intents[a.id], p = prev && prev[a.id];
      if (!p || !p.slotId || taken[p.slotId]) return;
      var s = null;
      for (var i = 0; i < slots.length; i++) if (slots[i].id === p.slotId) { s = slots[i]; break; }
      if (s && s.zone === want.zone && (!want.slotId || want.slotId === s.id)) place(a, s, false);
    });
    /* 2) 지정 슬롯 → 같은 존 최근접 빈 슬롯 → 인접 복도/출입구 대기 */
    pool.forEach(function (a) {
      if (out[a.id]) return;
      var want = intents[a.id];
      var list = map[want.zone] || [];
      var pick = null;
      if (want.slotId && !taken[want.slotId]) {
        for (var i = 0; i < list.length; i++) if (list[i].id === want.slotId) { pick = list[i]; break; }
      }
      if (!pick) {
        list.forEach(function (s) { if (!pick && !taken[s.id] && s.member === a.id) pick = s; });
      }
      if (!pick) {
        var p = (prev && prev[a.id]) || { x: a.x, y: a.y };
        pick = nearestSlot(list, p, taken, a.id);
      }
      if (!pick) {
        /* 정원 초과 → 존 중심에서 가까운 복도, 그다음 출입구 */
        var center = list.length ? zoneCenter(list) : { x: a.x, y: a.y };
        pick = nearestSlot(map.corridor || [], center, taken) || nearestSlot(map.entry || [], center, taken);
        if (pick) { place(a, pick, true); return; }
        if (list.length) { place(a, list[0], true); }
        return;
      }
      place(a, pick, pick.zone !== want.zone);
    });
    return out;
  }

  /* ── 상태칩 충돌 회피 ──────────────────────────────────── */
  function overlaps(a, b, pad) {
    var p = pad || 0.5;
    return a.left < b.right - p && a.right > b.left + p && a.top < b.bottom - p && a.bottom > b.top + p;
  }
  /** 두 사각형이 gap 보다 가까운지(맞닿음 포함) — 칩 사이 최소 간격 보장용. */
  function near(a, b, gap) {
    var g = gap == null ? 2 : gap;
    return a.left < b.right + g && a.right > b.left - g && a.top < b.bottom + g && a.bottom > b.top - g;
  }
  /**
   * boxes: [{id, x, y, w, h, priority}]  (x,y = 희망 중심)
   * stage: {w,h}
   * 반환: {id: {left, top, right, bottom}} — 0겹침을 우선하고, 불가능하면 최소 겹침.
   */
  function layoutChips(boxes, stage, opts) {
    var o = opts || {}, pad = o.pad || 1, maxR = o.maxRadius || 44;
    /* 칩 사이 최소 간격 — QA P2의 '0.7~0.9px 맞닿음'을 없애려면 후보 사각형끼리 최소 gap 만큼 띄운다. */
    var gap = o.gap == null ? 2 : o.gap;
    var placed = {}, out = {};
    /* 아래쪽(발이 낮은) 칩을 먼저 고정하고 위쪽 칩이 그 위로 올라가게 한다 —
       같은 줄 책상 옆 칩이 서로 맞닿지 않게 하는 편이 낮은 칩부터 쌓는 쪽이 안정적이다. */
    var order = boxes.slice().sort(function (a, b) {
      if ((b.priority || 0) !== (a.priority || 0)) return (b.priority || 0) - (a.priority || 0);
      if (a.y !== b.y) return b.y - a.y;
      return String(a.id).localeCompare(String(b.id));
    });
    var radii = [0, 2, 3, 4, 5, 6, 8, 10, 12, 15, 18, 21, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 66, 72];
    var angles = [270, 90, 180, 0, 300, 240, 60, 120, 315, 225, 45, 135];
    order.forEach(function (b) {
      var bestZero = null, zeroR = Infinity, bestAny = null, bestScore = Infinity;
      for (var ri = 0; ri < radii.length; ri++) {
        var r = radii[ri];
        if (r > maxR) break;
        for (var ai = 0; ai < angles.length; ai++) {
          var rad = angles[ai] * Math.PI / 180;
          var cx = b.x + Math.cos(rad) * r, cy = b.y + Math.sin(rad) * r;
          var rect = { left: cx - b.w / 2, top: cy - b.h / 2, right: cx + b.w / 2, bottom: cy + b.h / 2 };
          if (rect.left < pad || rect.top < pad || rect.right > stage.w - pad || rect.bottom > stage.h - pad) continue;
          var hit = 0;
          for (var id in placed) if (near(rect, placed[id], gap)) hit++;
          if (hit === 0) {
            if (r < zeroR) { zeroR = r; bestZero = rect; }
          } else if (hit * 1000 + r < bestScore) {
            bestScore = hit * 1000 + r; bestAny = rect;
          }
        }
        if (bestZero && r >= zeroR) break; // 더 먼 반경은 볼 필요 없음
      }
      var chosen = bestZero || bestAny || { left: clamp(b.x - b.w / 2, pad, stage.w - b.w - pad), top: clamp(b.y - b.h / 2, pad, stage.h - b.h - pad), right: 0, bottom: 0 };
      chosen.right = chosen.left + b.w; chosen.bottom = chosen.top + b.h;
      placed[b.id] = chosen; out[b.id] = chosen;
    });
    return out;
  }

  /* ── 말풍선 1개 큐 ─────────────────────────────────────── */
  function BubbleQueue(opts) {
    this.max = (opts && opts.max) || 1;
    this.items = [];
    this.seen = {};
    this.current = null;
    this.until = 0;
    this.lastIdle = 9000;
    this.ttl = (opts && opts.ttl) || 4200;
  }
  BubbleQueue.prototype.push = function (item) {
    if (!item || !item.id || this.seen[item.id]) return false;
    this.seen[item.id] = 1;
    var keys = Object.keys(this.seen);
    if (keys.length > 300) delete this.seen[keys[0]];
    this.items.push(item);
    this.items.sort(function (a, b) { return (b.priority || 0) - (a.priority || 0) || (a.at || 0) - (b.at || 0); });
    if (this.items.length > 24) this.items.length = 24;
    return true;
  };
  BubbleQueue.prototype.tick = function (now) {
    if (this.current && now >= this.until) { this.current = null; this.lastIdle = now; }
    if (this.current) return this.current;
    if (now - this.lastIdle < 1200) return null;
    /* 너무 오래 밀린 연출 말풍선(15초+)은 버려 대화 흐름이 꼬이지 않게 한다. */
    while (this.items.length && (this.items[0].priority || 0) <= 2 && this.items[0].at && now - this.items[0].at > 15000) this.items.shift();
    var next = this.items.shift();
    if (!next) return null;
    this.current = next;
    this.until = now + (next.ttl || this.ttl);
    return next;
  };

  /* ── 경로 (waypoint A*) ───────────────────────────────── */
  function segRect(a, b, box) {
    /* box: [x1,y1,x2,y2] 정규화. 선분이 사각형을 지나면 true (slab). */
    var dx = b.x - a.x, dy = b.y - a.y;
    var t0 = 0, t1 = 1;
    var p = [-dx, dx, -dy, dy];
    var q = [a.x - box[0], box[2] - a.x, a.y - box[1], box[3] - a.y];
    for (var i = 0; i < 4; i++) {
      if (Math.abs(p[i]) < 1e-9) { if (q[i] < 0) return false; continue; }
      var t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
      else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
    return true;
  }
  function cross(a, b, c) { return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); }
  function segSeg(a, b, w) {
    var c = { x: w[0], y: w[1] }, d = { x: w[2], y: w[3] };
    return cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0;
  }
  function insideBox(p, bx, s) { return p.x > bx[0] - s && p.x < bx[2] + s && p.y > bx[1] - s && p.y < bx[3] + s; }
  /* obstacles: {bbox:[x1,y1,x2,y2]} 가구 또는 {seg:[x1,y1,x2,y2]} 유리벽(문 자리는 비어 있음). */
  function clearLine(a, b, obstacles, shrink) {
    var s = shrink == null ? 0.004 : shrink;
    for (var i = 0; i < obstacles.length; i++) {
      if (obstacles[i].seg) { if (segSeg(a, b, obstacles[i].seg)) return false; continue; }
      var bx = obstacles[i].bbox || obstacles[i];
      if (!bx) continue;
      if (segRect(a, b, [bx[0] - s, bx[1] - s, bx[2] + s, bx[3] + s])) return false;
    }
    return true;
  }
  /* edges 가 null 이면 서로 보이는 길목끼리 자동으로 잇는다(nav 방식). 결과는 nav 객체에 한 번만 계산해 둔다. */
  function navLinks(nav) {
    if (nav._links) return nav._links;
    var obs = navObstacles(nav), w = nav.waypoints, out = [];
    for (var i = 0; i < w.length; i++) for (var j = i + 1; j < w.length; j++) if (clearLine(w[i], w[j], obs)) out.push([w[i].id, w[j].id]);
    return (nav._links = out);
  }
  function navObstacles(nav) { return nav._obs || (nav._obs = (nav.walls || []).concat(nav.boxes || [])); }
  function navRoute(start, end, nav) {
    /* 의자는 테이블 bbox 와 조금 겹칠 수 있다 — 출발·도착 지점을 품은 가구만 그 사람에게 무시한다. */
    var obs = navObstacles(nav).filter(function (o) { return o.seg || !(insideBox(start, o.bbox, 0.004) || insideBox(end, o.bbox, 0.004)); });
    return buildRoute(start, end, nav.waypoints, navLinks(nav), obs);
  }
  function buildRoute(start, end, waypoints, edges, obstacles) {
    if (dist(start.x, start.y, end.x, end.y) < 6 || clearLine(start, end, obstacles)) return [start, end];
    var nodes = { '@s': start, '@e': end }, adj = {}, i, j;
    waypoints.forEach(function (w) { nodes[w.id] = { x: w.x, y: w.y, id: w.id }; });
    Object.keys(nodes).forEach(function (k) { adj[k] = []; });
    function link(a, b) {
      if (!clearLine(nodes[a], nodes[b], obstacles)) return;
      if (adj[a].indexOf(b) < 0) adj[a].push(b);
      if (adj[b] && adj[b].indexOf(a) < 0) adj[b].push(a);
    }
    waypoints.forEach(function (w) {
      if (clearLine(start, w, obstacles)) { adj['@s'].push(w.id); adj[w.id].push('@s'); }
      if (clearLine(w, end, obstacles)) { adj[w.id].push('@e'); adj['@e'].push(w.id); }
    });
    (edges || []).forEach(function (e) {
      if (nodes[e[0]] && nodes[e[1]]) link(e[0], e[1]);
    });
    var open = { '@s': 0 }, cost = { '@s': 0 }, prev = {}, done = {};
    while (Object.keys(open).length) {
      var cur = null, best = Infinity;
      Object.keys(open).forEach(function (k) { if (open[k] < best) { best = open[k]; cur = k; } });
      if (cur === '@e') break;
      delete open[cur]; done[cur] = 1;
      (adj[cur] || []).forEach(function (n) {
        if (done[n] || !nodes[n]) return;
        var c = cost[cur] + dist(nodes[cur].x, nodes[cur].y, nodes[n].x, nodes[n].y);
        if (c < (cost[n] == null ? Infinity : cost[n])) { cost[n] = c; prev[n] = cur; open[n] = c; }
      });
    }
    if (cost['@e'] == null) return [start, end];
    var path = [end], k = '@e';
    while (prev[k]) { k = prev[k]; path.unshift(nodes[k]); } /* 사슬 끝이 '@s'(출발점)라 따로 더하지 않는다 */
    return path;
  }

  /* ── 스프라이트 ───────────────────────────────────────── */
  var POSE_PATHS = {
    'idle/front': 'idle/front/01.webp', 'idle/back': 'idle/back/01.webp', 'idle/right': 'idle/right/01.webp',
    'work/type': 'work/type/01.webp', 'work/sit': 'work/sit/01.webp', 'work/present': 'work/present/01.webp',
    'rest/sofa': 'rest/sofa/01.webp', 'rest/talk': 'rest/talk/01.webp', 'rest/drink': 'rest/drink/01.webp',
    'rest/chair': 'rest/sofa/01.webp',
    'walk/right': 'walk/right/01.webp', 'walk/left': 'walk/right/01.webp',
    'walk/front': 'walk/front/01.webp', 'walk/back': 'walk/back/01.webp'
  };
  /* 포즈 세트가 일부만 있는 신규 아트 — 없는 포즈는 보유한 idle/front 로 대체 */
  /* 여백 없이 꽉 찬 원화는 다른 캐릭터보다 커 보여 조금 줄인다. */
  var ART_SCALE = { claude: 0.88, otter: 0.92 };
  var NO_POSE_FALLBACK = { otter: 'idle/front/01.webp', barista: 'idle/front/01.webp' };
  function plushAgent(actor) {
    var m = String(actor.image || '').match(/assets\/plush-v3\/characters\/([^/]+)\//);
    if (m) return m[1];
    /* Claude 는 plush-v3 카탈로그 밖(assets/characters/claude) 이지만 자체 포즈 세트가 있다. */
    if (actor.id === 'claude' || /assets\/characters\/claude\//.test(String(actor.image || ''))) return 'claude';
    return null;
  }
  function spriteFor(actor, pose, frame) {
    var plush = root && root.HQPlushOffice;
    var agent = plushAgent(actor);
    if (plush && agent && agent !== 'claude' && typeof plush.ready === 'function' && plush.ready()) {
      var r = plush.resolve(agent, pose);
      if (r && r.seq && r.seq.length) {
        /* work/* 루프의 01 프레임은 02~04와 크기·생김새가 다른 원화가 섞여 있어(Notion·Gemini·GPT 등)
           번갈아 보이면 캐릭터가 두 종류처럼 보인다. 4컷 이상이면 02~04만 돈다. */
        var seq = (String(pose).indexOf('work/') === 0 && r.seq.length >= 4) ? r.seq.slice(1) : r.seq;
        return seq[(frame || 0) % seq.length];
      }
    }
    /* Claude 는 plush 카탈로그에 없어 기존 원화를 쓴다. 좌/우 이동 원화가 한 장(walk-side)뿐이라
       왼쪽 이동은 CSS scale(-1) 로 반전한다(LEGACY_OF 의 walk/left=walk/right 결함 보정). */
    if (agent === 'claude') {
      var claude = {
        'idle/front': 'idle/stand-front-01', 'idle/back': 'walk/walk-back-01', 'idle/right': 'idle/stand-front-02',
        'work/type': 'working/desk-01', 'work/sit': 'working/desk-01', 'work/read': 'idle/stand-tablet-01',
        'work/present': 'working/present-01', 'rest/sofa': 'rest/sofa-01', 'rest/drink': 'rest/sofa-01',
        'rest/talk': 'rest/sofa-01', 'rest/chair': 'rest/sofa-01',
        'walk/right': 'walk/walk-side-01', 'walk/left': 'walk/walk-side-01',
        'walk/front': 'walk/walk-side-01', 'walk/back': 'walk/walk-back-01'
      }[pose];
      if (claude) return 'assets/characters/claude/' + claude + '.webp';
    }
    /* 카탈로그 로드 전이거나 포즈가 비어 있는 신규 아트(수달)는 보유한 idle/front 로 대체한다.
       POSE_PATHS 의 빈 포즈 경로를 그대로 쓰면 404 가 나므로 여기서 먼저 받아낸다. */
    if (agent && NO_POSE_FALLBACK[agent] && POSE_PATHS[pose]) {
      var exists = plush && typeof plush.ready === 'function' && plush.ready() && plush.resolve(agent, pose);
      if (!exists) return 'assets/plush-v3/characters/' + agent + '/' + NO_POSE_FALLBACK[agent];
    }
    if (agent && POSE_PATHS[pose]) return 'assets/plush-v3/characters/' + agent + '/' + POSE_PATHS[pose];
    return actor.image;
  }
  /* 상태 아이콘 9종 (assets/plush-v3/ui/state). 실제 상태·연출 모두 같은 아이콘 체계를 쓴다. */
  var STATE_ICON = {
    working: 'assets/plush-v3/ui/state/working.webp',
    meeting: 'assets/plush-v3/ui/state/meeting.webp',
    review: 'assets/plush-v3/ui/state/review.webp',
    idle: 'assets/plush-v3/ui/state/idle.webp',
    rest: 'assets/plush-v3/ui/state/rest.webp',
    offline: 'assets/plush-v3/ui/state/offline.webp',
    assigned: 'assets/plush-v3/ui/state/assigned.webp',
    done: 'assets/plush-v3/ui/state/done.webp',
    blocked: 'assets/plush-v3/ui/state/blocked.webp'
  };
  function stateIconKey(intent, live, off) {
    if (off || !intent) return 'offline';
    if (EMOTION[live]) return EMOTION[live][1];
    if (live === 'meeting' || intent.kind === 'meeting') return 'meeting';
    if (live === 'approval' || live === 'review') return 'review';
    if (intent.kind === 'cafe' || intent.kind === 'rest') return 'rest';
    if (live === 'idle' || live === 'away') return 'idle';
    if (live && live !== 'auto' && live !== 'unknown') return 'working';
    return intent.label === '업무' ? 'assigned' : 'working';
  }
  function facingFor(poseId) { return ({ front: 'front', back: 'back', left: 'left', right: 'right' })[poseId] || 'front'; }
  /* 왼쪽 이동: 오른쪽 방향 원화(walk/right·walk-side)를 빌려 쓸 때만 수평 반전한다.
     plush 캐릭터는 진짜 walk/left 원화가 있어, 그걸 또 뒤집으면 오른쪽을 본 채 왼쪽으로 뒷걸음질한다. */
  function flipFor(pose, facing, url) {
    if (pose === 'walk/left') return !(url && /\/walk\/left\//.test(String(url)));
    return String(pose || '').indexOf('idle/') === 0 && facing === 'left';
  }

  /* ── Scene ────────────────────────────────────────────── */
  function Scene(options) {
    this.doc = options.doc || root.document;
    this.stage = options.stage;
    this.viewport = options.viewport || null;
    this.config = options.config;
    this.slotDoc = options.slots;
    this.slots = this.slotDoc.slots || this.slotDoc;
    this.actors = this.config.actors || [];
    this.timeOverride = options.time == null ? null : options.time;
    this.speed = options.speed || 1;
    this.liveState = options.live || {};
    this.quotaOf = options.quota || function () { return null; };
    this.dayKey = options.dayKey || kstDayKey(new Date());
    this.fixedDay = !!options.dayKey;
    this.clockStart = Date.now();
    this.clockMinute = this.timeOverride == null ? kstMinute(new Date()) : this.timeOverride;
    this.ctx = buildContext(this.config, this.slots, this.dayKey);
    this.byZone = zoneMap(this.slots);
    this.state = {};
    this.prevAssign = {};
    this.queue = new BubbleQueue({ max: 1, ttl: 4200 });
    this.running = false;
    this.debug = !!options.debug;
    this.lastPhase = null;
    this.nextMicro = Date.now() + 6000;
    this.lastTick = 0;
    this.lastMinute = null;
    this.frame = 0;
    this.onStatus = options.onStatus || null;
    this.build();
  }
  Scene.prototype.minuteNow = function (now) {
    if (this.timeOverride != null) return this.timeOverride;
    var elapsed = (now || Date.now()) - this.clockStart;
    return (this.clockMinute + elapsed / 60000 * this.speed) % 1440;
  };
  Scene.prototype.setTime = function (minute) {
    if (minute == null) { this.timeOverride = null; this.clockStart = Date.now(); this.clockMinute = kstMinute(new Date()); }
    else { this.timeOverride = ((minute % 1440) + 1440) % 1440; }
    this.lastPhase = null;
  };
  /* mode: 'in' | 'out' | null(자동 일과) */
  Scene.prototype.setShift = function (mode) {
    var m = ['in', 'out', 'brief', 'desk', 'break'].indexOf(mode) >= 0 ? mode : null;
    if (m === this.shift) return m;
    this.shift = m;
    var self = this;
    if (m === 'out') this.actors.forEach(function (a) { if (self.state[a.id]) self.state[a.id].temp = null; });
    var now = Date.now();
    if (m === 'in') this.queue.push({ id: 'shift:in:' + now, actor: 'jihun', text: '다들 출근! 오늘도 잘 부탁해요', icon: 'arrive', priority: 6, at: now });
    if (m === 'out') this.queue.push({ id: 'shift:out:' + now, actor: 'pickle1', text: '수고하셨어요, 야간은 저희가 볼게요', icon: 'done', priority: 6, at: now });
    this.lastPhase = null;
    this.tick(now, true);
    return m;
  };
  Scene.prototype.setLive = function (id, status) {
    if (this.liveState[id] !== status && EMOTION[status]) {
      var now = Date.now();
      this.queue.push({ id: 'emotion:' + id + ':' + status + ':' + now, actor: id,
        text: EMOTION[status][2], at: now, priority: 7 });
    }
    if (status == null || status === 'auto') delete this.liveState[id];
    else this.liveState[id] = status;
  };
  /* CSS-pixel tolerance is independent of map zoom. Exact hit wins; proximity only fills small gaps. */
  function nearbyActor(items, x, y, pad) {
    var best = null, bestScore = Infinity;
    (items || []).forEach(function (item) {
      var r = item.rect;
      if (!r || item.off || r.width <= 0 || r.height <= 0) return;
      var dx = Math.max(r.left - x, 0, x - r.right), dy = Math.max(r.top - y, 0, y - r.bottom);
      var distance = Math.hypot(dx, dy);
      if (distance > pad) return;
      var cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
      var score = distance * 1000 + Math.hypot(x - cx, y - cy);
      if (score < bestScore) { bestScore = score; best = item.id; }
    });
    return best;
  }
  function isPickTap(start, ev) {
    return !!(start && ev && start.pointerId === ev.pointerId && !start.dragged &&
      Math.hypot(ev.clientX - start.x, ev.clientY - start.y) <= 8);
  }
  Scene.prototype.markActor = function (kind, id) {
    var prop = kind === 'selected' ? 'selectedActor' : 'hoverActor';
    if (this[prop] === id) return;
    var old = this.state[this[prop]], next = this.state[id];
    var cls = kind === 'selected' ? 'v6-selected' : 'v6-hover';
    if (old) {
      old.el.classList.remove(cls); old.chip.classList.remove(cls);
      if (kind === 'selected') { old.el.setAttribute('aria-expanded', 'false'); old.chip.setAttribute('aria-expanded', 'false'); }
    }
    this[prop] = next && !next.off ? id : null;
    if (this[prop]) {
      next.el.classList.add(cls); next.chip.classList.add(cls);
      if (kind === 'selected') { next.el.setAttribute('aria-expanded', 'true'); next.chip.setAttribute('aria-expanded', 'true'); }
    }
  };
  Scene.prototype.bindPicking = function () {
    var self = this, d = this.doc, stage = this.stage, downAt = null, listeners = [];
    function listen(target, name, fn, capture) {
      target.addEventListener(name, fn, capture);
      listeners.push(function () { target.removeEventListener(name, fn, capture); });
    }
    function hit(ev, padding) {
      var t = ev.target;
      if (!t || !stage.contains(t) || !t.closest) return null;
      var direct = t.closest('.v6-chip[data-actor], .v6-actor[data-actor]');
      if (direct) {
        var s = self.state[direct.dataset.actor];
        return s && !s.off && !direct.hidden ? { id: direct.dataset.actor, el: direct } : null;
      }
      if (t.closest('button, a, input, [role=button], .v6-npc')) return null;
      var rect = stage.getBoundingClientRect();
      if (ev.clientX < rect.left || ev.clientX > rect.right || ev.clientY < rect.top || ev.clientY > rect.bottom) return null;
      var id = nearbyActor(self.actors.map(function (a) {
        var s = self.state[a.id]; return {id: a.id, off: s.off, rect: s.img.getBoundingClientRect()};
      }), ev.clientX, ev.clientY, padding);
      return id ? {id: id, el: self.state[id].el} : null;
    }
    listen(d, 'pointerdown', function (ev) {
      if (ev.isPrimary === false) { downAt = null; return; }
      if (ev.button !== 0) { downAt = null; return; }
      var h = hit(ev, ev.pointerType === 'touch' ? 12 : 7);
      downAt = h ? {id:h.id, el:h.el, pointerId:ev.pointerId, x:ev.clientX, y:ev.clientY, dragged:false} : null;
    }, true);
    listen(d, 'pointermove', function (ev) {
      if (downAt && downAt.pointerId === ev.pointerId && Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y) > 8) downAt.dragged = true;
      if (ev.pointerType === 'touch' || ev.buttons) { self.markActor('hover', null); return; }
      var h = hit(ev, 7); self.markActor('hover', h ? h.id : null);
    }, true);
    listen(d, 'pointerup', function (ev) {
      if (!downAt || downAt.pointerId !== ev.pointerId) return;
      var p = downAt; downAt = null;
      if (!isPickTap(p, ev) || !self.onPick || self.state[p.id].off) return;
      self.onPick(p.id, p.el, ev);
    }, true);
    listen(d, 'pointercancel', function () { downAt = null; self.markActor('hover', null); }, true);
    listen(stage, 'pointerleave', function () { self.markActor('hover', null); }, false);
    listen(stage, 'focusin', function (ev) {
      var h = hit(ev, 0); self.markActor('hover', h ? h.id : null);
    }, false);
    listen(stage, 'focusout', function () { self.markActor('hover', null); }, false);
    listen(stage, 'keydown', function (ev) {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      var h = hit(ev, 0);
      if (!h || !self.onPick) return;
      ev.preventDefault(); self.onPick(h.id, h.el);
    }, false);
    /* Assistive technology and programmatic clicks have detail=0. Real pointer clicks are handled above. */
    listen(stage, 'click', function (ev) {
      if (ev.detail !== 0 || !self.onPick) return;
      var h = hit(ev, 0); if (h) self.onPick(h.id, h.el);
    }, false);
    this.unbindPicking = function () { listeners.forEach(function (fn) { fn(); }); };
  };
  Scene.prototype.build = function () {
    var d = this.doc, stage = this.stage;
    stage.classList.add('v6-stage');
    stage.setAttribute('role', 'img');
    stage.setAttribute('aria-label', 'PICKLE CORP. 오피스맵');
    this.bg = {};
    var self = this;
    ['morning', 'day', 'evening'].forEach(function (key) {
      var img = d.createElement('img');
      img.className = 'v6-bg';
      img.alt = '';
      img.dataset.mood = key;
      img.src = (self.slotDoc.backgrounds && self.slotDoc.backgrounds[key]) || 'assets/office/backgrounds/single/noon.png';
      if (key !== 'day') img.hidden = true;
      stage.append(img);
      self.bg[key] = img;
    });
    this.labelLayer = d.createElement('div'); this.labelLayer.className = 'v6-labels'; stage.append(this.labelLayer);
    (this.config.labels || []).forEach(function (l) {
      var el = d.createElement('span');
      el.className = 'v6-zone-label'; el.textContent = l.text;
      el.style.left = (l.x * 100) + '%'; el.style.top = (l.y * 100) + '%';
      if (l.text === '대회의실') self.roomLabel = el;
      self.labelLayer.append(el);
    });
    this.actorLayer = d.createElement('div'); this.actorLayer.className = 'v6-actors'; stage.append(this.actorLayer);
    /* 사람 앞에 놓인 가구: 배경을 가구 모양으로 오려 사람 위에 한 번 더 그린다(책상·탁자 뒤에 앉은 모습). */
    this.fronts = (this.slotDoc.fronts || []).map(function (f) {
      var el = d.createElement('div');
      el.className = 'v6-front'; el.dataset.front = f.id;
      el.style.zIndex = String(10 + Math.round(f.y * 1000));
      el.style.clipPath = 'polygon(' + f.poly.map(function (p) { return (p[0] * 100).toFixed(2) + '% ' + (p[1] * 100).toFixed(2) + '%'; }).join(',') + ')';
      self.actorLayer.append(el);
      return el;
    });
    this.chipLayer = d.createElement('div'); this.chipLayer.className = 'v6-chips'; stage.append(this.chipLayer);
    this.bubbleEl = d.createElement('div'); this.bubbleEl.className = 'v6-bubble'; this.bubbleEl.hidden = true; stage.append(this.bubbleEl);
    this.actors.forEach(function (a) {
      var el = d.createElement('div');
      el.className = 'v6-actor' + (a.art === 'otter' ? ' v6-art-otter' : ''); el.dataset.actor = a.id;
      el.setAttribute('role', 'button'); el.setAttribute('aria-label', a.name + ' 업무 및 상태'); el.setAttribute('aria-haspopup', 'dialog'); el.setAttribute('aria-expanded', 'false'); el.tabIndex = -1;
      el.style.left = (a.x * 100) + '%'; el.style.top = (a.y * 100) + '%';
      el.style.setProperty('--h', (a.h * (ART_SCALE[plushAgent(a)] || 1) * 100) + 'cqh');
      el.style.zIndex = String(10 + Math.round(a.y * 1000));
      var img = d.createElement('img'); img.alt = ''; img.draggable = false; img.src = spriteFor(a, 'idle/front', 0);
      el.append(img);
      var prop = d.createElement('img'); prop.className = 'v6-prop'; prop.alt = ''; prop.draggable = false; prop.hidden = true; el.append(prop);
      self.actorLayer.append(el);
      var chip = d.createElement('button');
      chip.type = 'button'; chip.className = 'v6-chip'; chip.dataset.actor = a.id;
      chip.setAttribute('aria-haspopup', 'dialog'); chip.setAttribute('aria-expanded', 'false');
      chip.dataset.model = (a.parent || a.id);
      var icon = d.createElement('span'); icon.className = 'v6-chip__icon';
      var iconImg = d.createElement('img'); iconImg.alt = ''; iconImg.src = STATE_ICON.assigned; icon.append(iconImg);
      chip.append(icon);
      var name = d.createElement('span'); name.className = 'v6-chip__name'; name.textContent = a.name; chip.append(name);
      var st = d.createElement('span'); st.className = 'v6-chip__status'; chip.append(st);
      self.chipLayer.append(chip);
      self.state[a.id] = {
        cfg: a, el: el, img: img, prop: prop, chip: chip, icon: iconImg, status: st,
        x: a.x, y: a.y, slotId: null, path: null, pathIndex: 0, moving: false,
        walkKey: null, facing: 'front', pose: 'idle/front', temp: null, off: false
      };
    });
    this.motionQuery = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)');
    this.bindPicking();
    this.buildNpc();
    this.buildDebug();
    this.resize();
    var m = this.minuteNow();
    this.applyMood(m);
    this.tick(Date.now(), true);
    this.running = true;
    this.loop = this.loop.bind(this);
    this.raf = root.requestAnimationFrame(this.loop);
    if (root.ResizeObserver) {
      this.ro = new root.ResizeObserver(function () { self.resize(); self.layoutChipLayer(); });
      this.ro.observe(stage);
    }
  };
  /* ── 고정 NPC: 사내카페 바리스타 ──────────────────────
     AI 캐릭터가 아니므로 state/actors/칩/집계에 넣지 않는다. 슬롯 1곳(npc.barista)에만 서고,
     근무 시간(08:30~19:00) 밖에는 사라진다. 주문 슬롯(cafe.order.2)에 사람이 서면 2.4초 서빙한다. */
  Scene.prototype.buildNpc = function () {
    var d = this.doc, self = this, slot = null;
    this.slots.forEach(function (s) { if (s.id === BARISTA.slotId) slot = s; });
    this.npc = null;
    if (!slot) return;
    var el = d.createElement('div');
    el.className = 'v6-actor v6-npc';
    el.dataset.npc = BARISTA.id;
    el.style.left = (slot.x * 100) + '%';
    el.style.top = (slot.y * 100) + '%';
    el.style.setProperty('--h', (BARISTA.height * 100) + 'cqh');
    el.style.zIndex = String(10 + Math.round(slot.y * 1000));
    var img = d.createElement('img');
    img.alt = ''; img.draggable = false; img.src = BARISTA.art + BARISTA.idle;
    el.append(img);
    this.actorLayer.append(el);
    var tag = d.createElement('span');
    tag.className = 'v6-npc-tag'; tag.textContent = BARISTA.name;
    this.chipLayer.append(tag);
    this.npc = {
      id: BARISTA.id, name: BARISTA.name, slot: slot, el: el, img: img, tag: tag,
      visible: true, pose: 'idle', frame: 0, servingUntil: 0, serveStart: 0, lastOrderActor: null
    };
  };
  /** 근무 시간·주문 손님 여부로 NPC 상태를 정한다(렌더 없이 값만). */
  Scene.prototype.updateNpc = function (now, minute) {
    var n = this.npc;
    if (!n) return;
    n.visible = baristaOnDuty(minute);
    if (!n.visible) { n.pose = 'idle'; n.frame = 0; n.servingUntil = 0; n.lastOrderActor = null; return; }
    var occupant = null;
    for (var i = 0; i < this.actors.length; i++) {
      var a = this.actors[i], s = this.state[a.id];
      if (!s.off && !s.moving && s.slotId && BARISTA.orderSlots.indexOf(s.slotId) >= 0) { occupant = a.id; break; }
    }
    if (occupant && occupant !== n.lastOrderActor) { n.servingUntil = now + BARISTA.serveMs; n.serveStart = now; }
    n.lastOrderActor = occupant;
    var serving = now < n.servingUntil;
    n.pose = serving ? 'serve' : 'idle';
    n.frame = serving ? Math.floor((now - n.serveStart) / BARISTA.serveFrameMs) % BARISTA.serve.length : 0;
  };
  Scene.prototype.renderNpc = function (now) {
    var n = this.npc;
    if (!n) return;
    var src = BARISTA.art + (n.pose === 'serve' ? BARISTA.serve[n.frame] : BARISTA.idle);
    if (n.img.getAttribute('src') !== src) n.img.src = src;
    n.el.hidden = !n.visible;
    n.tag.hidden = !n.visible;
    if (n.visible && this.size) {
      n.tag.style.left = (n.slot.x * this.size.w) + 'px';
      n.tag.style.top = Math.max(10, (n.slot.y - BARISTA.height) * this.size.h - 3) + 'px';
    }
  };
  Scene.prototype.chipIcon = function (a) {
    var el = this.doc.createElement('span');
    el.className = 'v6-chip__icon';
    el.dataset.model = (a.parent || a.id);
    var letter = { jihun: '지', gpt: 'G', pickle1: '1', pickle2: '2', claude: 'C', notion: 'N', gemini: 'G', muse: 'M' }[a.parent || a.id] || '·';
    if (a.parent) letter = '·';
    el.textContent = letter;
    return el;
  };  Scene.prototype.buildDebug = function () {
    var d = this.doc, self = this;
    var NS = 'http://www.w3.org/2000/svg';
    var svg = d.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'v6-debug');
    svg.setAttribute('viewBox', '0 0 ' + MAP_W + ' ' + MAP_H);
    svg.setAttribute('aria-hidden', 'true');
    (this.config.zones || []).forEach(function (z) {
      var r = d.createElementNS(NS, 'rect');
      var b = z.bbox;
      r.setAttribute('x', b[0] * MAP_W); r.setAttribute('y', b[1] * MAP_H);
      r.setAttribute('width', (b[2] - b[0]) * MAP_W); r.setAttribute('height', (b[3] - b[1]) * MAP_H);
      r.setAttribute('class', 'v6-debug-zone');
      svg.append(r);
      var t = d.createElementNS(NS, 'text');
      t.setAttribute('x', b[0] * MAP_W + 6); t.setAttribute('y', b[1] * MAP_H + 16);
      t.setAttribute('class', 'v6-debug-zone-name'); t.textContent = z.id;
      svg.append(t);
    });
    this.debugSlots = {};
    this.slots.forEach(function (s) {
      var g = d.createElementNS(NS, 'g');
      g.setAttribute('class', 'v6-debug-slot');
      g.dataset.slot = s.id;
      var c = d.createElementNS(NS, 'circle');
      c.setAttribute('cx', s.x * MAP_W); c.setAttribute('cy', s.y * MAP_H); c.setAttribute('r', 9);
      g.append(c);
      var t = d.createElementNS(NS, 'text');
      t.setAttribute('x', s.x * MAP_W); t.setAttribute('y', s.y * MAP_H - 12);
      t.textContent = s.id;
      g.append(t);
      svg.append(g);
      self.debugSlots[s.id] = g;
    });
    this.debugEl = svg;
    this.stage.append(svg);
    this.setDebugVisible(this.debug);
  };
  Scene.prototype.setDebugVisible = function (on) {
    if (on) this.debugEl.removeAttribute('hidden');
    else this.debugEl.setAttribute('hidden', '');
    this.stage.classList.toggle('v6-debug-on', !!on);
  };
  Scene.prototype.toggleDebug = function (on) {
    this.debug = on == null ? !this.debug : !!on;
    this.setDebugVisible(this.debug);
    return this.debug;
  };
  Scene.prototype.resize = function () {
    var r = this.stage.getBoundingClientRect();
    this.size = { w: r.width, h: r.height };
    for (var id in this.state) { this.state[id]._measure = true; this.state[id]._w = 0; }
  };
  Scene.prototype.moodKey = function (minute) {
    var h = Math.floor(minute / 60) % 24;
    return (h >= 6 && h < 11) ? 'morning' : (h >= 11 && h < 18) ? 'day' : 'evening';
  };
  Scene.prototype.applyMood = function (minute) {
    var dayKey = this.moodKey(minute);
    if (this.moodApplied === dayKey && this.timeLabel === Math.floor(minute)) return;
    this.moodApplied = dayKey; this.timeLabel = Math.floor(minute);
    for (var k in this.bg) this.bg[k].hidden = k !== dayKey;
    var front = this.bg[dayKey] ? 'url("' + this.bg[dayKey].src + '")' : '';
    (this.fronts || []).forEach(function (el) { el.style.backgroundImage = front; });
    this.stage.dataset.mood = dayKey;
    this.stage.setAttribute('data-time-label', hhmm(minute));
  };
  Scene.prototype.poseFor = function (a) {
    var s = a.slot;
    if (a.moving) return a.walkKey || 'walk/front';
    var kind = s && s.kind;
    if (a.off) return 'idle/front';
    if (a.sessionKind==='permission_wait') return 'idle/front';
    var seated = isSeat(s);
    var activity = a.temp && a.intent && a.intent.micro && ACTIVITIES[a.temp.action];
    if (!seated || (activity && a.temp.action === 'stretch')) {
      var facing = (s && s.facing) || a.facing || 'front';
      return 'idle/' + (facing === 'left' ? 'right' : facing);
    }
    if (activity) return activity.pose;
    if (kind === 'meeting') {
      /* 회의 좌석은 앉은 자세로 통일한다(원화 프레임이 가장 자연스러움).
         서 있는 자리(출입구·대기)는 facing 별 idle 원화를 쓰고, 왼쪽은 CSS 반전. */
      return 'work/sit';
    }
    if (kind === 'cafe') return 'rest/drink';
    if (kind === 'rest') return 'rest/sofa';
    if (a.intent && a.intent.zone === 'ceo' && a.intent.label === '결재') return 'work/read';
    /* 자판을 두드리는 모습은 실제로 답을 쓰거나 업무를 진행할 때만. 기다리거나 끝낸 사람은 앉아만 있는다. */
    if (a.workState && a.workState !== 'writing' && a.workState !== 'doing') return 'work/sit';
    return 'work/type';
  };
  /* 탭을 켜 둔 채 자정을 넘기면 출퇴근 시각·팀 순서를 새 날짜로 다시 뽑고, '오늘만' 버튼도 푼다. */
  Scene.prototype.rollDay = function (now) {
    if (this.fixedDay || (this.dayChecked && now - this.dayChecked < 30000)) return;
    this.dayChecked = now;
    var key = kstDayKey(new Date(now));
    if (key === this.dayKey) return;
    this.dayKey = key;
    this.ctx = buildContext(this.config, this.slots, key);
    if (this.shift) { this.shift = null; if (this.onShift) this.onShift(null); }
  };
  /* ── 실제 업무 → 행동·위치 ─────────────────────────────
     HQOfficeWork 가 비서실 기록에서 뽑은 상태만 쓴다. 이동 연출은 새 기록이 막 생겼을 때 한 번만 하고 책상으로 돌아온다. */
  var WORK_LINE = { received: '질문 받았어요', debate: '의견을 나눠 볼게요', answered: '답변 올렸어요', failed: '답을 만들지 못했어요', stopped: '지금은 답할 수 없어요' };
  var WORK_ICON = { writing: 'working', debate: 'meeting', handoff: 'review', received: 'assigned', answered: 'done', failed: 'blocked', doing: 'working', stopped: 'blocked', waiting: 'assigned' };
  var WORK_EVENT = { received: 'inbox', debate: 'talk', handoff: 'handoff', answered: 'done', failed: 'problem', stopped: 'warning' };
  var WORK_FRESH = 150000, VISIT_MS = 5000, VISIT_MAX = 45000, WAIT_SOFT = 10 * 60000;
  Scene.prototype.workFor = function (id, now) {
    var src = root.HQOfficeAssignments, api = root.HQOfficeWork;
    return api && src && src.work ? api.pick(src.work()[id], now) : null;
  };
  /* 막 들어온 기록이면 해당 자리에 다녀오고(도착해서 5초), 아니면 책상에서 그 상태로 머문다. */
  Scene.prototype.workPlan = function (id, state, work, live, now) {
    var self = this, ctx = this.ctx, desk = function () { return Object.assign({}, workIntent(id, ctx)); };
    var key = work.state + ':' + work.key;
    if (state.workKey !== key) {
      state.workKey = key;
      state.visitUntil = work.at != null && now - work.at < WORK_FRESH ? now + VISIT_MAX : 0;
      state.visitArrived = false;
      if (!state.off && work.at != null && now - work.at < WORK_FRESH) {
        var line = work.state === 'handoff' ? this.nameOf(work.peer) + '에게 넘길게요' : WORK_LINE[work.state];
        if (line) this.queue.push({ id: 'work:' + id + ':' + key, actor: id, text: line, icon: WORK_EVENT[work.state], workKey: key, priority: 6, at: now });
      }
    }
    if (state.visitUntil && !state.visitArrived && !state.moving && state.slot && state.intent && state.intent.visit) {
      state.visitArrived = true; state.visitUntil = now + VISIT_MS;
    }
    var visiting = now < state.visitUntil;
    function visit(intent) { intent.visit = true; return { intent: intent }; }
    if (work.state === 'debate' || work.debate) return { intent: { zone: 'small_b', kind: 'meeting' } };
    if (work.state === 'stopped') return { intent: { zone: 'lounge', kind: 'rest' } };
    if (visiting && work.state === 'handoff') { var spot = this.spotNear(work.peer, id); if (spot) return visit({ zone: spot.zone, kind: spot.kind, slotId: spot.id }); }
    if (visiting && work.state === 'received' && work.team) return visit({ zone: 'main_conf', kind: 'meeting' });
    if (visiting && (work.state === 'received' || work.state === 'answered') && !this.actors.some(function (o) {
      var s = self.state[o.id]; return o.id !== id && s.intent && s.intent.slotId === 'ceo.visit' && !s.off;
    })) return visit({ zone: 'ceo', kind: 'talk', slotId: 'ceo.visit' });
    if (live === 'meeting') return { intent: { zone: 'main_conf', kind: 'meeting' } };
    /* 오래 기다리는 질문은 일하는 척하지 않는다: 일과대로 움직이고 '회신 대기' 글자만 남긴다. */
    if (work.state === 'waiting' && !(work.at != null && now - work.at < WAIT_SOFT)) return { soft: true };
    return { intent: desk() };
  };
  Scene.prototype.nameOf = function (id) {
    for (var i = 0; i < this.actors.length; i++) if (this.actors[i].id === id) return this.actors[i].name;
    return '담당자';
  };
  /* 받는 사람 책상에서 가장 가까운 서 있는 자리. 이미 고른 자리는 계속 쓴다. */
  Scene.prototype.spotNear = function (peer, id) {
    var other = this.state[peer], me = this.state[id], self = this, taken = {};
    var desk = this.ctx.desk[peer];
    if (!other || !desk) return null;
    var p = seatPoint(other.cfg, desk);
    this.actors.forEach(function (a) { var s = self.state[a.id]; if (a.id !== id && s.slotId) taken[s.slotId] = 1; });
    if (me.intent && me.intent.visit && me.intent.slotId && !taken[me.intent.slotId]) return this.slotOf(me.intent.slotId);
    return nearestSlot(this.slots.filter(function (s) { return s.kind === 'talk'; }), p, taken, id);
  };
  /* 실제 토론이 열린 소회의실은 비워 준다: 연출로 들어가 있던 사람은 자기 책상으로. */
  Scene.prototype.yieldRooms = function (intents) {
    var ctx = this.ctx, ids = Object.keys(intents), rooms = {};
    ids.forEach(function (id) { var w = intents[id]; if (w && w.work && w.kind === 'meeting') rooms[w.zone] = 1; });
    ids.forEach(function (id) { var w = intents[id]; if (w && !w.work && !w.real && rooms[w.zone]) intents[id] = workIntent(id, ctx); });
  };
  Scene.prototype.tick = function (now, immediate) {
    this.rollDay(now);
    var minute = this.minuteNow(now);
    var phase = phaseAt(minute).phase;
    var ctx = this.ctx, self = this;
    var intents = {};
    this.actors.forEach(function (a) {
      var id = a.id;
      var state = self.state[id];
      var spot = !state.off && !state.moving && state.slotId;
      if (spot !== state.socialSpot) { state.socialSpot = spot; state.socialSince = now; }
      var staged = shiftIntent(id, routineIntent(id, minute, ctx), self.shift, ctx);
      var live = self.liveState[id];
      var work = self.workFor(id, now);
      state.jobLabel = '';
      state.jobDemo = false;
      state.workState = '';
      state.sessionKind = '';
      // Verified session telemetry is distinct from V6 task/approval evidence.
      // Only real account IDs can receive it; virtual roles do not inherit it.
      var observation = root.HQSessionObservation && root.HQSessionObservation.account(id,now);
      if (observation && (observation.kind==='working'||observation.kind==='permission_wait')) {
        state.sessionKind=observation.kind;
        state.temp=null;
        intents[id]=Object.assign({},workIntent(id,ctx),{label:observation.kind==='permission_wait'?'도구 승인 대기':'세션 작업',real:true});
        return;
      }
      if (work && live !== 'offline' && (!EMOTION[live] || live === 'responding') && live !== 'away') {
        var plan = self.workPlan(id, state, work, live, now);
        state.jobDemo = !!work.demo;
        state.workState = work.state;
        state.jobLabel = work.label;
        if (!plan.soft) {
          state.temp = null;
          intents[id] = Object.assign(plan.intent, { label: work.label, real: !work.demo, work: work.state });
          return;
        }
      }
      if (['brief', 'desk', 'break'].indexOf(self.shift) >= 0) state.temp = null;
      /* 미세 이동(연출) 중이고 실제 상태가 없으면 그 목적지를 유지 */
      var mk = microKinds(live);
      if (self.state[id].temp && (!mk || mk.indexOf(self.state[id].temp.action) >= 0)) {
        var t = self.state[id].temp;
        /* 실제 상태가 있으면 칩 글자는 실제 상태 그대로 둔다 */
        intents[id] = { zone: t.zone, kind: t.kind, slotId: t.slotId, label: mk ? (LIVE_LABEL[live] || t.label) : t.label, micro: true, real: !!mk };
        return;
      }
      /* 실제 상태가 바뀌어 더는 맞지 않는 연출은 지운다(회의 중인데 커피를 들고 있던 문제). */
      state.temp = null;
      intents[id] = resolveIntent(id, live, staged, ctx);
    });
    this.yieldRooms(intents);
    if (this.lastPhase !== phase) {
      this.onPhase(phase, minute);
      this.lastPhase = phase;
    }
    var prev = {};
    this.actors.forEach(function (a) {
      var s = self.state[a.id];
      prev[a.id] = { x: s.x, y: s.y, slotId: s.slotId };
    });
    var assign = assignSlots(this.actors, intents, this.slots, prev, this.byZone);
    this.prevAssign = assign;
    this.actors.forEach(function (a) {
      var id = a.id, s = self.state[id], target = intents[id];
      s.intent = target || null;
      if (!target) { self.leave(s); return; }
      if (s.leaving) { s.leaving = false; s.moving = false; s.path = null; }
      if (s.off && self.settled) {
        /* 출근: 자리에서 갑자기 나타나지 않고 출입구에서 걸어 들어온다. */
        var door = self.slotOf('entry.in');
        if (door) { s.x = door.x; s.y = door.y; s.ox = 0; }
      }
      s.off = false;
      var got = assign[id];
      if (!got) return;
      s.targetSlot = got.slot;
      if (s.slotId === got.slot.id) return;
      if (s.moving) return;
      self.startMove(s, got.slot);
    });
    this.settled = true;
    this.updateMicro(now, phase);
    this.updateNpc(now, minute);
    this.render(now, minute);
    if (immediate) this.layoutChipLayer();
  };
  /* 자기 책상 슬롯이면 V5 에서 실측·승인된 의자 좌석(layout.json actors[].x/y)에 앉힌다.
     바닥 슬롯은 점유·경로 계산용으로만 쓰고, 그림 위치는 의자 위가 된다. */
  /* 앉는 그림이 없는 아트(수달)는 의자 위가 아니라 의자 앞 바닥에 선다. */
  function canSit(cfg) { return !NO_POSE_FALLBACK[plushAgent(cfg)]; }
  function isSeat(s) {
    return !!s && (s.pose ? s.pose === 'sit' : (s.kind === 'work' && !!s.member) ||
      (s.kind === 'meeting' && s.id !== 'conf.presenter') || /^cafe\.table\.|^lounge\.sofa\./.test(s.id));
  }
  var STAND_DY = 0.022;
  function seatPoint(cfg, slot) {
    if (slot && slot.member === cfg.id && slot.seat) return slot.seat;
    if (slot && slot.kind === 'work' && slot.member === cfg.id && typeof cfg.x === 'number' && typeof cfg.y === 'number') return { x: cfg.x, y: cfg.y };
    if (isSeat(slot) && !canSit(cfg)) return { x: slot.x, y: slot.y + STAND_DY };
    return slot;
  }
  /* 몸통 겹침 해소 — 순수 함수. 서로 MIN_DX(가로)·MIN_DY(세로) 안에 들어온 멈춘 사람 쌍을 좌우로 민다.
     의자에 앉은 사람은 덜(0.35) 밀고, 서 있는 방문자·라운지 인원이 더 비켜선다. 반환: id → x 오프셋(정규화). */
  var SEP_DX = 62 / MAP_W, SEP_DY = 46 / MAP_H;
  function separate(pts, minDx, minDy) {
    minDx = minDx || SEP_DX; minDy = minDy || SEP_DY;
    var list = pts.filter(function (p) { return !p.skip; }).map(function (p) { return { id: p.id, x: p.x, y: p.y, w: p.seated ? 0.35 : 1, fixed: !!p.fixed, ox: 0 }; });
    for (var it = 0; it < 8; it++) {
      var any = false;
      for (var i = 0; i < list.length; i++) for (var j = i + 1; j < list.length; j++) {
        var a = list[i], b = list[j];
        if (a.fixed && b.fixed) continue; /* 둘 다 그림 속 의자에 앉아 있으면 자리를 지킨다 */
        var dx = (b.x + b.ox) - (a.x + a.ox), dy = b.y - a.y;
        if (Math.abs(dy) >= minDy || Math.abs(dx) >= minDx - 1e-6) continue;
        any = true;
        var need = minDx - Math.abs(dx), dir = dx > 0 || (dx === 0 && a.id < b.id) ? 1 : -1;
        var wa = a.w / (a.w + b.w), wb = 1 - wa;
        a.ox -= dir * need * wa; b.ox += dir * need * wb;
      }
      if (!any) break;
    }
    var out = {};
    list.forEach(function (p) { out[p.id] = p.ox; });
    return out;
  }
  Scene.prototype.slotOf = function (id) { return this.ctx.slotById[id] || null; };
  /* 퇴근: 출입구까지 걸어 나간 뒤 사라진다. 화면을 처음 열었을 때 이미 퇴근한 사람은 바로 숨긴다. */
  Scene.prototype.leave = function (s) {
    s.targetSlot = null; s.slotId = null; s.temp = null;
    if (s.off || s.leaving) return;
    var door = this.slotOf('entry.out');
    if (!this.settled || !door) { s.off = true; s.moving = false; s.path = null; s.slot = null; return; }
    s.leaving = true;
    this.startMove(s, door);
    s.slotId = null;
  };
  Scene.prototype.startMove = function (s, slot) {
    var start = { x: s.x, y: s.y };
    var end = seatPoint(s.cfg, slot);
    var nav = this.slotDoc.nav;
    var path = nav ? navRoute(start, end, nav)
      : buildRoute(start, end, this.config.waypoints || [], this.config.edges || [], this.config.obstacles || []);
    s.path = path; s.pathIndex = 1; s.moving = true; s.slotId = slot.id; s.slot = slot;
    s.moveFrom = start; s.moveStarted = null;
  };
  /* ── 미세 행동(연출) 계획: 순수 함수라 테스트 가능 ──────────
     가중 랜덤으로 커피·휴식·자료·환기·잡담·보고 중 하나를 고른다.
     실제 상태는 건드리지 않고, 호출 쪽이 live 상태가 없는 사람만 넘긴다. */
  var MICRO_LINES = {
    coffee: ['☕ 커피 한 잔 할까요', '☕ 라떼 주문!', '☕ 잠깐 당 충전'],
    lounge: ['🛋️ 5분만 쉬어요', '🛋️ 숨 좀 돌리고 올게요'],
    print: ['📁 자료 확인', '🖨️ 출력 뽑는 중'],
    window: ['🪟 창가 환기', '🪟 바깥 구경 잠깐'],
    chat: ['💬 잠깐 얘기 가능해요?', '💬 이거 한번 봐주세요', '💬 의견 듣고 싶어요'],
    chatReply: ['좋아요, 같이 봐요', '아 그거 제가 볼게요', '오 괜찮은데요?', '방금 저도 그 생각 했어요', '자료 링크 보내드릴게요'],
    chatFollow: ['그럼 그렇게 진행할게요', '고마워요! 정리해서 올릴게요', '오후에 한 번 더 맞춰봐요'],
    banter: ['오늘 커피 맛 괜찮네요', '어제 배포 잘 끝났죠?', '점심 뭐 먹을까요', '이번 주 일정 빡빡하네요', '이 자리 햇살 좋다'],
    banterReply: ['그러니까요 ㅎㅎ', '네, 깔끔하게 끝났어요', '국수 어때요?', '그래도 할 만해요', '여기 명당이에요'],
    report: ['📋 보고드릴 게 있어요', '📋 진행 상황 공유드립니다'],
    reportReply: ['확인했어요, 계속 가요', '좋아요, 수고했어요']
  };
  var ACTIVITIES = {
    research: {zone: 'archive', label: '자료 조사', pose: 'work/read', line: '참고 자료를 대조하고 있어요.'},
    stretch: {zone: 'lounge', label: '스트레칭', pose: 'idle/front', line: '잠깐 기지개 좀 켤게요!'},
    snack: {zone: 'cafe', label: '간식', pose: 'rest/drink', line: '오늘 간식은 뭐가 있을까요?'},
    note: {zone: 'small_a', label: '메모 정리', pose: 'work/read', line: '회의에서 정한 내용을 적어둘게요.'},
    tea: {zone: 'lounge', label: '티타임', pose: 'rest/sofa', line: '차 한 잔 마시며 쉬어 갈게요.'}
  };
  var ROLE_LINES = {
    gpt: '요청 내용을 정리해 볼게요.', jihun: '오늘 우선할 일을 살펴볼게요.',
    pickle1: '배포 순서를 확인할게요.', pickle2: '화면에서 한 번 더 확인할게요.',
    gemini: '근거 자료를 비교해 볼게요.', claude: '수정 범위를 살펴볼게요.',
    notion: '기록할 내용을 모아 볼게요.', muse: '가격과 후기를 비교해 볼게요.'
  };
  var MICRO_WEIGHT = {
    day: { coffee: 2.5, chat: 5, report: 2, print: 1.5, window: 1.2, lounge: 1, research: 1, stretch: 1, snack: 1, note: 1, tea: 1 },
    night: { lounge: 3, coffee: 2, window: 1, chat: 2 }
  };
  function pick(list, rng) { return list[Math.floor(rng() * list.length) % list.length]; }
  function planMicro(o) {
    var rng = o.rng || Math.random, night = o.phase === 'night';
    var byZone = o.byZone, taken = o.taken || {}, slots = o.slots;
    var free = function (list, pred) { return (list || []).filter(function (x) { return !taken[x.id] && (!pred || pred(x)); }); };
    var movers = o.movers.slice();
    if (!movers.length) return null;
    var table = night ? MICRO_WEIGHT.night : MICRO_WEIGHT.day, kinds = Object.keys(table);
    var guard = 0;
    while (guard++ < 12) {
      var total = 0; kinds.forEach(function (k) { total += table[k]; });
      var r = rng() * total, kind = kinds[0];
      for (var i = 0; i < kinds.length; i++) { r -= table[kinds[i]]; if (r <= 0) { kind = kinds[i]; break; } }
      var allow = o.allow, pool = allow ? movers.filter(function (id) { var k = allow[id]; return !k || k.indexOf(kind) >= 0; }) : movers;
      if (!pool.length) continue;
      var actor = pick(pool, rng), slot = null, reply = null, label = '휴식';
      var activity = ACTIVITIES[kind];
      if (activity) {
        slot = pick0(free(byZone[activity.zone], function (x) { return x.kind !== 'npc' && x.id !== BARISTA.slotId; }));
        label = activity.label;
      } else if (kind === 'coffee') { slot = pick0(free(byZone.cafe, function (x) { return x.kind === 'cafe'; })); label = '커피'; }
      else if (kind === 'lounge') { slot = pick0(free(byZone.lounge)); label = '휴식'; }
      else if (kind === 'print') { slot = pick0(free(byZone.archive)); label = '자료'; }
      else if (kind === 'window') { slot = pick0(free(byZone.corridor, function (x) { return x.kind === 'talk'; })); label = '환기'; }
      else if (kind === 'chat' || kind === 'report') {
        var partner = kind === 'report' ? 'jihun' : pick(o.partners.filter(function (id) { return id !== actor; }), rng);
        if (!partner || partner === actor) continue;
        var deskSlot = o.desk[partner];
        if (!deskSlot) continue;
        var near = free(byZone[deskSlot.zone], function (x) { return x.kind === 'talk'; })
          .sort(function (a, b) { return dist(a.x, a.y, deskSlot.x, deskSlot.y) - dist(b.x, b.y, deskSlot.x, deskSlot.y); });
        slot = near[0] || null; label = kind === 'report' ? '보고' : '잡담';
        reply = { actor: partner, text: pick(MICRO_LINES[kind === 'report' ? 'reportReply' : 'chatReply'], rng) };
      }
      if (!slot) continue;
      var follow = kind === 'chat' ? pick(MICRO_LINES.chatFollow, rng) : null;
      return { actor: actor, kind: kind, slot: slot, label: label, text: activity ? activity.line : pick(MICRO_LINES[kind], rng), reply: reply, follow: follow, dwell: 16000 + rng() * 14000 };
    }
    return null;
    function pick0(list) { return list.length ? pick(list, rng) : null; }
  }
  /* 실제 상태별로 허용하는 연출 행동. 업무 중이면 업무성 이동(잡담·보고·자료)만, 대기면 휴식성 이동만.
     회의·결재·자리 비움·오프라인은 연출로 움직이지 않는다. */
  var LIVE_MICRO = {
    working: ['chat', 'report', 'print', 'research', 'note'], busy: ['chat', 'report', 'print', 'research', 'note'], doing: ['chat', 'report', 'print', 'research', 'note'],
    review: ['chat', 'print'], reporting: ['report'],
    idle: ['coffee', 'lounge', 'window', 'stretch', 'snack', 'tea']
  };
  function microKinds(live) {
    if (!live || live === 'auto' || live === 'unknown') return null; /* 전부 허용 */
    return LIVE_MICRO[live] || [];
  }
  Scene.prototype.updateMicro = function (now, phase) {
    var self = this;
    if (phase === 'lunch' || phase === 'lead_meeting' || phase === 'team_meeting') return;
    if (phase === 'lunch') return;
    if (now < this.nextMicro) return;
    this.nextMicro = now + 4000 + Math.random() * 5000; /* 4~9초마다 한 번 */
    if (Math.random() < 0.3 && this.banter(now)) return;
    var busyTemps = 0;
    this.actors.forEach(function (a) { if (self.state[a.id].temp) busyTemps++; });
    if (busyTemps >= 4) return;
    var taken = {}, partners = [];
    this.actors.forEach(function (a) {
      var s = self.state[a.id];
      if (s.slotId) taken[s.slotId] = 1;
      if (!s.off && s.slot && s.slot.kind === 'work' && !s.moving && !s.jobLabel) partners.push(a.id);
    });
    var allow = {};
    var movers = this.actors.filter(function (a) {
      var s = self.state[a.id], kinds = microKinds(self.liveState[a.id]);
      if (s.sessionKind || s.jobLabel || ['brief', 'desk', 'break'].indexOf(self.shift) >= 0 || s.off || s.moving || s.temp || !s.slot || (s.slot.kind !== 'work' && s.slot.kind !== 'rest')) return false;
      if (kinds && !kinds.length) return false;
      if (kinds) allow[a.id] = kinds;
      return true;
    }).map(function (a) { return a.id; });
    var seats = {};
    Object.keys(this.ctx.desk).forEach(function (id) {
      var slot = self.ctx.desk[id], st = self.state[id];
      var sp = st ? seatPoint(st.cfg, slot) : slot;
      seats[id] = { id: slot.id, zone: slot.zone, x: sp.x, y: sp.y };
    });
    var plan = planMicro({ phase: phase, movers: movers, partners: partners, desk: seats, byZone: this.byZone, slots: this.slots, taken: taken, allow: allow });
    if (!plan) return;
    var s = this.state[plan.actor];
    s.temp = { slotId: plan.slot.id, zone: plan.slot.zone, kind: plan.slot.kind, label: plan.label, action: plan.kind, until: now + plan.dwell };
    var key = Math.round(now / 1000);
    if (this.queue.items.length >= 2) return; /* 말풍선이 밀려 있으면 이동만 하고 대사는 생략 */
    if (!plan.reply && !ACTIVITIES[plan.kind]) {
      var minute = this.minuteNow(now), roll = Math.random();
      if (roll < 0.25) plan.text = minute >= 360 && minute < 660 ? '좋은 아침이에요!' :
        minute >= 660 && minute < 1080 ? '오늘 일과는 잘 풀리고 있나요?' : '늦은 시간까지 수고 많으세요.';
      else if (roll < 0.55 && ROLE_LINES[plan.actor]) plan.text = ROLE_LINES[plan.actor];
    }
    this.queue.push({ id: 'micro:' + plan.actor + ':' + key, actor: plan.actor, text: plan.text, icon: MICRO_EVENT[plan.kind], priority: 2, at: now });
    if (plan.reply && partners.indexOf(plan.reply.actor) >= 0) {
      this.queue.push({ id: 'micro-r:' + plan.reply.actor + ':' + key, actor: plan.reply.actor, text: plan.reply.text, icon: MICRO_EVENT.reply, priority: 2, at: now + 4500 });
      if (plan.follow) this.queue.push({ id: 'micro-f:' + plan.actor + ':' + key, actor: plan.actor, text: plan.follow, icon: MICRO_EVENT.chat, priority: 2, at: now + 9000 });
    }
  };
  /* 같은 휴게 구역(카페·라운지)·회의실에 함께 있는 두 명이 자리에서 그대로 수다를 나눈다(이동 없음). */
  Scene.prototype.banter = function (now) {
    var self = this, groups = {};
    this.actors.forEach(function (a) {
      var s = self.state[a.id];
      if (s.off || s.moving || !s.slot || now - s.socialSince < 8000 || !s.socialSpot) return;
      var z = s.slot.zone;
      if (z !== 'cafe' && z !== 'lounge' && z !== 'small_a' && z !== 'small_b' && z !== 'main_conf') return;
      (groups[z] || (groups[z] = [])).push(a.id);
    });
    if (this.queue.current || this.queue.items.length) return false;
    var zones = Object.keys(groups).filter(function (z) { return groups[z].length >= 2; });
    if (!zones.length) return false;
    var z = zones[Math.floor(Math.random() * zones.length)], g = groups[z].slice().sort(function () { return Math.random() - 0.5; });
    var first = self.state[g[0]];
    var peer = g.slice(1).find(function (id) {
      var other = self.state[id];
      return dist(first.x, first.y, other.x, other.y) <= MAP_W * 0.13;
    });
    if (!peer) return false;
    g = [g[0], peer];
    var meet = z === 'small_a' || z === 'small_b' || z === 'main_conf';
    var i = Math.floor(Math.random() * MICRO_LINES.banter.length), key = Math.round(now / 1000);
    var a = meet ? pick(MICRO_LINES.chat, Math.random) : MICRO_LINES.banter[i];
    var b = meet ? pick(MICRO_LINES.chatReply, Math.random) : MICRO_LINES.banterReply[i];
    if (g.indexOf('pickle1') >= 0 && g.indexOf('pickle2') >= 0) {
      a = g[0] === 'pickle1' ? '배포 뒤 화면 점검 부탁해요.' : '배포 범위를 알려주세요.';
      b = g[1] === 'pickle2' ? '바뀐 화면부터 점검할게요.' : '변경 목록을 정리해 드릴게요.';
    } else if (g.indexOf('jihun') >= 0) {
      a = g[0] === 'jihun' ? '진행 상황을 알려주시겠어요?' : '진행 상황을 보고드릴까요?';
      b = g[1] === 'jihun' ? '네, 결정이 필요한 내용부터 부탁해요.' : '네, 결정이 필요한 내용부터 말씀드릴게요.';
    }
    this.queue.push({ id: 'banter:' + g[0] + ':' + key, actor: g[0], text: a, icon: MICRO_EVENT.chat, priority: 2, at: now });
    this.queue.push({ id: 'banter-r:' + g[1] + ':' + key, actor: g[1], text: b, icon: MICRO_EVENT.reply, priority: 2, at: now + 4000 });
    return true;
  };
  Scene.prototype.clearTemp = function (now) {
    var self = this;
    this.actors.forEach(function (a) {
      var s = self.state[a.id];
      if (s.temp && now >= s.temp.until) s.temp = null;
    });
  };
  Scene.prototype.onPhase = function (phase, minute) {
    var now = Date.now(), label = PHASE_LABEL[phase] || phase;
    var targets = { lead_meeting: 'lead', lunch: null, team_meeting: 'team', arrive: null, leave: null, night: null };
    if (phase === 'lead_meeting') {
      this.queue.push({ id: 'phase:lead:' + Math.round(minute), actor: 'gpt', text: '리드 아침 회의 시작', icon: 'meeting', priority: 5, at: now });
    } else if (phase === 'lunch') {
      this.queue.push({ id: 'phase:lunch:' + Math.round(minute), actor: 'jihun', text: '점심 시간', icon: 'break', priority: 4, at: now });
    } else if (phase === 'team_meeting') {
      this.queue.push({ id: 'phase:team:' + Math.round(minute), actor: this.ctx.team.members[0], text: this.ctx.team.label + ' 팀 회의', icon: 'meeting', priority: 4, at: now });
    } else if (phase === 'night') {
      this.queue.push({ id: 'phase:night:' + Math.round(minute), actor: 'pickle1', text: '야간 당직 시작', icon: 'time', priority: 4, at: now });
    } else if (phase === 'arrive') {
      this.queue.push({ id: 'phase:arrive:' + Math.round(minute), actor: 'pickle1', text: '출근 시간', icon: 'arrive', priority: 3, at: now });
    }
    if (this.onStatus) this.onStatus({ phase: phase, label: label });
  };
  /* 새 그림은 다 받은 뒤에 바꿔 끼운다. 바로 src 를 바꾸면 처음 보는 자세에서 캐릭터가 깜빡 사라진다. */
  var spriteReady = {};
  Scene.prototype.setSprite = function (s, url) {
    if (s.img.getAttribute('src') === url) return;
    if (!root.Image || spriteReady[url] === true) { s.img.src = url; return; }
    if (spriteReady[url]) return;
    var im = new root.Image();
    spriteReady[url] = im;
    im.onload = function () { spriteReady[url] = true; };
    im.onerror = function () { root.setTimeout(function () { delete spriteReady[url]; }, 5000); };
    im.src = url;
  };
  Scene.prototype.render = function (now, minute) {
    var self = this;
    this.applyMood(minute);
    var moved = false;
    this.actors.forEach(function (a) {
      var s = self.state[a.id];
      /* 이동 보간 */
      if (s.moving && s.path) {
        var to = s.path[s.pathIndex];
        if (!to) { s.moving = false; s.path = null; }
        else {
          if (s.moveStarted == null) { s.moveStarted = now; }
          var from = s.path[s.pathIndex - 1];
          var len = dist(from.x, from.y, to.x, to.y);
          var dur = Math.max(220, len / 105 * 1000);
          var t = clamp((now - s.moveStarted) / dur, 0, 1);
          s.x = from.x + (to.x - from.x) * t;
          s.y = from.y + (to.y - from.y) * t;
          var dx = (to.x - from.x) * MAP_W, dy = (to.y - from.y) * MAP_H;
          s.walkKey = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'walk/left' : 'walk/right') : (dy < 0 ? 'walk/back' : 'walk/front');
          if (t >= 1) { s.x = to.x; s.y = to.y; s.pathIndex++; s.moveStarted = null; if (s.pathIndex >= s.path.length) { s.moving = false; s.path = null; if (s.leaving) { s.leaving = false; s.off = true; s.slot = null; } } }
          moved = true;
        }
      }
      if (!s.moving && s.slot) { var sp = seatPoint(a, s.slot); s.x += (sp.x - s.x) * 0.25; s.y += (sp.y - s.y) * 0.25; if (Math.abs(s.x - sp.x) < 0.0005) s.x = sp.x; if (Math.abs(s.y - sp.y) < 0.0005) s.y = sp.y; }
      var facing = s.slot ? s.slot.facing : 'front';
      s.facing = facing;
      var pose = self.poseFor(s);
      s.pose = pose;
      var frame = 0;
      var multi = pose === 'work/type' || pose === 'work/sit' || pose === 'rest/sofa' || pose === 'rest/talk' || pose === 'rest/drink' || pose.indexOf('walk/') === 0;
      if (multi) frame = Math.floor(now / (pose.indexOf('walk/') === 0 ? 110 : 260));
      var agent = plushAgent(a);
      var blink = pose === 'idle/front' && !s.off && !s.sessionKind && agent &&
        agent !== 'claude' && !NO_POSE_FALLBACK[agent] && !(self.motionQuery && self.motionQuery.matches) &&
        (now + Math.round(a.x * 13007)) % 6300 < 155;
      var url = spriteFor(a, blink ? 'idle/blink' : pose, frame);
      var depth = Math.max(.94, Math.min(1.06, 1 + (s.y - .5) * .22));
      if (s.depth !== depth) {
        s.depth = depth;
        s.el.style.setProperty('--h', (a.h * (ART_SCALE[agent] || 1) * depth * 100).toFixed(3) + 'cqh');
      }
      var glow = !s.off && !s.moving && !s.jobDemo &&
        (s.sessionKind === 'working' || s.workState === 'writing' || s.workState === 'doing');
      if (s.glow !== glow) { s.glow = glow; s.el.classList.toggle('v6-at-work', glow); }
      self.setSprite(s, url);
      s.el.style.top = (s.y * 100) + '%';
      s.el.style.zIndex = String(10 + Math.round(s.y * 1000));
      s.el.dataset.pose = pose;
      s.el.dataset.facing = facing;
      s.el.dataset.off = s.off ? 'true' : 'false';
      /* walk/left 원화가 walk-side(오른쪽) 한 장뿐인 Claude(및 plush walk/left=walk/right)는
         왼쪽 이동 시 수평 반전해 진행 방향을 맞춘다. */
      s.el.classList.toggle('v6-flip', flipFor(pose, facing, url));
      s.el.classList.toggle('v6-off', !!s.off);
      s.el.classList.toggle('v6-moving', !!s.moving);
      var pid = (s.off || s.moving) ? null : propFor(a.id, s.intent, s.temp, self.lastPhase);
      if (s.propId !== pid) {
        s.propId = pid;
        if (pid) { s.prop.src = propUrl(pid); s.prop.hidden = false; s.prop.dataset.prop = pid; }
        else { s.prop.hidden = true; s.prop.removeAttribute('src'); }
      }
    });
    /* 겹침 방지: 멈춰 있는 사람끼리 몸통 폭보다 가까우면 좌우로 벌려 그린다(그림 위치만, 슬롯·경로는 그대로). */
    var pts = this.actors.map(function (a) { var s = self.state[a.id]; return { id: a.id, x: s.x, y: s.y, skip: !!(s.off || s.moving), seated: !!(s.slot && seatPoint(a, s.slot) !== s.slot), fixed: isSeat(s.slot) && canSit(a) }; });
    var offs = separate(pts);
    this.actors.forEach(function (a) {
      var s = self.state[a.id];
      var target = offs[a.id] || 0;
      s.ox = (s.ox || 0) + (target - (s.ox || 0)) * 0.3;
      if (Math.abs(s.ox - target) < 0.0002) s.ox = target;
      s.el.style.left = ((s.x + s.ox) * 100) + '%';
    });
    this.layoutChipLayer(now);
    if (this.roomLabel && (!this.roomAt || now - this.roomAt > 1000)) {
      this.roomAt = now;
      var count = this.actors.filter(function(a){
        var st = self.state[a.id];
        return !st.off && !st.moving && st.slot && st.slot.zone === 'main_conf';
      }).length;
      this.roomLabel.textContent = count ? '대회의실 · 지도 ' + count + '명' : '대회의실';
    }
    this.renderNpc(now);
    this.updateBubble(now);
    this.updateStatus(minute);
    if (this.debug) this.updateDebug();
    if (moved) this.lastMoveAt = now;
  };
  Scene.prototype.chipText = function (s) {
    var intent = s.intent;
    if (s.leaving) return this.liveState[s.cfg.id] === 'offline' ? { text: '오프라인', kind: 'real' } : { text: '퇴근', kind: 'staged' };
    if (s.off || !intent) return { text: '퇴근', kind: 'off' };
    if (s.sessionKind) return {text:s.sessionKind==='permission_wait'?'도구 승인 대기':'세션 작업',kind:'observed'};
    if (s.jobLabel) return { text: s.jobLabel, kind: s.jobDemo ? 'staged' : 'real' };
    var live = this.liveState[s.cfg.id];
    var real = live && live !== 'auto' && live !== 'unknown';
    /* 칩 글자는 상태 한 단어. 실제/연출 구분은 칩 색·점으로 하고, 한도 % 는 툴팁에만 둔다. */
    if (EMOTION[live]) return { text: EMOTION[live][0], kind: 'real' };
    return { text: statusWord(intent.label || '업무'), kind: real ? 'real' : 'staged' };
  };
  Scene.prototype.layoutChipLayer = function (now) {
    if (!this.size) this.resize();
    if (!this.size.w) return;
    var self = this, stage = this.size, boxes = [];
    this.actors.forEach(function (a) {
      var s = self.state[a.id];
      var overview = stage.w < 570 && self.stage.classList.contains('v6-live-host');
      var hideChip = s.off || ((CHIP_HIDDEN[a.id] || (overview && !self.liveState[a.id] && a.id.indexOf('.') > 0)) && !s.jobLabel && !s.sessionKind);
      s.el.tabIndex = !s.off && hideChip ? 0 : -1;
      if (s.off) {
        if (self.hoverActor === a.id) self.markActor('hover', null);
        if (self.selectedActor === a.id) self.markActor('selected', null);
      }
      if (hideChip) { s.chip.hidden = true; return; }
      s.chip.hidden = false;
      var info = self.chipText(s);
      if (s.status.textContent !== info.text) { s.status.textContent = info.text; s._measure = true; }
      var q = self.quotaOf(a.id);
      var tip = a.name + ' · ' + info.text + (typeof q === 'number' && q >= 0 ? ' · 한도 ' + Math.round(q) + '%' : '');
      if (s.chip.getAttribute('title') !== tip) {
        s.chip.setAttribute('title', tip);
        s.chip.setAttribute('aria-label', tip);
      }
      var iconKey = s.sessionKind==='permission_wait'?'review':s.sessionKind==='working'?'working':s.workState?WORK_ICON[s.workState]:stateIconKey(s.intent, self.liveState[s.cfg.id], s.off);
      if (s.iconKey !== iconKey) {
        s.iconKey = iconKey;
        s.icon.src = STATE_ICON[iconKey] || STATE_ICON.assigned;
        s.icon.alt = iconKey;
        s._measure = true;
      }
      if (s.chip.dataset.kind !== info.kind) { s.chip.dataset.kind = info.kind; s._measure = true; }
      s.chip.dataset.pose = s.pose || '';
      s.chip.dataset.real = info.kind === 'real' ? 'true' : 'false';
      s.chip.dataset.session = s.sessionKind || '';
      if (!s._w || s._measure) { s._w = s.chip.offsetWidth; s._h = s.chip.offsetHeight; s._measure = false; }
      var w = s._w, h = s._h;
      var cx = (s.x + (s.ox || 0)) * stage.w;
      var cy = (s.y - a.h * Math.max(1, s.depth || 1)) * stage.h - 6;
      boxes.push({ id: a.id, x: cx, y: Math.max(h / 2 + 1, cy), w: w, h: h, priority: info.kind === 'observed' ? 30 : info.kind === 'real' ? 20 : 10 });
    });
    var rects = layoutChips(boxes, stage, { pad: 1, maxRadius: 72 });
    boxes.forEach(function (b) {
      var r = rects[b.id], s = self.state[b.id];
      if (!r) return;
      s.chip.style.left = r.left + 'px';
      s.chip.style.top = r.top + 'px';
    });
    this.chipRects = rects;
  };
  Scene.prototype.updateBubble = function (now) {
    var item = this.queue.tick(now);
    /* 퇴근했거나 나가는 사람의 말풍선은 빈자리에 뜨므로 버린다. */
    if (item && this.state[item.actor] && (this.state[item.actor].off || this.state[item.actor].leaving)) { this.queue.until = 0; item = null; }
    /* 차례를 기다리는 사이 다음 단계로 넘어간 업무의 말은 버린다. */
    if (item && item.workKey && this.state[item.actor] && this.state[item.actor].workKey !== item.workKey) { this.queue.until = 0; item = null; }
    if (!item) { this.bubbleEl.hidden = true; this.bubbleActor = null; return; }
    var s = this.state[item.actor];
    if (!s) { this.bubbleEl.hidden = true; return; }
    this.bubbleEl.hidden = false;
    if (this.bubbleShown !== item) {
      this.bubbleShown = item;
      this.bubbleEl.textContent = '';
      if (item.icon) {
        var ic = this.doc.createElement('img'); ic.className = 'v6-bubble__icon'; ic.alt = ''; ic.src = eventUrl(item.icon);
        this.bubbleEl.append(ic);
      }
      /* 아이콘이 있으면 문장 앞 이모지는 뺀다 */
      this.bubbleEl.append(this.doc.createTextNode(item.icon ? String(item.text).replace(/^[^\uAC00-\uD7A3A-Za-z0-9]+\s*/, '') : item.text));
      this.bubbleHalf = this.bubbleEl.offsetWidth / 2 || 0;
    }
    this.bubbleEl.dataset.actor = item.actor;
    var r = this.chipRects && this.chipRects[item.actor];
    var stage = this.size;
    var left, top;
    if (r) { left = (r.left + r.right) / 2; top = r.top - 8; }
    else { left = (s.x + (s.ox || 0)) * stage.w; top = (s.y - s.cfg.h) * stage.h - 24; }
    var half = Math.min(stage.w / 2, Math.max(60, this.bubbleHalf + 4));
    this.bubbleEl.style.left = clamp(left, half, stage.w - half) + 'px';
    this.bubbleEl.style.top = Math.max(24, top) + 'px';
    this.bubbleActor = item.actor;
  };
  Scene.prototype.updateStatus = function (minute) {
    if (!this.statusEl) return;
    var counts = { work: 0, meeting: 0, rest: 0, off: 0 };
    var self = this;
    this.actors.forEach(function (a) {
      var s = self.state[a.id];
      if (s.off || !s.intent) { counts.off++; return; }
      if (s.intent.kind === 'meeting') counts.meeting++;
      else if (s.intent.kind === 'cafe' || s.intent.kind === 'rest') counts.rest++;
      else counts.work++;
    });
    var phase = phaseAt(minute);
    this.statusEl.textContent = hhmm(minute) + ' · ' + PHASE_LABEL[phase.phase] + ' · 업무 ' + counts.work + ' · 회의 ' + counts.meeting + ' · 휴게 ' + counts.rest + (counts.off ? ' · 퇴근 ' + counts.off : '');
  };
  Scene.prototype.updateDebug = function () {
    var self = this;
    this.slots.forEach(function (s) { self.debugSlots[s.id].dataset.occupied = 'false'; });
    this.actors.forEach(function (a) {
      var s = self.state[a.id];
      if (s.slotId && self.debugSlots[s.slotId]) {
        self.debugSlots[s.slotId].dataset.occupied = 'true';
        self.debugSlots[s.slotId].dataset.actor = a.id;
      }
    });
    if (this.npc && this.npc.visible && this.debugSlots[this.npc.slot.id]) {
      this.debugSlots[this.npc.slot.id].dataset.occupied = 'true';
      this.debugSlots[this.npc.slot.id].dataset.actor = this.npc.id;
    }
  };
  Scene.prototype.loop = function (rafNow) {
    if (!this.running) return;
    var now = Date.now();
    var dt = now - (this.lastTick || now);
    this.lastTick = now;
    this.frame++;
    this.clearTemp(now);
    if (dt > 100 || this.frame % 8 === 0) this.tick(now);
    else this.render(now, this.minuteNow(now));
    this.raf = root.requestAnimationFrame(this.loop);
  };
  Scene.prototype.destroy = function () {
    this.running = false;
    if (this.raf) root.cancelAnimationFrame(this.raf);
    if (this.ro) this.ro.disconnect();
    if (this.unbindPicking) this.unbindPicking();
  };
  Scene.prototype.debugState = function () {
    var self = this, chips = [], actors = [], overlapCount = 0;
    var list = [];
    Object.keys(this.chipRects || {}).forEach(function (id) {
      var r = self.chipRects[id];
      var chip = self.state[id].chip;
      list.push({ id: id, left: r.left, top: r.top, right: r.right, bottom: r.bottom, kind: chip.dataset.kind, text: chip.textContent });
    });
    for (var i = 0; i < list.length; i++) for (var j = i + 1; j < list.length; j++) if (overlaps(list[i], list[j], 0.5)) overlapCount++;
    this.actors.forEach(function (a) {
      var el = self.state[a.id].el.getBoundingClientRect();
      var st = self.stage.getBoundingClientRect();
      actors.push({ id: a.id, x: el.left - st.left, y: el.top - st.top, w: el.width, h: el.height, off: !!self.state[a.id].off, slot: self.state[a.id].slotId, px: self.state[a.id].x, py: self.state[a.id].y });
    });
    var assignments = {};
    this.actors.forEach(function (a) {
      var s = self.state[a.id];
      if (!s.slotId) return;
      var got = (self.prevAssign || {})[a.id];
      assignments[a.id] = { slotId: s.slotId, x: s.x, y: s.y, moving: !!s.moving, overflow: !!(got && got.overflow), target: s.intent && s.intent.zone };
    });
    return {
      minute: Math.round(this.minuteNow()),
      phase: phaseAt(this.minuteNow()).phase,
      chipOverlaps: overlapCount,
      chips: list,
      assignments: assignments,
      actors: actors,
      bubble: this.bubbleEl.hidden ? null : this.bubbleEl.dataset.actor,
      npc: this.npc ? {
        id: this.npc.id, visible: !!this.npc.visible, pose: this.npc.pose, frame: this.npc.frame,
        slotId: this.npc.slot.id, serving: !!this.npc.servingUntil && this.npc.pose === 'serve',
        hasChip: !!this.npc.el.querySelector('.v6-chip'), tag: this.npc.tag ? this.npc.tag.textContent : null
      } : null,
      slotsUsed: Object.keys(this.prevAssign || {}).length,
      moving: this.actors.filter(function (a) { return self.state[a.id].moving; }).length,
      size: this.size
    };
  };

  /* ── boot ─────────────────────────────────────────────── */
  function loadJSON(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); });
  }
  function boot(options) {
    var o = options || {};
    var doc = o.doc || root.document;
    var stage = o.stage || doc.getElementById('v6Stage');
    if (!stage) return Promise.reject(new Error('v6Stage 없음'));
    var params = new URLSearchParams(root.location.search);
    var debug = params.get('office') === 'debug' || params.get('debug') === '1';
    var t = params.get('t');
    var time = t ? parseMinute(t) : null;
    return Promise.all([
      o.config ? Promise.resolve(o.config) : loadJSON('assets/office/backgrounds/single/layout.json?v=684'),
      o.slots ? Promise.resolve(o.slots) : loadJSON('assets/office/layout-slots.json?v=5')
    ]).then(function (res) {
      var scene = new Scene({
        doc: doc, stage: stage, viewport: o.viewport, config: res[0], slots: res[1],
        time: time, debug: debug, live: o.live || {}, quota: o.quota,
        dayKey: o.dayKey, onStatus: o.onStatus
      });
      if (o.statusEl) scene.statusEl = o.statusEl;
      if (root.HQPlushOffice && typeof root.HQPlushOffice.load === 'function') {
        root.HQPlushOffice.load().then(function () { scene.layoutChipLayer(); }).catch(function () {});
      }
      scene.tick(Date.now(), true);
      return scene;
    });
  }

  return {
    VERSION: VERSION,
    ROUTINE: ROUTINE,
    teamSessions: teamSessions,
    LEADERS: LEADERS,
    TEAMS: TEAMS,
    PHASE_LABEL: PHASE_LABEL,
    LIVE_LABEL: LIVE_LABEL,
    hhmm: hhmm,
    parseMinute: parseMinute,
    phaseAt: phaseAt,
    kstMinute: kstMinute,
    kstDayKey: kstDayKey,
    buildContext: buildContext,
    routineIntent: routineIntent,
    shiftIntent: shiftIntent,
    seatPoint: seatPoint,
    separate: separate,
    propFor: propFor,
    planMicro: planMicro,
    microKinds: microKinds,
    resolveIntent: resolveIntent,
    assignSlots: assignSlots,
    layoutChips: layoutChips,
    overlaps: overlaps,
    BubbleQueue: BubbleQueue,
    buildRoute: buildRoute,
    clearLine: clearLine,
    navRoute: navRoute,
    navLinks: navLinks,
    spriteFor: spriteFor,
    flipFor: flipFor,
    stateIconKey: stateIconKey,
    STATE_ICON: STATE_ICON,
    BARISTA: BARISTA,
    CHIP_HIDDEN: CHIP_HIDDEN,
    baristaOnDuty: baristaOnDuty,
    statusWord: statusWord,
    nearbyActor: nearbyActor,
    isPickTap: isPickTap,
    Scene: Scene,
    boot: boot
  };
});

;

/* Source: js/hq-office-v6-live.js */
/* V6 오피스맵을 라이브 사이트(#v5Stage)에 올리는 연결 모듈.
   - 그림맵·바닥 슬롯·일과 연출은 hq-office-v6.js 가 담당하고, 여기서는 마운트와 실제 상태 전달만 한다.
   - 실제 상태(서버 확인 데이터)가 있을 때만 연출을 덮어쓴다. 서버 미확인이면 전원 auto(연출).
   - 되돌리기: 주소에 ?office=v5 를 붙이면 기존 V5 장면을 그대로 쓴다. */
(function (root) {
  'use strict';
  var d = root.document;
  if (!d) return;
  var params = new URLSearchParams(root.location.search);
  if (params.get('office') === 'v5') return;
  var scene = null, pending = null, lastKey = '', lastLive = {}, localLive = {};
  var MAP = { busy: 'working', working: 'working', review: 'working', reporting: 'working',
    approval_pending: 'approval', responding: 'responding', quota_limited: 'quota_limited',
    qa_passed: 'qa_passed', qa_failed: 'qa_failed', meeting: 'meeting', approval: 'approval', idle: 'idle', waiting: 'idle', away: 'away', offline: 'offline' };

  function toLive(list, known) {
    var out = {};
    if (!known || !Array.isArray(list)) return out;
    list.forEach(function (m) {
      if (!m || !m.id || m.scenePlaceholder) return;
      var v = MAP[m.status];
      /* 끝난 뒤에도 남아 있는 '업무 중'은 실제 업무로 보이지 않게 한다. */
      if ((v === 'working' || v === 'responding') && root.HQOfficeWork && !root.HQOfficeWork.busyIsCurrent(m, Date.now())) return;
      if (v) out[m.id] = v;
    });
    return out;
  }
  function apply(live) {
    lastLive = live;
    if (!scene) { pending = live; return; }
    var now = Date.now(), merged = Object.assign({}, live);
    Object.keys(localLive).forEach(function (id) {
      var o = localLive[id];
      if (o.until && now > o.until) { delete localLive[id]; return; }
      merged[id] = o.v;
    });
    live = merged;
    var key = JSON.stringify(live);
    if (key === lastKey) return;
    lastKey = key;
    scene.actors.forEach(function (a) { scene.setLive(a.id, live[a.id] || 'auto'); });
  }
  function mount() {
    var stage = d.getElementById('v5Stage');
    if (!stage || !root.HQOfficeV6) return;
    var host = d.createElement('div');
    host.className = 'v6-live-host';
    stage.appendChild(host);
    stage.dataset.office = 'v6';
    /* V5 가 레이아웃을 불러온 뒤 stage 를 비우므로(replaceChildren) 사라지면 다시 붙인다. */
    if (root.MutationObserver) {
      new root.MutationObserver(function () {
        if (host.parentNode !== stage && stage.dataset.office === 'v6') stage.appendChild(host);
      }).observe(stage, { childList: true });
    }
    root.HQOfficeV6.boot({ stage: host }).then(function (s) {
      scene = s;
      root.HQOfficeV6Scene = s;
      if (pending) apply(pending);
      var lastPress = null;
      s.onPick = function (id, anchor, ev) {
        var previous = lastPress, api = root.HQOfficeAssignments;
        lastPress = ev && ev.pointerType === 'mouse' ? {id:id, at:ev.timeStamp, x:ev.clientX, y:ev.clientY} : null;
        if (lastPress && previous && previous.id === id && ev.timeStamp - previous.at < 380 &&
            Math.hypot(previous.x - ev.clientX, previous.y - ev.clientY) < 7 && api && api.account(id)) {
          lastPress = null; closePicker(); api.compose(id); return;
        }
        openPicker(id, anchor, stage);
      };
      buildShiftBar(stage.parentNode && stage.closest ? (stage.closest('#hqSingleOffice') || stage.parentNode) : stage);
    }).catch(function () {
      stage.dataset.office = 'v5';
      if (host.parentNode) host.parentNode.removeChild(host);
    });
  }
  /* ── 캐릭터를 눌러 상태 변경 ─────────────────────────────
     실제 멤버는 app.js(HQCrewStatus)로 저장 → 서버 연결 시 PATCH. 보조 역할처럼 멤버 목록에 없는 캐릭터는 이 화면에서만 바뀐다. */
  var PICK = [['busy', '업무', 'working'], ['meeting', '회의', 'meeting'], ['approval', '결재 대기', 'approval'],
    ['idle', '휴식', 'idle'], ['away', '자리 비움', 'away'], ['offline', '오프라인', 'offline']];
  var picker = null, pickerAnchor = null, pickerTimer = null, pickerPlace = null;
  function elapsedLabel(ms) {
    var mins = Math.max(0, Math.floor(ms / 60000));
    var days = Math.floor(mins / 1440), hours = Math.floor(mins % 1440 / 60), rest = mins % 60;
    return (days ? days + '일 ' : '') + (hours ? hours + '시간 ' : '') + ((!days && !hours) || rest ? rest + '분' : '');
  }
  function placePicker(box, anchor, host) {
    var hr = host.getBoundingClientRect(), ar = anchor.getBoundingClientRect();
    var vp = root.visualViewport, vx = vp ? vp.offsetLeft : 0, vy = vp ? vp.offsetTop : 0;
    var vw = vp ? vp.width : root.innerWidth, vh = vp ? vp.height : root.innerHeight;
    var leftEdge = Math.max(hr.left, vx) + 8, rightEdge = Math.min(hr.right, vx + vw) - 8;
    var topEdge = Math.max(hr.top, vy) + 8, bottomEdge = Math.min(hr.bottom, vy + vh) - 12;
    var dock = host.querySelector('.v54-work-dock');
    var dr = dock && dock.getClientRects().length ? dock.getBoundingClientRect() : null;
    if (dr && dr.width > dr.height) topEdge = Math.max(topEdge, dr.bottom + 8); /* 왼쪽 세로 메뉴는 위를 가리지 않는다 */
    var mobile = vw <= 600, width = Math.max(0, Math.min(mobile ? 420 : 300, rightEdge - leftEdge));
    var maxHeight = Math.max(0, bottomEdge - topEdge);
    box.style.width = width + 'px'; box.style.maxHeight = maxHeight + 'px';
    var h = Math.min(box.offsetHeight, maxHeight);
    var left = mobile ? (leftEdge + rightEdge - width) / 2 : Math.max(leftEdge, Math.min(rightEdge - width, ar.left + ar.width / 2 - width / 2));
    var top = mobile ? bottomEdge - h : ar.bottom + 6;
    if (!mobile && top + h > bottomEdge) top = ar.top - h - 6;
    top = Math.max(topEdge, Math.min(bottomEdge - h, top));
    box.style.left = (left - hr.left) + 'px'; box.style.top = (top - hr.top) + 'px';
  }
  function closePicker(restoreFocus) {
    if (pickerTimer) { root.clearInterval(pickerTimer); pickerTimer = null; }
    if (pickerPlace) {
      root.removeEventListener('resize', pickerPlace);
      if (root.visualViewport) { root.visualViewport.removeEventListener('resize', pickerPlace); root.visualViewport.removeEventListener('scroll', pickerPlace); }
      pickerPlace = null;
    }
    if (picker) { picker.remove(); picker = null; }
    if (scene) scene.markActor('selected', null);
    if (restoreFocus === true && pickerAnchor && pickerAnchor.isConnected && !pickerAnchor.hidden) pickerAnchor.focus({preventScroll:true});
    pickerAnchor = null;
  }
  d.addEventListener('pointerdown', function (ev) { if (picker && !picker.contains(ev.target)) closePicker(); }, true);
  d.addEventListener('keydown', function (ev) { if (picker && ev.key === 'Escape') { ev.preventDefault(); closePicker(true); } }, true);
  function locate(id) {
    var state = scene.state[id];
    if (!state || state.off) return;
    closePicker();
    var stage = d.getElementById('v5Stage');
    stage.dispatchEvent(new root.CustomEvent('hq:locate', {detail:{x:state.x+(state.ox||0), y:state.y-state.cfg.h/2}}));
    (state.chip.hidden ? state.el : state.chip).focus({preventScroll:true});
    state.el.classList.add('v6-located');
    root.clearTimeout(state.locateTimer);
    state.locateTimer = root.setTimeout(function(){ state.el.classList.remove('v6-located'); }, 2500);
  }
  function node(tag, label, cls) {
    var el = d.createElement(tag);
    if (cls) el.className = cls;
    if (label) el.textContent = label;
    if (tag === 'button') el.type = 'button';
    return el;
  }
  function describe(state) {
    var info = scene.chipText(state), api = root.HQOfficeAssignments;
    var source = api && api.source ? api.source() : 'unknown';
    if (state.off) return '지도 밖';
    if (info.kind === 'observed') return '세션 · ' + info.text;
    if (state.jobDemo || (source === 'demo' && state.jobLabel)) return '예시 · ' + info.text;
    if (info.kind === 'staged') return '일과 · ' + info.text;
    return (source === 'server' && !localLive[state.cfg.id] ? '연결 · ' : '화면 · ') + info.text;
  }
  function buildGallery(bar) {
    var trigger = node('button','캐릭터 도감','v6-gallery-open');
    trigger.setAttribute('aria-haspopup','dialog');
    bar.append(trigger);
    var modal = node('dialog',null,'v6-gallery');
    modal.setAttribute('aria-label','캐릭터 도감');
    var header = node('header'), close = node('button','닫기'), grid = node('div',null,'v6-gallery-grid');
    header.append(node('h2','캐릭터 도감'),close);
    modal.append(header,node('p','일과는 지도 연출입니다. 업무 지시를 누르면 개인 채팅이 열립니다.'),grid);
    d.body.append(modal);
    var timer;
    close.onclick = function(){ modal.close(); };
    modal.addEventListener('close',function(){ root.clearInterval(timer); });
    trigger.onclick = function(){
      closePicker();
      grid.replaceChildren();
      var api = root.HQOfficeAssignments;
      var kit = {jihun:'clipboard',gpt:'notebook',pickle1:'folder',pickle2:'phone',
        claude:'headset',notion:'binder',gemini:'paper-stack',muse:'tablet',
        'gpt.plan':'clipboard','gpt.ux':'tablet','pickle1.infra':'laptop-open',
        'claude.fe':'laptop-open','claude.be':'headset','pickle2.life':'camera'};
      var cards = scene.actors.map(function(a){
        var card = node('article'), image = node('img'), status = node('small'), actions = node('div');
        var find = node('button','위치 보기'), state = scene.state[a.id];
        image.alt = ''; image.draggable = false;
        image.onerror = function(){ image.onerror = null; image.src = state.img.src; };
        image.src = root.HQOfficeV6.spriteFor(a,'idle/front',0);
        var desk = scene.slotDoc.slots.find(function(slot){return slot.kind === 'work' && slot.member === a.id;});
        var area = desk ? desk.label.split('·').slice(0,-1).join('·') : '';
        var prop = node('img',null,'v6-kit'), title = node('span'), zone = node('small',area);
        prop.alt = ''; prop.onerror = function(){prop.hidden = true;};
        prop.src = 'assets/plush-v3/props/' + (kit[a.id] || 'folder') + '.webp';
        card.append(image,prop,node('strong',a.name),zone,status,title);
        find.onclick = function(){ if (!state.off) { modal.close(); locate(a.id); } };
        actions.append(find);
        if (api && api.account(a.id)) {
          var chat = node('button','업무 지시');
          chat.onclick = function(){ modal.close(); api.compose(a.id); };
          actions.append(chat);
        }
        card.append(actions); grid.append(card);
        return function(jobs){
          var job = (jobs[a.id] || [])[0];
          title.textContent = job && job.title || '';
          title.hidden = !title.textContent;
          status.textContent = describe(state);
          find.disabled = !!state.off;
        };
      });
      function refresh(){
        var jobs = api ? api.jobs() : {};
        cards.forEach(function(update){ update(jobs); });
      }
      refresh(); timer = root.setInterval(refresh,2000);
      modal.showModal(); modal.scrollTop = 0;
    };
  }
  function openPicker(id, anchor, stage) {
    closePicker();
    var actor = scene.actors.filter(function (a) { return a.id === id; })[0];
    if (!actor || !scene.state[id] || scene.state[id].off) return;
    scene.markActor('selected', id); pickerAnchor = anchor;
    var crew = root.HQCrewStatus, real = !!(crew && crew.has(id));
    var cur = real ? crew.get(id) : (localLive[id] ? PICK.filter(function (p) { return p[2] === localLive[id].v; }).map(function (p) { return p[0]; })[0] : null);
    var box = d.createElement('div');
    box.className = 'v6-pick'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', actor.name + ' 상태 변경');
    var head = d.createElement('div'); head.className = 'v6-pick__head';
    // Keep a stable front view even while the actor moves away.
    var portrait = d.createElement('img');
    portrait.className = 'v6-pick__portrait';
    portrait.alt = ''; portrait.draggable = false;
    portrait.onerror = function () {
      var fallback = scene.state[id] && scene.state[id].img.getAttribute('src');
      if (fallback && fallback !== portrait.getAttribute('src')) {
        portrait.onerror = function () { portrait.hidden = true; };
        portrait.src = fallback;
      } else portrait.hidden = true;
    };
    portrait.src = root.HQOfficeV6.spriteFor(actor, 'idle/front', 0);
    head.append(portrait);
    var identity = node('div',null,'v6-identity'), zoom = node('button','위치 확대');
    zoom.onclick = function(){ locate(id); };
    identity.append(node('b',actor.name),node('small',describe(scene.state[id])),zoom);
    head.append(identity);
    var x = d.createElement('button'); x.type = 'button'; x.className = 'v6-pick__x'; x.setAttribute('aria-label', '닫기'); x.textContent = '×';
    x.addEventListener('click', function () { closePicker(true); }); head.append(x);
    box.append(head);
    var assignments = root.HQOfficeAssignments;
    if (!assignments || !assignments.account(id)) {
      pickerTimer = root.setInterval(function(){
        if (scene.state[id].off) { closePicker(); return; }
        identity.querySelector('small').textContent = describe(scene.state[id]);
      },1000);
    } else {
      var command = d.createElement('button');
      command.type = 'button'; command.className = 'v6-pick__auto';
      command.textContent = actor.name + '에게 업무 지시';
      command.onclick = function () { closePicker(); assignments.compose(id); };
      box.append(command);
      var details = d.createElement('details'), summary = d.createElement('summary'), list = d.createElement('div');
      details.className = 'v6-pick__jobs'; details.open = (assignments.jobs()[id] || []).length <= 3;
      details.append(summary, list); box.append(details);
      var sessionNote=d.createElement('p');sessionNote.className='v6-session-picker';sessionNote.textContent='세션 미확인 · 실행권과 별개';box.append(sessionNote);
      var jobSig = '', previousCount = (assignments.jobs()[id] || []).length;
      function refreshJobs() {
        var jobs = assignments.jobs()[id] || [], now = Date.now(), st = scene.state[id];
        var obs=root.HQSessionObservation&&root.HQSessionObservation.account(id,now);sessionNote.textContent=(obs?obs.label:'세션 미확인')+' · 업무 실행권·결재와 별개';
        if (!st || st.off) { closePicker(); return; }
        identity.querySelector('small').textContent = describe(st);
        var status = st.jobLabel || (jobs.length ? '회신 대기' : '담당 업무 없음');
        var rows = jobs.map(function (job) {
          var elapsed = Number.isFinite(job.at) ? ' · 지시 후 ' + elapsedLabel(now - job.at) : '';
          return (job.doing ? '진행 중' : '회신 대기') + elapsed + ' · ' + (job.title || '제목 없음');
        });
        if (previousCount <= 3 && jobs.length > 3) details.open = false;
        previousCount = jobs.length;
        var sig = JSON.stringify([status, rows]);
        if (sig === jobSig) return;
        jobSig = sig;
        summary.textContent = status + ' · ' + jobs.length + '건';
        list.replaceChildren();
        rows.forEach(function (row) { var line = d.createElement('div'); line.textContent = row; list.append(line); });
        if (!rows.length) { var empty = d.createElement('div'); empty.textContent = '현재 확인 가능한 진행·미회신 업무가 없습니다.'; list.append(empty); }
      }
      refreshJobs();
      if (pickerTimer) root.clearInterval(pickerTimer);
      pickerTimer = root.setInterval(refreshJobs, 1000);
    }
    var grid = d.createElement('div'); grid.className = 'v6-pick__grid';
    PICK.forEach(function (p) {
      var btn = d.createElement('button'); btn.type = 'button'; btn.textContent = p[1];
      btn.setAttribute('aria-pressed', String(cur === p[0]));
      btn.addEventListener('click', function () {
        /* 실제 멤버도 서버 반영이 돌아올 때까지 90초간 화면에 먼저 보여 준다. */
        if (real) crew.apply(id, p[0]);
        localLive[id] = { v: p[2], until: real ? Date.now() + 90000 : 0 };
        lastKey = '';
        apply(lastLive);
        closePicker();
      });
      grid.append(btn);
    });
    box.append(grid);
    var auto = d.createElement('button'); auto.type = 'button'; auto.className = 'v6-pick__auto';
    auto.textContent = real ? '고르면 실제 상태로 저장돼요' : '자동 일과로 되돌리기 (화면 전용)';
    auto.disabled = real;
    auto.addEventListener('click', function () { delete localLive[id]; lastKey = ''; apply(lastLive); closePicker(); });
    box.append(auto);
    var host = stage.closest ? (stage.closest('#hqSingleOffice') || stage.parentNode) : stage.parentNode;
    box.style.overflowY = 'auto';
    host.append(box);
    picker = box;
    pickerPlace = function () { if (picker === box) placePicker(box, anchor, host); };
    pickerPlace();
    root.addEventListener('resize', pickerPlace);
    if (root.visualViewport) { root.visualViewport.addEventListener('resize', pickerPlace); root.visualViewport.addEventListener('scroll', pickerPlace); }
    box.addEventListener('toggle', pickerPlace, true);
    x.focus({preventScroll:true});
  }
  /* ── 출근/퇴근 버튼 (연출 전용, 오늘 하루만 기억) ─────────── */
  var SHIFT_KEY = 'hq-v6-shift';
  function today() { return root.HQOfficeV6.kstDayKey(new Date()); }
  function loadShift() {
    try { var v = JSON.parse(root.localStorage.getItem(SHIFT_KEY) || 'null'); return v && v.day === today() ? v.mode : null; } catch (e) { return null; }
  }
  function saveShift(mode) {
    try { if (mode) root.localStorage.setItem(SHIFT_KEY, JSON.stringify({ day: today(), mode: mode })); else root.localStorage.removeItem(SHIFT_KEY); } catch (e) { /* 저장 불가해도 화면은 동작 */ }
  }
  function buildShiftBar(parent) {
    var bar = d.createElement('div');
    bar.className = 'v6-shift-bar';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '오피스 일과');
    /* 평소에는 지금 모드만 보이는 작은 버튼 하나 — 펼친 묶음이 카페 자리를 가리지 않게 한다. */
    var toggle = d.createElement('button'), menu = d.createElement('div');
    toggle.type = 'button'; toggle.className = 'v6-shift-toggle';
    menu.className = 'v6-shift-menu'; menu.id = 'v6ShiftMenu'; menu.hidden = true;
    toggle.setAttribute('aria-controls', menu.id);
    bar.append(toggle, menu); buildGallery(bar);
    function open(on) { menu.hidden = !on; toggle.setAttribute('aria-expanded', String(on)); }
    open(false);
    toggle.addEventListener('click', function () { open(menu.hidden); });
    d.addEventListener('pointerdown', function (ev) { if (!menu.hidden && !bar.contains(ev.target)) open(false); }, true);
    bar.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && !menu.hidden) { ev.stopPropagation(); open(false); toggle.focus(); } });
    var buttons = {};
    [['in', '출근'], ['out', '퇴근'], ['brief', '대회의실 소집'], ['desk', '자리 복귀'], ['break', '휴식'], ['auto', '자동 일과']].forEach(function (b) {
      var btn = d.createElement('button');
      btn.type = 'button'; btn.dataset.shift = b[0]; btn.textContent = b[1];
      btn.title = b[1] + ' · 다시 누르면 자동 일과';
      btn.addEventListener('click', function () {
        var next = b[0] === 'auto' || scene.shift === b[0] ? null : b[0];
        set(next); open(false); toggle.focus({ preventScroll: true });
      });
      menu.appendChild(btn); buttons[b[0]] = btn;
    });
    function set(mode) { show(scene.setShift(mode)); }
    function show(m) {
      saveShift(m);
      toggle.textContent = '일과 · ' + (m ? buttons[m].textContent : '자동') + ' ▾';
      Object.keys(buttons).forEach(function (k) { buttons[k].setAttribute('aria-pressed', String(k === m || (k === 'auto' && m === null))); });
    }
    scene.onShift = show; /* 자정을 넘기면 장면이 자동 일과로 되돌린다 */
    parent.appendChild(bar);
    /* 줌 버튼 묶음(.v54-camera) 바로 위에 붙인다. 위치는 화면 크기에 따라 바뀌므로 매번 잰다. */
    function place() {
      var cam = d.querySelector('#hqSingleOffice .v54-camera');
      var box = parent.getBoundingClientRect();
      if (!cam || !cam.offsetParent) { bar.style.left = '14px'; bar.style.bottom = ''; bar.style.top = '14px'; return; }
      var r = cam.getBoundingClientRect();
      bar.style.top = '';
      bar.style.left = Math.round(r.left - box.left) + 'px';
      bar.style.bottom = Math.round(box.bottom - r.top + 8) + 'px';
    }
    place();
    root.addEventListener('resize', place);
    root.setTimeout(place, 600);
    root.setTimeout(place, 2000);
    set(loadShift());
  }
  root.HQOfficeV6Live = {
    sync: function (list, known) { apply(toLive(list, known)); },
    toLive: toLive
  };
  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', mount); else mount();
})(typeof window !== 'undefined' ? window : this);

;
