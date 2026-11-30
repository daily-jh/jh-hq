/* One live DOM instance per workspace; no iframe, duplicate ID, duplicate polling or writes. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQWorkspace=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var mode='personal',current='',cfg=null,dialog=null,host=null,menu=null,origin=null,activeNode=null,placeholder=null,backdropDown=false,scrollSnapshot=null;
function category(text){
 var s=String(text||'').trim();
 if(/^\[개인 업무\]/.test(s))return 'personal';
 if(/^\[시스템 개편\]/.test(s))return 'system';
 return /\[(?:시스템 개편|시스템 개발|V3(?:\.\d+)?(?:[- ·]|\])|PR\s*#\d+\s*(?:사용성|독립 QA|개편|검수)|#\d+\s*(?:Gemini 보고 반영|독립 QA 수용|V3\.2 보고)|대표 긴급 UI 개편 반영|GPT 공동개발 협의|QA\]|대표 수동 배포 지시|수동 병합·배포 결과|GPT 후속 분류 개선|AUTO-PILOT|대표 신규 지시 · 토큰 절약형|대표 지시 #387 보완|GPT 후속 작업 묶음)/i.test(s)?'system':'personal';
}
function include(text,scope){return scope==='all'||category(text)===scope;}
function classifier(tasks,messages){
 var byTask=new Map((tasks||[]).map(function(t){return [String(t.id),t];})),byMsg=new Map((messages||[]).map(function(m){return [String(m.id),m];}));
 return function classify(record){var visited=new Set();function walk(x,depth){if(!x||depth>12||visited.has(x))return false;visited.add(x);var s=String(x.title||x.text||'');if(/^\[개인 업무\]/.test(s))return false;if(category(s)==='system')return true;var task=byTask.get(String(x.taskId||x.task_id||''));if(task&&walk(task,depth+1))return true;var re=/\[(업무|회신|메시지) #([A-Za-z0-9._:-]{1,120})\]/g,m;while((m=re.exec(s)))if(walk((m[1]==='업무'?byTask:byMsg).get(m[2]),depth+1))return true;return false;}return walk(record,0)?'system':'personal';};
}
function personalText(text){return String(text||'').replace(/^\[개인 업무\]\s*/, '');}
function personalPayload(text,target){var s=String(text||'').trim();if(!s)throw Error('메시지를 입력해 주세요.');var mention=target==='gemini'?'@제미나이':'@GPT';if(!/^@(?:GPT|지피티|제미나이|gemini)(?:\s|$)/i.test(s))s=mention+' '+s;s='[개인 업무] '+s;if(s.length>2000)throw Error('메시지는 2,000자 이내로 입력해 주세요.');return s;}
function tagged(text,scope,max){var s=String(text||'').trim();if(scope==='system'&&category(s)!=='system')s='[시스템 개편] '+s;if(s.length>max)throw Error('글자 수 제한('+max+'자)을 확인해 주세요.');return s;}
function setup(options){
 if(cfg)return;cfg=options;var d=root.document;dialog=d.getElementById('hqWorkspaceDialog');host=d.getElementById('hqWorkspaceBody');menu=d.getElementById('hqWorkspaceMenu');
 dialog.addEventListener('close',function(){if(dialog.open)return;restore();current='';mode='personal';d.documentElement.classList.remove('hq-workspace-open');if(cfg.onClose)cfg.onClose();if(origin&&origin.isConnected)origin.focus({preventScroll:true});origin=null;var saved=scrollSnapshot;scrollSnapshot=null;if(saved&&root.scrollTo){root.scrollTo(saved.x,saved.y);if(root.requestAnimationFrame)root.requestAnimationFrame(function(){if(!dialog.open)root.scrollTo(saved.x,saved.y);});}});
 dialog.addEventListener('cancel',function(e){e.preventDefault();close();});
 dialog.addEventListener('pointerdown',function(e){backdropDown=outside(e);});
 dialog.addEventListener('pointerup',function(e){if(backdropDown&&outside(e))close();backdropDown=false;});
 dialog.addEventListener('click',function(e){var b=e.target.closest('[data-ws-open]');if(b)open(b.dataset.wsOpen,mode);else if(e.target.closest('[data-ws-close]'))close();});
}
function outside(e){if(e.target!==dialog)return false;var r=dialog.getBoundingClientRect();return e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom;}
function restore(){if(activeNode&&placeholder&&placeholder.parentNode){placeholder.parentNode.insertBefore(activeNode,placeholder);placeholder.remove();activeNode.hidden=!['viewDaily','homePersonalChat'].includes(activeNode.id);}activeNode=null;placeholder=null;}
function open(name,scope){
 if(!cfg||!dialog)return;
 if(scope==='system'||scope==='personal'||scope==='all')mode=scope;
 if(!dialog.open){origin=root.document.activeElement;scrollSnapshot={x:root.scrollX||0,y:root.scrollY||0};}
 if(current!==name){restore();current=name;}
 var d=root.document,title=d.getElementById('hqWorkspaceTitle'),labels={personalChat:'개인 비서 대화',work:'업무 보드',chat:'개발 협의 채팅',org:'조직도',crew:'비서현황',quota:'AI 사용 한도',approval:'결재함',reports:'보고·자료실',meeting:'회의실',daily:'일상업무 보고',memo:'메모',system:'시스템 개편 작업실',personal:'일상 및 내 업무 지원'};
 title.textContent=(mode==='system'?'시스템 개편 · ':mode==='all'?'전체 업무 · ':'내 업무 · ')+(labels[name]||'워크스페이스');
 Array.from(menu.querySelectorAll('[data-ws-open]')).forEach(function(b){b.hidden=mode==='all'?false:mode==='system'?b.dataset.group==='personal':b.dataset.group==='system';b.setAttribute('aria-pressed',String(b.dataset.wsOpen===name));});
 var settings=d.getElementById('hqWorkspaceSettings');if(settings)settings.hidden=mode==='personal';
 if(name==='system'||name==='personal'){host.hidden=true;d.getElementById('hqWorkspaceIntro').hidden=false;}
 else {host.hidden=false;d.getElementById('hqWorkspaceIntro').hidden=true;var node=d.getElementById(name==='personalChat'?'homePersonalChat':name==='chat'?'panel':'view'+name.charAt(0).toUpperCase()+name.slice(1));if(node&&node!==activeNode){placeholder=d.createComment('workspace original position');node.parentNode.insertBefore(placeholder,node);host.appendChild(node);activeNode=node;node.hidden=false;}}
 if(!dialog.open){dialog.showModal();d.documentElement.classList.add('hq-workspace-open');}
 if(cfg.onOpen)cfg.onOpen(name,mode);
}
function close(){if(dialog&&dialog.open){restore();dialog.close();}}
function scope(){return mode;}
function active(){return current;}
function isOpen(){return !!(dialog&&dialog.open);}
return Object.freeze({category:category,include:include,classifier:classifier,personalText:personalText,personalPayload:personalPayload,tagged:tagged,setup:setup,open:open,close:close,scope:scope,active:active,isOpen:isOpen});
});