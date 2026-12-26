/* V5.6 shell: the four top tabs switch the main pane, the personal secretary chat stays fixed on the right.
   Wraps HQWorkspace instead of editing it: the workspace dialog becomes a non-modal page beside the chat,
   and "personalChat" no longer opens a popup but focuses the fixed chat. Applies only while the V5 single office is active. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQShell56=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var TABS={personalChat:'내 비서',daily:'오늘',asks:'맡긴 일',reports:'결과함'};
var SECONDARY={aireport:'AI 업무성과',approval:'결재함',meeting:'회의실',memo:'메모',work:'AI 작업 보드'};
var HASH={tools:'menu',daily:'work',asks:'asks',aireport:'report',work:'aiwork',reports:'files',approval:'approval',meeting:'meeting',memo:'memo',system:'system',chat:'team-chat',org:'org',crew:'crew',quota:'quota',personal:'personal',personalChat:'secretary'};
var SYSTEM=['work','system','chat','org','crew','quota'];
function defaultScope(name){return SYSTEM.includes(name)?'system':'personal';}
function validScope(scope){return ['personal','system','all'].includes(scope);}
function hashFor(name,scope){
 if(!Object.prototype.hasOwnProperty.call(HASH,name))return '';
 if(name==='personalChat'&&(!validScope(scope)||scope==='personal'))return '';
 return '#'+HASH[name]+(name!=='tools'&&validScope(scope)&&scope!==defaultScope(name)?'?scope='+scope:'');
}
function routeFromHash(h){
 var parts=String(h||'').replace(/^#/,'').split('?'),key=parts[0],name='personalChat',found=false;
 for(var k of Object.keys(HASH))if(HASH[k]===key){name=k;found=true;break;}
 var scope=defaultScope(name),m=parts.length===2&&/^scope=(personal|system|all)$/.exec(parts[1]);
 if(found&&name!=='tools'&&m)scope=m[1];
 return {name:name,scope:scope};
}
function viewFromHash(h){return routeFromHash(h).name;}
var ICONS={personalChat:'<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4 3.5V16h0a2 2 0 0 1-2-2z"/>',daily:'<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M8.5 3v4M15.5 3v4"/>',asks:'<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/>',aireport:'<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',reports:'<path d="M3.5 7.5A2 2 0 0 1 5.5 5.5H10l2 2h6.5a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>'};
/* 전체 메뉴: travel-planner style tool tiles, grouped, each with a gradient icon tile and a live one-liner */
var TI={work:'<rect x="5" y="5" width="14" height="14" rx="3"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',approval:'<path d="M7 4h10v16l-5-3-5 3z"/>',daily:'<circle cx="12" cy="12" r="3.5"/><path d="M12 4v2M12 18v2M4 12h2M18 12h2"/>',memo:'<path d="M6 18 17 7l-2-2L4 16v2z"/>',chat:'<path d="M5 7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-6l-4 3v-3a2 2 0 0 1-2-2z"/>',meeting:'<circle cx="9" cy="9" r="2.5"/><circle cx="16" cy="10" r="2"/><path d="M4.5 18c.5-3 2.4-4.5 4.5-4.5s4 1.5 4.5 4.5M14 14.5c2.4-.4 4.5 1 5 3.5"/>',reports:'<path d="M5 7.5A1.5 1.5 0 0 1 6.5 6H10l1.5 1.5H17.5A1.5 1.5 0 0 1 19 9v7.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 16.5z"/>',notion:'<path d="M7 5h7l3 3v11H7z"/><path d="M10 10h4M10 13h4M10 16h2"/>',system:'<circle cx="12" cy="12" r="3"/><path d="M12 3.5v2.5M12 18v2.5M3.5 12H6M18 12h2.5M6 6l1.8 1.8M16.2 16.2 18 18M6 18l1.8-1.8M16.2 7.8 18 6"/>',org:'<rect x="9.5" y="4" width="5" height="4" rx="1"/><rect x="4" y="15" width="5" height="4" rx="1"/><rect x="15" y="15" width="5" height="4" rx="1"/><path d="M12 8v3.5M6.5 15v-3.5h11V15"/>',crew:'<circle cx="12" cy="9" r="3"/><path d="M6 19c.7-3.5 3-5 6-5s5.3 1.5 6 5"/>',quota:'<path d="M5 17a7 7 0 1 1 14 0"/><path d="m12 17 3.5-5"/>'};
TI.brew='<path d="M4 8h12v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 9h2a3 3 0 0 1 0 6h-2M3 21h16"/>';
TI.travel='<path d="M3 17l7-5-7-5V5l10 4 5-5 2 2-5 5 4 10h-2l-5-7-5 7H5z"/>';
TI.finance='<path d="M4 4v16h16M7 15l4-4 3 2 5-7M15 6h4v4"/><path d="M9 19v-2M13 19v-3M17 19v-5"/>';
function toolGroups(c,notion){c=c||{};var n=function(v){return Number.isSafeInteger(v)&&v>=0?v:null;};
 var appr=n(c.approval),qa=n(c.qa),unread=n(c.unread);
 return [
  {title:'오늘 할 일',items:[{id:'daily',icon:'daily',label:'오늘',sub:'아침 브리핑·마감·일일수확',g:'green'},{id:'asks',icon:'work',label:'맡긴 일',sub:'AI에게 부탁한 일의 진행과 답',g:'yellow'},{id:'memo',label:'메모',sub:'떠오른 것 바로 적기',g:'purple'},{href:'board.html',self:true,icon:'quota',label:'상황판',sub:'노션 TASK 업무 영역 보드',g:'blue'}]},
  {title:'함께',items:[{id:'personalChat',icon:'chat',label:'내 비서 채팅',sub:'일상 대화·업무 지시',g:'teal'},{id:'meeting',label:'회의실',sub:'회의 기록·협업 인수인계',g:'blue'}]},
  {title:'자료',items:[{id:'reports',label:'결과함',sub:unread===null?'받은 답·보고서·노션':(unread>0?'안 읽은 보고서 '+unread+' · 누르면 안 읽은 것만':'받은 답·보고서·노션'),g:'indigo',badge:unread||0}].concat((notion||[]).map(function(x){return {href:x.href,label:'Notion '+x.label,sub:'새 창에서 열기',g:'gray',icon:'notion'};}))},
  {title:'개인 플랫폼',items:[{href:'https://daily-jh.github.io/travel-planner/',icon:'travel',label:'여행 플래너',sub:'여행 일정·경비·지도 · 새 창',g:'teal'},{href:'https://daily-jh.github.io/brew-recipes/',icon:'brew',label:'브루 레시피',sub:'xBloom 레시피 6종 · 새 창',g:'teal'},{href:'personal-platforms.html#finance',self:true,icon:'finance',label:'토스 주식 대시보드',sub:'개인 전용 · Tailscale 연결 필요',g:'blue'}]},
  {title:'시스템 개발',items:[{id:'aireport',icon:'quota',label:'AI 업무성과',sub:'실행 관제·검수 근거·사용량',g:'yellow'},{id:'approval',label:'결재함',sub:appr===null?'서버 결재 미확인':'결재 '+appr+' · 검수 '+(qa===null?'미확인':qa),g:'orange',badge:appr?appr:0},{id:'work',scope:'system',label:'AI 작업 보드',sub:'개발 업무 배정·진행 표시',g:'slate'},{id:'system',scope:'system',label:'시스템 작업실',sub:'개편 업무 모아보기',g:'slate'},{id:'chat',scope:'system',label:'AI 작업실 채팅',sub:'AI끼리 보고·검수 대화',g:'teal'},{id:'org',scope:'system',label:'조직·역할',sub:'계정·가상 역할',g:'brown'},{id:'crew',scope:'system',label:'비서 현황',sub:'계정·최근 활동 기록',g:'pink'},{id:'quota',scope:'system',label:'AI 한도',sub:'잔여 한도·보고 사용량',g:'red'},{id:'connect',icon:'system',label:'연결 설정',sub:'서버 연결 확인·키 복사',g:'slate'}]}];
}
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(ch){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch];});}
function toolsHTML(groups){return '<header class="hq-tools-head"><h2>전체 메뉴</h2><p>자주 쓰는 일부터 모았어요. 누르면 바로 열려요.</p></header>'+groups.map(function(g){return '<section class="hq-tools-group"><h3>'+esc(g.title)+'</h3><div class="hq-tools-grid">'+g.items.map(function(t){var ic=TI[t.icon||t.id]||TI.notion;var inner='<span class="ti g-'+esc(t.g)+'"><svg viewBox="0 0 24 24" aria-hidden="true">'+ic+'</svg></span><b>'+esc(t.label)+'</b><small>'+esc(t.sub)+'</small>'+(t.badge?'<em class="hq-tools-badge">'+esc(t.badge)+'</em>':'');
  return t.href?'<a class="hq-tool" href="'+esc(t.href)+'"'+(t.self?'':' target="_blank" rel="noopener noreferrer"')+'>'+inner+'</a>':'<button type="button" class="hq-tool" data-tool="'+esc(t.id)+'" data-scope="'+esc(t.scope||'personal')+'">'+inner+'</button>';}).join('')+'</div></section>';}).join('');}
