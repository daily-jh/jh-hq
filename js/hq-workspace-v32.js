/* One live DOM instance per workspace; no iframe, duplicate ID, duplicate polling or writes. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQWorkspace=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var mode='personal',current='',cfg=null,dialog=null,host=null,menu=null,origin=null,activeNode=null,placeholder=null,backdropDown=false,scrollSnapshot=null;
function category(text){
 var s=String(text||'').trim();
 if(/^\[개인 업무\]/.test(s))return 'personal';
 if(/^\[시스템 개편\]/.test(s))return 'system';
 if(/^\[회의 요청\]/.test(s)&&/디자인 고도화|시스템 개편|버전 상신|V3\.6|3\.6버전/i.test(s))return 'system';
 return /\[(?:시스템 개편|시스템 개발|V3(?:\.\d+)?(?:[- ·]|\])|PR\s*#\d+\s*(?:사용성|독립 QA|개편|검수)|#\d+\s*(?:Gemini 보고 반영|독립 QA 수용|V3\.2 보고)|대표 긴급 UI 개편 반영|GPT 공동개발 협의|QA\]|대표 수동 배포 지시|수동 병합·배포 결과|GPT 후속 분류 개선|AUTO-PILOT|대표 신규 지시 · 토큰 절약형|대표 지시 #387 보완|GPT 후속 작업 묶음)/i.test(s)?'system':'personal';
}
function include(text,scope){return scope==='all'||category(text)===scope;}
// Message ids a reply points back to: the leading "[#651 · 피클2]" / "(#620 답변 · #433)" label, plus [회신 #x]/[메시지 #x] anywhere.
function replyRefs(text){
 /* 서버 자동응답기는 "[자동응답] (#1099 답변) …" 처럼 표식 뒤에 번호표를 단다. */
 var s=String(text||'').trim().replace(/^\[자동응답[^\]\n]{0,20}\]\s*/,''),refs=[],m,head=/^[\[(]([^\])\n]{0,160})[\])]/.exec(s);
 if(head){var re=/#([0-9A-Za-z._:-]{1,120})/g;while((m=re.exec(head[1])))refs.push(m[1]);}
 var tag=/\[(?:회신|메시지) #([A-Za-z0-9._:-]{1,120})\]/g;while((m=tag.exec(s)))refs.push(m[1]);
 return refs;
}
// The owner's own conversation: what the owner wrote (unless tagged as system work) and every reply chained back to it.
// Everything else that AIs post among themselves (ACK, QA, progress, corrections) belongs to the AI workroom.
function ownerThread(messages,owner){
 var ids=new Set(),list=(messages||[]).slice();owner=owner||'jihun';
 if(list.every(function(m){return m&&/^\d+$/.test(String(m.id));}))list.sort(function(a,b){return Number(a.id)-Number(b.id);});
 list.forEach(function(m){if(!m||m.authorId==null)return;var id=String(m.id),s=String(m.text||'');
  if(String(m.authorId)===owner){if(category(s)!=='system')ids.add(id);return;}
  if(/^\[개인 업무\]/.test(s.trim())||replyRefs(s).some(function(r){return ids.has(r);}))ids.add(id);});
 return ids;
}
function classifier(tasks,messages,opts){
 var byTask=new Map((tasks||[]).map(function(t){return [String(t.id),t];})),byMsg=new Map((messages||[]).map(function(m){return [String(m.id),m];})),mine=ownerThread(messages,opts&&opts.owner);
 return function classify(record){if(record&&record.authorId!=null&&byMsg.get(String(record.id))===record)return mine.has(String(record.id))?'personal':'system';var visited=new Set();function walk(x,depth){if(!x||depth>12||visited.has(x))return false;visited.add(x);var s=String(x.title||x.text||'');if(/^\[개인 업무\]/.test(s))return false;if(category(s)==='system')return true;var task=byTask.get(String(x.taskId||x.task_id||''));if(task&&walk(task,depth+1))return true;var re=/\[(업무|회신|메시지) #([A-Za-z0-9._:-]{1,120})\]/g,m;while((m=re.exec(s)))if(walk((m[1]==='업무'?byTask:byMsg).get(m[2]),depth+1))return true;return false;}return walk(record,0)?'system':'personal';};
}
// Wire tags stay the old names: 피클1·피클2·GPT poll the office text for them. Display uses accountLabels.
var personalAccounts=Object.freeze({gpt:'GPT',gemini:'@제미나이',pickle1:'@피클1',pickle2:'@피클2',notion:'@노션',claude:'@클로드',muse:'@뮤즈'});
// 뮤즈(Meta)는 예약 확인 방식이라 직접 부를 때만 받는다. @전체에는 넣지 않는다.
var broadcastAccounts=Object.keys(personalAccounts).filter(function(k){return k!=='muse';});
var accountLabels={gpt:'GPT',gemini:'Gemini',pickle1:'피클1',pickle2:'피클2',notion:'Notion AI',claude:'Claude',muse:'뮤즈'}; // goes into '[모델 요청: ...]' text that other AIs parse
var personalTargets={all:{account:'all',label:'전체 호출'}};
Object.keys(accountLabels).forEach(function(k){personalTargets[k]={account:k,label:accountLabels[k]+' · 기본 담당'};});
function add(account,key,label,group,model){personalTargets[key]={account:account,model:model||label,label:label,group:group};}
add('gpt','openai-general','General · 기획총괄','역할','General');add('gpt','openai-astra','Astra · UX·디자인','역할','Astra');add('gpt','openai-mini','Mini · 업무조정','역할','Mini');
add('gemini','gemini-pro','Pro · 심층리서치','역할','Pro');add('gemini','gemini-flash','Flash · 데이터분석','역할','Flash');add('gemini','gemini-lite','Lite · 전략지원','역할','Lite');
add('notion','notion-docs','문서 작성·정리','Notion AI 역할');add('notion','notion-db','DB·업무 관리','Notion AI 역할');add('notion','notion-knowledge','지식·자료 관리','Notion AI 역할');
// User-supplied model menu labels. These are routing requests, not verified API identifiers.
var menuGroups={'ChatGPT':['GPT-6.1 Sol','GPT-6 Luna','GPT-6.2 Sol','GPT-5.6 Terra','GPT-6 Astra','GPT-6.1 Terra'],'Claude':['Fable 5','Sonnet 5.5','Fable 5.2','Opus 5.5','Haiku 5.5','Fable 5.1'],'Gemini':['Gemini 3.7 Flash'],'SpaceXAI':['Grok 4.7','Grok 4.6'],'오픈 모델':['DeepSeek V4 Pro','DeepSeek V4.1 Flash','GLM 5.2','GLM 5.3','GLM 5.3 Flash','Kimi K3']};
function addGroup(account,group){menuGroups[group].forEach(function(label,index){add(account,account+'-menu-'+group.replace(/[^a-z]/gi,'').toLowerCase()+'-'+index,label,group);});}
['pickle1','pickle2'].forEach(function(account){Object.keys(menuGroups).forEach(function(group){addGroup(account,group);});});
addGroup('gpt','ChatGPT');addGroup('claude','Claude');addGroup('gemini','Gemini');
Object.freeze(personalTargets);
function modelsFor(account){return Object.entries(personalTargets).filter(function(pair){return pair[1].account===account&&pair[1].model;}).map(function(pair){return {id:pair[0],label:pair[1].label,group:pair[1].group};});}
var mentionRe=/@\s*(GPT|지피티|이음|제미나이|제미니|제미|gemini|전체|all|everyone|아리|피클\s?1|피클\s?2|피클(?!\s?[12])|pickle\s?1|pickle\s?2|클로드|클로|claude|노션|노티|notion|뮤즈|muse)(?![A-Za-z0-9_])/gi;
var aliases={gpt:'gpt','지피티':'gpt','이음':'gpt','제미나이':'gemini','제미니':'gemini','제미':'gemini',gemini:'gemini','아리':'pickle1','피클1':'pickle1',pickle1:'pickle1','피클':'pickle2','피클2':'pickle2',pickle2:'pickle2','클로드':'claude','클로':'claude',claude:'claude','노션':'notion','노티':'notion',notion:'notion','뮤즈':'muse',muse:'muse'};
function tagFor(account){return account==='gpt'?'@GPT':personalAccounts[account];}
function personalText(text){return String(text||'').replace(/^\[개인 업무\]\s*/, '').replace(/^\[모델 요청: ([^\]\n]+)\]\s*/, '모델 지정 요청 · $1\n');}
function personalPayload(text,target){
 var s=String(text||'').trim(),choice=personalTargets[target];if(!s)throw Error('메시지를 입력해 주세요.');if(!choice)throw Error('담당 비서를 선택해 주세요.');
 s=s.replace(/^\[개인 업무\]\s*/,'');var recipients=new Set(),all=false,re=new RegExp(mentionRe.source,mentionRe.flags),m;
 while((m=re.exec(s))){var k=m[1].toLowerCase().replace(/\s/g,'');if(['전체','all','everyone'].includes(k))all=true;else if(aliases[k])recipients.add(aliases[k]);}
 if(choice.model&&(all||recipients.size>1||(recipients.size&&!recipients.has(choice.account))))throw Error('선택한 모델과 메시지의 호출 대상이 다릅니다. 담당 비서를 확인해 주세요.');
 if(all||choice.account==='all'){s=s.replace(/@\s*(?:전체|all|everyone)(?![A-Za-z0-9_])/gi,'').trim();var missing=broadcastAccounts.filter(function(k){return !recipients.has(k);}).map(tagFor);if(missing.length)s=missing.join(' ')+' '+s;}
 else if(!recipients.size)s=tagFor(choice.account)+' '+s;
 if(choice.model)s='[모델 요청: '+choice.model+'] '+s;
 s='[개인 업무] '+s;if(s.length>2000)throw Error('메시지는 2,000자 이내로 입력해 주세요.');return s;
}
function mentionedAccounts(text){var s=String(text||''),out=[],re=new RegExp(mentionRe.source,mentionRe.flags),m;while((m=re.exec(s))){var k=m[1].toLowerCase().replace(/\s/g,'');if(['전체','all','everyone'].includes(k))return broadcastAccounts.slice();var a=aliases[k];if(a&&personalAccounts[a]&&out.indexOf(a)<0)out.push(a);}return out;}
function personalMultiPayload(text,targets){
 var s=String(text||'').trim().replace(/^\[개인 업무\]\s*/, '');if(!s)throw Error('메시지를 입력해 주세요.');
 var selected=new Map();(targets||[]).forEach(function(id){var choice=personalTargets[id];if(!choice||choice.account==='all')throw Error('담당 비서를 확인해 주세요.');if(selected.has(choice.account))throw Error('같은 비서를 두 번 선택할 수 없습니다.');selected.set(choice.account,choice);});
 var re=new RegExp(mentionRe.source,mentionRe.flags),m,explicit=new Set(),all=false;while((m=re.exec(s))){var k=m[1].toLowerCase().replace(/\s/g,'');if(['전체','all','everyone'].includes(k))all=true;else if(aliases[k])explicit.add(aliases[k]);}
 if(all){broadcastAccounts.forEach(function(k){if(!selected.has(k))selected.set(k,personalTargets[k]);});s=s.replace(/@\s*(?:전체|all|everyone)(?![A-Za-z0-9_])/gi,'').trim();}
 // @멘션한 비서는 자동으로 담당에 포함한다(2026-12-10 지훈 요청: 선택 안 해도 멘션만으로 보낼 수 있게).
 // 멘션이 있으면 멘션한 비서만 받는다(체크만 해 둔 다른 비서는 빠짐).
 if(explicit.size&&!all){var keep=new Map();explicit.forEach(function(k){if(personalTargets[k])keep.set(k,selected.get(k)||personalTargets[k]);});selected=keep;}
 if(!selected.size)throw Error('@클로처럼 부를 비서를 멘션하거나 담당 비서를 선택해 주세요.');
 var missing=Array.from(selected.keys()).filter(function(k){return !explicit.has(k);}).map(tagFor);if(missing.length)s=missing.join(' ')+' '+s;
 var prefs=Array.from(selected.values()).filter(function(c){return c.model;}).map(function(c){return accountLabels[c.account]+'='+c.model;});if(prefs.length)s='[모델 요청: '+prefs.join(' · ')+'] '+s;
 s='[개인 업무] '+s;if(s.length>2000)throw Error('2,000자 이내로 입력해 주세요.');return s;
}
function safeTaskUrl(value){var s=String(value||'').trim();if(!/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?(?:[/?#][^\s<>"'\\]*)?$/i.test(s))return null;var scan=s;for(var i=0;i<4;i++){if(/(?:[?&#])[^=&?#]*(?:key|token|secret|password|auth|signature|credential)[^=&?#]*=/i.test(scan))return null;var next;try{next=decodeURIComponent(scan);}catch(e){return null;}if(next===scan)return s;scan=next;}return null;}
function taskLinks(item){
 var links=[],seen=new Set();function add(value,label){var url=safeTaskUrl(value);if(url&&!seen.has(url)){seen.add(url);links.push({url:url,label:label||'원문 링크',fallback:false});}}
 ['url','link','source_url','sourceUrl','notion_url','notionUrl'].forEach(function(k){add(item&&item[k]);});
 if(item&&Array.isArray(item.links))item.links.forEach(function(x){if(typeof x==='string')add(x);else if(x)add(x.url||x.href,x.label||x.title);});
 ['title','note','description','text','next_action'].forEach(function(k){var value=String(item&&item[k]||'');(value.match(/https:\/\/[^\s<>"'\]\)]+/g)||[]).forEach(function(url){add(url.replace(/[.,;]+$/,''));});});
 if(!links.length){var title=String(item&&(item.title||item.label)||'');var blog=/체험단|블로그|후기|소담골|금동주막|호텔스테이|우린탕|리뷰|캠페인/.test(title),life=/여행|캠핑|사진|커피|항공권|숙소|일상러/.test(title);var hub=blog?['https://app.notion.com/p/4202747d09b881c6a70af60b19abc179','블로그 작업 공간']:life?['https://app.notion.com/p/4202747d09b881b3b6eae31c1818c936','일상러']:['https://app.notion.com/p/41d2747d09b881789415eadbeb236814','TASK'];var generic=!blog&&!life;var target=generic&&root.HQNotionHandoff&&root.HQNotionHandoff.workspace?root.HQNotionHandoff.workspace():hub[0];links.push({url:target,label:'Notion '+(generic?'작업실':hub[1])+' (개별 링크 미등록)',fallback:true,workspaceFallback:generic});}
 return links;
}
function tagged(text,scope,max){var s=String(text||'').trim();if(scope==='system'&&category(s)!=='system')s='[시스템 개편] '+s;if(s.length>max)throw Error('글자 수 제한('+max+'자)을 확인해 주세요.');return s;}
function setup(options){
 if(cfg)return;cfg=options;var d=root.document;dialog=d.getElementById('hqWorkspaceDialog');host=d.getElementById('hqWorkspaceBody');menu=d.getElementById('hqWorkspaceMenu');
 dialog.addEventListener('close',function(){if(dialog.open)return;restore();current='';mode='personal';d.documentElement.classList.remove('hq-workspace-open');if(cfg.onClose)cfg.onClose();if(origin&&origin.isConnected)origin.focus({preventScroll:true});origin=null;var saved=scrollSnapshot;scrollSnapshot=null;if(saved&&root.scrollTo){root.scrollTo(saved.x,saved.y);if(root.requestAnimationFrame)root.requestAnimationFrame(function(){if(!dialog.open)root.scrollTo(saved.x,saved.y);});}});
 dialog.addEventListener('cancel',function(e){e.preventDefault();close();});
 /* V6.45: 이 창은 모달이 아니라 셸이 showModal 을 show 로 바꿔 열기 때문에 ESC 의 cancel 이 오지 않는다.
    닫기 ✕ 가 숨겨지던 시절에는 화면 안에서 나갈 길이 없었으므로, 문서에서 ESC 를 직접 받아 닫는다.
    입력 중이면 먼저 입력에서 빠져나오고(초안 보호), 안쪽 대화상자가 열려 있으면 그쪽에 맡긴다. */
 d.addEventListener('keydown',function(e){
  if(e.key!=='Escape'||e.defaultPrevented||e.isComposing||!dialog||!dialog.open)return;
  if(d.querySelector('dialog[open]:not(#hqWorkspaceDialog)'))return;
  var t=d.activeElement;
  if(t&&t!==dialog&&t.closest&&t.closest('#hqWorkspaceDialog')&&t.matches&&t.matches('input,textarea,select,[contenteditable=true]')){e.preventDefault();if(t.blur)t.blur();return;}
  e.preventDefault();close();
 });
 dialog.addEventListener('pointerdown',function(e){backdropDown=outside(e);});
 dialog.addEventListener('pointerup',function(e){if(backdropDown&&outside(e))close();backdropDown=false;});
 dialog.addEventListener('click',function(e){var b=e.target.closest('[data-ws-open]');if(b)open(b.dataset.wsOpen,mode);else if(e.target.closest('[data-ws-close]'))close();});
}
function outside(e){if(e.target!==dialog)return false;var r=dialog.getBoundingClientRect();return e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom;}
function restore(){if(activeNode&&placeholder&&placeholder.parentNode){placeholder.parentNode.insertBefore(activeNode,placeholder);placeholder.remove();activeNode.hidden=!['viewDaily','homePersonalChat'].includes(activeNode.id);}activeNode=null;placeholder=null;}
function open(name,scope){
 if(!cfg||!dialog)return;
 if(scope==='system'||scope==='personal'||scope==='all')mode=scope;dialog.dataset.wsMode=mode;
 if(!dialog.open){origin=root.document.activeElement;scrollSnapshot={x:root.scrollX||0,y:root.scrollY||0};}
 if(current!==name){restore();current=name;}
 var d=root.document,title=d.getElementById('hqWorkspaceTitle'),labels={personalChat:'개인 비서 대화',work:'AI 작업 보드',chat:'AI 작업실 채팅',org:'조직도',crew:'비서현황',quota:'AI 사용 한도',approval:'결재함',reports:'결과함',meeting:'회의실',daily:'오늘',asks:'맡긴 일',aireport:'AI 업무성과',memo:'메모',system:'시스템 개편 작업실',personal:'일상 및 내 업무 지원'};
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
return Object.freeze({category:category,include:include,classifier:classifier,replyRefs:replyRefs,ownerThread:ownerThread,personalText:personalText,personalPayload:personalPayload,personalMultiPayload:personalMultiPayload,mentionedAccounts:mentionedAccounts,taskLinks:taskLinks,personalTargets:personalTargets,personalAccounts:personalAccounts,broadcastAccounts:broadcastAccounts,modelsFor:modelsFor,tagged:tagged,setup:setup,open:open,close:close,scope:scope,active:active,isOpen:isOpen});
});