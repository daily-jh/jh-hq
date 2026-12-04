/* V6.7: draft-only composer enhancements. Existing send and routing stay authoritative. */
(function(){
'use strict';
var d=document, input=d.getElementById('homeChatInput'), tools=d.getElementById('hqCommandTools'), selected=d.getElementById('homeChatSelected'), note=d.getElementById('homeChatRouteNote'), send=d.getElementById('homeChatSend');
if(!input||!tools||!selected||!note||!send)return;
var count=d.getElementById('hqCommandCount'), route=d.getElementById('hqCommandRoute'), preview=d.getElementById('hqCommandText');
var presets={research:'[자료 조사]\n주제: \n확인 범위: \n출처 및 근거: \n결과물: ',review:'[검수 요청]\n검수 대상: \n확인 기준: \n오류 및 개선사항: \n결과물: ',report:'[보고서 작성]\n목적: \n대상 및 범위: \n주요 내용: \n제출 형식: '};
function sync(){
 var value=input.value, blocked=input.disabled||input.readOnly||send.disabled||(window.HQReadonlyGuard&&window.HQReadonlyGuard.isReadOnly());
 count.textContent=value.length+' / '+input.maxLength;
 route.textContent='담당 비서: '+selected.textContent+' · '+note.textContent;
 preview.textContent=value||'작성된 업무지시가 없습니다.';
 tools.querySelectorAll('[data-command-preset]').forEach(function(b){b.disabled=!!blocked||!!value.trim();});
}
tools.addEventListener('click',function(e){
 var b=e.target.closest('[data-command-preset]');if(!b||b.disabled||input.value.trim()||input.disabled||input.readOnly||(window.HQReadonlyGuard&&window.HQReadonlyGuard.isReadOnly()))return;
 input.value=presets[b.dataset.commandPreset]||'';input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();var at=input.value.indexOf(':')+2;input.setSelectionRange(at,at);
});
input.addEventListener('input',sync);
tools.querySelector('details').addEventListener('toggle',sync);
var observer=new MutationObserver(sync);[selected,note].forEach(function(el){observer.observe(el,{childList:true,characterData:true,subtree:true});});[input,send].forEach(function(el){observer.observe(el,{attributes:true,attributeFilter:['disabled','readonly']});});
/* Existing app writes input.value programmatically; refresh only while visible. */
setInterval(function(){if(tools.getClientRects().length)sync();},750);
sync();
})();