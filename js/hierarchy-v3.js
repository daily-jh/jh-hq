/* JH-HQ V3 hierarchy: display and policy preview only. Not an authorization layer. */
(function(root){
'use strict';
var states={existing_account:'기존 계정',candidate:'모델 후보 · 배정 불가',pilot_only:'파일럿 전용 · 일반 배정 불가',suspended:'운영 제외',tool:'자료관리 도구'};
var steps={assign:'업무 배정',ack:'인지 확인',accept:'수락',execute:'실행',self_check:'자체 점검',submit:'보고',supervisor_review:'상급자 검토',independent_qa:'독립 검수',return_or_integrate:'보완 또는 통합',owner_approval_if_required:'필요 시 대표 결재',archive:'자료실 기록'};
function validate(d){
 if(!d||d.version!=='3.0-rank-draft'||!Array.isArray(d.ranks)||!Array.isArray(d.people)||!Array.isArray(d.workflow)||!d.policy)throw Error('invalid hierarchy');
 var expected=['owner','director','manager','lead','associate','staff','intern'];
 if(d.ranks.length!==7||!expected.every((id,i)=>d.ranks[i].id===id&&d.ranks[i].level===7-i))throw Error('invalid ranks');
 var ranks=new Map(d.ranks.map(r=>[r.id,r])),people=new Map(),actors=new Set();
 d.people.forEach(function(p){
  if(!p.id||people.has(p.id)||!Object.hasOwn(states,p.state)||!p.name||!p.department)throw Error('invalid member');
  if(p.state==='tool'||p.state==='suspended'){if(p.rank!==null||p.reports_to!==null)throw Error('inactive member in hierarchy');}
  else if(!ranks.has(p.rank))throw Error('unknown rank');
  if(p.state==='existing_account'){if(!p.actor||actors.has(p.actor))throw Error('duplicate active actor');actors.add(p.actor);}
  if(p.state==='candidate'&&p.actor!==null)throw Error('candidate actor binding');
  people.set(p.id,p);
 });
 var owner=people.get('jihun');
 if(!owner||owner.actor!=='jihun'||owner.rank!=='owner'||owner.state!=='existing_account'||owner.reports_to!==null)throw Error('owner mismatch');
 if(d.policy.final_approval_actor!=='jihun'||d.policy.default_dispatch_enabled!==false||d.policy.no_self_review!==true||d.policy.rank_is_not_authentication!==true)throw Error('unsafe preview policy');
 d.people.filter(p=>p.rank&&p.id!=='jihun').forEach(function(p){
  var boss=people.get(p.reports_to);
  if(!boss||boss.state!=='existing_account'||!ranks.has(boss.rank)||ranks.get(boss.rank).level<=ranks.get(p.rank).level)throw Error('invalid reporting line');
 });
 return d;
}
function reportingPath(d,id){
 var map=new Map(d.people.map(p=>[p.id,p])),p=map.get(id),result=[],seen=new Set();
 while(p){if(seen.has(p.id))throw Error('reporting cycle');seen.add(p.id);result.push(p);p=p.reports_to?map.get(p.reports_to):null}
 return result;
}
function preview(d,authorId,reviewerId,track){
 var byId=new Map(d.people.map(p=>[p.id,p])),author=byId.get(authorId),reviewer=byId.get(reviewerId);
 if(!author||author.state!=='existing_account'||!author.rank||author.rank==='owner')return {eligible:false,reason:'실무를 맡을 기존 직원 계정을 선택하세요.'};
 if(!['routine','collaboration','high_risk'].includes(track))return {eligible:false,reason:'업무 유형을 확인하세요.'};
 if(track==='routine')return {eligible:true,reason:'일상 업무 검토용 · 실제 배정은 서버에서 확인합니다.',stages:[author.name+' · 실행 및 자체 점검',author.name+' · 완료 보고']};
 if(!reviewer||reviewer.state!=='existing_account'||reviewer.independent_qa!==true)return {eligible:false,reason:'독립 검수 담당 계정이 필요합니다.'};
 if(author.actor===reviewer.actor)return {eligible:false,reason:'동일 계정의 자기 검수 금지. 대표에게 독립 검수자 지정 요청.'};
 if(track==='collaboration')return {eligible:true,reason:'일반 협업 업무 검토용 · 실제 배정은 서버에서 확인합니다.',stages:[author.name+' · 실행 및 자체 점검',reviewer.name+' · 독립 검수', 'GPT 부장 · 통합 보고']};
 var supervisor=byId.get(author.reports_to);
 if(!supervisor||supervisor.state!=='existing_account'||supervisor.actor===author.actor)return {eligible:false,reason:'별도 상급 검토자가 필요합니다.'};
 return {eligible:true,reason:'중요 업무는 대표 승인 전 시행하지 않습니다.',stages:[author.name+' · 실행 준비 및 자체 점검',supervisor.name+' · 상급 검토',reviewer.name+' · 독립 검수','대표 · 최종 승인 또는 반려','공동 자료실 · 결과·근거 기록']};
}
function el(parent,tag,t,cls){var n=document.createElement(tag);if(cls)n.className=cls;if(t!=null)n.textContent=t;parent.appendChild(n);return n}
function draw(host,d){
 host.textContent='';
 el(host,'p',d.note,'v3-rank-note');
 var ladder=el(host,'div',null,'v3-rank-ladder');
 d.ranks.forEach(function(r){
  var row=el(ladder,'section',null,'v3-rank-row'),head=el(row,'div',null,'v3-rank-heading');
  el(head,'strong',r.label);el(head,'span',r.scope);
  var body=el(row,'div',null,'v3-rank-members'),members=d.people.filter(p=>p.rank===r.id);
  if(!members.length)el(body,'p','공석 · 실제 상위 담당자가 대행');
  members.forEach(function(p){
   var card=el(body,'article',null,'v3-rank-person');card.dataset.state=p.state;
   el(card,'strong',p.name);el(card,'small',p.department);el(card,'small',states[p.state]);
   var path=reportingPath(d,p.id).slice(1).map(x=>x.name);
   if(path.length)el(card,'small','보고 → '+path.join(' → '));
   if(p.independent_qa)el(card,'small','독립 QA · 이해충돌 시 대표 직보');
  });
  el(row,'p','산출물: '+r.deliverable,'v3-rank-note');
 });
 el(host,'p','운영 제외: Claude · 자료관리 도구: Notion','v3-rank-note');
 var flow=el(host,'section',null,'v3-work-plan');
 el(flow,'h3','업무·보고·검수 경로');
 el(flow,'p',d.workflow.map(s=>steps[s]||s).join(' → '));
 var label=el(flow,'label','작성 담당자 '),a=el(label,'select');a.setAttribute('aria-label','작성 담당자');
 d.people.filter(p=>p.state==='existing_account'&&p.rank!=='owner').forEach(p=>{var o=el(a,'option',p.name);o.value=p.id});
 var qlabel=el(flow,'label','독립 검수자 '),q=el(qlabel,'select');q.setAttribute('aria-label','독립 검수자');
 d.people.filter(p=>p.state==='existing_account'&&p.independent_qa).forEach(p=>{var o=el(q,'option',p.name);o.value=p.id});
 var tlabel=el(flow,'label','업무 유형 '),track=el(tlabel,'select');track.setAttribute('aria-label','업무 유형');
 [['routine','일상·경량 업무'],['collaboration','일반 협업·개발'],['high_risk','중요 업무·보안·배포·비용']].forEach(x=>{var o=el(track,'option',x[1]);o.value=x[0]});track.value='high_risk';
 var outcome=el(flow,'div',null,'v3-rank-result');outcome.setAttribute('aria-live','polite');
 function update(){q.disabled=track.value==='routine';var res=preview(d,a.value,q.value,track.value);outcome.textContent='';el(outcome,'p',res.reason);if(res.eligible){var list=el(outcome,'ol');res.stages.forEach(s=>el(list,'li',s));}}
 [a,q,track].forEach(x=>x.addEventListener('change',update));update();
 el(flow,'small','이 미리보기는 작업 생성, 권한 부여, 실제 승인 또는 검수 완료 처리를 하지 않습니다.');
}
function init(){var host=document.getElementById('v3Hierarchy');if(!host)return;fetch('assets/org/hierarchy-v3.json',{cache:'no-cache'}).then(r=>{if(!r.ok)throw Error('hierarchy load');return r.json()}).then(validate).then(d=>draw(host,d)).catch(()=>{host.textContent='직급 자료 조회 실패 · 기존 권한 유지'});}
root.HQHierarchyV3={validate,reportingPath,preview};
if(typeof document!=='undefined'){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();}
})(window);
