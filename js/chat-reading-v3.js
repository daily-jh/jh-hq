/* Reading controls. Never alter server messages or assignment state. */
(function(){
'use strict';
function init(){
 var panel=document.getElementById('panel'),large=document.getElementById('chatLarge'),size=document.getElementById('chatFontSize');
 if(!panel||!large||!size)return;
 var options=['normal','large','xlarge'],saved='normal';
 try{saved=localStorage.getItem('jhq-chat-font-v3')||'normal'}catch(e){}
 function setSize(v){if(!options.includes(v))v='normal';size.value=v;panel.dataset.chatFont=v;try{localStorage.setItem('jhq-chat-font-v3',v)}catch(e){}}
 function setLarge(on){panel.classList.toggle('v3-chat-expanded',on);document.documentElement.classList.toggle('v3-chat-expanded-page',on);large.setAttribute('aria-pressed',String(on));large.textContent=on?'원래 크기로':'채팅 크게 보기';if(on)panel.scrollIntoView({block:'nearest'});}
 setSize(saved);size.addEventListener('change',function(){setSize(size.value)});
 large.addEventListener('click',function(){setLarge(large.getAttribute('aria-pressed')!=='true')});
 document.addEventListener('keydown',function(e){if(e.key==='Escape'&&large.getAttribute('aria-pressed')==='true'){setLarge(false);large.focus()}});
 var board=document.getElementById('tabBoard');
 if(board)board.addEventListener('click',function(){setLarge(false)});
 window.addEventListener('pagehide',function(){setLarge(false)});
}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
