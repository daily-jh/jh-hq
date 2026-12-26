/* Generated V6 workspace core. Do not edit directly. Sources: js/hq-auto-route-v32.js, js/hq-model-evidence-v32.js, js/hq-receipts-v32.js, js/hq-collab-v32.js, js/hq-workspace-v32.js, js/hq-ask-cards-v61.js, js/hq-workflow-v44.js, js/hq-worklog-v417.js */

/* Source: js/hq-auto-route-v32.js */
/* V3.2/V4.17 natural-language routing: suggestion/assignment, NOT provider execution.
   18직무 규칙은 편제 단일 출처(assets/org/roster.json → js/hq-roster-data-v417.js)의 직무 id를 쓴다.
   tests/roster-ssot-v417.test.js 가 규칙·편제의 1:1 일치를 검사한다. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQAutoRoute=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
var rules=[
['pickle1.security','보안·권한',/권한|인증|api\s*키|보안|cors|acl|rbac|시크릿/i],
['pickle1.infra','서버·인프라',/서버|aws|nginx|인프라|백업|복구|worker|워커|데이터베이스 장애/i],
['claude.api','API 계약',/openapi|api\s*(?:계약|명세|문서|설계)|엔드포인트|인터페이스\s*계약|오류\s*규격/i],
['claude.fe','프론트엔드',/프론트(?:엔드)?|frontend|react|vue|반응형|css|html|퍼블리싱|접근성/i],
['claude.be','백엔드',/백엔드|backend|스키마|schema|sql|쿼리|엔드포인트\s*구현/i],
['pickle1.deploy','개발·배포',/배포|병합|깃허브|github|pull request|코드|구현|개발|버그|핫픽스/i],
['pickle2.qa','독립 검수',/독립\s*검수|회귀\s*검수|품질\s*검수|qa\b|테스트|재현|검수/i],
['pickle2.life','생활지원',/체험단|항공권|특가|레뷰|예약|블로그/i],
['pickle2.schedule','일정',/일정|캘린더|마감|스케줄|리마인더/i],
['notion.db','업무 DB',/노션|notion|데이터베이스|업무\s*db|동기화/i],
['notion.docs','문서',/회의록|보고서|매뉴얼|문서|인수인계|양식/i],
['notion.knowledge','지식관리',/자료실|지식|색인|카탈로그/i],
['gemini.research','조사',/검색|조사|출처|벤치마크|자료\s*수집|구글|google/i],
['gemini.analysis','분석',/분석|비교|통계|계산|시장|동향/i],
['gemini.strategy','전략',/전략|시나리오|위험|리스크/i],
['gpt.ux','UI/UX',/ui\s*\/?\s*ux|화면|디자인|사용성|버튼|인터페이스|모바일/i],
['gpt.plan','기획',/기획|계획|로드맵|우선순위|요구사항/i],
['gpt.coord','업무조정',/조정|배분|협업|인계|총괄/i]
];
function classify(text,members,options){
 var input=String(text||'').trim();
 /* 제목에 붙은 역할 접두([pickle1.deploy] …)는 사람이 이미 고른 역할이다 — 문장 추측보다 먼저 본다. */
 var tagged=/^\s*(?:\[(?:개인 업무|시스템 개편|시스템 업무|모델 요청:[^\]\n]*)\]\s*)*\[([a-z0-9._-]{2,40})\]\s*/.exec(input);
 input=input.replace(/^\[메시지 #[A-Za-z0-9_-]+\]\s*/,'');
 if(!input)return {state:'empty'};
 var available=new Set((members||[]).filter(function(m){return m&&['online','busy','idle','meeting','approval','reporting','review'].indexOf(m.status)>=0;}).map(function(m){return m.id;}));
 var allowed=new Set(options||[]);
 function eligible(id){return available.has(id)&&allowed.has(id)&&id!=='jihun';}
 var match=null;
 if(tagged&&rules.some(function(r){return r[0]===tagged[1];})){match=rules.filter(function(r){return r[0]===tagged[1];})[0];}
 if(!match)match=rules.find(function(r){return r[2].test(input);})||['gpt.coord','업무조정'];
 var id=match[0].split('.')[0];
 if(!eligible(id))return {state:'unavailable',account:id,role:match[0],label:match[1]};
 return {state:'suggested',account:id,role:match[0],label:match[1]};
}
return Object.freeze({classify:classify,roleIds:rules.map(function(r){return r[0];})});
});

;

