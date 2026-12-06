/* V6.30 integration readiness center: source inventory, not operational proof. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQReleaseReadiness=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var ids=['delegation','delivery','schedule','knowledge','tools','session','recovery','release'];
function exact(o,k){return !!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join('|')===k.slice().sort().join('|');}
function model(m){
 if(!exact(m,['schema','version','status','gates'])||m.schema!==1||m.version!=='6.30'||m.status!=='not_activated'||!Array.isArray(m.gates)||m.gates.length!==ids.length)return null;
 var seen=new Set(),rows=[];
 for(var r of m.gates){
  if(!exact(r,['id','label','files','remaining'])||!ids.includes(r.id)||seen.has(r.id)||!Array.isArray(r.files)||r.files.length<1||r.files.length>6||r.files.some(function(p){return typeof p!=='string'||p.length>180||! /^(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/.test(p)||p.split('/').some(function(s){return s==='.'||s==='..';});})||['label','remaining'].some(function(k){return typeof r[k]!=='string'||!r[k].trim()||r[k].length>240;}))return null;
  seen.add(r.id);rows.push({id:r.id,label:r.label,remaining:r.remaining,files:r.files.slice(),runtime:'미검증'});
 }
 return rows;
}
function el(tag,attrs,value){var n=root.document.createElement(tag);Object.keys(attrs||{}).forEach(function(k){n.setAttribute(k,attrs[k]);});if(value!==undefined)n.textContent=value;return n;}
function btn(label,fn){var n=el('button',{type:'button',class:'aip-btn'},label);n.addEventListener('click',fn);return n;}
var dlg,opener,epoch=0;
function build(rows){
 var area=dlg.querySelector('.rel630-grid');area.replaceChildren();
 rows.forEach(function(r){var card=el('section',{class:'rel630-card','data-release-gate':r.id});card.append(el('h3',{},r.label),el('p',{class:'rel630-state'},'운영 '+r.runtime),el('p',{},r.remaining));var details=el('details');details.append(el('summary',{},'소스 목록 '+r.files.length+'개'));var ul=el('ul');r.files.forEach(function(p){ul.append(el('li',{},p));});details.append(ul);card.append(details);area.append(card);});
}
function open(from){
 opener=from||root.document.activeElement;
 if(!dlg){dlg=el('dialog',{class:'sch6-dialog rel630-dialog','aria-labelledby':'rel630-title'});var h=el('header',{class:'sch6-head'});h.append(el('h2',{id:'rel630-title'},'V6.30 통합 설정·운영 점검'),btn('닫기',function(){dlg.close();}));
 dlg.append(h,el('p',{class:'sch6-warning'},'운영 활성화 미검증 · 이 화면에서 실행 권한을 부여하지 않습니다.'),el('p',{},'저장소에 포함된 모듈 목록과 남은 운영 연결을 구분합니다. 실제 배포·검수·토큰 사용 가능 여부는 별도 증거가 필요합니다.'),el('p',{class:'rel630-status',role:'status','aria-live':'polite'}),el('div',{class:'rel630-grid'}),btn('AI별 예약 설정 초안',function(){dlg.close();if(root.HQScheduleDraft)root.HQScheduleDraft.open(opener);}),btn('목록 새로고침',function(){load();}));
 root.document.body.append(dlg);dlg.addEventListener('close',function(){epoch++;var a=root.document.activeElement;if(opener&&opener.isConnected&&(!a||a===root.document.body||dlg.contains(a)))opener.focus();});}
 if(!dlg.open)dlg.showModal();load();
}
function load(){
 var e=++epoch,status=dlg.querySelector('.rel630-status');status.textContent='소스 목록 확인 중…';dlg.querySelector('.rel630-grid').replaceChildren();
 root.fetch('assets/org/v6-release-readiness.json',{cache:'no-store',credentials:'same-origin'}).then(function(r){if(!r.ok)throw Error('unavailable');return r.json();}).then(function(m){if(e!==epoch||!dlg.open)return;var rows=model(m);if(!rows)throw Error('invalid');build(rows);status.textContent=rows.length+'개 구성 영역 · 소스 목록 조회됨 · 운영 검증 아님';}).catch(function(){if(e===epoch&&dlg.open)status.textContent='목록 미확인 · 운영 상태를 판단할 수 없습니다.';});
}
if(root.document)root.document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('[data-rel630-open]');if(b){e.preventDefault();open(b);}});
return Object.freeze({model:model,open:open});
});
