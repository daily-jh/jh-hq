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
function showPending(message){var p=hostEl().querySelector('.v5-pending');if(p){var text=p.querySelector('span');if(text)text.textContent=message;else p.textContent=message;}}
function updateMood(){
 if(!shell)return;var next=mood(seoulHour(new Date()));if(!active||!ready||!config){shell.dataset.mood=next;return;}
 var key=config.backgrounds?next:'day';
 loadBackground(config,key).then(function(img){if(!active||mood(seoulHour(new Date()))!==next)return;if(!img.isConnected)(cameraEl||stage).prepend(img);(cameraEl||stage).querySelectorAll('.v5-art').forEach(function(a){a.hidden=a!==img;});shell.dataset.mood=next;}).catch(function(){/* Retain the last verified image on a failed mood transition. */});
}
function layoutTags(){
 if(!active||!ready||!stage||stage.offsetWidth<60||stage.offsetHeight<60||tagLayoutQueued)return;tagLayoutQueued=true;root.requestAnimationFrame(function(){tagLayoutQueued=false;if(!active||!ready||!stage)return;
 var host=hostEl(),r=stage.getBoundingClientRect(),sw=stage.offsetWidth||1,sh=stage.offsetHeight||1,sc=Math.max(0.2,camState.scale||1),cx=r.left+r.width/2,cy=r.top+r.height/2;
 function toLocal(b){var l=(b.left-cx-camState.x)/sc+cx-r.left,t=(b.top-cy-camState.y)/sc+cy-r.top,w=b.width/sc,h=b.height/sc;return {left:l,top:t,right:l+w,bottom:t+h,width:w,height:h};}
 function overlap(a,b){var w=Math.min(a.right,b.right)-Math.max(a.left,b.left),h=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);return w>0&&h>0?w*h:0;}
 var tags=Array.from(host.querySelectorAll('.v5-team,.v5-name')),placed=[];
 tags.forEach(function(el){el.style.translate='none';});
 var obstacles=Array.from(host.querySelectorAll('.v5-team')).map(function(el){return toLocal(el.getBoundingClientRect());});
 var bodies=Array.from(host.querySelectorAll('.v5-actor')).map(function(el){var img=el.querySelector('img');return {id:el.dataset.actor,box:toLocal((img||el).getBoundingClientRect())};});
 var vw=(viewportEl&&viewportEl.clientWidth)||root.innerWidth||0,vh=(viewportEl&&viewportEl.clientHeight)||root.innerHeight||0;
 tags.filter(function(el){return el.classList.contains('v5-name');}).forEach(function(tag){
  var own=tag.dataset.actor,b=toLocal(tag.getBoundingClientRect()),fixed=obstacles.concat(bodies.filter(function(x){return x.id!==own;}).map(function(x){return x.box;})).concat(placed);
  var dx0=Math.max(0,Math.min(sw-b.width,b.left)),dy0=Math.max(2,Math.min(sh-2-b.height,b.top));
  var stepH=b.height+2,stepW=b.width*0.42+4,best=null;
  function cutOf(box){if(!vw||!vh)return 0;var l=r.left+(box.left-sw/2)*sc+sw/2+camState.x,t=r.top+(box.top-sh/2)*sc+sh/2+camState.y,w=box.width*sc,h=box.height*sc;return Math.max(0,-l)*h+Math.max(0,l+w-vw)*h+Math.max(0,-t)*w+Math.max(0,t+h-vh)*w;}
  for(var row=0;row<17;row++){var dy=(row===0?0:(row%2?1:-1)*Math.ceil(row/2)*stepH);for(var col=0;col<13;col++){var dx=(col===0?0:(col%2?1:-1)*Math.ceil(col/2)*(stepW*0.55)),left=dx0+dx,top=dy0+dy;if(left<2||top<2||left+b.width>sw-2||top+b.height>sh-2)continue;var box={left:left,top:top,right:left+b.width,bottom:top+b.height,width:b.width,height:b.height},score=0;for(var i=0;i<fixed.length;i++)score+=overlap(box,fixed[i]);score=score*2+cutOf(box)+Math.min(40,(Math.abs(dx)+Math.abs(dy))*0.25);if(!best||score<best.score-0.01)best={x:left-dx0,y:top-dy0,score:score,box:box};if(best.score===0)break;}if(best&&best.score===0)break;}
  if(!best)best={x:0,y:0,box:b};
  tag.style.translate=best.x+'px '+best.y+'px';tag.dataset.tagScore=String(Math.round(best.score));placed.push(best.box);
 });
 });}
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
function refreshDetail(){if(!detail||!selectedActor)return;var a=config.actors.find(function(a){return a.id===selectedActor;});if(!a)return;var m=members.find(function(m){return m.id===(a.parent||a.id);}),list=known?actorTasks(a,tasks,root.HQTeamRoles):[];detail.querySelector('h2').textContent=a.name;detail.querySelector('.v54-detail-status').textContent=!known?'서버 상태 미확인':a.parent?'상위 계정 '+(m?m.name:a.parent)+' · '+(roleState(list)==='doing'?'업무보드 진행 중':roleState(list)==='todo'?'업무 배정 대기':'확인된 역할 업무 없음')+' · 독립 실행 아님':m&&!m.scenePlaceholder?'상태: '+(m.status||'미확인'):'상태 미확인';var host=detail.querySelector('ul');host.replaceChildren();list.filter(function(t){return t.status==='doing'||t.status==='todo';}).slice(0,8).forEach(function(t){var li=d.createElement('li');li.textContent=(t.status==='doing'?'진행 · ':'할 일 · ')+(root.HQTeamRoles?root.HQTeamRoles.stripRoleTag(t.title):String(t.title||''));host.append(li);});if(!host.children.length){var li=d.createElement('li');li.textContent=known?'확인된 진행·대기 업무 없음':'연결 후 확인 가능';host.append(li);}}
function openDetail(id){selectedActor=id;if(!detail){detail=d.createElement('dialog');detail.className='v54-actor-detail';detail.setAttribute('aria-labelledby','v54DetailTitle');var title=d.createElement('h2');title.id='v54DetailTitle';var status=d.createElement('p');status.className='v54-detail-status';var list=d.createElement('ul');var actions=d.createElement('div');['업무 보드','닫기'].forEach(function(label,i){var b=d.createElement('button');b.type='button';b.textContent=label;b.addEventListener('click',function(){detail.close();if(i===0&&root.HQWorkspace)root.HQWorkspace.open('work','personal');});actions.append(b);});detail.append(title,status,list,actions);shell.append(detail);detail.addEventListener('close',function(){selectedActor=null;});}refreshDetail();if(!detail.open)detail.showModal();}
function syncLiving(){var el=d.getElementById('v5Living');if(!el)return;var c={busy:0,meeting:0,idle:0,wait:0,unknown:0};actors.forEach(function(node){var k=node.dataset.liveStatus||'unknown';if(k==='busy'||k==='online'||k==='approval'||k==='reporting'||k==='review')c.busy++;else if(k==='meeting')c.meeting++;else if(k==='idle'||k==='away')c.idle++;else if(k==='offline'||k==='waiting')c.wait++;else c.unknown++;});el.textContent='업무 '+c.busy+' · 회의 '+c.meeting+' · 휴식 '+c.idle+' · 대기 '+c.wait+(c.unknown?' · 미확인 '+c.unknown:'');}
function renderActors(){if(!ready)return;actors.forEach(function(node,id){var m=members.find(function(x){return x.id===id;});var status=node.querySelector('.v5-status');var verified=known&&m&&!m.scenePlaceholder&&!node.dataset.roleParent;node.dataset.liveStatus=verified?String(m.status||'unknown'):'unknown';node._name.dataset.liveStatus=node.dataset.liveStatus;if(node.dataset.roleParent){var assigned=known?roleState(actorTasks(node._depth,tasks,root.HQTeamRoles)):'unknown';node.dataset.roleAssignment=assigned;node._name.dataset.roleAssignment=assigned;if(known&&active&&!moving.has(id)){var roleTarget=assigned==='doing'?'role-work':'home';if(node._destination!==roleTarget&&moveActor(id,roleTarget))node._destination=roleTarget;}}else if(!verified||!destination(m))node._destination=null;if(verified&&!moving.has(id)&&active){var target=destination(m);if(target&&node._destination!==target){if(moveActor(id,target,true))node._destination=target;}}status.textContent=node.dataset.roleParent?'가상 역할 · 별도 실행 미확인':known&&m?'상태: '+String(m.status||'미확인'):'상태 미확인';});syncLiving();layoutTags();}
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
  var host=cameraEl||stage;host.replaceChildren(img);navigation=root.HQSingleNav&&root.HQSingleNav.build(c);stage.dataset.photoMoods=c.backgrounds?'true':'false';shell.dataset.mood=key;
  if(!c.backgrounds){var light=d.createElement('div');light.className='v5-light';light.setAttribute('aria-hidden','true');host.append(light);}
  c.labels.forEach(function(l){var z=(c.zones||[]).find(function(z){return z.name===l.text;}),view=z&&zoneView(z.action),el=d.createElement(view?'button':'span');el.className='v5-team';el.textContent=l.text;el.style.left=l.x*100+'%';el.style.top=l.y*100+'%';if(view){el.type='button';el.classList.add('v54-zone-link');el.setAttribute('aria-label',l.text+' · '+(z.action==='rest'?'비서 상태 확인':'관련 업무 열기'));el.addEventListener('click',function(){if(root.HQWorkspace)root.HQWorkspace.open(view,'personal');});}host.append(el);});
  c.actors.forEach(function(a){if(actors.has(a.id))return;var el=d.createElement('div');el.className='v5-actor';el.dataset.actor=a.id;if(a.parent)el.dataset.roleParent=a.parent;el.style.left=a.x*100+'%';el.style.top=a.y*100+'%';el.style.setProperty('--actor-height',a.h*(a.id==='claude'?.82:1)*100+'cqh');el.style.zIndex=depth(a,a.y);el._depth=a;var img=d.createElement('img');img.alt='';img.draggable=false;el.tabIndex=0;el.setAttribute('role','button');el.addEventListener('click',function(){if(suppressClick)return;openDetail(a.id);});el.addEventListener('keydown',function(ev){if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();openDetail(a.id);}});img.onload=function(){delete el.dataset.spriteError;layoutTags();};img.onerror=function(){var failed=img.getAttribute('src');failedSprites.add(failed);if(failed!==a.image){img.src=a.image;}else el.dataset.spriteError='true';};img.src=a.image;var tag=d.createElement('button');tag.type='button';tag.className='v5-name';tag.textContent=a.name;tag.setAttribute('aria-label',a.name+' 업무 상세');tag.addEventListener('click',function(){if(suppressClick)return;openDetail(a.id);});var st=d.createElement('span');st.className='v5-status';el.append(img,st);host.append(el);tag.dataset.actor=a.id;tag.style.left=a.x*100+'%';tag.style.top=a.y*100+'%';host.append(tag);el._name=tag;actors.set(a.id,el);positions.set(a.id,{x:a.x,y:a.y});});
  ready=true;renderActors();updateMood();applyCamera();layoutTags();root.setTimeout(function(){if(active&&ready){applyCamera();layoutTags();}},350);root.setTimeout(function(){if(active&&ready)layoutTags();},1200);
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
 function frame(now){if(!active){moving.delete(id);delete node.dataset.moving;node._walkKey=null;node._destination=null;return;}var to=path[i];if(!to){moving.delete(id);delete node.dataset.moving;node._walkKey=null;updatePoses();renderActors();return;}if(started===null){started=now;node._walkKey=walkKey(from,to);}var len=Math.hypot((to.x-from.x)*config.width,(to.y-from.y)*config.height),duration=root.matchMedia('(prefers-reduced-motion: reduce)').matches?1:Math.max(180,len/110*1000),t=Math.min(1,(now-started)/duration),p={x:from.x+(to.x-from.x)*t,y:from.y+(to.y-from.y)*t};positions.set(id,p);node.style.left=p.x*100+'%';node.style.top=p.y*100+'%';node.style.zIndex=depth(node._depth||{},p.y);if(node._name){node._name.style.left=node.style.left;node._name.style.top=node.style.top;layoutTags();}if(t===1){from=to;started=null;i++;}root.requestAnimationFrame(frame);}
 root.requestAnimationFrame(frame);return true;
}
/* V5.4.7 camera: the 4:3 master is never stretched. Zoom/pan transform one camera layer,
   so every zoom level keeps the released picture ratio and the dock stays outside the map. */
