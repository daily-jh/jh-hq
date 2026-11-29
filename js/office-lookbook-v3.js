/* V3 appearance studio: verified sprite references and proposed model-specific art.
 * This is an asset preview, not activity telemetry or an autonomous execution control.
 */
(function(root){
'use strict';
var labels={idle:'서 있기',working:'업무 자세',rest:'휴식 자세'};
function add(parent,tag,txt,cls){var e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;parent.appendChild(e);return e}
function safePose(p,id){return p&&typeof p.path==='string'&&p.path.indexOf('assets/characters/'+id+'/')===0&&/^assets\/characters\/[a-z0-9]+\/[a-z-]+\/[a-z0-9-]+\.webp$/.test(p.path)&&/^[a-f0-9]{40}$/.test(p.blob);}
function validate(d){if(!d||d.version!=='3.0-design-draft'||!Array.isArray(d.current)||!Array.isArray(d.candidates))throw Error('invalid appearance catalog');return d}
function draw(host,d){
 host.textContent='';
 add(host,'p','디자인 미리보기 · 실제 직원 활동 상태와 관계없습니다.','v3-look-note');
 var grid=add(host,'div',null,'v3-look-grid');
 d.current.filter(x=>x.status==='owner'||x.status==='staff').forEach(function(m){
  var c=add(grid,'article',null,'v3-look-card');add(c,'h3',m.name);add(c,'p',m.identity);
  var pic=add(c,'div',null,'v3-look-image'),img=add(pic,'img');img.alt=m.name+' 자세 예시';img.loading='lazy';img.decoding='async';
  var buttons=add(c,'div',null,'v3-look-buttons'),hint=add(c,'small','');
  hint.setAttribute('aria-live','polite');
  function set(k){var pose=m.poses[k];if(!safePose(pose,m.id)){img.hidden=true;hint.textContent='검증된 자세 없음';return}img.hidden=false;img.src=pose.path;img.alt=m.name+' '+labels[k]+' 참고 이미지';hint.textContent=labels[k]+' · 기존 이미지';buttons.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.pose===k)))}
  Object.keys(labels).forEach(k=>{var b=add(buttons,'button',labels[k],'btn btn--sm btn--ghost');b.type='button';b.dataset.pose=k;b.disabled=!safePose(m.poses[k],m.id);b.addEventListener('click',()=>set(k))});img.addEventListener('error',()=>{img.hidden=true;hint.textContent='이미지 로드 실패'});set('idle');
 });
 add(host,'h3','새 모델 직원 디자인 가이드');
 add(host,'p','기존 캐릭터를 축소 복제하지 않습니다. 아래 6개는 별도 신규 외형 설계안이며 아직 렌더링 스프라이트가 아닙니다.','v3-look-note');
 var candidates=add(host,'div',null,'v3-look-grid');
 d.candidates.forEach(function(p){var c=add(candidates,'article',null,'v3-look-card v3-look-concept');add(c,'small','신규 아트 제작 대기');add(c,'h3',p.name);add(c,'b',p.species);add(c,'p','실루엣: '+p.silhouette);add(c,'p','의상: '+p.outfit);add(c,'p','소품: '+p.prop);add(c,'small',p.runtime_state==='pilot_verified_only'?'모델 pilot 검증 · 일반 배정 불가':'실행 후보 · 배정 불가')});
}
function init(){var host=document.getElementById('v3AppearanceStudio');if(!host)return;fetch('assets/org/office-appearance-v3.json',{cache:'no-cache'}).then(r=>{if(!r.ok)throw Error('catalog');return r.json()}).then(validate).then(d=>draw(host,d)).catch(()=>{host.textContent='외형 자료 조회 실패 · 기존 장면 유지'})}
root.HQAppearanceV3={validate,safePose};if(typeof document!=='undefined'){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init()}
})(window);
