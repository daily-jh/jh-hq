/* V6.2 디자인 다듬기: 팝업·시트 동작 통일.
   - 폰 채팅 시트: 뒤 배경(눌러서 닫기), ESC로 닫기, 열면 시트로 포커스, 닫으면 채팅 버튼으로 포커스 복귀
   - 왼쪽 위 JH-HQ 이름을 누르면 홈(내 비서)으로
   지도 그림·배치는 건드리지 않는다. */
(function(root){'use strict';var d=root.document;if(!d)return;
function start(){var html=d.documentElement;if(!html.classList.contains('hq-shell56')||html.dataset.hq62)return false;html.dataset.hq62='1';
 var small=function(){return root.matchMedia&&root.matchMedia('(max-width:760px)').matches;};
 var scrim=d.createElement('div');scrim.id='hqShellScrim';scrim.setAttribute('aria-hidden','true');d.body.append(scrim);
 var close=function(){html.classList.remove('hq-shell-chat-open');};
 scrim.addEventListener('click',close);
 d.addEventListener('keydown',function(e){if(e.key==='Escape'&&html.classList.contains('hq-shell-chat-open')&&small()&&!d.querySelector('dialog[open]:not(#hqWorkspaceDialog)')){e.preventDefault();close();}});
 var wasOpen=false,back=null;
 new root.MutationObserver(function(){var open=html.classList.contains('hq-shell-chat-open');if(open===wasOpen)return;wasOpen=open;var chat=d.getElementById('hqShellChat');
  if(chat)chat.setAttribute('aria-modal',open&&small()?'true':'false');
  if(open){back=d.activeElement&&d.activeElement!==d.body?d.activeElement:d.querySelector('#v5Chat button,#v5Chat');root.setTimeout(function(){var t=chat&&chat.querySelector('.hq-shell-chat-close');if(t&&small()&&html.classList.contains('hq-shell-chat-open'))t.focus({preventScroll:true});},60);}
  else{var b=back&&back.isConnected?back:d.querySelector('#v5Chat button,#v5Chat');back=null;if(b&&b.focus&&small()&&chat&&chat.contains(d.activeElement))b.focus({preventScroll:true});}
 }).observe(html,{attributes:true,attributeFilter:['class']});
 var brand=d.querySelector('.v54-dock-brand');
 if(brand){brand.setAttribute('role','link');brand.tabIndex=0;brand.setAttribute('aria-label','JH-HQ 홈(내 비서)으로');brand.style.cursor='pointer';
  var home=function(){var b=d.querySelector('.v54-dock-links [data-dock-view="personalChat"]:not(.v54-mobile-shortcut)');if(b)b.click();root.setTimeout(close,0);};
  brand.addEventListener('click',home);brand.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();home();}});}
 return true;}
function watch(){if(start())return;var mo=new root.MutationObserver(function(){if(start())mo.disconnect();});mo.observe(d.documentElement,{attributes:true,attributeFilter:['class']});}
if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',function(){root.setTimeout(watch,0);});else root.setTimeout(watch,0);
})(typeof globalThis!=='undefined'?globalThis:this);
