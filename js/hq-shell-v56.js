/* V5.6 shell: the four top tabs switch the main pane, the personal secretary chat stays fixed on the right.
   Wraps HQWorkspace instead of editing it: the workspace dialog becomes a non-modal page beside the chat,
   and "personalChat" no longer opens a popup but focuses the fixed chat. Applies only while the V5 single office is active. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQShell56=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var TABS={personalChat:'내 비서',work:'내 업무',daily:'일상 보고',reports:'내 자료'};
var SECONDARY={approval:'결재함',meeting:'회의실',memo:'메모'};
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
 function sync(){
  var name=tabFor(base.isOpen(),base.active());dlg.dataset.shellView=name;html.classList.toggle('hq-shell-page',base.isOpen());
  Array.prototype.forEach.call(shell.querySelectorAll('[data-dock-view]'),function(b){var on=b.dataset.dockView===name&&!b.classList.contains('v54-mobile-shortcut');if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  var title=d.getElementById('hqWorkspaceTitle');if(title&&base.isOpen())title.textContent=TABS[name]||SECONDARY[name]||title.textContent.replace(/^(내 업무|전체 업무|시스템 개편) · /,'');
  if(root.dispatchEvent)root.dispatchEvent(new root.Event('resize'));
 }
 dlg.addEventListener('close',sync);
 root.HQWorkspace=wrap(base,{chat:focusChat,sync:sync});
 sync();
}
function watch(){if(!d)return;start();if(started)return;var mo=new root.MutationObserver(function(){start();if(started)mo.disconnect();});mo.observe(d.documentElement,{attributes:true,attributeFilter:['class']});}
if(d){if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',function(){root.setTimeout(watch,0);});else root.setTimeout(watch,0);}
return Object.freeze({tabFor:tabFor,wrap:wrap,TABS:TABS});
});
