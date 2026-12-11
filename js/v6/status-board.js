/* 상황판: reads GET /api/notion/board from the office server (same x-api-key as the rest of the site).
   Pure helpers are exported for tests; the page wiring runs only in a browser with #sbRoot.
   V6.57 '앞으로 7일 마감' 띠: 날짜가 있는 남은 일을 업무 폴더와 상관없이 한 줄로 모아 오늘·내일·D-N으로 보여 준다.
   V6.57 날짜 표기: 오늘과 연도가 다르면 2027.02.27처럼 연도를 붙이고, 남은 일·완료 목록은 날짜순으로 정렬한다. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQStatusBoard=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var COLORS={done:'var(--sb-done)',doing:'var(--sb-doing)',wait:'var(--sb-wait)',todo:'var(--sb-todo)'};
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function safeUrl(u){return /^https:\/\/([a-z0-9-]+\.)?notion\.(so|com|site)\//i.test(String(u||''))?String(u):'';}
function md(d,today){if(!d)return '';var p=String(d).split('-');if(p.length!==3)return '';return today&&String(today).slice(0,4)!==p[0]?p[0]+'.'+p[1]+'.'+p[2]:p[1]+'/'+p[2];}
function parseISO(s){var m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s||''));return m?Date.UTC(+m[1],+m[2]-1,+m[3]):null;}
function addDays(d,n){var t=parseISO(d);return t===null?'':new Date(t+n*86400000).toISOString().slice(0,10);}
function dayDiff(date,today){var a=parseISO(date),b=parseISO(today);return a===null||b===null?null:Math.round((a-b)/86400000);}
function dayLabel(date,today){var n=dayDiff(date,today);if(n===null)return '';return n<0?'지남 '+(-n)+'일':n===0?'오늘':n===1?'내일':n===2?'모레':'D-'+n;}
function stClass(s){return s==='진행중'?'s-doing':s==='회신 대기'?'s-wait':s==='완료'?'s-done':'';}
function totals(areas){var t={open:0,doing:0,waiting:0,overdue:0};(areas||[]).forEach(function(a){t.open+=a.total-a.done;t.doing+=a.doing;t.waiting+=a.waiting;t.overdue+=a.overdue;});return t;}
function isLate(t,today){return !t.done&&!!t.date&&t.date<today;}
function byDate(a,b){var x=a.date||'9999-12-31',y=b.date||'9999-12-31';return x<y?-1:x>y?1:0;}
function byDone(a,b){var x=a.doneDate||a.date||'',y=b.doneDate||b.date||'';return x<y?1:x>y?-1:0;}
function openTasks(data,area){return (data.tasks||[]).filter(function(t){return t.area===area&&!t.done;}).sort(byDate);}
function doneTasks(data,area){return (data.tasks||[]).filter(function(t){return t.area===area&&t.done;}).sort(byDone);}
function weekTasks(data){var today=data&&data.today;if(!today||parseISO(today)===null)return null;var end=addDays(today,7);
 return (data.tasks||[]).filter(function(t){return !t.done&&!!t.date&&t.date<=end;}).sort(byDate);}
function areaCard(a,data){
 var pct=a.total?Math.round(a.done/a.total*100):0,seg=[[a.done,COLORS.done],[a.doing,COLORS.doing],[a.waiting,COLORS.wait],[a.todo,COLORS.todo]];
 var next=openTasks(data,a.name).slice(0,2);
 return '<button type="button" class="sb-area" data-area="'+esc(a.name)+'" aria-label="'+esc(a.name)+' 남은 일 '+(a.total-a.done)+'건 보기"><h2>'+esc(a.name)+' <small>'+a.total+'건</small></h2>'+
  '<div class="sb-pct">'+pct+'%<span>완료</span></div><div class="sb-bar" aria-hidden="true">'+seg.map(function(s){return s[0]?'<i style="width:'+(s[0]/a.total*100).toFixed(2)+'%;background:'+s[1]+'"></i>':'';}).join('')+'</div>'+
  '<div class="sb-counts"><span>진행 <b>'+a.doing+'</b></span><span>대기 <b>'+a.waiting+'</b></span><span>미진행 <b>'+a.todo+'</b></span>'+(a.overdue?'<span class="sb-chip">기한 지남 '+a.overdue+'</span>':'<span class="sb-chip is-ok">지연 없음</span>')+'</div>'+
  (next.length?'<div class="sb-next">'+next.map(function(t){return '<p><span class="sb-dot" style="background:'+(t.status==='진행중'?COLORS.doing:t.status==='회신 대기'?COLORS.wait:COLORS.todo)+'"></span><span>'+esc(t.title)+'</span><em'+(isLate(t,data.today)?' style="color:var(--sb-late)"':'')+'>'+(t.date?md(t.date,data.today):'날짜 미정')+'</em></p>';}).join('')+'</div>':'')+
  '</button>';
}
function boardHTML(data){
 var t=totals(data.areas);
 return '<section class="sb-kpis"><div class="sb-kpi"><b>'+t.open+'</b><span>남은 일</span></div><div class="sb-kpi"><b>'+t.doing+'</b><span>진행중</span></div><div class="sb-kpi"><b>'+t.waiting+'</b><span>회신 대기</span></div><div class="sb-kpi'+(t.overdue?' is-late':'')+'"><b>'+t.overdue+'</b><span>기한 지남</span></div></section>'+
  '<div class="sb-legend" aria-hidden="true"><span><i style="background:var(--sb-done)"></i>완료</span><span><i style="background:var(--sb-doing)"></i>진행중</span><span><i style="background:var(--sb-wait)"></i>회신 대기</span><span><i style="background:var(--sb-todo)"></i>미진행</span></div>'+
  weekHTML(data)+'<section class="sb-grid">'+(data.areas||[]).map(function(a){return areaCard(a,data);}).join('')+'</section>';
}
function weekHTML(data){
 var list=weekTasks(data);if(!list)return '';
 var today=data.today,lateAny=list.some(function(t){return isLate(t,today);}),shown=list.slice(0,8),body;
 var head='<header><h2>앞으로 7일 마감 <small>'+list.length+'건</small></h2><span class="sb-week-note">오늘 '+esc(md(today,today))+' 기준'+(lateAny?' · 기한 지난 일 먼저':'')+'</span></header>';
 if(!list.length)body='<p class="sb-empty">앞으로 7일 안에 마감인 일이 없어요.</p>';
 else body='<ul>'+shown.map(function(t){var u=safeUrl(t.url),n=dayDiff(t.date,today),late=isLate(t,today),tag=u?'a':'div';
  return '<li><'+tag+' class="sb-week-row"'+(u?' href="'+esc(u)+'" target="_blank" rel="noopener noreferrer"':'')+'>'+
   '<span class="sb-week-d'+(late?' is-late':n===0?' is-today':'')+'">'+esc(dayLabel(t.date,today))+'</span>'+
   '<span class="sb-week-t">'+esc(t.title)+'</span><span class="sb-week-a">'+esc(t.area)+'</span>'+
   '<span class="sb-week-date'+(late?' is-late':'')+'">'+esc(md(t.date,today))+'</span></'+tag+'></li>';}).join('')+'</ul>'+
  (list.length>shown.length?'<p class="sb-week-more">외 '+(list.length-shown.length)+'건은 아래 업무 폴더에서 볼 수 있어요.</p>':'');
 return '<section class="sb-week" aria-label="앞으로 7일 마감">'+head+body+'</section>';
}
function rowsHTML(list,today){
 if(!list.length)return '<p class="sb-empty">해당하는 일이 없어요.</p>';
 return list.map(function(t){var u=safeUrl(t.url),late=isLate(t,today),tag=u?'a':'div';
  return '<'+tag+' class="sb-row"'+(u?' href="'+esc(u)+'" target="_blank" rel="noopener noreferrer"':'')+'><span class="t">'+esc(t.title)+(t.priority?'<small>'+esc(t.priority)+'</small>':'')+'</span><span class="sb-st '+stClass(t.status)+'">'+esc(t.status)+'</span><span class="sb-d'+(late?' is-late':'')+'">'+(t.done?md(t.doneDate||t.date,today):(late?'지남 ':'')+(t.date?md(t.date,today):'미정'))+'</span></'+tag+'>';}).join('');
}
function config(){try{var c=JSON.parse(root.localStorage.getItem('pickle-hq:config:v1')||'{}');var o=c.office||{};return o.baseUrl&&o.key?{base:String(o.baseUrl).replace(/\/+$/,''),key:String(o.key)}:null;}catch(e){return null;}}
var ERR={notion_not_configured:'서버에 노션 연결 토큰이 아직 없어요. 서버 설정이 끝나면 바로 보여요.',notion_no_access:'노션 통합이 TASK 페이지에 연결되지 않았어요. 노션에서 TASK 페이지의 연결 메뉴에 통합을 추가해 주세요.',notion_unavailable:'노션 응답이 없어요. 잠시 뒤 다시 불러와 주세요.'};
function start(){
 var d=root.document,box=d&&d.getElementById('sbRoot');if(!box)return;
 try{d.documentElement.dataset.theme=root.localStorage.getItem('hq-theme')||'light';}catch(e){}
 var sync=d.getElementById('sbSync'),btn=d.getElementById('sbReload'),sheet=d.getElementById('sbSheet'),data=null,area=null,tab='open';
 function msg(h){box.innerHTML='<div class="sb-msg">'+h+'</div>';}
 function paintSheet(){var list=tab==='open'?openTasks(data,area):doneTasks(data,area);d.getElementById('sbSheetTitle').textContent=area+' · '+(tab==='open'?'남은 일 ':'완료 ')+list.length+'건';
  Array.prototype.forEach.call(sheet.querySelectorAll('.sb-tab'),function(b){b.setAttribute('aria-selected',String(b.dataset.tab===tab));});d.getElementById('sbList').innerHTML=rowsHTML(list,data.today);}
 function keyForm(head,c){msg(head+'<form id="sbCfg" style="display:grid;gap:8px;margin-top:12px"><input id="sbBase" type="url" value="'+esc((c&&c.base)||'https://15-165-23-228.sslip.io')+'" aria-label="서버 주소" style="min-height:44px;padding:0 12px;border:1px solid var(--sb-line);border-radius:12px;background:var(--sb-bg);color:var(--sb-text);font:inherit"><input id="sbKey" type="password" placeholder="x-api-key (공용키)" aria-label="x-api-key" autocomplete="off" style="min-height:44px;padding:0 12px;border:1px solid var(--sb-line);border-radius:12px;background:var(--sb-bg);color:var(--sb-text);font:inherit"><button class="sb-btn" type="submit">저장하고 불러오기</button><small id="sbCfgErr" role="alert" style="color:var(--sb-late)"></small></form>');
  d.getElementById('sbCfg').addEventListener('submit',function(e){e.preventDefault();var b=d.getElementById('sbBase').value.trim().replace(/\/+$/,''),k=d.getElementById('sbKey').value.trim(),er=d.getElementById('sbCfgErr');
   if(!/^https:\/\//.test(b)){er.textContent='서버 주소는 https:// 로 시작해야 해요.';return;}if(!k){er.textContent='키를 입력해 주세요.';return;}
   try{var cf=JSON.parse(root.localStorage.getItem('pickle-hq:config:v1')||'{}');cf.mode=cf.mode&&cf.mode!=='local'?cf.mode:'office_api';cf.office=Object.assign({pollMs:5000},cf.office||{},{baseUrl:b,key:k});root.localStorage.setItem('pickle-hq:config:v1',JSON.stringify(cf));}catch(x){er.textContent='이 브라우저에 저장할 수 없어요.';return;}load(true);});}
 function load(force){var c=config();if(!c){keyForm('<b>이 브라우저에 서버 연결 정보가 없어요.</b><br>사무실 설정에 쓰는 서버 주소와 공용키를 넣으면 이 브라우저에 저장돼요.');return;}
  btn.disabled=true;sync.textContent='불러오는 중…';
  root.fetch(c.base+'/api/notion/board'+(force?'?refresh=1':''),{headers:{'x-api-key':c.key}}).then(function(r){return r.json().catch(function(){return {};}).then(function(j){return {ok:r.ok,status:r.status,j:j};});}).then(function(x){
   if(!x.ok){sync.textContent='';var code=x.status;
    if(code===401){keyForm('<b>키가 맞지 않아요 (401).</b><br>저장된 키가 틀렸거나 바뀌었어요. 공용키를 다시 넣어 주세요.',c);return;}
    if(code===403){keyForm('<b>이 키에는 상황판 권한이 없어요 (403).</b><br>AI 역할키는 상황판을 읽을 수 없어요. 사무실 공용키를 넣어 주세요.',c);return;}
    msg('<b>상황판을 불러오지 못했어요'+(code?' ('+code+')':'')+'.</b><br>'+esc(ERR[x.j&&x.j.error]||'서버 응답을 확인해 주세요.'));return;}
   data=x.j;box.innerHTML=boardHTML(data);try{root.dispatchEvent(new root.CustomEvent('hq:board',{detail:data}));}catch(e){}sync.innerHTML=root.HQFresh?root.HQFresh.html('노션 TASK',data.updatedAt,Date.now(),data.stale?'노션 응답 없음 · 이전 값':''):'노션 TASK';
   if(area&&sheet.open)paintSheet();
  }).catch(function(){msg('<b>서버에 연결하지 못했어요.</b><br>네트워크나 서버 상태를 확인해 주세요.');sync.textContent='';}).then(function(){btn.disabled=false;});}
 box.addEventListener('click',function(e){var b=e.target.closest('[data-area]');if(!b||!data)return;area=b.dataset.area;tab='open';paintSheet();sheet.showModal();});
 sheet.addEventListener('click',function(e){if(e.target===sheet||e.target.closest('[data-sb-close]'))sheet.close();var t=e.target.closest('.sb-tab');if(t){tab=t.dataset.tab;paintSheet();}});
 btn.addEventListener('click',function(){load(true);});
 var ke=d.getElementById('sbKeyEdit');if(ke)ke.addEventListener('click',function(){keyForm('<b>연결 키 변경</b><br>새 키를 넣으면 이 브라우저의 사무실 화면도 같은 키를 써요.',config());});
 load(false);
}
if(root.document){if(root.document.readyState==='loading')root.document.addEventListener('DOMContentLoaded',start);else start();}
return Object.freeze({totals:totals,boardHTML:boardHTML,weekHTML:weekHTML,weekTasks:weekTasks,rowsHTML:rowsHTML,areaCard:areaCard,safeUrl:safeUrl,isLate:isLate,md:md,dayLabel:dayLabel,addDays:addDays,openTasks:openTasks,doneTasks:doneTasks});
});
