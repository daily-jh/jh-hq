/* V5.6 shell: the four top tabs switch the main pane, the personal secretary chat stays fixed on the right.
   Wraps HQWorkspace instead of editing it: the workspace dialog becomes a non-modal page beside the chat,
   and "personalChat" no longer opens a popup but focuses the fixed chat. Applies only while the V5 single office is active. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQShell56=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var TABS={personalChat:'내 비서',work:'내 업무',daily:'일상 보고',reports:'내 자료'};
var SECONDARY={approval:'결재함',meeting:'회의실',memo:'메모'};
var HASH={work:'work',daily:'daily',reports:'files',approval:'approval',meeting:'meeting',memo:'memo'};
function hashFor(name){return HASH[name]?'#'+HASH[name]:'';}
function viewFromHash(h){h=String(h||'').replace(/^#/,'');for(var k in HASH)if(HASH[k]===h)return k;return 'personalChat';}
var ICONS={personalChat:'<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4 3.5V16h0a2 2 0 0 1-2-2z"/>',work:'<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 2.5 2.5L16 9"/>',daily:'<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',reports:'<path d="M3.5 7.5A2 2 0 0 1 5.5 5.5H10l2 2h6.5a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>'};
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
 function focusChat(){if(small())html.classList.add('hq-shell-chat-open');var input=d.getElementById('homeChatInput');if(input&&!small())input.focus({preventScroll:true});}
 var fromHistory=false;
 function sync(){
  var name=tabFor(base.isOpen(),base.active());dlg.dataset.shellView=name;html.classList.toggle('hq-shell-page',base.isOpen());
  Array.prototype.forEach.call(shell.querySelectorAll('[data-dock-view]'),function(b){var on=b.dataset.dockView===name&&!b.classList.contains('v54-mobile-shortcut');if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  var title=d.getElementById('hqWorkspaceTitle');if(title&&base.isOpen())title.textContent=TABS[name]||SECONDARY[name]||title.textContent.replace(/^(내 업무|전체 업무|시스템 개편) · /,'');
  var h=hashFor(name);if(!fromHistory&&root.history&&root.location.hash!==h){try{root.history.pushState({hq56:name},'',h||root.location.pathname+root.location.search);}catch(e){}}
  if(root.dispatchEvent)root.dispatchEvent(new root.Event('resize'));
 }
 dlg.addEventListener('close',sync);
 root.HQWorkspace=wrap(base,{chat:focusChat,sync:sync});
 Array.prototype.forEach.call(shell.querySelectorAll('.v54-dock-links [data-dock-view]'),function(b){var ic=ICONS[b.dataset.dockView];if(ic&&!b.querySelector('.hq-tab-ic')){b.insertAdjacentHTML('afterbegin','<svg class="hq-tab-ic" viewBox="0 0 24 24" aria-hidden="true">'+ic+'</svg>');}});
 function go(name){fromHistory=true;try{root.HQWorkspace.open(name,'personal');}finally{fromHistory=false;}}
 root.addEventListener('popstate',function(){go(viewFromHash(root.location.hash));});
 var initial=viewFromHash(root.location.hash);if(initial!=='personalChat')root.setTimeout(function(){go(initial);},0);
 fromHistory=true;sync();fromHistory=false;
}
function watch(){if(!d)return;start();if(started)return;var mo=new root.MutationObserver(function(){start();if(started)mo.disconnect();});mo.observe(d.documentElement,{attributes:true,attributeFilter:['class']});}
if(d){if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',function(){root.setTimeout(watch,0);});else root.setTimeout(watch,0);}
return Object.freeze({tabFor:tabFor,wrap:wrap,TABS:TABS,hashFor:hashFor,viewFromHash:viewFromHash});
});