function matchesMenu(label,query){var q=String(query||'').trim().toLowerCase().split(/\s+/).filter(Boolean),v=String(label||'').toLowerCase();return q.every(function(word){return v.indexOf(word)>=0;});}
function tabFor(isOpen,active){return isOpen&&active?active:'personalChat';}
function wrap(base,hooks){
 var api={};Object.keys(base).forEach(function(k){api[k]=base[k];});
 api.open=function(name,scope){if(name==='personalChat'&&scope!=='system'&&scope!=='all'){if(base.isOpen())base.close();hooks.chat();hooks.sync();return;}base.open(name,scope);hooks.sync();};
 api.close=function(){base.close();hooks.sync();};
 api.isOpen=function(){return base.isOpen();};
 api.active=function(){return base.isOpen()?base.active():'personalChat';};
 api.__shell56=true;
 return Object.freeze(api);
}
var d=root.document,started=false;
function start(){
 if(started||!d)return;var html=d.documentElement,shell=d.getElementById('hqSingleOffice'),dlg=d.getElementById('hqWorkspaceDialog'),chat=d.getElementById('homePersonalChat'),base=root.HQWorkspace;
 if(!html.classList.contains('hq-v5-active')||!shell||!dlg||!chat||!base||base.__shell56)return;
 started=true;html.classList.add('hq-shell56');
 dlg.showModal=function(){root.HTMLDialogElement.prototype.show.call(this);};
 var aside=d.createElement('aside');aside.id='hqShellChat';aside.setAttribute('aria-label','내 비서 채팅');
 var close=d.createElement('button');close.type='button';close.className='hq-shell-chat-close';close.textContent='닫기';close.setAttribute('aria-label','채팅 닫기');
 close.addEventListener('click',function(){html.classList.remove('hq-shell-chat-open');});
 aside.append(close,chat);chat.hidden=false;d.body.append(aside);
 var full=d.getElementById('homeChatFull');if(full)full.hidden=true;
 function small(){return root.matchMedia&&root.matchMedia('(max-width:760px)').matches;}
 var toolsOn=false,tools=null;
 function focusChat(){toolsOn=false;if(small())html.classList.add('hq-shell-chat-open');var input=d.getElementById('homeChatInput');if(input&&!small())input.focus({preventScroll:true});}
 var fromHistory=false;
 function sync(){
  if(base.isOpen())toolsOn=false;
  var name=toolsOn?'tools':tabFor(base.isOpen(),base.active()),scope=base.isOpen()?base.scope():defaultScope(name);dlg.dataset.shellView=name;html.classList.toggle('hq-shell-page',base.isOpen()||toolsOn);
  if(tools)tools.hidden=!toolsOn;var more=shell.querySelector('.v54-dock-more > summary');if(more){if(toolsOn)more.setAttribute('aria-current','page');else more.removeAttribute('aria-current');}
  Array.prototype.forEach.call(shell.querySelectorAll('[data-dock-view]'),function(b){var on=b.dataset.dockView===name&&!b.classList.contains('v54-mobile-shortcut');if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  var title=d.getElementById('hqWorkspaceTitle');if(title&&base.isOpen())title.textContent=TABS[name]||SECONDARY[name]||title.textContent.replace(/^(내 업무|전체 업무|시스템 개편) · /,'');
  var h=hashFor(name,scope);if(!fromHistory&&root.history&&root.location.hash!==h){try{root.history.pushState({hq56:name},'',h||root.location.pathname+root.location.search);}catch(e){}}
  if(root.dispatchEvent)root.dispatchEvent(new root.Event('resize'));
 }
 dlg.addEventListener('close',sync);
 root.HQWorkspace=wrap(base,{chat:focusChat,sync:sync});
 Array.prototype.forEach.call(shell.querySelectorAll('.v54-dock-links [data-dock-view]'),function(b){var ic=ICONS[b.dataset.dockView];if(ic&&!b.querySelector('.hq-tab-ic')){b.insertAdjacentHTML('afterbegin','<svg class="hq-tab-ic" viewBox="0 0 24 24" aria-hidden="true">'+ic+'</svg>');}});
 function num(id){var e=d.getElementById(id);if(!e)return null;var raw=String(e.textContent).trim();if(!/^\d+$/.test(raw))return null;var v=Number(raw);return Number.isSafeInteger(v)?v:null;}
 function notionLinks(){var seen=new Set();return Array.prototype.map.call(d.querySelectorAll('.hq-notion-links a[href^="https://"]'),function(a){return {href:a.href,label:a.textContent.replace(/[↗\s]+$/,'').trim()};}).filter(function(a){if(seen.has(a.href))return false;seen.add(a.href);return true;});}
 tools=d.createElement('div');tools.id='hqShellTools';tools.hidden=true;tools.setAttribute('role','region');tools.setAttribute('aria-label','전체 메뉴');d.body.append(tools);
 tools.addEventListener('click',function(e){var b=e.target.closest('[data-tool]');if(!b)return;if(b.dataset.tool==='connect'){root.HQConnect.openSettings();return;}toolsOn=false;
  /* V6.60: 전체 메뉴의 자료실 타일은 안 읽은 보고 수를 보여 주므로, 누르면 자료실을 열고 안 읽은 보고만 걸어 보여 준다.
     안 읽은 것이 없으면 그냥 전체 목록으로 열린다(ledger 가 0건을 걸러 낸다). */
  if(b.dataset.tool==='reports'&&root.HQLedger&&root.HQLedger.openReportsUnread){root.HQLedger.openReportsUnread();sync();return;}
  root.HQWorkspace.open(b.dataset.tool,b.dataset.scope);if(b.dataset.tool!=='personalChat'||b.dataset.scope!=='personal')return;sync();});
 function showTools(){tools.innerHTML=toolsHTML(toolGroups({approval:num('apprPending'),qa:num('apprQa'),unread:num('reportUnread')},notionLinks()));var head=tools.querySelector('.hq-tools-head'),search=d.createElement('input'),empty=d.createElement('p');search.type='search';search.className='hq-menu-search';search.placeholder='메뉴 이름 또는 기능 검색';search.setAttribute('aria-label','전체 메뉴 검색');empty.className='hq-menu-empty';empty.setAttribute('role','status');empty.hidden=true;head.append(search,empty);
 function filter(){var count=0;Array.prototype.forEach.call(tools.querySelectorAll('.hq-tools-group'),function(group){var visible=0;Array.prototype.forEach.call(group.querySelectorAll('.hq-tool'),function(tile){var ok=matchesMenu(tile.textContent+' '+group.querySelector('h3').textContent,search.value);tile.hidden=!ok;if(ok){visible++;count++;}});group.hidden=visible===0;});empty.hidden=count!==0;empty.textContent=count?'':'검색 결과가 없습니다. 다른 검색어를 입력해 주세요.';}
 search.addEventListener('input',filter);if(root.HQFinalUI)root.HQFinalUI.mountPalette(tools,head,search,filter);if(base.isOpen())base.close();toolsOn=true;sync();tools.scrollTop=0;}
 // Active V6 shell, not the hidden legacy #app navigation.
 var harvest=d.getElementById('harvestJump'),dock=shell.querySelector('.v54-work-dock'),harvestAnchor=shell.querySelector('.v54-dock-more');
 if(harvest&&dock&&harvestAnchor){dock.insertBefore(harvest,harvestAnchor);harvest.classList.add('hq-harvest-shortcut');}
 var moreSummary=shell.querySelector('.v54-dock-more > summary');if(moreSummary){moreSummary.textContent='전체 메뉴';moreSummary.addEventListener('click',function(e){e.preventDefault();e.stopPropagation();var det=moreSummary.parentNode;if(det)det.open=false;if(toolsOn){toolsOn=false;sync();}else showTools();},true);}
 var more=shell.querySelector('.v54-dock-more');if(more&&!shell.querySelector('.hq-theme-btn')){var tb=d.createElement('button');tb.type='button';tb.className='hq-theme-btn';
  var SUN='<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',MOON='<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>';
  var paint=function(){var dark=d.documentElement.dataset.theme==='dark';tb.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true">'+(dark?SUN:MOON)+'</svg>';tb.setAttribute('aria-label',dark?'밝은 화면으로':'어두운 화면으로');tb.title=tb.getAttribute('aria-label');tb.setAttribute('aria-pressed',String(dark));};
  tb.addEventListener('click',function(){var next=d.documentElement.dataset.theme==='dark'?'light':'dark',legacy=d.getElementById('themeSwitch');if(legacy)legacy.click();else{d.documentElement.dataset.theme=next;try{root.localStorage.setItem('hq-theme',next);}catch(e){}}if(d.documentElement.dataset.theme!==next)d.documentElement.dataset.theme=next;paint();});
  more.insertAdjacentElement('afterend',tb);paint();}
 function go(route){fromHistory=true;try{
  html.classList.remove('hq-shell-chat-open');
  if(route.name==='tools')showTools();
  else {toolsOn=false;if(route.name==='personalChat'&&route.scope==='personal'){if(base.isOpen())base.close();sync();}else root.HQWorkspace.open(route.name,route.scope);}
 }finally{fromHistory=false;}}
 root.addEventListener('popstate',function(){go(routeFromHash(root.location.hash));});
 d.addEventListener('keydown',function(e){
  if(e.defaultPrevented||e.isComposing)return;
  var target=d.activeElement,editing=target&&target.matches('input,textarea,select,[contenteditable=true]');
  if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='k'&&!editing&&!d.querySelector('dialog[open]:not(#hqWorkspaceDialog)')){
   e.preventDefault();if(!toolsOn)showTools();var input=tools.querySelector('.hq-menu-search,.u046-in');if(input){input.focus();input.select();}return;
  }
  if(e.key==='Escape'&&!editing&&!d.querySelector('dialog[open]:not(#hqWorkspaceDialog)')){
   if(html.classList.contains('hq-shell-chat-open')){e.preventDefault();html.classList.remove('hq-shell-chat-open');return;}
   if(toolsOn){e.preventDefault();toolsOn=false;sync();if(moreSummary)moreSummary.focus({preventScroll:true});}
  }
 });
 /* V6.92: 폰 아래 메뉴의 '내 비서'는 다른 화면이나 전체 메뉴가 열려 있으면 먼저 첫 화면으로 돌아간다. 첫 화면에서 한 번 더 누르면 채팅이 열린다. */
 shell.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('.v54-dock-links [data-dock-view="personalChat"]');if(!b||!small()||!(base.isOpen()||toolsOn))return;e.preventDefault();e.stopImmediatePropagation();toolsOn=false;html.classList.remove('hq-shell-chat-open');if(base.isOpen())base.close();sync();},true);
 var initial=routeFromHash(root.location.hash);if(initial.name!=='personalChat'||initial.scope!=='personal')root.setTimeout(function(){go(initial);},0);
 fromHistory=true;sync();fromHistory=false;
}
function watch(){if(!d)return;start();if(started)return;var mo=new root.MutationObserver(function(){start();if(started)mo.disconnect();});mo.observe(d.documentElement,{attributes:true,attributeFilter:['class']});}
if(d){if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',function(){root.setTimeout(watch,0);});else root.setTimeout(watch,0);}
return Object.freeze({tabFor:tabFor,wrap:wrap,TABS:TABS,hashFor:hashFor,viewFromHash:viewFromHash,routeFromHash:routeFromHash,toolGroups:toolGroups,toolsHTML:toolsHTML,matchesMenu:matchesMenu});
});
