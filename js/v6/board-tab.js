/* 할 일 숫자 하나로: 헤더 "진행 n · 남은 일 n"과 일상 보고 탭 배지를 노션 TASK 상황판(hq:board) 숫자로 맞춘다.
   상황판 데이터가 없으면(키 없음·오류) 원래 표시를 그대로 둔다. 읽기만 한다. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQBoardTab=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
function label(t){return '진행 '+t.doing+' · 남은 일 '+t.open;}
var totals=null,obs=null;
function apply(){var d=root.document;if(!d||!totals)return;
 var st=d.querySelector('.v54-dock-status'),txt=label(totals);
 if(st){if(st.textContent!==txt)st.textContent=txt;if(!obs&&root.MutationObserver){obs=new root.MutationObserver(function(){if(totals&&st.textContent!==label(totals))st.textContent=label(totals);});obs.observe(st,{childList:true,characterData:true,subtree:true});}}
 Array.prototype.forEach.call(d.querySelectorAll('.v54-dock-links [data-dock-view="daily"]'),function(b){var n=b.querySelector('.hq-tab-n');if(!n){n=d.createElement('span');n.className='hq-tab-n';b.append(n);}n.textContent=String(totals.open);n.hidden=!totals.open;b.setAttribute('aria-label','일상 보고, 남은 일 '+totals.open+'건');});
}
if(root.addEventListener)root.addEventListener('hq:board',function(e){var B=root.HQStatusBoard;if(!B||!e.detail)return;totals=B.totals(e.detail.areas);apply();setTimeout(apply,1500);});
return Object.freeze({label:label});
});
