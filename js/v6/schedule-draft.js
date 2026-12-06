/* V6.26 schedule draft editor. Public default policy only; no credential,
 * server write, localStorage, timer or model invocation. Explicit export only. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQScheduleDraft=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var names={pickle1:'피클1',pickle2:'피클2',gpt:'GPT',claude:'Claude',gemini:'Gemini',notion:'Notion',ieum:'이음'};
var ids=Object.keys(names),modes={pickle1:'coordinator',pickle2:'worker',gpt:'worker',claude:'worker',gemini:'worker',notion:'worker',ieum:'manual'};
function exact(o,keys){return !!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join('|')===keys.slice().sort().join('|');}
function minute(s){if(typeof s!=='string'||! /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(s))throw Error('시간 형식 오류');return Number(s.slice(0,2))*60+Number(s.slice(3));}
function validate(c){
 if(!exact(c,['schema_version','timezone','status','profiles'])||c.schema_version!==1||c.timezone!=='Asia/Seoul'||c.status!=='proposed_disabled'||!exact(c.profiles,ids))throw Error('정책 형식 오류');
 ids.forEach(function(id){var p=c.profiles[id];if(!exact(p,['mode','poll_minutes','windows'])||p.mode!==modes[id]||!Array.isArray(p.windows)||p.windows.length>6)throw Error(names[id]+': 정책 형식 오류');
 if(id==='ieum'){if(p.poll_minutes!==null||p.windows.length)throw Error('이음은 수동 인계만 가능합니다');return;}
 if(!Number.isInteger(p.poll_minutes)||p.poll_minutes<5||p.poll_minutes>1440)throw Error(names[id]+': 확인 주기는 5~1440분');
 var used=new Set();p.windows.forEach(function(w){if(!Array.isArray(w)||w.length!==2)throw Error('시간창 형식 오류');var a=minute(w[0]),b=minute(w[1]);if(a===b)throw Error(names[id]+': 시작·종료 시간 동일');for(var i=a;i!==b;i=(i+1)%1440){if(used.has(i))throw Error(names[id]+': 시간창 중복');used.add(i);}});});return c;
}
function clone(v){return JSON.parse(JSON.stringify(v));}
function dateKst(v){if(typeof v!=='string'||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$/.test(v))throw Error('예약 시각을 입력하세요');var d=new Date(v+':00+09:00');if(!Number.isFinite(d.valueOf())||new Date(d.valueOf()+9*3600000).toISOString().slice(0,16)!==v)throw Error('유효한 한국시간을 입력하세요');return v+':00+09:00';}
function reservation(v){
 if(!exact(v,['message_id','work_item','account','not_before','expires_at'])||typeof v.message_id!=='string'||!/^[1-9][0-9]{0,19}$/.test(v.message_id)||typeof v.work_item!=='string'||!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(v.work_item)||!ids.includes(v.account)||v.account==='ieum')throw Error('원글 번호·업무 슬롯·담당 AI를 확인하세요');
 var a=dateKst(v.not_before),b=v.expires_at?dateKst(v.expires_at):null;if(b&&Date.parse(b)<=Date.parse(a))throw Error('만료 시각은 예약 시작 이후여야 합니다');
 return {status:'proposed_disabled',message_id:v.message_id,work_item:v.work_item,account:v.account,not_before:a,expires_at:b};
}
function el(tag,attrs,txt){var n=root.document.createElement(tag);Object.keys(attrs||{}).forEach(function(k){if(k==='class')n.className=attrs[k];else n.setAttribute(k,attrs[k]);});if(txt!==undefined)n.textContent=txt;return n;}
function button(text,fn){var b=el('button',{type:'button',class:'aip-btn'},text);b.addEventListener('click',fn);return b;}
var dlg=null,base=null,draft=null,loading=false,opener=null,dirty=false;
function status(t,error){var n=dlg.querySelector('.sch6-status');n.textContent=t;n.dataset.error=error?'1':'0';}
function labelled(parent,text,input){var l=el('label');l.append(el('span',{},text),input);parent.append(l);return input;}
function download(data,name){var blob=new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'});var u=URL.createObjectURL(blob),a=el('a',{href:u,download:name});root.document.body.append(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(u);},1000);}
function build(){
 var area=dlg.querySelector('.sch6-editor');area.replaceChildren();
 var grid=el('div',{class:'sch6-grid'});area.append(grid);
 ids.forEach(function(id){var p=draft.profiles[id],card=el('section',{class:'sch6-card','data-sch-account':id});grid.append(card);card.append(el('h3',{},names[id]),el('p',{class:'sch6-meta'},id==='ieum'?'수동 인계 · 자동 실행 없음':id==='pickle1'?'총괄 배정 · 조회 주기':'개별 수신함 · 조회 주기'));
 if(id==='ieum')return;
 var poll=labelled(card,'업무 확인 주기 (분)',el('input',{type:'number',min:5,max:1440,step:1,value:String(p.poll_minutes),'data-sch-poll':id}));
 poll.addEventListener('input',function(){p.poll_minutes=poll.valueAsNumber;dirty=true;});
 var rows=el('div',{class:'sch6-windows'});card.append(rows);
 function renderWindows(){rows.replaceChildren();p.windows.forEach(function(w,i){var row=el('div',{class:'sch6-window'});rows.append(row);
 var a=labelled(row,'시작 (KST)',el('input',{type:'time',value:w[0],'aria-label':names[id]+' 시작 '+(i+1)}));
 var b=labelled(row,'종료 (KST)',el('input',{type:'time',value:w[1],'aria-label':names[id]+' 종료 '+(i+1)}));
 a.addEventListener('input',function(){w[0]=a.value;dirty=true;});b.addEventListener('input',function(){w[1]=b.value;dirty=true;});
 row.append(button('삭제',function(){p.windows.splice(i,1);dirty=true;renderWindows();}));});
 if(!p.windows.length)rows.append(el('p',{class:'sch6-meta'},'일반 실행 시간창 없음 (예약 실행 보류)'));
 var add=button('시간창 추가',function(){if(p.windows.length<6){p.windows.push(['09:00','10:00']);dirty=true;renderWindows();}});add.disabled=p.windows.length>=6;rows.append(add);}
 renderWindows();});
 var bar=el('div',{class:'sch6-actions'});area.append(bar);
 bar.append(button('검증 및 정책 JSON 저장',function(){try{validate(draft);download(draft,'jhq-agent-schedules-draft.json');dirty=false;status('정책 초안 파일을 내보냈습니다. 서버에는 적용되지 않았습니다.');}catch(e){status(e.message,true);}}),button('기본값 복원',function(){draft=clone(base);dirty=false;build();status('초기 정책안으로 복원했습니다.');}));
 var imp=labelled(area,'정책 초안 불러오기 (JSON)',el('input',{type:'file',accept:'.json,application/json'}));imp.addEventListener('change',async function(){var file=imp.files&&imp.files[0];if(!file)return;try{if(file.size>32768)throw Error('파일 크기 초과');var parsed=validate(JSON.parse(await file.text()));draft=clone(parsed);dirty=true;build();status('초안을 불러왔습니다. 실제 예약은 변경되지 않았습니다.');}catch(e){status('불러오기 실패: '+e.message,true);}});
}
function buildReservation(){var area=dlg.querySelector('.sch6-reservation');var id=labelled(area,'대표 지시 원글 번호',el('input',{type:'text',inputmode:'numeric',maxlength:'20',placeholder:'예: 186'}));var item=labelled(area,'승인된 업무 슬롯',el('input',{type:'text',value:'root',maxlength:'48'}));var ai=labelled(area,'담당 AI',el('select'));ids.filter(function(k){return k!=='ieum';}).forEach(function(k){ai.append(el('option',{value:k},names[k]));});var start=labelled(area,'예약 시작 (KST)',el('input',{type:'datetime-local'}));var end=labelled(area,'만료 (선택, KST)',el('input',{type:'datetime-local'}));area.append(button('개별 예약 초안 JSON 저장',function(){try{download(reservation({message_id:id.value,work_item:item.value,account:ai.value,not_before:start.value,expires_at:end.value}),'jhq-task-reservation-draft.json');status('개별 예약 초안 파일을 내보냈습니다. 실제 업무 배정 또는 실행은 하지 않았습니다.');}catch(e){status(e.message,true);}}));}
function open(from){opener=from||root.document.activeElement;
 if(!dlg){dlg=el('dialog',{class:'sch6-dialog','aria-labelledby':'sch6-title'});var head=el('header',{class:'sch6-head'});head.append(el('h2',{id:'sch6-title'},'AI별 예약 관리'),button('닫기',function(){dlg.close();}));dlg.append(head,el('p',{class:'sch6-warning'},'초안 편집 · 운영 예약 비활성화 · 실제 한도 미확인'),el('p',{},'조회는 모델 호출이 아닙니다. 시간창이 지나도 자동 실행하지 않으며, 내보낸 파일은 서버 승인·연결이 필요합니다.'),el('p',{class:'sch6-status',role:'status','aria-live':'polite'}),el('div',{class:'sch6-editor'}),el('h3',{},'개별 업무 예약 초안'),el('div',{class:'sch6-reservation'}));root.document.body.append(dlg);buildReservation();dlg.addEventListener('close',function(){dlg.querySelector('.sch6-reservation').replaceChildren();buildReservation();var focus=opener&&opener.isConnected?opener:root.document.querySelector('[data-sch6-open]');var active=root.document.activeElement;if(focus&&focus.getClientRects().length&&(!active||active===root.document.body||dlg.contains(active)))focus.focus();});}
 if(!dlg.open)dlg.showModal();
 if(base){status(dirty?'편집 중인 초안 · 운영 미적용':'운영 미적용 · 초안 정책');return;}if(loading)return;loading=true;status('초기 정책 불러오는 중…');
 root.fetch('assets/org/agent-schedules.json',{credentials:'same-origin',cache:'no-store'}).then(function(r){if(!r.ok)throw Error('HTTP '+r.status);return r.json();}).then(function(c){base=clone(validate(c));draft=clone(base);build();status('초기 정책안 · 운영 미적용');}).catch(function(){status('초기 정책을 불러오지 못했습니다. 닫고 다시 시도하세요.',true);}).finally(function(){loading=false;});
}
if(root.document)root.document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('[data-sch6-open]');if(b){e.preventDefault();open(b);}});
return Object.freeze({validate:validate,reservation:reservation,open:open});
});