var CAMERA_MIN=1, CAMERA_MAX=3.2, DOCK_INSET=18;
var camState={scale:1,x:0,y:0,mode:'fit'}, cameraEl=null, viewportEl=null, pointers=new Map(), dragState=null, pinchState=null, suppressClick=false, resizeTimer=null;
function clampScale(s){return Math.min(CAMERA_MAX,Math.max(CAMERA_MIN,finite(s)?s:CAMERA_MIN));}
function coverScale(vw,vh,sw,sh){if(!(vw>0&&vh>0&&sw>0&&sh>0))return CAMERA_MIN;return clampScale(Math.max(1,Math.max(vw/sw,vh/sh)));}
function panLimits(vw,vh,sw,sh,s){return {x:Math.max(0,(sw*s-vw)/2),y:Math.max(0,(sh*s-vh)/2)};}
function clampPan(p,vw,vh,sw,sh,s){var l=panLimits(vw,vh,sw,sh,s);return {x:Math.min(l.x,Math.max(-l.x,finite(p&&p.x)?p.x:0)),y:Math.min(l.y,Math.max(-l.y,finite(p&&p.y)?p.y:0))};}
function zoomAt(c,next,fx,fy){var s=clampScale(next),k=s/(finite(c&&c.scale)&&c.scale>0?c.scale:1),x=finite(fx)?fx:0,y=finite(fy)?fy:0;return {scale:s,x:x-(x-(finite(c&&c.x)?c.x:0))*k,y:y-(y-(finite(c&&c.y)?c.y:0))*k};}
function hostEl(){return cameraEl||stage;}
function stageSize(){return stage?{w:stage.offsetWidth||stage.clientWidth,h:stage.offsetHeight||stage.clientHeight}:{w:0,h:0};}
function viewSize(){var el=viewportEl||shell;return {w:(el&&el.clientWidth)||root.innerWidth||0,h:(el&&el.clientHeight)||root.innerHeight||0};}
function applyCamera(){
 if(!cameraEl)return;
 cameraEl.style.transform='translate3d('+camState.x.toFixed(2)+'px,'+camState.y.toFixed(2)+'px,0) scale('+camState.scale.toFixed(4)+')';
 if(shell){shell.dataset.cameraMode=camState.mode;shell.dataset.cameraScale=camState.scale.toFixed(2);}
 var toggle=d.getElementById('v5ModeToggle'),level=d.getElementById('v5Level');
 if(toggle){toggle.setAttribute('aria-pressed',String(camState.mode==='focus'));toggle.setAttribute('aria-label',camState.mode==='focus'?'전체보기로 보기':'화면 채우기');toggle.title=toggle.getAttribute('aria-label');}
 if(level)level.textContent=Math.round(camState.scale*100)+'%';
 layoutTags();
}
function setCamera(next){
 var s=clampScale(next&&next.scale),b=stageSize(),v=viewSize(),p=clampPan(next,v.w,v.h,b.w,b.h,s);
 camState={scale:s,x:p.x,y:p.y,mode:(next&&next.mode)||camState.mode};applyCamera();
}
function resetCamera(){setCamera({scale:1,x:0,y:0,mode:'fit'});}
function fillCamera(){var b=stageSize(),v=viewSize();setCamera({scale:coverScale(v.w,v.h,b.w,b.h),x:0,y:0,mode:'focus'});}
function zoomTo(next,fx,fy){var n=zoomAt(camState,next,fx,fy);setCamera({scale:n.scale,x:n.x,y:n.y,mode:n.scale>1.01?'focus':'fit'});}
function toggleMode(){if(camState.mode==='focus'){resetCamera();return;}fillCamera();}
function onWheel(e){if(!active||!stage)return;e.preventDefault();var b=stage.getBoundingClientRect(),fx=e.clientX-(b.left+b.width/2),fy=e.clientY-(b.top+b.height/2);zoomTo(camState.scale*Math.exp(-(e.deltaY||0)*(e.ctrlKey?0.01:0.0018)),fx,fy);}
function onDown(e){if(!active||!stage)return;if(e.pointerType==='mouse'&&e.button!==0)return;if(e.target&&e.target.closest&&e.target.closest('#v5Dock,.v5-actor,.v5-name,.v5-team,.v54-actor-detail'))return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(pointers.size===1)dragState={id:e.pointerId,x0:e.clientX,y0:e.clientY,x:camState.x,y:camState.y,moved:false};
 else if(pointers.size===2){var a=Array.from(pointers.values());pinchState={d0:Math.max(1,Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y)),s0:camState.scale};dragState=null;suppressClick=true;}}
