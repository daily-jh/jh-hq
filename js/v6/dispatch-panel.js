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
var CONN={ready:['호출 가능','ok'],scheduled:['예약 때만','run'],manual:['수동 확인','warn'],quota:['한도 소진','warn'],off:['꺼짐','mute'],stale:['확인 오래됨','mute'],unk:['미확인','mute']};
var ACK={queued:['인지 미확인','mute'],delivered:['전달됨','mute'],acknowledged:['확인함','run'],accepted:['수락','run'],declined:['거절','warn'],run_recorded:['실행기록 있음','ok']};
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function t(iso){var n=Date.parse(iso||'');return isFinite(n)?n:NaN;}
function when(iso,now){var n=t(iso);if(!isFinite(n))return '미확인';var m=Math.round((now-n)/6e4);if(m<1)return '방금';if(m<60)return m+'분 전';if(m<2880)return Math.round(m/60)+'시간 전';return Math.round(m/1440)+'일 전';}
function connState(p,now){
 if(!p)return 'unk';
 if(p.enabled!==true)return 'off';
 if(p.quota==='exhausted')return 'quota';
 if(p.mode==='manual')return 'manual';
 var s=t(p.checked_at);
 if(!isFinite(s)||s>now||now-s>FRESH||p.probe!=='passed'||p.executor_verified!==true)return p.quota==='available'&&isFinite(s)?'stale':'unk';
 if(p.quota!=='available'||p.budget_allowed!==true)return 'unk';
 return p.mode==='scheduled'?'scheduled':(p.mode==='api'||p.mode==='worker')?'ready':'unk';
}
function ackOf(task,runs){
 var F=root.HQDispatchFoundation,r=runs.filter(function(x){return String(x.task_id)===String(task.id);});
 var d={run_id:r.length?r[r.length-1].id:null,run_verified:r.length>0};
 return F&&F.acknowledgementState?F.acknowledgementState(d):(d.run_verified?'run_recorded':'queued');
}
/* state: 화면 상태(tasks/members), runs: /api/runs 목록 또는 null(미확인), prof: {state,list} */
function model(state,runs,prof,now){
 state=state||{};now=now||Date.now();var R=Array.isArray(runs)?runs:[],P=prof&&prof.state==='ok'?prof.list||[]:null;
 var open=(state.tasks||[]).filter(function(x){return x&&(x.status==='todo'||x.status==='doing');});
 var agents=AIS.map(function(id){
  var p=P?P.filter(function(x){return x&&x.agent_id===id;})[0]||null:null,mine=R.filter(function(r){return r.agent===id;}).sort(function(a,b){return (t(b.started_at)||0)-(t(a.started_at)||0);});
  return {id:id,name:NAMES[id],profile:p,mode:p&&MODE[p.mode]||'미확인',conn:connState(p,now),checkedAt:p&&p.checked_at||null,
   open:open.filter(function(x){return x.assigneeId===id;}).length,lastRun:mine[0]||null,running:mine.filter(function(r){return r.status==='running';}).length};
 });
 var tasks=open.map(function(x){var a=agents.filter(function(g){return g.id===x.assigneeId;})[0];
  return {id:String(x.id),title:String(x.title||'(제목 없음)'),assigneeId:x.assigneeId||'',assignee:NAMES[x.assigneeId]||x.assigneeId||'담당 미정',raw:x.status,
   ack:Array.isArray(runs)?ackOf(x,R):'queued',conn:a?a.conn:'unk',updatedAt:x.updatedAt||null};
 }).sort(function(a,b){return (t(b.updatedAt)||0)-(t(a.updatedAt)||0);});
 return {agents:agents,tasks:tasks,profilesKnown:!!P,runsKnown:Array.isArray(runs),
  counts:{ready:agents.filter(function(a){return a.conn==='ready';}).length,unk:agents.filter(function(a){return a.conn==='unk'||a.conn==='stale';}).length,
   noAck:tasks.filter(function(x){return x.ack==='queued';}).length,recorded:tasks.filter(function(x){return x.ack==='run_recorded';}).length}};
}
function chip(map,k){var s=map[k]||map.unk||map.queued;return '<span class="aip-chip c-'+s[1]+'">'+esc(s[0])+'</span>';}
function html(M,note,now){now=now||Date.now();
 var c=M.counts;
 var head='<div class="aip-dsp-note" role="note"><b>자동 호출은 꺼져 있어요.</b> 서버가 업무를 잡아(claim) 승인까지 확인해야 켜져요. 지금은 연결·인지·실행 기록만 보여줘요.'+(note?' <span class="is-unk">'+esc(note)+'</span>':'')+'</div>';
 var kp='<div class="aip-dsp-kpi">'+
  [['호출 가능 AI',M.profilesKnown?c.ready+'명':null],['연결 미확인',M.profilesKnown?c.unk+'명':null],['인지 미확인 업무',M.runsKnown?c.noAck+'건':null],['실행기록 있는 업무',M.runsKnown?c.recorded+'건':null]]
  .map(function(k){return '<div class="aip-m"><span>'+esc(k[0])+'</span><b'+(k[1]==null?' class="is-unk"':'')+'>'+esc(k[1]==null?'미확인':k[1])+'</b></div>';}).join('')+'</div>';
 var ag='<section class="aip-card"><h3>AI별 연결 <small>마지막 실제 점검 기준 · 15분 지나면 다시 미확인</small></h3><div class="aip-table aip-dsp-ag" role="table">'+
  '<div class="aip-tr aip-th" role="row"><span role="columnheader">AI</span><span role="columnheader">연결 방식</span><span role="columnheader">상태</span><span role="columnheader">마지막 점검</span><span role="columnheader">열린 업무 · 마지막 실행</span></div>'+
  M.agents.map(function(a){return '<div class="aip-tr" role="row"><span role="cell"><b>'+esc(a.name)+'</b></span><span role="cell" data-k="방식">'+esc(a.mode)+'</span><span role="cell">'+chip(CONN,a.conn)+'</span><span role="cell" data-k="점검">'+esc(when(a.checkedAt,now))+'</span><span role="cell" data-k="열린 업무 · 마지막 실행">'+a.open+'건 · '+(a.lastRun?esc(when(a.lastRun.started_at,now))+(a.running?' (실행 중 '+a.running+')':''):(M.runsKnown?'기록 없음':'미확인'))+'</span></div>';}).join('')+
  '</div></section>';
 var rows=M.tasks.slice(0,30);
 var tk='<section class="aip-card"><h3>열린 업무 인지 단계 <small>대기→전달→확인→수락→실행기록 · 서버가 확인한 단계만</small></h3>'+
  (rows.length?'<div class="aip-table aip-dsp-tk" role="table"><div class="aip-tr aip-th" role="row"><span role="columnheader">업무</span><span role="columnheader">담당</span><span role="columnheader">담당 연결</span><span role="columnheader">인지</span><span role="columnheader">호출</span></div>'+
  rows.map(function(x){return '<div class="aip-tr" role="row"><span role="cell" class="aip-dsp-title">#'+esc(x.id)+' '+esc(x.title)+'</span><span role="cell">'+esc(x.assignee)+'</span><span role="cell">'+chip(CONN,x.conn)+'</span><span role="cell">'+chip(ACK,x.ack)+'</span>'+
   '<span role="cell" class="aip-dsp-act"><button type="button" class="aip-btn" data-dsp-copy="'+esc(x.id)+'" title="수동 확인용 업무 지시문을 복사해요">지시 복사</button><button type="button" class="aip-btn" disabled title="서버 claim·승인 확인 전이라 꺼져 있어요">자동 호출</button></span></div>';}).join('')+'</div>'+
   (M.tasks.length>rows.length?'<p class="aip-dsp-more">최근 30건만 보여요 (전체 '+M.tasks.length+'건)</p>':'')
  :'<p class="aip-empty">열린 업무가 없어요.</p>')+'</section>';
 return head+kp+ag+tk;
}
/* 브라우저 연결부 */
var prof={state:'idle',list:[],at:0},busy=false,note='연결 정보 확인 전';
var WHY={401:'키 인증 실패(401)',403:'이 키로는 연결 정보를 볼 수 없어요(403)',404:'서버에 연결 점검 API가 아직 없어요'};
function load(force,done){var DB=root.HQDB;
 if(busy||!DB||!DB.officeRequest||!DB.getMode||DB.getMode()!=='office_api'){if(DB&&DB.getMode&&DB.getMode()!=='office_api')note='서버 미연결';return;}
 if(!force&&Date.now()-prof.at<60000)return;busy=true;prof.at=Date.now();
 DB.officeRequest('GET','/api/dispatch/profiles').then(function(d){prof={state:'ok',list:Array.isArray(d&&d.profiles)?d.profiles:[],at:Date.now()};note='';})
  .catch(function(e){prof={state:'error',list:[],at:Date.now()};note=WHY[e&&e.status]||'연결 점검 API 응답 없음';})
  .then(function(){busy=false;if(done)done();});
}
function render(state,runs,now,repaint){load(false,repaint);return html(model(state,runs,prof,now),note,now);}
function copyText(state,id){var x=(state&&state.tasks||[]).filter(function(k){return String(k.id)===String(id);})[0];if(!x)return '';
 return '[업무 #'+x.id+'] '+(x.title||'')+'\n담당: '+(NAMES[x.assigneeId]||x.assigneeId||'미정')+'\n시작 시 POST /api/runs {"task_id":"'+x.id+'","idem_key":"'+(x.assigneeId||'me')+'-'+x.id+'-1"}, 끝나면 근거와 함께 PATCH 해 주세요.';}
return Object.freeze({model:model,html:html,render:render,reload:function(cb){load(true,cb);},copyText:copyText,connState:connState});
});
