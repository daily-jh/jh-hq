/* AI 업무성과 > 호출·실행 탭 (PR #136 서브, 업무 #59).
   읽기 전용. 서버가 준 값만 쓴다.
   - 연결 프로필: GET /api/dispatch/profiles → {profiles:[{agent_id,kind,enabled,mode,quota,capabilities,scopes,probe,checked_at,executor_verified,budget_allowed}]}
     (서버 미지원 404/401/403 이면 전부 '미확인')
   - 실행기록: /api/runs (ai-report 가 불러온 것 재사용)
   - 연결·인지·실행을 분리해서 보여준다. 자동 호출 버튼은 서버 claim API 가 생기기 전까지 항상 꺼둔다. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQDispatchPanel=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var AIS=['gpt','pickle1','pickle2','claude','notion','gemini'];
var NAMES={gpt:'GPT',pickle1:'피클1',pickle2:'피클2',claude:'Claude',notion:'Notion',gemini:'Gemini'};
var MODE={api:'API 호출',worker:'서버 워커',scheduled:'예약 실행',manual:'수동 확인'};
var FRESH=15*60*1000;
/* 연결 상태: [라벨, 색] */
var CONN={ready:['점검 통과','ok'],scheduled:['예약 때만','run'],manual:['수동 확인','warn'],quota:['한도 소진','warn'],off:['꺼짐','mute'],stale:['확인 오래됨','mute'],unk:['미확인','mute']};
var ACK={queued:['인지 미확인','mute'],delivered:['전달됨','mute'],acknowledged:['확인함','run'],accepted:['수락','run'],declined:['거절','warn'],run_recorded:['실행기록 있음','ok']};
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function t(iso){var n=Date.parse(iso||'');return isFinite(n)?n:NaN;}
function when(iso,now){var n=t(iso);if(!isFinite(n)||n>now)return '미확인';var m=Math.round((now-n)/6e4);if(m<1)return '방금';if(m<60)return m+'분 전';if(m<2880)return Math.round(m/60)+'시간 전';return Math.round(m/1440)+'일 전';}
function connState(p,now){
 if(!p)return 'unk';
 if(p.enabled===false)return 'off';
 if(p.enabled!==true||p.kind==='virtual')return 'unk';
 if(p.quota==='exhausted')return 'quota';
 if(p.mode==='manual')return 'manual';
 var s=t(p.checked_at);
 if(!isFinite(s)||s>now||now-s>FRESH||p.probe!=='passed'||p.executor_verified!==true)return p.quota==='available'&&isFinite(s)?'stale':'unk';
 if(p.quota!=='available'||p.budget_allowed!==true)return 'unk';
 return p.mode==='scheduled'?'scheduled':(p.mode==='api'||p.mode==='worker')?'ready':'unk';
}
function validRun(r){return !!(r&&typeof r.id==='string'&&r.id&&r.task_id!=null&&typeof r.agent==='string'&&r.agent&&['running','succeeded','failed','blocked','canceled','unknown'].includes(r.status));}
function runState(task,runs,known){
 if(!known)return 'unknown';
 var matches=runs.filter(function(r){return String(r.task_id)===String(task.id);});
 if(matches.some(function(r){return !validRun(r)||r.agent!==task.assigneeId;}))return 'attention';
 if(matches.some(function(r){return ['unknown','blocked','failed','canceled'].includes(r.status);}))return 'attention';
 if(matches.some(function(r){return r.status==='running';}))return 'recorded';
 if(matches.some(function(r){return r.status==='succeeded';}))return 'review';
 return 'waiting';
}
function ackOf(task,runs){
 var F=root.HQDispatchFoundation,r=runs.filter(function(x){return String(x.task_id)===String(task.id);});
 var verified=r.filter(validRun);var d={run_id:verified.length?verified[verified.length-1].id:null,run_verified:verified.length>0};
 return F&&F.acknowledgementState?F.acknowledgementState(d):(d.run_verified?'run_recorded':'queued');
}
/* state: 화면 상태(tasks/members), runs: /api/runs 목록 또는 null(미확인), prof: {state,list} */
function model(state,runs,prof,now){
 state=state||{};now=now||Date.now();var R=Array.isArray(runs)?runs.filter(Boolean):[],P=prof&&prof.state==='ok'&&Array.isArray(prof.list)?prof.list:null;
 var open=(state.tasks||[]).filter(function(x){return x&&(x.status==='todo'||x.status==='doing');});
 var agents=AIS.map(function(id){
  var ps=P?P.filter(function(x){return x&&x.agent_id===id;}):[],p=ps.length===1?ps[0]:null,mine=R.filter(function(r){return validRun(r)&&r.agent===id;}).sort(function(a,b){return (t(b.started_at)||0)-(t(a.started_at)||0);});
  return {id:id,name:NAMES[id],profile:p,mode:p&&MODE[p.mode]||'미확인',conn:connState(p,now),checkedAt:p&&p.checked_at||null,
   open:open.filter(function(x){return x.assigneeId===id;}).length,lastRun:mine[0]||null,running:mine.filter(function(r){return r.status==='running';}).length};
 });
 var tasks=open.map(function(x){var a=agents.filter(function(g){return g.id===x.assigneeId;})[0];
  return {id:String(x.id),title:String(x.title||'(제목 없음)'),assigneeId:x.assigneeId||'',assignee:NAMES[x.assigneeId]||x.assigneeId||'담당 미정',raw:x.status,
   ack:Array.isArray(runs)?ackOf(x,R):'queued',conn:a?a.conn:'unk',phase:runState(x,R,Array.isArray(runs)),updatedAt:x.updatedAt||null};
 }).sort(function(a,b){return (t(b.updatedAt)||0)-(t(a.updatedAt)||0);});
 return {agents:agents,tasks:tasks,profilesKnown:!!P,runsKnown:Array.isArray(runs),
  counts:{ready:agents.filter(function(a){return a.conn==='ready';}).length,unk:agents.filter(function(a){return a.conn==='unk'||a.conn==='stale';}).length,
   noAck:tasks.filter(function(x){return x.ack==='queued';}).length,recorded:tasks.filter(function(x){return x.ack==='run_recorded';}).length}};
}
function chip(map,k){var s=map[k]||map.unk||map.queued;return '<span class="aip-chip c-'+s[1]+'">'+esc(s[0])+'</span>';}
var PHASE={attention:['확인 필요','warn'],unknown:['실행 이력 미확인','mute'],recorded:['실행 중 기록','run'],review:['성공 기록 · 검수 필요','warn'],waiting:['실행 기록 없음','mute']};
function filtered(M,ui){
 ui=ui||{};var q=String(ui.dspQ||'').trim().toLowerCase(),a=ui.dspAgent||'',s=ui.dspPhase||'';
 var priority={attention:0,unknown:1,review:2,recorded:3,waiting:4};
 return M.tasks.filter(function(x){return (!a||x.assigneeId===a)&&(!s||x.phase===s)&&(!q||[x.id,x.title,x.assignee].join(' ').toLowerCase().includes(q));})
  .sort(function(a,b){return priority[a.phase]-priority[b.phase]||(t(b.updatedAt)||0)-(t(a.updatedAt)||0);});
}
function option(value,label,current){return '<option value="'+esc(value)+'"'+(value===current?' selected':'')+'>'+esc(label)+'</option>';}
function html(M,note,now,ui,source){now=now||Date.now();ui=ui||{};source=source||'unknown';
 var trusted=source==='server',c=M.counts;
 var label=trusted?'서버 업무 스냅샷':source==='demo'?'로컬 예시 · 실제 업무 아님':'서버 업무 스냅샷 미확인';
 var metrics=[
 ['열린 업무',trusted?M.tasks.length:null,'업무 보드 기준'],
 ['연결 점검 통과',M.profilesKnown?c.ready:null,'실행 허가와 별개'],
 ['실행 기록 있음',trusted&&M.runsKnown?c.recorded:null,'조회된 열린 업무 기준'],
 ['확인 필요',trusted&&M.runsKnown?M.tasks.filter(function(x){return x.phase==='attention';}).length:null,'실패·중단·담당 불일치']
 ];
 var head='<section class="dsp6-hero"><div class="dsp6-top"><div><p class="dsp6-kicker">V6 · 실행 관리</p><h2>AI 실행 관제</h2><p>접수, 실행 기록, 검수와 정산을 구분합니다.</p></div><span class="dsp6-lock">자동 호출 비활성화</span></div>'+
 '<div class="dsp6-sources"><span>'+esc(label)+'</span><span>연결 점검 '+(M.profilesKnown?'조회됨':'미확인')+'</span><span>실행 이력 '+(M.runsKnown?'조회됨 · 최대 500건':'미확인')+'</span></div>'+
 '<p class="dsp6-note" role="status">'+esc((note?note+' · ':'')+'운영 V6 실행권·복구 API 미연결. 이 화면은 조회 전용입니다.')+'</p>'+(root.HQScheduleDraft?'<button type="button" class="aip-btn" data-sch6-open>AI별 예약 관리 · 초안</button>':'')+(root.HQReleaseReadiness?'<button type="button" class="aip-btn" data-rel630-open>통합 운영 점검</button>':'')+(root.HQCapacityPlanner?'<button type="button" class="aip-btn" data-cap631-open>사용량·작업량 계산</button>':'')+'</section>';
 var kp='<section class="dsp6-metrics" aria-label="실행 관제 요약">'+metrics.map(function(k){return '<div><span>'+esc(k[0])+'</span><strong>'+esc(k[1]==null?'—':k[1])+'</strong><small>'+esc(k[1]==null?'미확인':k[2])+'</small></div>';}).join('')+'</section>';
 var stages='<section class="dsp6-section"><header><h3>업무 처리 흐름</h3><small>단계 안내 · 실시간 실행 상태 아님</small></header><ol class="dsp6-flow">'+
 [['01','접수·배정','업무 보드'],['02','실행권','운영 연결 전'],['03','실행 기록','기존 실행 원장'],['04','검수·결재','독립 확인'],['05','보고·정산','운영 연결 전']].map(function(s){return '<li><span>'+s[0]+'</span><b>'+s[1]+'</b><small>'+s[2]+'</small></li>';}).join('')+
 '</ol><details class="dsp6-help"><summary>운영 모드 및 장애 처리 기준</summary><dl><dt>1안 · 피클 중심</dt><dd>지정 실행기와 한도 확인 후 진행</dd><dt>2안 · 서버 중심</dt><dd>승인된 실행 프로필이 있는 경우만</dd><dt>3안 · 안전 인수인계</dt><dd>권한·결과 미확인 시 수동 확인</dd></dl><p>현재 적용 모드, 실제 실행권 및 예약 정산은 확인되지 않았습니다. 불명확한 결과를 재실행하지 마세요.</p></details></section>';
 var ag='<section class="dsp6-section"><header><h3>실행기 연결</h3><small>15분 내 점검 기록 기준 · 권한 허가 아님</small></header><div class="dsp6-agents">'+M.agents.map(function(a){return '<article class="dsp6-agent"><div class="dsp6-agent-head"><b>'+esc(a.name)+'</b>'+chip(CONN,a.conn)+'</div><dl><dt>연결 방식</dt><dd>'+esc(a.mode)+'</dd><dt>점검</dt><dd>'+esc(when(a.checkedAt,now))+'</dd><dt>열린 업무</dt><dd>'+(trusted?a.open+'건':'미확인')+'</dd><dt>최근 실행기록</dt><dd>'+esc(a.lastRun?when(a.lastRun.started_at,now):(M.runsKnown?'조회 범위 내 없음':'미확인'))+'</dd></dl></article>';}).join('')+'</div></section>';
 var list=trusted?filtered(M,ui):[],limit=20*(ui.dspPage||1),rows=list.slice(0,limit);
 var filters='<div class="dsp6-filters"><input type="search" data-aip-f="dspQ" aria-label="실행 업무 검색" placeholder="업무명 · 번호 · 담당 AI" value="'+esc(ui.dspQ||'')+'"><select data-aip-f="dspAgent" aria-label="담당 AI">'+option('','전체 AI',ui.dspAgent||'')+M.agents.map(function(a){return option(a.id,a.name,ui.dspAgent||'');}).join('')+'</select><select data-aip-f="dspPhase" aria-label="실행 기록 상태">'+option('','전체 상태',ui.dspPhase||'')+Object.keys(PHASE).map(function(k){return option(k,PHASE[k][0],ui.dspPhase||'');}).join('')+'</select><button type="button" class="aip-btn" data-dsp-reset>초기화</button></div>';
 var tk='<section class="dsp6-section"><header><h3>우선 확인할 업무</h3><small>'+(trusted?list.length+'건 · 확인 필요 순':'데이터 미확인')+'</small></header>'+filters+
 (rows.length?'<div class="dsp6-queue">'+rows.map(function(x){return '<article class="dsp6-task"><div class="dsp6-task-main"><div class="dsp6-task-meta"><span>#'+esc(x.id)+'</span><span>'+esc(x.assignee)+'</span><span>보드 '+(x.raw==='doing'?'진행 표시':'대기')+'</span></div><h4>'+esc(x.title)+'</h4><div class="dsp6-task-chips">'+chip(PHASE,x.phase)+chip(CONN,x.conn)+'</div></div><div class="dsp6-actions"><button type="button" class="aip-btn" data-aip-task="'+esc(x.id)+'">상세 기록</button><button type="button" class="aip-btn" data-dsp-copy="'+esc(x.id)+'">확인 문구 복사</button></div></article>';}).join('')+'</div>':'<p class="dsp6-empty">'+(trusted?'조건에 맞는 열린 업무가 없습니다.':'서버의 최신 업무 목록을 확인한 후 표시합니다. 로컬 예시는 운영 업무로 집계하지 않습니다.')+'</p>')+
 (list.length>rows.length?'<button class="aip-btn dsp6-more" type="button" data-dsp-more>'+Math.min(20,list.length-rows.length)+'건 더 보기</button>':'')+'</section>';
 return '<div class="dsp6">'+head+kp+stages+tk+ag+'</div>';
}
/* 브라우저 연결부 */
var prof={state:'idle',list:[],at:0},busy=false,note='연결 정보 확인 전',generation=null,epoch=0;
var WHY={401:'키 인증 실패(401)',403:'이 키로는 연결 정보를 볼 수 없습니다(403)',404:'서버에 연결 점검 API가 아직 없습니다(404)'};
function scope(){var DB=root.HQDB;return DB&&DB.getMode&&DB.getMode()==='office_api'&&DB.getConnectionGeneration?DB.getConnectionGeneration():null;}
function resetScope(){var g=scope();if(g!==generation){generation=g;epoch++;prof={state:'idle',list:[],at:0};busy=false;note=g===null?'서버 미연결':'연결 정보 확인 전';}return g;}
function load(force,done){var DB=root.HQDB,g=resetScope();
 if(g===null||busy||!DB||!DB.officeRequest)return;
 if(!force&&Date.now()-prof.at<60000)return;busy=true;prof={state:'loading',list:[],at:Date.now()};note='연결 점검 중';var e=++epoch;
 DB.officeRequest('GET','/api/dispatch/profiles').then(function(d){if(e!==epoch||scope()!==g)return;if(!d||!Array.isArray(d.profiles))throw Error('invalid profile response');prof={state:'ok',list:d.profiles,at:Date.now()};note='';})
  .catch(function(err){if(e!==epoch||scope()!==g)return;prof={state:'error',list:[],at:Date.now()};note=WHY[err&&err.status]||'연결 점검 API 응답 미확인';})
  .then(function(){if(e!==epoch||scope()!==g)return;busy=false;if(done)done();});
}
function render(state,runs,now,repaint,ui){var g=resetScope(),DB=root.HQDB,st=DB&&DB.getStatus?DB.getStatus():null,source=g===null?(DB&&DB.getMode&&DB.getMode()==='local'?'demo':'unknown'):st&&st.snapshotFresh===true?'server':'unknown';
 load(false,repaint);return html(model(source==='server'?state:{tasks:[]},g===null?null:runs,prof,now),note,now,ui,source);}
function copyText(state,id){var x=(state&&state.tasks||[]).find(function(k){return String(k.id)===String(id);});if(!x)return '';
 return '[업무 #'+x.id+'] '+String(x.title||'').replace(/[\r\n]+/g,' ')+'\n담당: '+(NAMES[x.assigneeId]||x.assigneeId||'미정')+'\n기존 실행·결과·검수 기록을 먼저 확인해 주세요. 실행 결과가 불명확하면 재호출하지 말고 확인 필요로 보고해 주세요.\n결과 / 근거 / 후속 3줄로 회신해 주세요.';}
return Object.freeze({model:model,html:html,render:render,reload:function(cb){load(true,cb);},copyText:copyText,connState:connState,runState:runState,filtered:filtered});
});