function onMoveEvent(e){if(!pointers.has(e.pointerId))return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});var two=Array.from(pointers.values());
 if(pinchState&&two.length>=2&&stage){var dist=Math.max(1,Math.hypot(two[0].x-two[1].x,two[0].y-two[1].y)),b=stage.getBoundingClientRect(),cx=(two[0].x+two[1].x)/2,cy=(two[0].y+two[1].y)/2;zoomTo(pinchState.s0*dist/pinchState.d0,cx-(b.left+b.width/2),cy-(b.top+b.height/2));suppressClick=true;return;}
 if(!dragState||dragState.id!==e.pointerId)return;var dx=e.clientX-dragState.x0,dy=e.clientY-dragState.y0;
 if(!dragState.moved&&Math.hypot(dx,dy)>4){dragState.moved=true;suppressClick=true;if(viewportEl)viewportEl.dataset.dragging='true';}
 if(dragState.moved)setCamera({scale:camState.scale,x:dragState.x+dx,y:dragState.y+dy,mode:camState.scale>1.01?'focus':camState.mode});}
function onUpEvent(e){pointers.delete(e.pointerId);
 if(pinchState&&pointers.size<2){pinchState=null;var ids=Array.from(pointers.keys()),rest=pointers.get(ids[0]);dragState=rest?{id:ids[0],x0:rest.x,y0:rest.y,x:camState.x,y:camState.y,moved:true}:null;}
 if(pointers.size===0){dragState=null;if(viewportEl)delete viewportEl.dataset.dragging;root.setTimeout(function(){suppressClick=false;},80);}}
