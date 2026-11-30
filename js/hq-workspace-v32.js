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
var personalTargets=Object.freeze({
 gpt:{account:'gpt',label:'GPT · 기본 담당'},gemini:{account:'gemini',label:'Gemini · 기본 담당'},all:{account:'all',label:'전체 호출 · GPT + Gemini'},
 'openai-general':{account:'gpt',model:'General',label:'General · 기획총괄'},
 'openai-astra':{account:'gpt',model:'Astra',label:'Astra · UX·디자인'},
 'openai-mini':{account:'gpt',model:'Mini',label:'Mini · 업무조정'},
 'gemini-pro':{account:'gemini',model:'Pro',label:'Pro · 심층리서치'},
 'gemini-flash':{account:'gemini',model:'Flash',label:'Flash · 데이터분석'},
 'gemini-lite':{account:'gemini',model:'Lite',label:'Lite · 전략지원'}
});
var mentionRe=/@\s*(GPT|지피티|제미나이|gemini|전체|all|everyone|피클\s?1|피클\s?2|pickle\s?1|pickle\s?2|클로드|claude|노션|노티|notion)(?![A-Za-z0-9_])/gi;
function personalText(text){return String(text||'').replace(/^\[개인 업무\]\s*/, '').replace(/^\[모델 요청: ([^\]\n]+)\]\s*/, '모델 지정 요청 · $1\n');}
function personalPayload(text,target){
 var s=String(text||'').trim(),choice=personalTargets[target];if(!s)throw Error('메시지를 입력해 주세요.');if(!choice)throw Error('담당 비서를 선택해 주세요.');
 if(/^\[개인 업무\]/.test(s))s=s.replace(/^\[개인 업무\]\s*/,'');
 var recipients=new Set(),all=false;var re=new RegExp(mentionRe.source,mentionRe.flags),m;
 while((m=re.exec(s))){var k=m[1].toLowerCase().replace(/\s/g,'');if(['전체','all','everyone'].includes(k))all=true;else if(['gpt','지피티'].includes(k))recipients.add('gpt');else if(['제미나이','gemini'].includes(k))recipients.add('gemini');else throw Error('현재 개인 비서 호출은 GPT와 Gemini만 가능합니다. 다른 계정의 기존 기록은 열람할 수 있습니다.');}
 if(choice.model&&(all||recipients.size>1||(recipients.size&& !recipients.has(choice.account))))throw Error('선택한 모델과 메시지의 호출 대상이 다릅니다. 담당 비서를 확인해 주세요.');
 if(all||choice.account==='all'){s=s.replace(/@\s*(?:전체|all|everyone)(?![A-Za-z0-9_])/gi,'').trim();if(!recipients.has('gpt'))s='@GPT '+s;if(!recipients.has('gemini'))s='@제미나이 '+s;}
 else if(!recipients.size){s=(choice.account==='gemini'?'@제미나이':'@GPT')+' '+s;}
 if(choice.model)s='[모델 요청: '+choice.model+'] '+s;
 s='[개인 업무] '+s;if(s.length>2000)throw Error('메시지는 2,000자 이내로 입력해 주세요.');return s;
}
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
return Object.freeze({category:category,include:include,classifier:classifier,personalText:personalText,personalPayload:personalPayload,personalTargets:personalTargets,tagged:tagged,setup:setup,open:open,close:close,scope:scope,active:active,isOpen:isOpen});
});