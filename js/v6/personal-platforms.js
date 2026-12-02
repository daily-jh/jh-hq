(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQPersonalPlatforms=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
var KEY='jhq:personal-platforms:stock-url:session:v1';
function validateStockUrl(raw){
 try{
  var u=new URL(String(raw||'').trim());
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.search)return null;
  if(!/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net$/i.test(u.hostname))return null;
  if(!/^\/(?:signals\/?|)?$/.test(u.pathname))return null;
  if(u.hash&&!/^#(?:brief|signals)$/.test(u.hash))return null;
  return u.href;
 }catch(e){return null;}
}
function read(storage){try{return validateStockUrl(storage.getItem(KEY));}catch(e){return null;}}
function save(storage,raw){var v=validateStockUrl(raw);if(!v)return false;try{storage.setItem(KEY,v);return true;}catch(e){return false;}}
function clear(storage){try{storage.removeItem(KEY);return true;}catch(e){return false;}}
function mount(doc,win){
 var form=doc.getElementById('stock-config'),input=doc.getElementById('stock-url'),link=doc.getElementById('stock-open'),status=doc.getElementById('stock-status'),reset=doc.getElementById('stock-clear');
 if(!form||!input||!link||!status||!reset)return;
 var storage=null;try{storage=win.sessionStorage;}catch(e){}
 function paint(v){if(v){link.href=v;link.hidden=false;status.textContent='주소 설정됨 · 실제 접속은 Tailscale 및 원래 대시보드 인증에 따릅니다.';}else{link.removeAttribute('href');link.hidden=true;status.textContent='개인 주소 미설정 · 원래 대시보드 HTTPS 주소를 입력하세요.';}}
 var prev=read(storage);if(prev)input.value=prev;paint(prev);
 form.addEventListener('submit',function(e){e.preventDefault();var v=validateStockUrl(input.value);if(!v){status.textContent='HTTPS Tailscale 주소(.ts.net)만 허용합니다. 인증정보·쿼리 문자열은 입력하지 마세요.';input.setAttribute('aria-invalid','true');return;}input.removeAttribute('aria-invalid');var remembered=save(storage,v);paint(v);if(!remembered)status.textContent+=' 현재 브라우저에서 주소 보관 불가: 이 화면에서만 열 수 있습니다.';});
 reset.addEventListener('click',function(){clear(storage);input.value='';input.removeAttribute('aria-invalid');paint(null);});
}
return Object.freeze({validateStockUrl:validateStockUrl,read:read,save:save,clear:clear,mount:mount});
});
if(typeof document!=='undefined'&&typeof window!=='undefined')window.HQPersonalPlatforms.mount(document,window);
