/* V3 model workforce: catalog and dispatch preview only, no execution or secret access. */
(function(root){
'use strict';
var registry=null,loadError='',selected='',cap='',host=null;
var labels={candidate:'연결 후보',suspended:'운영 제외',pilot_verified:'실행 검증 · 제한 운영',verified:'검증 등록'};
var caps={deep_reasoning:'심층 추론',architecture:'아키텍처',review:'검수',code:'개발',document:'문서',analysis:'분석',extract:'정보 추출',triage:'분류',monitor:'자동 감시',research:'연구·조사',visual_qa:'시각 QA'};
function node(parent,tag,text,cls){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;parent.appendChild(e);return e}
function validate(d){
 if(!d||d.schema_version!=='3.0-draft'||!Array.isArray(d.positions)||!d.policy)throw Error('invalid registry');
 var ids=new Set();d.positions.forEach(function(p){if(!p||typeof p.id!=='string'||!p.id||ids.has(p.id)||typeof p.model_family!=='string'||!Array.isArray(p.capabilities))throw Error('invalid position');ids.add(p.id)});
 return d;
}
function status(p,policy){
 if((policy.excluded_providers||[]).includes(p.provider)||p.activation==='suspended')return 'suspended';
 return p.activation==='pilot_verified'?'pilot_verified':p.activation==='verified'?'verified':'candidate';
}
function makePreview(p,cap,policy){
 if(!p)return {allowed:false,reason:'모델을 선택하세요.'};
 if(status(p,policy)==='suspended')return {allowed:false,reason:'대표 지시로 운영 제외'};
 if(!p.capabilities.includes(cap))return {allowed:false,reason:'직무 적합성 확인 필요'};
 if(policy.general_dispatch_enabled!==true)return {allowed:false,reason:'일반 업무 실행 게이트 미연동'};
 return {allowed:false,reason:'서버의 실제 실행·권한·한도 검증 필요'};
}
function draw(){
 if(!host)return;host.textContent='';
 if(!registry){node(host,'p',loadError||'모델 편제 불러오는 중…');return}
 var p=registry.policy,all=registry.positions,active=all.filter(x=>status(x,p)!=='suspended');
 var grid=node(host,'div',null,'v3-work-grid');
 var summary=node(host,'p','실행 검증 '+active.filter(x=>status(x,p)==='pilot_verified').length+' · 등록 후보 '+active.filter(x=>status(x,p)==='candidate').length+' · 운영 제외 '+(all.length-active.length)+' · 일반 자동 배정 0','v3-work-summary');host.insertBefore(summary,grid);
 all.forEach(function(m){
  var st=status(m,p),card=node(grid,'article',null,'v3-work-card');card.dataset.status=st;
  node(card,'small',m.provider+' · '+labels[st]);node(card,'h3',m.model_family);node(card,'p',m.department||'');node(card,'p',m.capabilities.map(x=>caps[x]||x).join(' · '));
  node(card,'small',m.model_id?'모델 ID '+m.model_id:'실제 모델 ID 미확인');
  if(m.note)node(card,'p',m.note,'v3-work-note');
  var btn=node(card,'button',st==='suspended'?'운영 제외':selected===m.id?'선택됨':'배정 검토','btn btn--sm btn--ghost');btn.type='button';btn.disabled=st==='suspended';
  btn.addEventListener('click',function(){selected=m.id;cap=m.capabilities[0]||'';draw();var target=host.querySelector('#v3-model-plan');if(target)target.focus()});
 });
 var box=node(host,'section',null,'v3-work-plan');box.id='v3-model-plan';box.tabIndex=-1;
 node(box,'h3','모델 지정 업무 배정 검토');
 var model=all.find(x=>x.id===selected);
 if(!model){node(box,'p','직원을 선택하면 모델별 업무 적합성과 현재 배정 차단 사유를 확인합니다.');return}
 node(box,'p',model.model_family+' · '+model.department);
 var label=node(box,'label','요구 직무 '),select=node(label,'select');select.setAttribute('aria-label','요구 직무');
 model.capabilities.forEach(function(c){var o=node(select,'option',caps[c]||c);o.value=c;o.selected=c===cap});
 var result=node(box,'p',makePreview(model,cap,p).reason,'v3-work-note');result.setAttribute('aria-live','polite');
 select.addEventListener('change',function(){cap=select.value;result.textContent=makePreview(model,cap,p).reason});
 var blocked=node(box,'button','실제 업무 배정 대기','btn btn--sm');blocked.type='button';blocked.disabled=true;
 node(box,'small','이 화면은 검토용입니다. 실제 모델 호출 또는 업무 생성은 하지 않습니다. Notion은 자료관리 도구로 사용합니다.');
}
function init(){
 host=document.getElementById('v3Workforce');if(!host)return;
 fetch('assets/org/model-positions-v3.json',{cache:'no-cache'}).then(function(r){if(!r.ok)throw Error('catalog HTTP '+r.status);return r.json()}).then(function(d){registry=validate(d);draw()}).catch(function(){loadError='모델 편제 조회 실패 · 배정 차단';draw()});
}
root.HQModelOrgV3={validate:validate,makePreview:makePreview,status:status};
if(typeof document!=='undefined'){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init()}
})(window);