function onCameraKey(e){if(!active||e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey)return;var t=e.target;if(t&&t.closest&&t.closest('input,textarea,select,[contenteditable],.v54-actor-detail'))return;if(root.HQWorkspace&&root.HQWorkspace.isOpen())return;
 var step=Math.max(24,stage.getBoundingClientRect().width*0.06),k=e.key;
 if(k==='+'||k==='='){zoomTo(camState.scale*1.18,0,0);e.preventDefault();}
 else if(k==='-'||k==='_'){zoomTo(camState.scale/1.18,0,0);e.preventDefault();}
 else if(k==='0'){resetCamera();e.preventDefault();}
 else if(k==='f'||k==='F'){toggleMode();e.preventDefault();}
 else if(k==='ArrowLeft'){setCamera({scale:camState.scale,x:camState.x+step,y:camState.y});e.preventDefault();}
 else if(k==='ArrowRight'){setCamera({scale:camState.scale,x:camState.x-step,y:camState.y});e.preventDefault();}
 else if(k==='ArrowUp'){setCamera({scale:camState.scale,x:camState.x,y:camState.y+step});e.preventDefault();}
 else if(k==='ArrowDown'){setCamera({scale:camState.scale,x:camState.x,y:camState.y-step});e.preventDefault();}}
function onWindowResize(){if(!active)return;root.clearTimeout(resizeTimer);resizeTimer=root.setTimeout(function(){if(!active)return;if(camState.mode==='focus'){var b=stageSize(),v=viewSize();setCamera({scale:coverScale(v.w,v.h,b.w,b.h),x:0,y:0,mode:'focus'});}else setCamera(camState);},120);}
function onSuppressClick(e){if(suppressClick){e.preventDefault();e.stopPropagation();}}
function setupCamera(){
 viewportEl=d.getElementById('v5MapViewport');cameraEl=d.getElementById('v5Camera');
 if(!viewportEl||!cameraEl){cameraEl=null;return;}
 var zin=d.getElementById('v5ZoomIn');if(zin)zin.addEventListener('click',function(){zoomTo(camState.scale*1.18,0,0);});
 var zout=d.getElementById('v5ZoomOut');if(zout)zout.addEventListener('click',function(){zoomTo(camState.scale/1.18,0,0);});
 var zreset=d.getElementById('v5Reset');if(zreset)zreset.addEventListener('click',function(){resetCamera();});
 var modeBtn=d.getElementById('v5ModeToggle');if(modeBtn)modeBtn.addEventListener('click',function(){toggleMode();});
 viewportEl.addEventListener('wheel',onWheel,{passive:false});
 viewportEl.addEventListener('pointerdown',onDown);
 viewportEl.addEventListener('click',onSuppressClick,true);
 root.addEventListener('pointermove',onMoveEvent);root.addEventListener('pointerup',onUpEvent);root.addEventListener('pointercancel',onUpEvent);
 d.addEventListener('keydown',onCameraKey);root.addEventListener('resize',onWindowResize);root.addEventListener('orientationchange',onWindowResize);
 if(root.matchMedia&&root.matchMedia('(max-width:600px) and (orientation:portrait)').matches)camState={scale:1,x:0,y:0,mode:'focus'};
 var initialized=false;
 function resize(){if(!active||!stage||!stage.offsetWidth)return;if(!initialized){initialized=true;if(camState.mode==='focus')fillCamera();else resetCamera();return;}if(camState.mode==='focus')fillCamera();else setCamera(camState);}
 if(root.ResizeObserver)new root.ResizeObserver(function(){layoutTags();}).observe(stage);
 mapView={resize:resize,fit:resetCamera,fill:fillCamera,zoomIn:function(){zoomTo(camState.scale*1.18,0,0);},zoomOut:function(){zoomTo(camState.scale/1.18,0,0);},reset:resetCamera,level:function(){return Math.round(camState.scale*100);}};
}
/* Explicit visual movement preview: not a claim of real work or presence. */
function setupMotionPreview(){
 var host=d.getElementById('v5DockTop');if(!host)return;
 var button=d.createElement('button');button.type='button';button.id='v5MotionPreview';button.className='v5-fab v5-fab--wide';button.textContent='시연';
 button.setAttribute('aria-label','캐릭터 이동 시연: 실제 업무 상태와 무관');button.title='캐릭터 이동 시연 · 실제 업무 상태와 무관';
 button.addEventListener('click',function(){
  if(!ready||!navigation)return;
  var candidates=config.actors.filter(function(a){return !moving.has(a.id);});if(!candidates.length)return;
  var a=candidates.find(function(a){return a.id==='gpt';})||candidates[0],home={x:a.x,y:a.y};
  var p=positions.get(a.id),target=p&&Math.hypot(p.x-home.x,p.y-home.y)<.001?'wp_conf_seat':'home';
  moveActor(a.id,target);
 });host.append(button);
}
/* Compact navigation: the office is the home view, not the only way to access work. */
var dock, dockMore;
var dockPrimary=[['personalChat','개인 대화'],['chat','개발 채팅'],['work','업무 보드'],['approval','결재함'],['reports','보고·자료']];
var dockSecondary=[['meeting','회의실'],['daily','일상 보고'],['crew','비서 현황'],['org','조직·역할'],['quota','AI 한도'],['memo','메모'],['legacy','기존 업무 화면']];
function dockCounts(list,verified){if(!verified)return null;return (Array.isArray(list)?list:[]).reduce(function(c,t){if(t&&t.status==='todo')c.todo++;else if(t&&t.status==='doing')c.doing++;return c;},{todo:0,doing:0});}
function refreshDock(){if(!dock)return;var c=dockCounts(tasks,known);dock.querySelector('.v54-dock-status').textContent=c?'진행 '+c.doing+' · 할 일 '+c.todo:'서버 상태 미확인';}
function setupDock(){
 dock=d.createElement('nav');dock.className='v54-work-dock';dock.setAttribute('aria-label','비서실 주요 업무');
 var brand=d.createElement('div');brand.className='v54-dock-brand';var name=d.createElement('strong');name.textContent='JH-HQ';var status=d.createElement('small');status.className='v54-dock-status';brand.append(name,status);
 var links=d.createElement('div');links.className='v54-dock-links';
 function link(item){var b=d.createElement('button');b.type='button';b.textContent=item[1];b.dataset.dockView=item[0];b.addEventListener('click',function(){if(dockMore)dockMore.open=false;if(item[0]==='legacy'){choose('legacy');return;}if(root.HQWorkspace)root.HQWorkspace.open(item[0],'all');});return b;}
 dockPrimary.forEach(function(item){links.append(link(item));});
 dockMore=d.createElement('details');dockMore.className='v54-dock-more';var summary=d.createElement('summary');summary.textContent='더보기';var panel=d.createElement('div');panel.className='v54-dock-panel';dockSecondary.forEach(function(item){panel.append(link(item));});dockMore.append(summary,panel);
 dock.append(brand,links,dockMore);shell.append(dock);refreshDock();
 d.addEventListener('pointerdown',function(e){if(dockMore.open&&!dockMore.contains(e.target))dockMore.open=false;});
 d.addEventListener('keydown',function(e){if(e.key==='Escape'&&dockMore.open){dockMore.open=false;summary.focus();}});
}
/* Read-only briefing from the existing synchronized snapshot. */
var briefPanel,briefToggle,briefMessages=[],briefSignature='';
function briefData(list,messages,verified){if(!verified)return null;var open=(Array.isArray(list)?list:[]).filter(function(t){return t&&(t.status==='doing'||t.status==='todo');}).sort(function(a,b){return (a.status==='doing'?0:1)-(b.status==='doing'?0:1)||String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||''));});var recent=(Array.isArray(messages)?messages:[]).filter(function(m){return m&&m.id&&typeof m.text==='string'&&m.text.trim()&&m.at;}).sort(function(a,b){return String(b.at).localeCompare(String(a.at));});return {counts:dockCounts(list,true),tasks:open.slice(0,5),messages:recent.slice(0,4)};}
function briefTime(at){var x=new Date(at);return Number.isFinite(x.getTime())?new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(x):'';}
function refreshBrief(){if(!briefPanel)return;var data=briefData(tasks,briefMessages,known),sig=JSON.stringify([data,members.map(function(m){return [m.id,m.name];})]);if(sig===briefSignature)return;briefSignature=sig;var counts=briefPanel.querySelector('.v54-brief-counts'),taskHost=briefPanel.querySelector('.v54-brief-tasks'),msgHost=briefPanel.querySelector('.v54-brief-messages');counts.textContent=data?'진행 '+data.counts.doing+'건 · 할 일 '+data.counts.todo+'건':'서버 상태 미확인';function name(id){var m=members.find(function(m){return m.id===id;});return m?m.name:id||'미배정';}function line(host,title,sub){var item=d.createElement('li'),b=d.createElement('strong'),small=d.createElement('small');b.textContent=title;small.textContent=sub;item.append(b,small);host.append(item);}taskHost.replaceChildren();msgHost.replaceChildren();if(!data){line(taskHost,'연결 후 확인 가능','');line(msgHost,'연결 후 확인 가능','');return;}data.tasks.forEach(function(t){line(taskHost,String(t.title||'업무'),(t.status==='doing'?'진행 중':'할 일')+' · '+name(t.assigneeId));});data.messages.forEach(function(m){line(msgHost,String(m.text).slice(0,180),name(m.authorId)+' · '+briefTime(m.at));});if(!data.tasks.length)line(taskHost,'진행·대기 업무 없음','');if(!data.messages.length)line(msgHost,'확인된 메시지 없음','');}
function setBrief(on){if(!briefPanel||!briefToggle)return;briefPanel.hidden=!on;briefToggle.setAttribute('aria-expanded',String(on));shell.classList.toggle('v54-brief-open',on);if(mapView)mapView.resize();}
function setupBrief(){briefPanel=d.createElement('aside');briefPanel.id='v54HomeBrief';briefPanel.className='v54-home-brief';briefPanel.setAttribute('aria-label','홈 업무 요약');var title=d.createElement('h2');title.textContent='업무 브리핑';var counts=d.createElement('p');counts.className='v54-brief-counts';var quick=d.createElement('div');quick.className='v54-brief-quick';function jump(label,view){var b=d.createElement('button');b.type='button';b.textContent=label;b.addEventListener('click',function(){if(root.HQWorkspace)root.HQWorkspace.open(view,'all');});return b;}quick.append(jump('빠른 업무 지시','personalChat'),jump('업무 등록·관리','work'));function section(label,cls,link,view){var sec=d.createElement('section'),head=d.createElement('header'),h=d.createElement('h3'),list=d.createElement('ul');h.textContent=label;head.append(h,jump(link,view));list.className=cls;sec.append(head,list);return sec;}briefPanel.append(title,counts,quick,section('진행·대기 업무','v54-brief-tasks','전체 보기','work'),section('최근 협업 메시지','v54-brief-messages','채팅 열기','chat'));shell.append(briefPanel);briefToggle=d.createElement('button');briefToggle.type='button';briefToggle.textContent='브리핑';briefToggle.className='v54-brief-toggle';briefToggle.setAttribute('aria-controls',briefPanel.id);briefToggle.addEventListener('click',function(){setBrief(briefPanel.hidden);});dock.insertBefore(briefToggle,dockMore);setBrief(root.matchMedia('(min-width:1100px)').matches);refreshBrief();}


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
function init(){
 shell=d.getElementById('hqSingleOffice');stage=d.getElementById('v5Stage');launcher=d.getElementById('v5Chat');app=d.getElementById('app');
 if(!shell||!stage||!launcher||!app)return;setupDock();setupBrief();setupCamera();setupMotionPreview();
 var back=d.getElementById('v5PendingBack');if(back)back.addEventListener('click',function(){root.location.reload();});
 launcher.addEventListener('click',function(){root.HQWorkspace.open('personalChat','personal');});
 var menuBtn=d.getElementById('v5MenuBtn');if(menuBtn)menuBtn.addEventListener('click',function(){root.HQWorkspace.open('personal','all');});
 var dailyBtn=d.getElementById('v5DailyBtn');if(dailyBtn)dailyBtn.addEventListener('click',function(){root.HQWorkspace.open('daily','personal');});


 var oldJump=d.getElementById('chatJump');if(oldJump)oldJump.addEventListener('click',function(){if(active)root.HQWorkspace.open('personalChat','all');});
 choose();
 updateMood();root.setInterval(updateMood,60000);if(root.HQPlushOffice)root.HQPlushOffice.load().then(updatePoses).catch(function(){});root.setInterval(updatePoses,140);d.addEventListener('visibilitychange',function(){if(!d.hidden)updateMood();});
 root.fetch('assets/office/backgrounds/single/layout.json?v=5.4',{cache:'no-cache'}).then(function(r){if(!r.ok)throw Error('layout unavailable');return r.json();}).then(function(c){if(valid(c)){config=c;if(c.approved===true){addLayer(config);}else showPending('오피스 레이아웃 승인 대기');}else showPending('단층 레이아웃 검증 대기');}).catch(function(){showPending('단층 레이아웃을 불러오지 못했습니다.');});
}
if(d){if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',init);else init();}
return Object.freeze({clampScale:clampScale,coverScale:coverScale,panLimits:panLimits,clampPan:clampPan,zoomAt:zoomAt,camera:function(){return {scale:camState.scale,x:camState.x,y:camState.y,mode:camState.mode};},personalRecords:personalRecords,briefData:briefData,stableFrame:stableFrame,dockCounts:dockCounts,dockViews:function(){return Array.from(new Set(dockPrimary.concat(dockSecondary,dockSystem).map(function(x){return x[0];})));},safeRoute:safeRoute,roleWorkPoint:roleWorkPoint,actorTasks:actorTasks,roleState:roleState,poseKey:poseKey,walkKey:walkKey,zoneView:zoneView,arrivalSlot:arrivalSlot,destination:destination,mood:mood,seoulHour:seoulHour,valid:valid,sync:sync,moveActor:moveActor,isActive:function(){return active;}});
});
