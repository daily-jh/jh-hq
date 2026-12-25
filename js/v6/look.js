/* V7 화면 정리: 메뉴의 글자 단추에 그림을 붙이고, 그림만 남는 단추에 이름을 달아 준다. 동작은 바꾸지 않는다. */
(function(root){
'use strict';
var d=root.document;if(!d)return;
var MENU='<svg class="look-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="2"/></svg>';
function run(){
 var more=d.querySelector('.v54-dock-more > summary'),send=d.getElementById('homeChatSend'),close=d.querySelector('#hqWorkspaceDialog .hq-ws-head > .btn'),tools=d.querySelector('#hqCommandTools .u475-tg');
 if(more&&!more.querySelector('.look-ic')){more.insertAdjacentHTML('afterbegin',MENU);more.setAttribute('aria-label','전체 메뉴');more.title='전체 메뉴';}
 if(send){send.setAttribute('aria-label','보내기');send.title='보내기';}
 if(close){close.setAttribute('aria-label','화면 닫기');close.title='화면 닫기';}
 if(tools&&!tools.title)tools.title='업무지시 초안';
 var harvest=d.getElementById('harvestJump');if(harvest&&!harvest.getAttribute('aria-label'))harvest.setAttribute('aria-label','일일수확');
}
/* 셸은 html 에 hq-shell56 이 붙은 뒤 메뉴를 완성한다. */
if(d.documentElement.classList.contains('hq-shell56')){run();return;}
var mo=new root.MutationObserver(function(){if(!d.documentElement.classList.contains('hq-shell56'))return;mo.disconnect();root.setTimeout(run,0);});
mo.observe(d.documentElement,{attributes:true,attributeFilter:['class']});
})(typeof globalThis!=='undefined'?globalThis:this);
