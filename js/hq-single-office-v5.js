/* V5 single-office shell: one existing workspace dialog, no duplicate API or state. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQSingleOffice=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var d=root.document, shell, stage, launcher, app, legacyBtn, previewBtn, config=null, active=false, members=[], known=false, actors=new Map(), ready=false, navigation=null, positions=new Map(), moving=new Map(), mapView=null;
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
function updateMood(){if(shell)shell.dataset.mood=mood(seoulHour(new Date()));}
function setActive(on){
 if(!shell||!app)return;
 active=!!on;shell.hidden=!active;app.inert=active;d.documentElement.classList.toggle('hq-v5-active',active);if(legacyBtn)legacyBtn.hidden=!active;if(previewBtn)previewBtn.hidden=active;
 if(active){updateMood();renderActors();if(launcher)launcher.focus({preventScroll:true});}else if(previewBtn)previewBtn.focus({preventScroll:true});
}
function choose(mode){var url=new URL(root.location.href);if(mode==='auto')url.searchParams.delete('office');else url.searchParams.set('office',mode);root.history.replaceState(root.history.state,'',url.href);if(mode==='legacy'){if(root.HQWorkspace.isOpen())root.HQWorkspace.close();setActive(false);}else setActive(true);}
function sync(list,serverKnown){members=Array.isArray(list)?list:[];known=serverKnown===true;renderActors();}
function renderActors(){if(!ready)return;actors.forEach(function(node,id){var m=members.find(function(x){return x.id===id;});var status=node.querySelector('.v5-status');status.textContent=node.dataset.roleParent?'가상 역할 · 별도 실행 미확인':known&&m?'상태: '+String(m.status||'미확인'):'상태 미확인';});}
function addLayer(c){
 var sources=c.backgrounds||{day:c.image};
 var entries=Object.keys(sources);
 function load(k){return new Promise(function(resolve,reject){var img=d.createElement('img');img.className='v5-art';img.alt=k==='day'?'단층 비서실 오피스 전체 평면도':'';img.dataset.time=k;img.decoding='async';img.onload=function(){if(img.naturalWidth!==c.width||img.naturalHeight!==c.height)reject(Error('background dimensions'));else resolve(img);};img.onerror=function(){reject(Error('background load'));};img.src=sources[k];});}
 Promise.all(entries.map(load)).then(function(images){
  stage.replaceChildren.apply(stage,images);navigation=root.HQSingleNav&&root.HQSingleNav.build(c);stage.dataset.photoMoods=c.backgrounds?'true':'false';
  if(!c.backgrounds){var light=d.createElement('div');light.className='v5-light';light.setAttribute('aria-hidden','true');stage.append(light);}
  c.labels.forEach(function(l){var el=d.createElement('span');el.className='v5-team';el.textContent=l.text;el.style.left=l.x*100+'%';el.style.top=l.y*100+'%';stage.append(el);});
  c.actors.forEach(function(a){var el=d.createElement('div');el.className='v5-actor';el.dataset.actor=a.id;if(a.parent)el.dataset.roleParent=a.parent;el.style.left=a.x*100+'%';el.style.top=a.y*100+'%';el.style.setProperty('--actor-height',a.h*100+'cqh');el.style.zIndex=String(10+Math.round(a.y*1000));var img=d.createElement('img');img.alt='';img.draggable=false;img.onerror=function(){el.dataset.spriteError='true';};img.src=a.image;var tag=d.createElement('span');tag.className='v5-name';tag.textContent=a.name;var st=d.createElement('span');st.className='v5-status';el.append(img,tag,st);stage.append(el);actors.set(a.id,el);positions.set(a.id,{x:a.x,y:a.y});});
  ready=true;renderActors();updateMood();
  var mode=new URL(root.location.href).searchParams.get('office');
  if(mode==='v5'||(mode!=='legacy'&&c.approved===true))setActive(true);
 }).catch(function(){showPending('마스터 이미지 로드 또는 해상도 검증 실패');});
}
function moveActor(id,target){
 if(!active||!ready||!navigation||moving.has(id)||!actors.has(id))return false;
 var start=positions.get(id),path=navigation.route(start,target);if(!path)return false;
 var node=actors.get(id),i=1,from=start,started=null;moving.set(id,true);
 function frame(now){if(!active){moving.delete(id);return;}var to=path[i];if(!to){moving.delete(id);return;}if(started===null)started=now;var len=Math.hypot((to.x-from.x)*config.width,(to.y-from.y)*config.height),duration=root.matchMedia('(prefers-reduced-motion: reduce)').matches?1:Math.max(180,len/110*1000),t=Math.min(1,(now-started)/duration),p={x:from.x+(to.x-from.x)*t,y:from.y+(to.y-from.y)*t};positions.set(id,p);node.style.left=p.x*100+'%';node.style.top=p.y*100+'%';node.style.zIndex=String(10+Math.round(p.y*1000));if(t===1){from=to;started=null;i++;}root.requestAnimationFrame(frame);}
 root.requestAnimationFrame(frame);return true;
}
function init(){
 shell=d.getElementById('hqSingleOffice');stage=d.getElementById('v5Stage');launcher=d.getElementById('v5Chat');app=d.getElementById('app');legacyBtn=d.getElementById('v5Legacy');previewBtn=d.getElementById('v5Preview');
 if(!shell||!stage||!launcher||!app||!legacyBtn||!previewBtn)return;
 var back=d.getElementById('v5PendingBack');if(back)back.addEventListener('click',function(){choose('legacy');});
 launcher.addEventListener('click',function(){root.HQWorkspace.open('personalChat','all');});
 legacyBtn.addEventListener('click',function(){choose('legacy');});
 previewBtn.addEventListener('click',function(){choose('v5');});
 var oldJump=d.getElementById('chatJump');if(oldJump)oldJump.addEventListener('click',function(){if(active)root.HQWorkspace.open('personalChat','all');});
 if(new URL(root.location.href).searchParams.get('office')==='v5')setActive(true);
 updateMood();root.setInterval(updateMood,60000);d.addEventListener('visibilitychange',function(){if(!d.hidden)updateMood();});
 root.fetch('assets/office/backgrounds/single/layout.json?v=5.2',{cache:'no-cache'}).then(function(r){if(!r.ok)throw Error('layout unavailable');return r.json();}).then(function(c){if(valid(c,true)){config=c;addLayer(config);}else showPending('단층 레이아웃 검증 대기');}).catch(function(){showPending('단층 레이아웃을 불러오지 못했습니다.');});
}
if(d){if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',init);else init();}
return Object.freeze({mood:mood,seoulHour:seoulHour,valid:valid,sync:sync,moveActor:moveActor,isActive:function(){return active;}});
});