/* Source: js/hq-model-evidence-v32.js */
/* V3.2 model evidence adapter. Catalogue verification is NOT current execution. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQModelEvidence=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
// Deliberately explicit. Other artwork names are not provider model IDs.
var mapping={'gemini:gemini-3.1-flash-lite':'gemini-lite'};
var terminal=new Set(['execution.finished','execution.failed','execution.cancelled']);
var active=new Set(['execution.started','execution.heartbeat']);
function character(provider,model){return mapping[String(provider||'').toLowerCase()+':'+String(model||'')]||null;}
function catalog(rows){var out=Object.create(null);(Array.isArray(rows)?rows:[]).forEach(function(r){
 if(!r)return;var c=character(r.provider,r.model_label);if(!c)return;
 out[c]={status:r.status==='verified'?'verified':r.status==='unavailable'?'unavailable':'unverified',model:r.model_label,verifiedAt:r.verified_at||''};
});return out;}
function normalize(e){
 if(!e||!e.event_id||!Number.isSafeInteger(e.seq)||e.seq<1||(!active.has(e.type)&&!terminal.has(e.type)))return null;
 var p=e.payload||{},c=character(p.provider,p.model_id);
 if(!c||p.source!=='worker' || p.verified!==true || !p.task_id||!p.run_id||p.run_id!==e.aggregate_id||e.actor!=='gemini'||!Number.isFinite(Date.parse(e.occurred_at)))return null;
 return {id:String(e.event_id),seq:e.seq,at:e.occurred_at,runId:p.run_id,taskId:String(p.task_id),character:c,actor:e.actor,modelId:p.model_id,terminal:terminal.has(e.type)};
}
function merge(previous,rows,now){
 var runs=new Map();(Array.isArray(previous)?previous:[]).forEach(function(r){runs.set(r.runId,r);});
 (Array.isArray(rows)?rows:[]).map(normalize).filter(Boolean).sort(function(a,b){return a.seq-b.seq;}).forEach(function(r){
  if(Date.parse(r.at)>now)return;
  var old=runs.get(r.runId);
  if(old&&(old.terminal||old.seq>=r.seq||old.character!==r.character||old.taskId!==r.taskId||old.actor!==r.actor))return;
  runs.set(r.runId,r);
 });
 return Array.from(runs.values()).sort(function(a,b){return b.seq-a.seq;}).slice(0,500);
}
function current(characterId,records,now){
 var r=(Array.isArray(records)?records:[]).find(function(e){return e.character===characterId&&!e.terminal&&Date.parse(e.at)<=now&&now-Date.parse(e.at)<=90000;});
 return r||null;
}
return Object.freeze({character:character,catalog:catalog,normalize:normalize,merge:merge,current:current});
});

;

/* Source: js/hq-receipts-v32.js */
/* Explicit receipt inspection and authenticated actions. No polling, no automatic read/ACK. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQReceipts=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var ID=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/, states={pending:'미수신',delivered:'수신',seen:'열람',acked:'확인',accepted:'수락',rejected:'거절',completed:'완료'};
function validId(x){return ID.test(String(x||''));}
function parse(data,id){
 if(!data||String(data.message_id)!==String(id)||!Array.isArray(data.receipts))throw Error('수신 기록 응답을 확인할 수 없습니다.');
 return data.receipts.filter(function(r){return r&&typeof r.recipient==='string'&&Object.prototype.hasOwnProperty.call(states,r.state);});
}
function actions(row,canWrite){
 if(!row||!canWrite||row.state==='completed')return [];
 var out=[];if(!row.seen_at)out.push('seen');if(!row.acked_at)out.push('ack');
 if(row.work_status==='accepted')out.push('complete');
 else if(!row.work_status)out.push('accept','reject');
 return out;
}
function validateResult(data,id,actor,action){
 if(!data||String(data.message_id)!==String(id)||!data.receipt||data.receipt.recipient!==actor)return false;
 var r=data.receipt;
 if(action==='seen')return !!r.seen_at;
 if(data.actor!==actor||data.action!==action)return false;
 return action==='ack'?!!r.acked_at:r.work_status===({accept:'accepted',reject:'rejected',complete:'completed'})[action];
}
var dialog=null, epoch=0, pending=false;
function close(){epoch++;pending=false;if(dialog&&dialog.open)dialog.close();}
function open(opts){
 var id=String(opts.id||'');if(!validId(id))return opts.toast('서버 메시지 ID를 확인할 수 없습니다.');
 close();var gen=epoch,scope=opts.scope(),doc=root.document;if(!scope)return opts.toast('서버 연결이 필요합니다.');
 if(!dialog){dialog=doc.createElement('dialog');dialog.className='hq-receipt-dialog';dialog.style.cssText='max-width:min(92vw,560px);width:100%;max-height:82vh;overflow:auto;padding:20px;border-radius:14px;background:var(--panel,#fff);color:inherit;border:1px solid #94a3b8';doc.body.appendChild(dialog);dialog.addEventListener('close',function(){if(!dialog.open){epoch++;pending=false;}});}
 dialog.textContent='';
 function node(tag,txt,parent){var n=doc.createElement(tag);n.textContent=txt;(parent||dialog).appendChild(n);return n;}
 function button(txt,fn,parent){var b=node('button',txt,parent);b.type='button';b.className='btn btn--sm';b.addEventListener('click',fn);return b;}
 node('h3','메시지 #'+id+' · 수신 및 응답');
 button('닫기',close);
 var text=node('p',String(opts.text||'').slice(0,2000));text.style.whiteSpace='pre-wrap';text.style.overflowWrap='anywhere';
 var result=node('div','서버 기록 조회 중…');var foot=node('p','조회만으로 열람 또는 수락 처리하지 않습니다.');
 var buttons=node('div','');buttons.className='hq-workflow-actions';
 dialog.showModal();
 function live(){return gen===epoch&&scope===opts.scope()&&dialog.open;}
 function load(){
  if(!live())return;
  pending=true;buttons.textContent='';
  return opts.identity().then(function(who){
   if(!live())return;
   return opts.request('GET','/api/messages/'+encodeURIComponent(id)+'/receipts').then(function(data){
    if(!live())return;
    var rows=parse(data,id),actor=who&&who.actor,can=!!(who&&who.canWrite&&['owner','agent'].includes(who.role));
    result.textContent='';if(!rows.length)node('p','수신자 기록 없음 · 미수신으로 단정할 수 없습니다.',result);
    rows.forEach(function(r){node('p',opts.name(r.recipient)+' · '+states[r.state]+(r.acked_at?' · 확인됨':'')+(r.note?' · '+String(r.note):''),result);});
    var own=rows.find(function(r){return r.recipient===actor;});
    actions(own,can).forEach(function(action){
      button(({seen:'열람 확인',ack:'수신 확인',accept:'업무 수락',reject:'업무 거절',complete:'업무 완료'})[action],function(){
       if(!live()||pending||doc.hidden||!dialog.open)return;
       pending=true;Array.from(buttons.querySelectorAll('button')).forEach(function(b){b.disabled=true;});
       var token='ui:'+Date.now().toString(36)+':'+Math.random().toString(36).slice(2,12);
       var payload=action==='seen'?{source:'screen_render',client_event_id:token}:{action:action,idempotency_key:token};
       opts.identity().then(function(fresh){if(!live()||!fresh||fresh.actor!==actor||!fresh.canWrite)throw Error('인증이 변경되었습니다.');
         return opts.request('POST','/api/messages/'+encodeURIComponent(id)+'/'+(action==='seen'?'seen':'ack'),payload);
       }).then(function(d){if(!live())return;if(!validateResult(d,id,actor,action))throw Error('서버 기록 확인 실패. 다시 조회해 주세요.');foot.textContent='서버 기록 확인 완료';return load();}).catch(function(e){if(live()){foot.textContent='처리 미확인 · '+String(e.message||e);buttons.textContent='';button('다시 조회',load,buttons);}}).finally(function(){if(live())pending=false;});
      },buttons);
    });
    button('새로 조회',load,buttons);
   });
  }).catch(function(e){if(live()){result.textContent='수신 기록 미확인 · '+String(e.message||e);buttons.textContent='';button('다시 조회',load,buttons);}}).finally(function(){if(live())pending=false;});
 }
 load();
}
return Object.freeze({validId:validId,parse:parse,actions:actions,validateResult:validateResult,open:open,close:close});
});

;

/* Source: js/hq-collab-v32.js */
/* Collaboration records are requests/replies, never execution or attendance evidence. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQCollab=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
function dayKey(at){var n=Date.parse(at);return Number.isFinite(n)?new Date(n+9*3600000).toISOString().slice(0,10):'';}
function dayLabel(key,now){if(!key)return '날짜 미확인';var d=new Date(key+'T00:00:00Z');return key.slice(0,4)+'년 '+Number(key.slice(5,7))+'월 '+Number(key.slice(8,10))+'일 ('+'일월화수목금토'[d.getUTCDay()]+')'+(key===dayKey(now)?' · 오늘':'');}
function refs(text){var out=[],seen=new Set(),re=/\[회신 #([A-Za-z0-9._:-]{1,120})\]/g,m;while((m=re.exec(String(text||''))))if(!seen.has(m[1])){seen.add(m[1]);out.push(m[1]);}return out;}
function replyIndex(messages){var out=Object.create(null);(messages||[]).forEach(function(m){refs(m.text).forEach(function(id){if(String(m.id)!==id)(out[id]||(out[id]=[])).push(m);});});return out;}
function meetingItems(messages){var all=messages||[],ids=new Set();all.forEach(function(m){if(m.room==='strategy'||/\[회의 요청\]/.test(String(m.text||'')))ids.add(String(m.id));});return all.filter(function(m){return ids.has(String(m.id))||refs(m.text).some(function(id){return ids.has(id);});}).slice(-30);}
function draft(kind,id,mention,title){var prefix=(mention?mention+' ':'')+'[업무 #'+String(id)+'] ';var t=String(title||'').replace(/\s+/g,' ').trim().slice(0,90);if(kind==='meeting')return prefix+'[회의 요청] '+t+'\n협의 안건: \n참여 요청 대상: \n회신 요청: ';if(kind==='handoff')return prefix+'[업무 인계] '+t+'\n인계 대상(@멘션): \n완료 사항: \n남은 작업·자료: ';throw Error('unknown collaboration kind');}
function meetingScene(members,messages,now,known,demo){
 var order=['jihun','gpt','pickle1','pickle2','claude','notion','gemini'];
 var seen=new Set(),people=(members||[]).filter(m=>m&&m.id&&!m.scenePlaceholder&&!seen.has(m.id)&&seen.add(m.id));
 var log=meetingItems(messages).filter(m=>m&&m.id&&(demo||!/^msg_|^srv_/.test(String(m.id)))).slice().sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
 var actual=known?people.filter(m=>m.status==='meeting').sort((a,b)=>(order.includes(a.id)?order.indexOf(a.id):99)-(order.includes(b.id)?order.indexOf(b.id):99)||String(a.id).localeCompare(String(b.id))):[],speakers=[];
 if(known)log.slice().reverse().forEach(m=>{var age=now-Date.parse(m.at);if(age>=0&&age<=300000&&m.authorId&&m.authorId!=='system'&&!/^\s*\[ACK\b/i.test(String(m.text||''))&&!speakers.some(x=>x.id===m.authorId)){speakers.push({id:m.authorId,text:String(m.text||'').slice(0,160),at:m.at});}});
 return {attendees:actual,speakers:speakers.slice(0,7),count:known?actual.length:null,demo:!!demo,known:!!known,log:log};
}
return Object.freeze({dayKey,dayLabel,refs,replyIndex,meetingItems,draft,meetingScene});
});
;

/* Source: js/hq-workspace-v32.js */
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
;

