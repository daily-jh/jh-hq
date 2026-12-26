/* 상황판: reads GET /api/notion/board from the office server (same x-api-key as the rest of the site).
   Pure helpers are exported for tests; the page wiring runs only in a browser with #sbRoot.
   V6.57 '앞으로 7일 마감' 띠: 날짜가 있는 남은 일을 업무 폴더와 상관없이 한 줄로 모아 오늘·내일·D-N으로 보여 준다.
   V6.57 날짜 표기: 오늘과 연도가 다르면 2027.02.27처럼 연도를 붙이고, 남은 일·완료 목록은 날짜순으로 정렬한다.
   V6.58 목록 한 곳에서 보기: 위 숫자(남은 일·진행중·회신 대기·기한 지남)와 「외 N건 모두 보기」를 누르면 폴더를 넘나드는 목록이 같은 시트에 열린다.
   V6.58 목록 찾기: 시트 안 검색창이 제목·폴더 이름으로 줄을 걸러 내고(낱말 여러 개는 모두 포함), 폴더를 넘나드는 목록에는 폴더 이름을 함께 보여 준다.
   V6.63 띠의 숫자: 띠는 '오늘~7일 뒤' 마감만 세고, 기한이 지난 일은 숫자에 섞지 않고 「기한 지남 N건 먼저 보기」 버튼으로 따로 안내한다(2026-12-17 실제 값: 23건 중 10건이 지난 일이었다). */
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
 /* V6.63: 아래 끝만 있으면 몇 달 전 마감까지 '앞으로 7일'로 세어 버린다. 오늘 아래로는 세지 않는다. */
 return (data.tasks||[]).filter(function(t){return !t.done&&!!t.date&&t.date>=today&&t.date<=end;}).sort(byDate);}
function allOpen(data){return (data.tasks||[]).filter(function(t){return !t.done;}).sort(byDate);}
function allDone(data){return (data.tasks||[]).filter(function(t){return t.done;}).sort(byDone);}
function lateTasks(data){var today=data&&data.today;if(!today||parseISO(today)===null)return [];return (data.tasks||[]).filter(function(t){return isLate(t,today);}).sort(byDate);}
/* V6.63: 띠에서 뺀 기한 지난 일의 수 — 띠 머리에 「기한 지남 N건 먼저 보기」로 알려 준다. */
function lateCount(data){var list=lateTasks(data);return list?list.length:0;}
function statusTasks(data,status){return (data.tasks||[]).filter(function(t){return !t.done&&t.status===status;}).sort(byDate);}
/* 낱말 여러 개는 모두 들어 있어야 한다(제목·폴더 이름 대상). 빈 검색은 목록을 그대로 돌려준다. */
function filterTasks(list,q){var base=list||[],words=String(q==null?'':q).toLowerCase().split(/\s+/).filter(Boolean);if(!words.length)return base;
 return base.filter(function(t){var hay=(String(t.title==null?'':t.title)+' '+String(t.area==null?'':t.area)).toLowerCase();return words.every(function(w){return hay.indexOf(w)>=0;});});}
/* 시트가 보여 줄 목록: 폴더 하나(area) · 모든 폴더(all) · 앞으로 7일(week) · 기한 지남(late) · 상태 하나(status). */
function sheetList(data,scope,tab){var t=scope&&scope.type;if(!data||!t)return [];
 if(t==='area')return tab==='done'?doneTasks(data,scope.name):openTasks(data,scope.name);
 if(t==='all')return tab==='done'?allDone(data):allOpen(data);
 if(t==='week')return weekTasks(data)||[];
 if(t==='late')return lateTasks(data);
 if(t==='status')return statusTasks(data,scope.status);
 return [];}
function sheetTasks(data,scope,tab,q){return filterTasks(sheetList(data,scope,tab),q);}
function sheetTabbed(scope){return !!(scope&&(scope.type==='area'||scope.type==='all'));}
function sheetTitle(scope,tab,count){var t=scope&&scope.type;
 if(t==='area')return scope.name+' · '+(tab==='done'?'완료 ':'남은 일 ')+count+'건';
 if(t==='all')return '모든 폴더 · '+(tab==='done'?'완료 ':'남은 일 ')+count+'건';
 if(t==='week')return '앞으로 7일 마감 '+count+'건';
 if(t==='late')return '기한 지남 '+count+'건 · 모든 폴더';
 if(t==='status')return scope.status+' '+count+'건 · 모든 폴더';
 return '';}
function parseScope(v){v=String(v==null?'':v);if(v==='all')return{type:'all'};if(v==='late')return{type:'late'};if(v==='week')return{type:'week'};var m=/^status:(.+)$/.exec(v);return m?{type:'status',status:m[1]}:null;}
/* 숫자 카드: 셀 일이 있으면 눌러서 그 목록을 여는 버튼, 없으면 그냥 숫자. */
function kpiHtml(label,value,scope,cls){var inner='<b>'+value+'</b><span>'+esc(label)+'</span>',c='sb-kpi'+(cls||'');
 return value?'<button type="button" class="'+c+' is-btn" data-scope="'+esc(scope)+'" aria-label="'+esc(label)+' '+value+'건 보기">'+inner+'</button>':'<div class="'+c+'">'+inner+'</div>';}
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
 return '<section class="sb-kpis">'+kpiHtml('남은 일',t.open,'all')+kpiHtml('진행중',t.doing,'status:진행중')+kpiHtml('회신 대기',t.waiting,'status:회신 대기')+kpiHtml('기한 지남',t.overdue,'late',t.overdue?' is-late':'')+'</section>'+
  '<div class="sb-legend" aria-hidden="true"><span><i style="background:var(--sb-done)"></i>완료</span><span><i style="background:var(--sb-doing)"></i>진행중</span><span><i style="background:var(--sb-wait)"></i>회신 대기</span><span><i style="background:var(--sb-todo)"></i>미진행</span></div>'+
  weekHTML(data)+'<section class="sb-grid">'+(data.areas||[]).map(function(a){return areaCard(a,data);}).join('')+'</section>';
}
function weekHTML(data){
 var list=weekTasks(data);if(!list)return '';
 var today=data.today,lateN=lateCount(data),shown=list.slice(0,8),body;
 var head='<header><h2>앞으로 7일 마감 <small>'+list.length+'건</small></h2><span class="sb-week-note">오늘 '+esc(md(today,today))+' 기준</span></header>'+
  (lateN?'<button type="button" class="sb-week-more sb-week-late" data-scope="late" aria-label="기한 지남 '+lateN+'건 먼저 보기">기한 지남 '+lateN+'건 먼저 보기 ›</button>':'');
 if(!list.length)body='<p class="sb-empty">앞으로 7일 안에 마감인 일이 없어요.</p>';
 else body='<ul>'+shown.map(function(t){var u=safeUrl(t.url),n=dayDiff(t.date,today),late=isLate(t,today),tag=u?'a':'div';
  return '<li><'+tag+' class="sb-week-row"'+(u?' href="'+esc(u)+'" target="_blank" rel="noopener noreferrer"':'')+'>'+
   '<span class="sb-week-d'+(late?' is-late':n===0?' is-today':'')+'">'+esc(dayLabel(t.date,today))+'</span>'+
   '<span class="sb-week-t">'+esc(t.title)+'</span><span class="sb-week-a">'+esc(t.area)+'</span>'+
   '<span class="sb-week-date'+(late?' is-late':'')+'">'+esc(md(t.date,today))+'</span></'+tag+'></li>';}).join('')+'</ul>'+
  (list.length>shown.length?'<button type="button" class="sb-week-more" data-scope="week" aria-label="앞으로 7일 마감 '+list.length+'건 모두 보기">외 '+(list.length-shown.length)+'건 모두 보기 ›</button>':'');
 return '<section class="sb-week" aria-label="앞으로 7일 마감">'+head+body+'</section>';
}
function rowsHTML(list,today,opts){opts=opts||{};
 if(!list.length)return '<p class="sb-empty">'+esc(opts.empty||'해당하는 일이 없어요.')+'</p>';
 return list.map(function(t){var u=safeUrl(t.url),late=isLate(t,today),tag=u?'a':'div';
  return '<'+tag+' class="sb-row"'+(u?' href="'+esc(u)+'" target="_blank" rel="noopener noreferrer"':'')+'><span class="t">'+esc(t.title)+(t.priority?'<small>'+esc(t.priority)+'</small>':'')+'</span>'+(opts.area?'<span class="sb-a">'+esc(t.area)+'</span>':'')+'<span class="sb-st '+stClass(t.status)+'">'+esc(t.status)+'</span><span class="sb-d'+(late?' is-late':'')+'">'+(t.done?md(t.doneDate||t.date,today):(late?'지남 ':'')+(t.date?md(t.date,today):'미정'))+'</span></'+tag+'>';}).join('');
}
function config(){try{var c=JSON.parse(root.localStorage.getItem('pickle-hq:config:v1')||'{}');var o=c.office||{};return o.baseUrl&&o.key?{base:String(o.baseUrl).replace(/\/+$/,''),key:String(o.key)}:null;}catch(e){return null;}}
var ERR={notion_not_configured:'서버에 노션 연결 토큰이 아직 없어요. 서버 설정이 끝나면 바로 보여요.',notion_no_access:'노션 통합이 TASK 페이지에 연결되지 않았어요. 노션에서 TASK 페이지의 연결 메뉴에 통합을 추가해 주세요.',notion_unavailable:'노션 응답이 없어요. 잠시 뒤 다시 불러와 주세요.'};
function start(){
 var d=root.document,box=d&&d.getElementById('sbRoot');if(!box)return;
 try{d.documentElement.dataset.theme=root.localStorage.getItem('hq-theme')||'light';}catch(e){}
 var sync=d.getElementById('sbSync'),btn=d.getElementById('sbReload'),sheet=d.getElementById('sbSheet'),data=null,scope=null,tab='open',find=d.getElementById('sbFind'),cnt=d.getElementById('sbFindCount');
 function msg(h){box.innerHTML='<div class="sb-msg">'+h+'</div>';}
 function paintSheet(){if(!sheet||!data)return;var q=find?find.value:'',list=sheetList(data,scope,tab),shown=filterTasks(list,q),showArea=!!(scope&&scope.type!=='area');
  d.getElementById('sbSheetTitle').textContent=sheetTitle(scope,tab,shown.length);
  if(cnt)cnt.textContent=q?'전체 '+list.length+'건 중 '+shown.length+'건 찾음':list.length+'건';
  var tabs=sheet.querySelector('.sb-tabs');if(tabs)tabs.hidden=!sheetTabbed(scope);
  Array.prototype.forEach.call(sheet.querySelectorAll('.sb-tab'),function(b){b.setAttribute('aria-selected',String(b.dataset.tab===tab));});
  d.getElementById('sbList').innerHTML=rowsHTML(shown,data.today,{area:showArea,empty:q?'찾는 일이 없어요. 다른 낱말로 찾아보세요.':''});}
 function openSheet(s){scope=s;tab='open';if(find)find.value='';paintSheet();if(sheet&&!sheet.open)sheet.showModal();}
 function keyForm(head,c){msg(head+'<form id="sbCfg" style="display:grid;gap:8px;margin-top:12px"><input id="sbBase" type="url" value="'+esc((c&&c.base)||'https://15-165-23-228.sslip.io')+'" aria-label="서버 주소" style="min-height:44px;padding:0 12px;border:1px solid var(--sb-line);border-radius:12px;background:var(--sb-bg);color:var(--sb-text);font:inherit"><input id="sbKey" type="password" placeholder="x-api-key (공용키)" aria-label="x-api-key" autocomplete="off" style="min-height:44px;padding:0 12px;border:1px solid var(--sb-line);border-radius:12px;background:var(--sb-bg);color:var(--sb-text);font:inherit"><button class="sb-btn" type="submit">저장하고 불러오기</button><small id="sbCfgErr" role="alert" style="color:var(--sb-late)"></small></form>');
  d.getElementById('sbCfg').addEventListener('submit',function(e){e.preventDefault();var b=d.getElementById('sbBase').value.trim().replace(/\/+$/,''),k=d.getElementById('sbKey').value.trim(),er=d.getElementById('sbCfgErr');
   if(!/^https:\/\//.test(b)){er.textContent='서버 주소는 https:// 로 시작해야 해요.';return;}if(!k){er.textContent='키를 입력해 주세요.';return;}
   try{var cf=JSON.parse(root.localStorage.getItem('pickle-hq:config:v1')||'{}');cf.mode=cf.mode&&cf.mode!=='local'?cf.mode:'office_api';cf.office=Object.assign({pollMs:5000},cf.office||{},{baseUrl:b,key:k});root.localStorage.setItem('pickle-hq:config:v1',JSON.stringify(cf));}catch(x){er.textContent='이 브라우저에 저장할 수 없어요.';return;}load(true);});}
 function load(force){var c=config();if(!c){if(root.HQConnectCard){msg('서버에 연결되면 노션 할 일이 여기에 보여요. <button type="button" class="sb-btn" data-conn-open>연결하기</button>');return;}keyForm('<b>이 브라우저에 서버 연결 정보가 없어요.</b><br>사무실 설정에 쓰는 서버 주소와 공용키를 넣으면 이 브라우저에 저장돼요.');return;}
  btn.disabled=true;sync.textContent='불러오는 중…';
  root.fetch(c.base+'/api/notion/board'+(force?'?refresh=1':''),{headers:{'x-api-key':c.key}}).then(function(r){return r.json().catch(function(){return {};}).then(function(j){return {ok:r.ok,status:r.status,j:j};});}).then(function(x){
   if(!x.ok){sync.textContent='';var code=x.status;
    if(code===401){keyForm('<b>키가 맞지 않아요 (401).</b><br>저장된 키가 틀렸거나 바뀌었어요. 공용키를 다시 넣어 주세요.',c);return;}
    if(code===403){keyForm('<b>이 키에는 상황판 권한이 없어요 (403).</b><br>AI 역할키는 상황판을 읽을 수 없어요. 사무실 공용키를 넣어 주세요.',c);return;}
    msg('<b>상황판을 불러오지 못했어요'+(code?' ('+code+')':'')+'.</b><br>'+esc(ERR[x.j&&x.j.error]||'서버 응답을 확인해 주세요.'));return;}
   data=x.j;box.innerHTML=boardHTML(data);try{root.dispatchEvent(new root.CustomEvent('hq:board',{detail:data}));}catch(e){}sync.innerHTML=root.HQFresh?root.HQFresh.html('노션 TASK',data.updatedAt,Date.now(),data.stale?'노션 응답 없음 · 이전 값':''):'노션 TASK';
   if(scope&&sheet.open)paintSheet();
  }).catch(function(){msg('<b>서버에 연결하지 못했어요.</b><br>네트워크나 서버 상태를 확인해 주세요.');sync.textContent='';}).then(function(){btn.disabled=false;});}
 box.addEventListener('click',function(e){if(!data)return;var k=e.target.closest('[data-scope]');if(k){var s=parseScope(k.dataset.scope);if(s){openSheet(s);return;}}
  var b=e.target.closest('[data-area]');if(!b)return;openSheet({type:'area',name:b.dataset.area});});
 sheet.addEventListener('click',function(e){if(e.target===sheet||e.target.closest('[data-sb-close]'))sheet.close();var t=e.target.closest('.sb-tab');if(t&&data){tab=t.dataset.tab;paintSheet();}});
 if(find)find.addEventListener('input',function(){if(sheet&&sheet.open)paintSheet();});
 btn.addEventListener('click',function(){load(true);});
 var ke=d.getElementById('sbKeyEdit');if(ke)ke.addEventListener('click',function(){keyForm('<b>연결 키 변경</b><br>새 키를 넣으면 이 브라우저의 사무실 화면도 같은 키를 써요.',config());});
 load(false);
}
if(root.document){if(root.document.readyState==='loading')root.document.addEventListener('DOMContentLoaded',start);else start();}
return Object.freeze({totals:totals,boardHTML:boardHTML,weekHTML:weekHTML,weekTasks:weekTasks,rowsHTML:rowsHTML,areaCard:areaCard,safeUrl:safeUrl,isLate:isLate,md:md,dayLabel:dayLabel,addDays:addDays,openTasks:openTasks,doneTasks:doneTasks,allOpen:allOpen,allDone:allDone,lateTasks:lateTasks,statusTasks:statusTasks,filterTasks:filterTasks,sheetList:sheetList,sheetTasks:sheetTasks,sheetTabbed:sheetTabbed,sheetTitle:sheetTitle,parseScope:parseScope,kpiHtml:kpiHtml,lateCount:lateCount});
});