/* Source: js/hq-ask-cards-v61.js */
/* 통합 질문창 2단계: groups the owner's chat into question cards.
   Each owner message is a question; replies chained back to it (by leading #id label or [회신 #id])
   are filed under it, one row per AI. AIs named in the question who have not answered yet show as waiting.
   Pure grouping here; app.js renders. Relies on HQWorkspace.replyRefs/ownerThread. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQAskCards=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var mentionRe=/@\s*(GPT|지피티|이음|제미나이|제미니|제미|gemini|전체|all|아리|피클\s?1|피클\s?2|피클(?!\s?[12])|pickle\s?1|pickle\s?2|클로드|클로|claude|노션|노티|notion|뮤즈|muse)(?![A-Za-z0-9_])/gi;
var aliases={gpt:'gpt','지피티':'gpt','이음':'gpt','제미나이':'gemini','제미니':'gemini','제미':'gemini',gemini:'gemini','아리':'pickle1','피클1':'pickle1',pickle1:'pickle1','피클':'pickle2','피클2':'pickle2',pickle2:'pickle2','클로드':'claude','클로':'claude',claude:'claude','노션':'notion','노티':'notion',notion:'notion','뮤즈':'muse',muse:'muse'};
var ALL=['gpt','pickle1','pickle2','gemini','claude','notion'];
function asked(text){var s=String(text||''),out=[],m,re=new RegExp(mentionRe.source,mentionRe.flags);while((m=re.exec(s))){var k=m[1].toLowerCase().replace(/\s/g,'');if(k==='전체'||k==='all')return ALL.slice();var a=aliases[k];if(a&&out.indexOf(a)<0)out.push(a);}return out;}
// Question text without routing tags: "[개인 업무] [모델 요청: …] @피클1 @피클2 체험단" -> "체험단 …"
function questionText(text){return String(text||'').replace(/^\s*\[개인 업무\]\s*/,'').replace(/^\[모델 요청: [^\]\n]+\]\s*/,'').replace(new RegExp('^(?:\\s*'+mentionRe.source+'\\s*)+','i'),'').trim();}
// Answer text without the AI's own reply label: "[#651 · pickle2.life · 피클2] 본문" -> "본문"
function answerText(text){var s=String(text||'').trim().replace(/^\[개인 업무\]\s*/,'').replace(/^\[자동응답[^\]\n]{0,20}\]\s*/,'').replace(new RegExp('^(?:\\s*'+mentionRe.source+'\\s*)+','i'),'').trim();for(var i=0;i<2;i++){var head=/^(?:\[[^\]\n]{0,160}\]|\([^)\n]{0,160}\))\s*/.exec(s);if(head&&/#[0-9A-Za-z]/.test(head[0]))s=s.slice(head[0].length);else break;}return s.trim();}
// 3단계: the owner's follow-ups ("[회신 #651] …", "[종합 요청 #651] …") join the card they point at instead of opening a new one.
// A summary is the reply whose own label says 종합 after a 종합 request on that card.
var sumReqRe=/\[종합 요청 #([0-9A-Za-z._:-]{1,120})\]/;
// 4단계: "[질문 취소 #651] …" from the owner cancels that card on every device (AIs see it too).
var cancelRe=/\[질문 취소 #([0-9A-Za-z._:-]{1,120})\]/;
// V6.4 P0-4: "[질문 완료|보류|다시진행 #651]" updates the thread status across devices.
var statusRe=/\[질문 (완료|보류|다시진행) #([0-9A-Za-z._:-]{1,120})\]/;
// V6.51 AI 토론: the owner's "[토론 #651 · Claude→Gemini] …" opens a bounded AI-to-AI debate on card 651;
// AI replies carry "[토론 #651]" and file back under the same card (marked as debate turns).
var debateRe=/^\[토론 #([0-9A-Za-z._:-]{1,120})(?:\s*[·:]?\s*[^\]\n]{0,80})?\]\s*/;
var debateTagRe=/^(?:\[자동응답[^\]\n]{0,20}\]\s*)?\[토론 #/;
// 비서실 글로는 깨울 수 없어 직접 불러야 하는 AI(config/owners.json 의 wake: manual). 답이 오면 붙이되 기다리지는 않는다.
var CALL_ONLY=['gpt','notion'];
var DEBATE_MAX=6;
var debateNames={claude:'Claude',gemini:'Gemini',gpt:'GPT',pickle1:'피클1',pickle2:'피클2'};
var DEBATE_LIVE=['claude','gemini'];
function debateDraft(c,order){var a=debateNames[order[0]]||order[0],b=debateNames[order[1]]||order[1];return '[토론 #'+c.id+' · '+a+'→'+b+'] 이 질문을 두고 '+a+', '+b+' 두 분이 의견을 주고받아 주세요. 먼저 '+a+' 의견을 내고 '+b+'에게 물어보면 됩니다. 합의하면 "결론:"으로 정리해 주세요.';}
// "토론 @클로 @제미 주제" typed in the web panel, same as in Slack. Null when it is an ordinary question.
// The topic is posted first without a call; bare "클로드/제미나이" in it would wake the responders, so use the short names.
function debateCommand(text,ws){
 ws=ws||root.HQWorkspace;var h=/^\s*토론(?=[\s:@])\s*:?\s*([\s\S]+)$/.exec(String(text||''));if(!h)return null;
 var order=ws.mentionedAccounts(h[1]);if(order.length<2)return null;
 if(order.length>2||order.some(function(k){return DEBATE_LIVE.indexOf(k)<0;}))throw Error('바로 토론할 수 있는 AI는 클로와 제미예요. "토론 @클로 @제미 주제"로 써 주세요.');
 var topic=h[1].replace(new RegExp(mentionRe.source,'gi'),' ').replace(/클로드|claude/gi,'클로').replace(/제미나이|제미니|gemini/gi,'제미').replace(/[ \t]+/g,' ').trim();
 if(!topic)throw Error('토론할 주제를 함께 써 주세요.');
 return {order:order,topic:topic};
}
function isSummaryLabel(text){var h=/^(?:\[[^\]\n]{0,160}\]|\([^)\n]{0,160}\))/.exec(String(text||'').trim());return !!(h&&/종합/.test(h[0]));}
// V6.72 카드 맨 위 요약과 단계. AI를 새로 부르지 않고 이미 온 글에서만 뽑는다.
// 자동응답기가 실패·한도 안내로 남긴 글(responder-core failText / cap notice)은 의견으로 세지 않는다.
var failRe=/^(?:지금은 답을 만들지 못했어요|개인정보로 보이는 내용이 있어 Gemini로 보내지 않았어요|오늘 .{1,20} 자동응답 한도\()/;
function isFailText(text){return failRe.test(String(text||'').trim());}
var LINE_MAX=90;
function firstLine(text){
 var s=String(text||'').split('\n').map(function(l){return l.replace(/^\s*(?:#{1,6}\s+|[-*•]\s+|>\s*)+/,'').replace(/\*\*|`/g,'').trim();}).filter(Boolean)[0]||'';
 s=s.replace(/^결론\s*[:：]\s*/,'');
 var m=/^.{4,}?[^\d\s][.!?。](?=\s|$)/.exec(s);if(m)s=m[0];
 return s.length>LINE_MAX?s.slice(0,LINE_MAX-1).replace(/\s+\S*$/,'')+'…':s;
}
// 종합 답과 토론 결론 중 더 늦게 온 것. 둘 다 없으면 마지막 내 글 뒤에 온 답이 2명 이상일 때 AI별 첫 문장.
// folded = 접어 둘 글, rest = 그 뒤에 새로 와서 펼쳐 둘 글.
function brief(c){
 var top=null;c.entries.forEach(function(e){if(e.conclusion)top={kind:'conclusion',answer:e};});
 if(c.summary&&(!top||c.summary.seq>top.answer.seq))top={kind:'summary',answer:c.summary};
 if(top){top.folded=c.entries.filter(function(e){return e.seq<=top.answer.seq;});top.rest=c.entries.filter(function(e){return e.seq>top.answer.seq;});return top;}
 var from=0;c.entries.forEach(function(e,i){if(e.kind!=='answer')from=i+1;});
 var last=new Map();c.entries.slice(from).forEach(function(e){if(isFailText(e.text))return;var line=firstLine(e.text),who=String(e.message.authorId);if(line){last.delete(who);last.set(who,{who:who,line:line});}});
 return last.size<2?null:{kind:'lines',lines:Array.from(last.values()),folded:c.entries.slice(),rest:[]};
}
// 답 모으기 → 의견 맞추기 → 결론. 실제로 온 글로만 정한다. AI 한 명에게만 물은 질문은 단계가 없어 null.
function stage(c,waiting){
 waiting=waiting||[];var got=new Set(),failed=new Set();
 c.answers.forEach(function(a){var w=String(a.message.authorId);if(isFailText(a.text)){if(!got.has(w))failed.add(w);}else{got.add(w);failed.delete(w);}});
 if(c.asked.length<2&&got.size<2&&!c.debate&&!c.summaryRequest)return null;
 var n=got.size,f=failed.size,first={name:'답 모으기',state:waiting.length?'now':n?'done':'off',note:waiting.length?n+'/'+(n+f+waiting.length):n?n+'명':'답 없음'};
 if(f)first.note+=' · 실패 '+f;
 var mid={name:'의견 맞추기',state:'off',note:''},end={name:'결론',state:'off',note:''},b=brief(c),at=b&&b.answer?b.answer.seq:-1;
 var d=c.debate&&c.debate.seq>at?c.debate:null,sr=c.summaryRequest&&!c.summary?c.summaryRequest:null;
 if(d&&(!sr||d.seq>c.summaryRequestSeq)){mid.name='토론';if(d.turns>=DEBATE_MAX){mid.state='done';mid.note='결론 없이 끝남';}else{mid.state='now';mid.note=d.turns?d.turns+'/'+DEBATE_MAX:'첫 의견 대기';}}
 else if(sr){mid.name='종합';mid.state='now';mid.note='답 대기';}
 else if(at>=0){mid.name=b.kind==='summary'?'종합':'토론';mid.state='done';end.state='done';end.note='나옴';}
 return [first,mid,end];
}
function group(messages,owner,ws){
 owner=owner||'jihun';ws=ws||root.HQWorkspace;if(!ws||!ws.ownerThread)return [];
 var mine=ws.ownerThread(messages,owner),rootOf=new Map(),cards=[],byRoot=new Map();
 var list=(messages||[]).filter(function(m){return m&&mine.has(String(m.id));});
 if(list.every(function(m){return /^\d+$/.test(String(m.id));}))list.sort(function(a,b){return Number(a.id)-Number(b.id);});
 function card(id,q,text,askedList){var c={id:id,question:q,text:text,asked:askedList,answers:[],entries:[],summaryRequest:null,summary:null,cancelled:null,debate:null,status:'active'};cards.push(c);byRoot.set(id,c);return c;}
 list.forEach(function(m,seq){var id=String(m.id);
  if(String(m.authorId)===owner){
   var body=questionText(m.text),sr=sumReqRe.exec(body),cx=cancelRe.exec(body),sx=statusRe.exec(body),refs=(cx?[cx[1]]:sx?[sx[2]]:sr?[sr[1]]:[]).concat(ws.replyRefs(body)).filter(function(r){return rootOf.has(r);});
   if(refs.length){var c0=byRoot.get(rootOf.get(refs[0]));rootOf.set(id,c0.id);if(cx){c0.cancelled=m;return;}if(sx){c0.status=sx[1]==='완료'?'done':sx[1]==='보류'?'hold':'active';return;}var dx=debateRe.test(body),follow=body.replace(/^\[(?:회신|종합 요청) #[^\]]+\]\s*/,'').replace(debateRe,'');if(sr){c0.summaryRequest=m;c0.summaryRequestSeq=seq;}if(dx)c0.debate={message:m,turns:0,seq:seq};c0.entries.push({seq:seq,kind:sr?'summary-request':dx?'debate':'ask',message:m,text:follow});asked(m.text).forEach(function(a){if(c0.asked.indexOf(a)<0)c0.asked.push(a);});return;}
   rootOf.set(id,id);card(id,m,body,asked(m.text));return;}
  var rs=ws.replyRefs(m.text).filter(function(r){return rootOf.has(r);}),r=rs.length?rootOf.get(rs[0]):null,a={kind:'answer',seq:seq,message:m,text:answerText(m.text),debate:debateTagRe.test(String(m.text||'').trim())};
  /* 번호표(#id)를 못 다는 AI(웹 화면으로만 쓰는 Gemini 등)의 답: 그 AI를 불렀는데 아직 답이 없는 가장 최근 질문에 붙인다. */
  if(!r){var who=String(m.authorId);for(var k=cards.length-1;k>=0;k--){var ck=cards[k];if(!ck.question||ck.asked.indexOf(who)<0)continue;if(ck.answers.some(function(x){return String(x.message.authorId)===who;}))continue;r=ck.id;break;}}
  if(!r){var c2=card(id,null,'',[]);c2.answers.push(a);c2.entries.push(a);rootOf.set(id,id);return;}
  rootOf.set(id,r);var c=byRoot.get(r);
  /* 자동응답기 답은 "[자동응답] (#종합요청 답변) …"으로 시작해 종합 표시가 맨 앞에 없다. 종합 요청 글에 달린 답이면 종합으로 본다. */
  if(c.summaryRequest&&!c.summary&&!a.debate&&!isFailText(a.text)&&(isSummaryLabel(m.text)||/^\[자동응답/.test(String(m.text||'').trim())&&rs[0]===String(c.summaryRequest.id))){a.kind='summary';c.summary=a;return;}
  if(a.debate&&c.debate){c.debate.turns++;if(c.debate.turns>1&&/^[\s*]*결론/.test(a.text)){c.debate.concluded=true;a.conclusion=true;}}
  c.answers.push(a);c.entries.push(a);});
 cards.forEach(function(c){var answered=new Set(c.answers.map(function(a){return String(a.message.authorId);}));if(c.summary)answered.add(String(c.summary.message.authorId));c.waiting=c.asked.filter(function(a){return !answered.has(a);});c.answeredBy=Array.from(new Set(c.answers.map(function(a){return String(a.message.authorId);})));});
 return cards;
}
// Draft for asking one AI to combine a card's answers. Starts with the card's own id so the reply files back here.
// Draft telling the AIs a card is cancelled; group() files it back as the card's cancel mark.
function cancelDraft(c){return '[질문 취소 #'+c.id+'] 이 질문은 취소했어요. 답하지 않아도 됩니다.';}
function statusDraft(c,st){var lbl=st==='done'?'완료':st==='hold'?'보류':'다시진행';return '[질문 '+lbl+' #'+c.id+']';}
// 이름을 그대로 쓰면 받는 AI 말고도 깨어나므로(응답기는 본문의 Claude·Gemini 이름에도 답한다) 짧은 이름으로 바꾼다.
function summaryDraft(c,name){var refs=c.answers.filter(function(a){return !isFailText(a.text);}).map(function(a){return '#'+a.message.id+' '+String(name(a.message.authorId)).replace(/클로드|claude/gi,'클로').replace(/제미나이|제미니|gemini/gi,'제미');}).join(', ');return '[종합 요청 #'+c.id+'] 이 질문에 온 답('+refs+')을 지훈 님이 바로 쓸 수 있게 한 답으로 종합해 주세요. 첫 줄은 [#'+c.id+' · 종합]으로 시작하고, 핵심만 "• "로 시작하는 세 줄로 적어 주세요. 답끼리 다른 점이 있으면 마지막에 "다른 점:" 줄로 따로 적어 주세요.';}
// Splits a summary into the combined answer and its "다른 점:" lines.
function splitSummary(text){var s=String(text||''),i=s.search(/(^|\n)\s*(?:\*\*)?다른 점\s*(?:\*\*)?\s*[:：]/);if(i<0)return {body:s.trim(),diff:''};return {body:s.slice(0,i).trim(),diff:s.slice(i).replace(/^\s*(?:\*\*)?다른 점\s*(?:\*\*)?\s*[:：]\s*/,'').trim()};}
return Object.freeze({group:group,CALL_ONLY:CALL_ONLY,brief:brief,stage:stage,firstLine:firstLine,isFailText:isFailText,debateCommand:debateCommand,asked:asked,debateDraft:debateDraft,debateNames:debateNames,DEBATE_LIVE:DEBATE_LIVE,DEBATE_MAX:DEBATE_MAX,questionText:questionText,answerText:answerText,summaryDraft:summaryDraft,cancelDraft:cancelDraft,statusDraft:statusDraft,splitSummary:splitSummary,isSummaryLabel:isSummaryLabel});
});

;

/* Source: js/hq-workflow-v44.js */
/* Shared workflow projections. Never mutate server data or infer attendance from a receipt. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQWorkflow44=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
var accounts=['jihun','gpt','pickle1','pickle2','claude','notion','gemini'];
function id(v){return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(String(v||''))&&!/^(msg_|srv_)/.test(String(v));}
function clean(v){return String(v||'').replace(/^\s*\[(?:개인 업무|시스템 개편|시스템 업무)\]\s*/,'').trim();}
function sessions(messages){
 var out=Object.create(null),seen=new Set(),list=(messages||[]).filter(m=>m&&id(m.id)&&Number.isFinite(Date.parse(m.at))).slice().sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
 list.forEach(m=>{var key=String(m.id);if(seen.has(key))return;seen.add(key);var body=clean(m.text);
  if(m.authorId==='jihun'&&/^(?:@[^\s]+\s+)*(?:\[업무 #[A-Za-z0-9._:-]{1,120}\]\s+)?\[회의 요청\]/.test(body)){out[key]={id:key,request:m,closed:null,people:Object.create(null),events:[]};return;}
  var match=/^\[회의 (입실|퇴실|종료)\]\s+\[회신 #([A-Za-z0-9._:-]{1,120})\](?:\s|$)/.exec(body);
  if(!match||!accounts.includes(m.authorId))return;
  var s=out[match[2]];if(!s||s.closed)return;
  if(match[1]==='종료'){if(m.authorId!=='jihun')return;s.closed=m;}
  else s.people[m.authorId]={joined:match[1]==='입실',at:m.at,id:key};
  s.events.push(m);
 });
 return Object.values(out).reverse();
}
function eventText(action,request){if(!['입실','퇴실','종료'].includes(action)||!id(request))throw Error('회의 요청 번호 확인 필요');return '[회의 '+action+'] [회신 #'+request+']';}
function priority(t){var p=String(t.priority||'').toLowerCase();return /^(urgent|critical|p0|긴급)$/.test(p)?{rank:0,label:'긴급'}:/^(high|p1|높음|상)$/.test(p)?{rank:1,label:'높음'}:/^(low|p3|낮음|하)$/.test(p)?{rank:3,label:'낮음'}:{rank:2,label:p?'보통':'미지정'};}
function sortTasks(list){return (list||[]).slice().sort((a,b)=>priority(a).rank-priority(b).rank||String(b.updatedAt||'').localeCompare(String(a.updatedAt||''))||String(a.id).localeCompare(String(b.id)));}
function taskFilter(list,q,assignee){var needle=String(q||'').normalize('NFKC').trim().toLowerCase().split(/\s+/);return sortTasks((list||[]).filter(t=>(!assignee||String(t.assigneeId||'')===assignee)&&needle.every(k=>[t.id,t.title,t.note,t.assigneeId].join(' ').normalize('NFKC').toLowerCase().includes(k))));}
function artifactTask(rows,task){return (rows||[]).filter(r=>!task||String(r.task_id||'')===String(task));}
return {sessions,eventText,priority,sortTasks,taskFilter,artifactTask};
});
;

/* Source: js/hq-worklog-v417.js */
/* V4.17 역할별 작업시간 원장 — 감시 실행이 남긴 worklog(JSONL)를 읽어 '오늘 역할별 작업시간 순위'를 만든다.
 *  · 측정값만 표시한다. 기록이 없으면 0분이 아니라 '미집계'로 적는다(연출 금지).
 *  · 원장 형식(한 줄 = 한 작업):
 *      {"actor":"pickle1","role":"pickle1.deploy","task_id":"41","message_id":"478",
 *       "started_at":"2026-11-30T10:02:11+09:00","ended_at":"2026-11-30T10:06:40+09:00",
 *       "seconds":269,"outcome":"done","source":"watch-run"}
 *  · 읽는 곳: 서버 GET /api/v3/worklog?day=YYYY-MM-DD → 없으면 게시된 집계 assets/org/worklog.json.
 */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQWorklog=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var DAY_FMT=null;
function dayKey(value){
 var d=value instanceof Date?value:new Date(value);
 if(!Number.isFinite(d.getTime()))return '';
 try{
  if(!DAY_FMT&&typeof Intl!=='undefined')DAY_FMT=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
  if(DAY_FMT)return DAY_FMT.format(d);
 }catch(e){}
 return new Date(d.getTime()+9*3600000).toISOString().slice(0,10);
}
function valid(r){
 if(!r||typeof r!=='object')return false;
 var role=String(r.role||'');
 if(!/^[a-z0-9._-]{2,40}$/.test(role))return false;
 var secs=Number(r.seconds);
 if(!Number.isFinite(secs)||secs<0||secs>86400)return false;
 return Number.isFinite(Date.parse(r.started_at||''))&&Number.isFinite(Date.parse(r.ended_at||''));
}
function parse(text){
 var out=[],lines=String(text||'').split(/\r?\n/);
 lines.forEach(function(line){var s=line.trim();if(!s)return;var row;try{row=JSON.parse(s);}catch(e){return;}if(valid(row))out.push({actor:String(row.actor||''),role:String(row.role),task_id:String(row.task_id||''),message_id:String(row.message_id||''),started_at:row.started_at,ended_at:row.ended_at,seconds:Math.round(Number(row.seconds)),outcome:String(row.outcome||''),source:String(row.source||'')});});
 return out;
}
function entriesOfDay(records,day){
 return (records||[]).filter(function(r){return valid(r)&&(!day||dayKey(r.started_at)===day);});
}
/** 역할별 합계 — 기록이 있는 역할만 돌려준다(없는 역할은 화면이 '미집계'로 적는다). */
function ranks(records,day,roles){
 var by={};
 entriesOfDay(records,day).forEach(function(r){var k=r.role;if(!by[k])by[k]={role:k,seconds:0,count:0,last:0};by[k].seconds+=r.seconds;by[k].count+=1;var t=Date.parse(r.ended_at);if(t>by[k].last)by[k].last=t;});
 var list=Object.keys(by).map(function(k){var x=by[k];return {role:x.role,seconds:x.seconds,minutes:Math.round(x.seconds/6)/10,count:x.count,last:x.last,measured:true};});
 var titles={};(roles||[]).forEach(function(r){titles[r.id]=r;});
 list.forEach(function(x){var j=titles[x.role]||null;x.title=j?(j.title||j.name):x.role;x.parent=j?j.parent:'';x.character=j?!!j.character:false;});
 return list.sort(function(a,b){return b.seconds-a.seconds||a.role.localeCompare(b.role);});
}
function unmeasured(records,day,roles){
 var seen={};entriesOfDay(records,day).forEach(function(r){seen[r.role]=1;});
 return (roles||[]).filter(function(r){return !seen[r.id];}).map(function(r){return r.id;});
}
function format(seconds){
 var s=Math.max(0,Math.round(Number(seconds)||0)),m=Math.floor(s/60),rest=s%60;
 if(s<=0)return '0분';
 return (m?m+'분':'')+(rest?(m?' ':'')+rest+'초':'');
}
function summary(records,day,roles){
 var rows=ranks(records,day,roles);
 return {day:day,rows:rows,totalSeconds:rows.reduce(function(n,x){return n+x.seconds;},0),
  measuredRoles:rows.length,unmeasuredRoles:unmeasured(records,day,roles),state:rows.length?'measured':'none'};
}
/** 서버 worklog → 게시된 집계 순서로 시도한다. 실패해도 예외를 던지지 않고 상태로 돌려준다. */
function load(options){
 var opts=options||{},day=opts.day||dayKey(new Date()),roles=opts.roles||[];
 function done(source,rows,error){return {source:source,day:day,entries:rows,error:error||'',summary:summary(rows,day,roles)};}
 function fromServer(){
  if(!opts.officeRequest)return Promise.reject(new Error('no_office'));
  return opts.officeRequest('GET','/api/v3/worklog?day='+encodeURIComponent(day)).then(function(data){
   if(!data||!Array.isArray(data.entries))throw new Error('unexpected_worklog');
   return done('server',data.entries.filter(valid));
  });
 }
 function fromPublished(){
  if(typeof fetch!=='function')return Promise.reject(new Error('no_fetch'));
  return fetch('assets/org/worklog.json',{cache:'no-store'}).then(function(r){if(!r.ok)throw new Error('http '+r.status);return r.json();}).then(function(doc){
   var rows=(doc&&Array.isArray(doc.entries)?doc.entries:[]).filter(valid);
   return done('published',rows);
  });
 }
 return Promise.resolve().then(fromServer).catch(function(err){
  return fromPublished().catch(function(err2){return done('none',[],(err&&err.message?err.message:'')||(err2&&err2.message)||'');});
 });
}
return {dayKey:dayKey,valid:valid,parse:parse,entriesOfDay:entriesOfDay,ranks:ranks,unmeasured:unmeasured,format:format,summary:summary,load:load};
});

;
