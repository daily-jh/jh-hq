/* AI 업무성과 (구 AI 보고): 종합 현황 · 실행 이력 · 성과 분석 + 상세 패널.
   읽기 전용. 실제로 있는 데이터만 쓴다.
   - 업무: 사무실 서버 tasks (id·title·assignee·status todo/doing/done·created/updated)
   - 근거: 비서실 메시지의 [업무 #id] 연결 (HQV6TaskEvidence: 검수 기록 / 자기 보고 / 미확인)
   - 보고·검수: 자료실 /api/reports (task_id 로 연결)
   서버에 실행기록(run)이 아직 없으므로 실행ID·소요시간·실패·재시도·대행·토큰·비용은 '미확인'으로만 표시한다(0 으로 만들지 않음). */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQAIReport=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var AIS=['gpt','pickle1','pickle2','claude','notion','gemini'];
var NAMES={gpt:'GPT',pickle1:'피클1',pickle2:'피클2',claude:'Claude',notion:'Notion',gemini:'Gemini'};
var MST={online:'온라인',busy:'업무 중',approval:'결재 대기',meeting:'회의 중',idle:'대기',waiting:'합류 대기',away:'자리 비움',offline:'오프라인'};
/* 화면 상태: 색 + 글자 함께 */
var ST={ok:['검수 회신 · 승인 미확인','warn'],review:['완료 보고 · 검수 미확인','warn'],bare:['완료 표시 · 근거 없음','mute'],run:['담당 회신 · 실행 미확인','mute'],idle:['진행 표시 · 기록 없음','mute'],wait:['대기 표시','mute']};
var LV={reviewed:'검수 관련 회신',reported:'자기 보고',none:'미확인'};
var PERIODS=[[7,'최근 7일'],[14,'최근 14일'],[30,'최근 30일'],[0,'전체']];
var DAY=864e5,STALE=48*36e5,PAGE=20;
var RS={running:'실행 중',succeeded:'성공',failed:'실패',blocked:'중단',canceled:'취소'};
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function t(iso){var n=Date.parse(iso||'');return isFinite(n)?n:NaN;}
function kday(ms){return new Date(ms+9*36e5).toISOString().slice(0,10);}
function when(iso,now){var n=t(iso);if(!isFinite(n))return '미확인';var k=new Date(n+9*36e5),hm=String(k.getUTCHours()).padStart(2,'0')+':'+String(k.getUTCMinutes()).padStart(2,'0');
 return kday(n)===kday(now)?hm:(k.getUTCMonth()+1)+'/'+k.getUTCDate()+' '+hm;}
function dur(ms){if(!isFinite(ms)||ms<0)return '미확인';var h=ms/36e5;return h<1?Math.round(ms/6e4)+'분':h<48?Math.round(h*10)/10+'시간':Math.round(h/24*10)/10+'일';}
function pct(a,b){return b?Math.round(a/b*100)+'%':'—';}
function evOf(task,msgs){var E=root.HQV6TaskEvidence;if(E&&E.evidence)return E.evidence(task,msgs);
 return {level:'none',label:'근거 확인 불가',counts:{linked:0,assignee:0,review:0},last:null};}
function viewState(task,ev){
 if(task.status==='done')return ev.level==='reviewed'?'ok':ev.level==='reported'?'review':'bare';
 if(task.status==='doing')return ev.level==='none'?'idle':'run';
 return 'wait';}
function refs(text,id){var re=/\[업무 #([A-Za-z0-9._:-]{1,120})\]/g,m,s=String(text||'');while((m=re.exec(s)))if(m[1]===String(id))return true;return false;}
function urls(text){return (String(text||'').match(/https?:\/\/[^\s<>"')\]]+/g)||[]);}

/* Reported usage, not provider invoice or budget pool. */
function usageSummary(runs){
 var count=Object.create(null),unique=[],excluded=0;
 (runs||[]).forEach(function(r){if(r&&typeof r.id==='string'&&r.id)count[r.id]=(count[r.id]||0)+1;});
 (runs||[]).forEach(function(r){if(r&&typeof r.id==='string'&&r.id&&count[r.id]===1)unique.push(r);else excluded++;});
 var tokens=0,tokN=0,overflow=false,currencies=Object.create(null),costN=0;
 unique.forEach(function(r){var u=r.usage||{},i=u.input_tokens,o=u.output_tokens;
  if(Number.isSafeInteger(i)&&i>=0&&Number.isSafeInteger(o)&&o>=0&&Number.isSafeInteger(i+o)){
   if(Number.isSafeInteger(tokens+i+o)){tokens+=i+o;tokN++;}else overflow=true;
  }
  if(typeof u.cost==='number'&&Number.isFinite(u.cost)&&u.cost>=0&&typeof u.currency==='string'&&/^[A-Z]{3}$/.test(u.currency)){
   var c=currencies[u.currency]||(currencies[u.currency]={amount:0,n:0,overflow:false});
   if(Number.isFinite(c.amount+u.cost)){c.amount+=u.cost;c.n++;costN++;}else c.overflow=true;
  }
 });
 return {runs:unique.length,tokens:overflow?null:tokens,tokN:tokN,costN:costN,currencies:currencies,excluded:excluded};
}
function usageModel(api,now,days){
 var known=!!(api&&api.state==='ok'&&Array.isArray(api.list)&&Number.isFinite(api.at)&&api.at<=now&&now-api.at<=60000);
 var from=days?now-days*DAY:-Infinity,raw=known?api.list:[],seen=Object.create(null);
 raw.forEach(function(r){if(r&&typeof r.id==='string')seen[r.id]=(seen[r.id]||0)+1;});
 var rows=raw.filter(function(r){var at=t(r&&r.started_at);return r&&typeof r.id==='string'&&r.id&&seen[r.id]===1&&isFinite(at)&&at>=from&&at<=now&&AIS.includes(r.agent);});
 return {known:known,overall:usageSummary(rows),excluded:raw.length-rows.length,agents:AIS.map(function(id){return {id:id,name:NAMES[id],usage:usageSummary(rows.filter(function(r){return r.agent===id;}))};})};
}
/* 응답기(자동응답)가 실행기록 checkpoint 에 남긴 자체 일일 상한. 공급자 잔여 한도가 아님. */
function dailyCap(runs,id,now){
 var best=null;(runs||[]).forEach(function(r){var m=r&&r.agent===id&&typeof r.checkpoint==='string'&&/daily_cap=(\d+) used_today=(\d+) day=(\d{4}-\d{2}-\d{2})/.exec(r.checkpoint),at=t(r&&r.started_at);
  if(m&&isFinite(at)&&at<=now&&(!best||at>best.at))best={at:at,cap:+m[1],used:+m[2],day:m[3]};});
 return best&&best.day===kday(now)?best:null;}
function usageCosts(s){
 var keys=Object.keys(s.currencies).sort();
 return keys.length?keys.map(function(c){var x=s.currencies[c];return x.overflow?'미확인':x.amount.toLocaleString('ko-KR',{maximumFractionDigits:6})+' '+c+' ('+x.n+'건)';}).join(' · '):'미확인';
}
function capText(list,id,now){var c=dailyCap(list,id,now);return c?c.used+' / '+c.cap+'건 · 응답기 자체 상한(공급자 잔여 아님)':'미확인';}
function usageHTML(api,ui){
 var m=usageModel(api,ui.now,ui.days),s=m.overall;
 function val(v){return m.known?String(v):'미확인';}
 function tok(x){return m.known&&x.tokN&&x.tokens!=null?x.tokens.toLocaleString('ko-KR'):'미확인';}
 return '<section class="usage6"><header><p>V6 · 사용량 관리</p><h2>AI 사용량 및 한도</h2><p>실행 기록의 보고 사용량 · 공급자 청구서 및 실시간 잔여 한도와 별개입니다.</p></header>'+
 '<p class="usage6-note" role="status">'+(m.known?'서버 실행기록 조회 · 최대 500건 · 기간 내 확인된 계정 기록만':'실행기록 미확인 · 0으로 추정하지 않음')+'</p>'+
 '<div class="usage6-grid">'+[['조회된 실행',val(s.runs),'선택 기간 내 기록'],['보고 토큰',tok(s),m.known?s.tokN+'/'+s.runs+'건 완전한 입력·출력 기록':'미확인'],['보고 비용',m.known?usageCosts(s):'미확인','통화별 별도 합산'],['사용량 예약','미확인','운영 예약 원장 미연결'],['미정산 사용량','미확인','정산 증거 원장 미연결'],['실행권·정산 조치','비활성화','재실행·예약 해제 불가']].map(function(k){return '<article><span>'+esc(k[0])+'</span><b>'+esc(k[1])+'</b><small>'+esc(k[2])+'</small></article>';}).join('')+'</div>'+
 '<p class="usage6-note">기간 외·중복·시간 또는 계정 미확인 '+esc(m.known?m.excluded:'미확인')+'건 제외. 누락 가능성이 있으며 예약량과 사용량의 차이를 추정하지 않습니다.</p>'+
 '<h3>AI별 보고 사용량</h3><div class="usage6-agents">'+m.agents.map(function(x){var u=x.usage;return '<article><h4>'+esc(x.name)+'</h4><dl><dt>실행 기록</dt><dd>'+esc(val(u.runs))+'</dd><dt>보고 토큰</dt><dd>'+esc(tok(u))+'</dd><dt>토큰 기록 범위</dt><dd>'+esc(m.known?u.tokN+'/'+u.runs+'건':'미확인')+'</dd><dt>보고 비용</dt><dd>'+esc(m.known?usageCosts(u):'미확인')+'</dd><dt>오늘 응답 한도</dt><dd>'+esc(capText(m.known?api.list:null,x.id,ui.now))+'</dd><dt>예약·미정산</dt><dd>미확인</dd></dl></article>';}).join('')+'</div>'+
 '<button type="button" class="aip-btn" data-aip-quota>계정별 잔여 한도 보기</button><button type="button" class="aip-btn" data-aip-tab="dispatch">실행 관제</button></section>';
}

/* ── 순수 함수: state + reports → 화면 모델 ── */
function model(state,reports,now,days,runsApi){
 state=state||{};now=now||Date.now();var RA=runsApi&&['ok','scoped'].includes(runsApi.state)?runsApi:null,aggregateRA=RA&&RA.state==='ok',allRuns=RA?RA.list||[]:[];
 var members=state.members||[],msgs=(state.messages||[]).filter(function(m){return m&&m.authorId;});
 var from=days?now-days*DAY:-Infinity,today=kday(now);
 var rows=(state.tasks||[]).map(function(task){
  var ev=evOf(task,msgs),st=viewState(task,ev),id=String(task.id);
  var linked=msgs.filter(function(m){return refs(m.text,id);});
  var reps=(reports||[]).filter(function(r){return r&&String(r.taskId||'')===id;});
  var links=[];linked.forEach(function(m){urls(m.text).forEach(function(u){if(links.indexOf(u)<0)links.push(u);});});
  var runs=allRuns.filter(function(r){return String(r.task_id)===id;}).sort(function(a,b){return (t(a.started_at)||0)-(t(b.started_at)||0);});
  runs.forEach(function(r){(r.evidence||[]).forEach(function(e){var u=String(e.ref||'');if(/^https?:\/\//.test(u)&&links.indexOf(u)<0)links.push(u);});});
  if(ev.level==='none'&&runs.some(function(r){return r.status==='succeeded'&&(r.evidence||[]).length;})){ev=Object.assign({},ev,{level:'reported',label:'실행기록 근거 있음'});st=viewState(task,ev);}
  return {id:id,title:String(task.title||'(제목 없음)'),assigneeId:task.assigneeId||'',assignee:NAMES[task.assigneeId]||task.assigneeId||'담당 미정',
   raw:task.status,st:st,ev:ev,runs:runs,run:runs.length?runs[runs.length-1]:null,createdAt:task.createdAt||null,updatedAt:task.updatedAt||null,linked:linked,reports:reps,links:links,
   inPeriod:(t(task.updatedAt)||0)>=from};
 }).sort(function(a,b){return (t(b.updatedAt)||0)-(t(a.updatedAt)||0);});
 var per=rows.filter(function(r){return r.inPeriod;});
 var done=per.filter(function(r){return r.raw==='done';});
 var kpi={today:rows.filter(function(r){return isFinite(t(r.updatedAt))&&kday(t(r.updatedAt))===today;}).length,
  doing:rows.filter(function(r){return r.raw==='doing';}).length,
  done:done.length,review:done.filter(function(r){return r.st==='review';}).length,bare:done.filter(function(r){return r.st==='bare';}).length,
  wait:rows.filter(function(r){return r.raw==='todo';}).length,failed:null,runsToday:null};
 var perRuns=allRuns.filter(function(r){return (t(r.started_at)||0)>=from;});
 if(aggregateRA){kpi.failed=perRuns.filter(function(r){return r.status==='failed'||r.status==='blocked';}).length;kpi.runsToday=allRuns.filter(function(r){return isFinite(t(r.started_at))&&kday(t(r.started_at))===today;}).length;}
 /* 일별 처리량: 접수 = 등록일, 완료 = 완료 업무의 마지막 갱신일(완료 시각 기록이 없어서) */
 var n=Math.min(days||14,14),daily=[];
 for(var i=n-1;i>=0;i--){var d=kday(now-i*DAY);daily.push({day:d,created:rows.filter(function(r){return isFinite(t(r.createdAt))&&kday(t(r.createdAt))===d;}).length,
  done:rows.filter(function(r){return r.raw==='done'&&isFinite(t(r.updatedAt))&&kday(t(r.updatedAt))===d;}).length});}
 var ais=AIS.map(function(id){var m=members.filter(function(x){return x.id===id;})[0];if(!m)return null;
  var mine=rows.filter(function(r){return r.assigneeId===id;}),mineP=mine.filter(function(r){return r.inPeriod;});
  var lastMsg=msgs.filter(function(x){return x.authorId===id;}).reduce(function(a,x){return Math.max(a,t(x.at)||0);},0);
  var lastTask=mine.reduce(function(a,r){return Math.max(a,t(r.updatedAt)||0);},0),last=Math.max(lastMsg,lastTask);
  return {id:id,name:m.name||NAMES[id],status:MST[m.status]||'오프라인',now:String(m.task||'').trim(),
   done:mineP.filter(function(r){return r.raw==='done';}).length,reviewed:mineP.filter(function(r){return r.st==='ok';}).length,
   review:mineP.filter(function(r){return r.st==='review';}).length,bare:mineP.filter(function(r){return r.st==='bare';}).length,
   doing:mine.filter(function(r){return r.raw==='doing';}).length,wait:mine.filter(function(r){return r.raw==='todo';}).length,
   last:last?new Date(last).toISOString():null};}).filter(Boolean);
 var stuck=rows.filter(function(r){return r.st==='idle'&&now-(t(r.updatedAt)||0)>STALE;});
 var nobody=rows.filter(function(r){return r.raw!=='done'&&(!r.assigneeId||r.assigneeId==='all');});
 var alerts=[];
 if(kpi.review)alerts.push({k:'review',text:'완료 보고만 있고 독립 검수가 없는 업무 '+kpi.review+'건'});
 if(kpi.bare)alerts.push({k:'bare',text:'완료 표시인데 근거(보고·검수·실행기록)가 없는 업무 '+kpi.bare+'건'});
 if(stuck.length)alerts.push({k:'idle',text:'진행 표시인데 담당 기록 없이 48시간 넘게 그대로인 업무 '+stuck.length+'건'});
 if(nobody.length)alerts.push({k:'nobody',text:'담당이 정해지지 않은 업무 '+nobody.length+'건'});
 /* 성과: 분모·기간 명시, 처리시간은 등록→마지막 갱신(근사) */
 var spans=done.map(function(r){return t(r.updatedAt)-t(r.createdAt);}).filter(function(x){return isFinite(x)&&x>=0;}).sort(function(a,b){return a-b;});
 var perf={touched:per.length,done:done.length,reviewed:done.filter(function(r){return r.st==='ok';}).length,
  selfOnly:kpi.review,bare:done.filter(function(r){return r.st==='bare';}).length,
  median:spans.length?spans[Math.floor(spans.length/2)]:NaN,spanN:spans.length,runsOk:!!aggregateRA};
 if(aggregateRA){var fin=perRuns.filter(function(r){return ['succeeded','failed','canceled'].indexOf(r.status)>=0;}),dl=perRuns.filter(function(r){return r.delegated_from;}),dlFin=dl.filter(function(r){return ['succeeded','failed','canceled'].indexOf(r.status)>=0;});
  var us=usageModel({state:'ok',at:now,list:allRuns},now,days).overall,cs=Object.keys(us.currencies);
  var rd=perRuns.map(function(r){return r.duration_ms;}).filter(function(x){return typeof x==='number';}).sort(function(a,b){return a-b;});
  Object.assign(perf,{runs:perRuns.length,fin:fin.length,failed:fin.filter(function(r){return r.status==='failed';}).length,retries:perRuns.filter(function(r){return r.retry_of;}).length,
   deleg:dlFin.length,delegOk:dlFin.filter(function(r){return r.status==='succeeded';}).length,
   tokens:us.tokens,tokN:us.tokN,
   cost:cs.length===1?us.currencies[cs[0]].amount:null,costN:us.costN,cur:cs.length===1?cs[0]:'',costText:usageCosts(us),runMedian:rd.length?rd[Math.floor(rd.length/2)]:NaN,runMedN:rd.length});}
 return {rows:rows,per:per,kpi:kpi,daily:daily,ais:ais,alerts:alerts,perf:perf};
}

/* ── 화면 조각 ── */
function chip(st){var s=ST[st]||ST.wait;return '<span class="aip-chip c-'+s[1]+'">'+esc(s[0])+'</span>';}
function face(id){return AIS.indexOf(id)>=0?'<img class="aip-face" src="assets/avatars/'+id+'.png" alt="" width="28" height="28" loading="lazy">':'<span class="aip-face aip-face--x" aria-hidden="true">?</span>';}
function kpiBox(label,val,sub,go,tone){var v=val==null?'<b class="is-unk">미확인</b>':'<b>'+val+'</b>';
 return (go?'<button type="button" class="aip-kpi t-'+tone+'" data-aip-go="'+go+'">':'<div class="aip-kpi t-'+tone+'">')+'<span>'+esc(label)+'</span>'+v+'<small>'+esc(sub)+'</small>'+(go?'</button>':'</div>');}
function overview(M,ui){
 var k=M.kpi,max=Math.max(1,Math.max.apply(null,M.daily.map(function(d){return Math.max(d.created,d.done);})));
 var pname=PERIODS.filter(function(p){return p[0]===ui.days;})[0][1];
 var bars=M.daily.map(function(d){return '<div class="aip-bar" title="'+esc(d.day+' 접수 '+d.created+' · 완료 '+d.done)+'"><i class="b-in" style="height:'+Math.round(d.created/max*100)+'%">'+(d.created?'<em>'+d.created+'</em>':'')+'</i><i class="b-done" style="height:'+Math.round(d.done/max*100)+'%">'+(d.done?'<em>'+d.done+'</em>':'')+'</i><span>'+esc(d.day.slice(8))+'</span></div>';}).join('');
 var tot=M.daily.reduce(function(a,d){return [a[0]+d.created,a[1]+d.done];},[0,0]);
 return '<section class="aip-kpis">'+
  (k.runsToday!=null?kpiBox('오늘 실행',k.runsToday,'오늘 시작된 실행기록',null,'base'):kpiBox('오늘 갱신된 업무',k.today,'실행 기록이 없어 업무 갱신 기준',null,'base'))+
  kpiBox('진행 표시',k.doing,'업무 보드 기준 · 실행권 미확인','doing','base')+
  kpiBox('완료 표시',k.done,pname+' · 보드 기준'+(k.bare?' · 근거 없음 '+k.bare:''),'done','base')+
  kpiBox('검수 대기',k.review,pname+' · 자기 보고만 있음','review','warn')+
  kpiBox('오류·중단',k.failed,k.failed==null?ui.runsNote:pname+' · 실패·중단된 실행',k.failed?'failed':null,'err')+'</section>'+
  (M.alerts.length?'<section class="aip-alert" role="status"><b>확인 필요</b><ul>'+M.alerts.map(function(a){return '<li><button type="button" data-aip-go="'+a.k+'">'+esc(a.text)+' ›</button></li>';}).join('')+'</ul></section>'
   :'<p class="aip-ok">조회된 보드에서 추가 경고 없음 · 실제 V6 승인 상태는 미확인</p>')+
  '<div class="aip-two"><section class="aip-card"><h3>업무 처리량 <small>최근 '+M.daily.length+'일'+(ui.days!==M.daily.length?'(그래프는 14일까지)':'')+' · 접수 '+tot[0]+' · 완료 '+tot[1]+'</small></h3>'+
  '<div class="aip-chart"><div class="aip-axis" aria-hidden="true"><span>'+max+'</span><span>'+(max%2===0?max/2:'')+'</span><span>0</span></div><div class="aip-bars" role="img" aria-label="최근 '+M.daily.length+'일 접수 '+tot[0]+'건, 완료 '+tot[1]+'건">'+bars+'</div></div>'+
  '<p class="aip-legend"><i class="b-in"></i>접수(등록일) <i class="b-done"></i>완료(완료 표시 업무의 마지막 갱신일) · 실패·재시도는 미확인</p></section>'+
  '<section class="aip-card"><h3>AI별 현황 <small>'+pname+' · 대행 여부 미확인</small></h3><ul class="aip-ais">'+M.ais.map(function(a){
   return '<li><button type="button" data-aip-ai="'+a.id+'">'+face(a.id)+'<span class="aip-ai-n"><b>'+esc(a.name)+'</b><small>'+esc(a.status)+' · 마지막 활동 '+esc(when(a.last,ui.now))+'</small></span>'+
    '<span class="aip-ai-c"><span>완료 '+a.done+'</span><span>진행 '+a.doing+'</span>'+(a.review?'<span class="w">검수 대기 '+a.review+'</span>':'')+'</span></button></li>';}).join('')+'</ul></section></div>'+
  '<section class="aip-card"><h3>최근 움직인 업무</h3>'+listRows(M.rows.slice(0,6),ui)+'</section>';
}
function listRows(rows,ui){
 if(!rows.length)return '<p class="aip-empty">조건에 맞는 업무가 없어요.</p>';
 return '<div class="aip-table" role="table"><div class="aip-tr aip-th" role="row"><span role="columnheader">상태</span><span role="columnheader">업무</span><span role="columnheader">담당</span><span role="columnheader">근거</span><span role="columnheader">갱신</span></div>'+
  rows.map(function(r){return '<button type="button" class="aip-tr" role="row" data-aip-task="'+esc(r.id)+'"><span role="cell">'+chip(r.st)+'</span>'+
   '<span role="cell" class="aip-t"><b>'+esc(r.title)+'</b><small>업무 #'+esc(r.id)+' · '+(r.run?esc(r.run.id.replace('run_','RUN-'))+(r.runs.length>1?' 외 '+(r.runs.length-1):'')+' · '+esc(RS[r.run.status]||r.run.status):'실행기록 없음')+'</small></span>'+
   '<span role="cell" class="aip-who">'+face(r.assigneeId)+esc(r.assignee)+'</span>'+
   '<span role="cell" class="aip-lv lv-'+r.ev.level+'">'+esc(LV[r.ev.level]||'미확인')+(r.reports.length?' · 보고 '+r.reports.length:'')+'</span>'+
   '<span role="cell" class="aip-when">'+esc(when(r.updatedAt,ui.now))+'</span></button>';}).join('')+'</div>';
}
var OPEN={idle:1,nobody:1,'raw:doing':1,run:1,wait:1};
function filtered(M,ui){var q=ui.q.trim().toLowerCase();
 return (OPEN[ui.st]?M.rows:M.per).filter(function(r){
  if(ui.ai&&r.assigneeId!==ui.ai)return false;
  if(ui.st==='raw:doing'||ui.st==='raw:done'){if(r.raw!==ui.st.slice(4))return false;}
  else if(ui.st==='run:failed'){if(!r.runs.some(function(x){return x.status==='failed'||x.status==='blocked';}))return false;}
  else if(ui.st==='nobody'){if(r.raw==='done'||(r.assigneeId&&r.assigneeId!=='all'))return false;}
  else if(ui.st&&r.st!==ui.st)return false;
  if(ui.lv&&r.ev.level!==ui.lv)return false;
  if(q&&r.title.toLowerCase().indexOf(q)<0&&('#'+r.id).indexOf(q.replace(/^#?/,'#'))<0)return false;
  return true;});}
function sel(name,cur,opts){return '<select data-aip-f="'+name+'" aria-label="'+esc(opts[0][1])+'">'+opts.map(function(o){return '<option value="'+esc(o[0])+'"'+(o[0]===cur?' selected':'')+'>'+esc(o[1])+'</option>';}).join('')+'</select>';}
function history(M,ui){
 var list=filtered(M,ui),shown=list.slice(0,ui.page*PAGE);
 return '<section class="aip-filters"><input type="search" data-aip-f="q" value="'+esc(ui.q)+'" placeholder="업무명 또는 #번호 검색" aria-label="업무명 또는 번호 검색">'+
  sel('ai',ui.ai,[['','전체 AI']].concat(AIS.map(function(a){return [a,NAMES[a]];})))+
  sel('st',ui.st,[['','전체 상태'],['raw:doing','진행 표시 전체'],['raw:done','완료 표시 전체'],['nobody','담당 미정']].concat(Object.keys(ST).map(function(k){return [k,ST[k][0]];})))+
  sel('lv',ui.lv,[['','전체 근거'],['reviewed','검수 관련 회신'],['reported','자기 보고'],['none','미확인']])+
  (ui.ai||ui.st||ui.lv||ui.q?'<button type="button" class="aip-btn" data-aip-reset>필터 지우기</button>':'')+'</section>'+
  '<p class="aip-count">'+list.length+'건 · '+(OPEN[ui.st]?'지금 열린 업무(기간 무관)':'기간 안에 갱신된 업무 '+M.per.length+'건 중')+' · 최근 갱신순</p>'+
  listRows(shown,ui)+(list.length>shown.length?'<button type="button" class="aip-btn aip-more" data-aip-more>'+Math.min(PAGE,list.length-shown.length)+'건 더 보기</button>':'')+
  '<p class="aip-note">'+(M.perf.runsOk?'실행ID·소요시간·대행·토큰은 업무를 눌러 상세에서 볼 수 있어요.':'실행ID·시작/종료·소요시간·대행·토큰: '+esc(ui.runsNote)+'.')+'</p>';
}
function metric(label,val,sub,unk){return '<div class="aip-m"><span>'+esc(label)+'</span><b'+(unk?' class="is-unk"':'')+'>'+esc(val)+'</b><small>'+esc(sub)+'</small></div>';}
function perf(M,ui){var p=M.perf,pname=PERIODS.filter(function(x){return x[0]===ui.days;})[0][1];
 return '<section class="aip-metrics">'+
  metric('완료 업무',String(p.done),pname+' · 완료 표시 기준')+
  metric('완료 표시 비율',pct(p.done,p.touched),'완료 표시 '+p.done+' / 기간 안에 갱신된 업무 '+p.touched)+
  metric('검수 관련 회신 비율',pct(p.reviewed,p.done),'회신 '+p.reviewed+' / 완료 표시 '+p.done+' · 인증 승인 미확인')+
  metric('자기 보고만',pct(p.selfOnly,p.done),'자기 보고 '+p.selfOnly+' / 완료 '+p.done)+
  metric('근거 없는 완료',pct(p.bare,p.done),'근거 없음 '+p.bare+' / 완료 '+p.done)+
  metric('처리시간 중앙값',dur(p.median),'등록→마지막 갱신(근사, 대기 포함) · '+p.spanN+'건')+
  (p.runsOk?metric('오류·실패율',pct(p.failed,p.fin),'실패 '+p.failed+' / 끝난 실행 '+p.fin)+metric('재시도 비율',pct(p.retries,p.runs),'재시도 '+p.retries+' / 실행 '+p.runs)+
   metric('대행 성공률',pct(p.delegOk,p.deleg),'성공 '+p.delegOk+' / 끝난 대행 '+p.deleg)+metric('토큰',p.tokN&&p.tokens!=null?p.tokens.toLocaleString():'미확인',p.tokN?'값이 있는 실행 '+p.tokN+'/'+p.runs+'건만 합산':'공급자 사용량 보고 없음',!p.tokN)+
   metric('비용',p.costN?p.costText:'미확인',p.costN?'값이 있는 실행 '+p.costN+'/'+p.runs+'건만':'비용 보고 없음',!p.costN)+metric('실행시간 중앙값',dur(p.runMedian),'시작→종료 · '+p.runMedN+'건')
  :metric('오류·실패율','미확인',ui.runsNote,1)+metric('재작업률','미확인',ui.runsNote,1)+
  metric('대행 성공률','미확인',ui.runsNote,1)+metric('토큰·비용','미확인',ui.runsNote,1))+'</section>'+
  '<section class="aip-card"><h3>AI별 처리 <small>'+pname+' · 역할·난이도가 달라 순위로 보지 않아요</small></h3><div class="aip-ptable" role="table">'+
  '<div class="aip-pr aip-th" role="row"><span>AI</span><span>완료 표시</span><span>검수 회신</span><span>자기 보고</span><span>근거 없음</span><span>진행</span><span>대기</span></div>'+
  M.ais.map(function(a){return '<div class="aip-pr" role="row"><span class="aip-who">'+face(a.id)+esc(a.name)+'</span><span>'+a.done+'</span><span>'+a.reviewed+'</span><span>'+a.review+'</span><span>'+a.bare+'</span><span>'+a.doing+'</span><span>'+a.wait+'</span></div>';}).join('')+
  '</div><p class="aip-note">메시지 수는 성과로 세지 않아요. 분야별 처리량은 업무에 분류 항목이 없어 미확인이에요.</p></section>';
}
function drawer(r,ui){
 var tl=[];if(r.createdAt)tl.push({at:r.createdAt,h:'업무 등록',s:'서버 업무 #'+r.id});
 r.linked.forEach(function(m){tl.push({at:m.at,h:(NAMES[m.authorId]||m.authorId)+(m.authorId===r.assigneeId?' · 담당 기록':m.authorId==='jihun'?' · 지훈님':' · 다른 계정'),s:String(m.text||'').replace(/\s+/g,' ').slice(0,140)});});
 r.reports.forEach(function(p){tl.push({at:p.createdAt,h:'자료실 보고 · '+(p.status||''),s:p.title});});
 if(r.updatedAt&&r.updatedAt!==r.createdAt)tl.push({at:r.updatedAt,h:'마지막 상태 갱신',s:'현재 표시 상태: '+({todo:'대기',doing:'진행',done:'완료'}[r.raw]||r.raw)});
 r.runs.forEach(function(x){tl.push({at:x.started_at,h:(NAMES[x.agent]||x.agent)+' · 실행 시작'+(x.delegated_from?' (대행)':''),s:x.id.replace('run_','RUN-')});if(x.finished_at)tl.push({at:x.finished_at,h:'실행 '+(RS[x.status]||x.status),s:x.id.replace('run_','RUN-')+' · '+dur(x.duration_ms)});});
 tl.sort(function(a,b){return (t(a.at)||0)-(t(b.at)||0);});
 var rev=r.reports.filter(function(p){return p.reviewerId;});
 return '<header><p class="aip-d-k">실행기록 상세</p><button type="button" class="aip-x" data-aip-close aria-label="닫기">✕</button></header>'+
  '<h2 id="aipDTitle">'+esc(r.title)+'</h2><p class="aip-d-meta">'+chip(r.st)+' <span class="aip-who">'+face(r.assigneeId)+esc(r.assignee)+'</span></p>'+
  '<dl class="aip-dl"><dt>업무ID</dt><dd>#'+esc(r.id)+'</dd><dt>실행ID</dt>'+(r.run?'<dd>'+esc(r.runs.map(function(x){return x.id.replace('run_','RUN-');}).join(', '))+'</dd>':'<dd class="is-unk">미확인</dd>')+'<dt>등록</dt><dd>'+esc(when(r.createdAt,ui.now))+'</dd><dt>갱신</dt><dd>'+esc(when(r.updatedAt,ui.now))+'</dd><dt>대행</dt>'+(r.run?'<dd>'+esc(r.runs.filter(function(x){return x.delegated_from;}).map(function(x){return (NAMES[x.delegated_from]||x.delegated_from)+' → '+(NAMES[x.agent]||x.agent);}).join(', ')||'없음')+'</dd>':'<dd class="is-unk">미확인</dd>')+'</dl>'+
  (r.runs.length?'<h3>실행기록</h3><ul class="aip-runs">'+r.runs.map(function(x){var u=usageSummary([x]);return '<li><b>'+esc(x.id.replace('run_','RUN-'))+'</b> '+esc(NAMES[x.agent]||x.agent)+' · '+esc(RS[x.status]||x.status)+' · '+esc(when(x.started_at,ui.now))+(x.finished_at?'→'+esc(when(x.finished_at,ui.now))+' ('+esc(dur(x.duration_ms))+')':'')+
   (x.retry_of?' · 재시도':'')+(x.error?'<br><span class="aip-err">'+esc(x.error)+'</span>':'')+(x.checkpoint?'<br><small>체크포인트: '+esc(x.checkpoint)+'</small>':'')+
   '<br><small>토큰 '+(u.tokN&&u.tokens!=null?esc(u.tokens):'미확인')+' · 비용 '+esc(usageCosts(u))+'</small></li>';}).join('')+'</ul>':'')+
  '<h3>처리 과정 <small>기록이 있는 단계만</small></h3>'+(tl.length?'<ol class="aip-tl">'+tl.map(function(x){return '<li><time>'+esc(when(x.at,ui.now))+'</time><b>'+esc(x.h)+'</b><span>'+esc(x.s)+'</span></li>';}).join('')+'</ol>':'<p class="aip-empty">기록 없음</p>')+
  '<h3>산출물 · 실행 근거</h3>'+(r.links.length||r.reports.length?'<ul class="aip-ev">'+r.links.slice(0,8).map(function(u){return '<li><a href="'+esc(u)+'" target="_blank" rel="noopener noreferrer">'+esc(u.replace(/^https?:\/\//,'').slice(0,80))+'</a></li>';}).join('')+
   r.reports.map(function(p){return '<li>자료실 보고 · '+esc(p.title)+'</li>';}).join('')+'</ul>':'<p class="aip-empty">연결된 링크·보고 없음 ([업무 #'+esc(r.id)+'] 표시가 붙은 기록만 셉니다)</p>')+
  '<h3>검수</h3><p>'+esc(LV[r.ev.level]||'미확인')+' · 담당 기록 '+r.ev.counts.assignee+'건 · 다른 계정 검수·승인 '+r.ev.counts.review+'건'+(rev.length?' · 자료실 검수 담당 '+esc(rev.map(function(p){return NAMES[p.reviewerId]||p.reviewerId;}).join(', ')):'')+'</p>'+
  '<p class="aip-note">메시지 회신은 인증된 검수 승인이나 V6 완료 근거가 아닙니다. 실제 승인 여부는 결재함 원본에서 확인하세요.</p>'+
  '<div class="aip-d-act">'+(r.reports.length?'<button type="button" class="aip-btn is-pri" data-aip-reports="'+esc(r.id)+'">자료실 보고 열기</button>':'')+
  '<button type="button" class="aip-btn" disabled title="실행기가 연결되면 쓸 수 있어요">재실행 · 담당 변경 (실행기 없음)</button></div>';
}

/* ── 상태·이벤트 ── */
var ui={tab:'overview',days:14,q:'',ai:'',st:'',lv:'',page:1,now:Date.now(),open:null,runsNote:'실행기록 확인 전',dspQ:'',dspAgent:'',dspPhase:'',dspPage:1},last=null,lastFocus=null;
var runsApi={state:'idle',list:[],at:0},runsBusy=false,runsGeneration=null,runsEpoch=0;
function syncRunsScope(){var DB=root.HQDB,g=DB&&DB.getMode&&DB.getMode()==='office_api'&&DB.getConnectionGeneration?DB.getConnectionGeneration():null;
 if(g!==runsGeneration){runsGeneration=g;runsEpoch++;runsBusy=false;runsApi={state:'idle',list:[],at:0};ui.runsNote='실행기록 확인 전';ui.dspQ='';ui.dspAgent='';ui.dspPhase='';ui.dspPage=1;ui.open=null;var d=root.document&&root.document.getElementById('aipDrawer');if(d)d.hidden=true;}return g;}
var RUN_WHY={401:'키 인증 실패(401)',403:'권한 없음(403)',404:'서버에 실행기록 API가 아직 없어요'};
function loadRuns(force){var DB=root.HQDB,g=syncRunsScope();if(g===null||runsBusy||!DB||!DB.officeRequest){if(g===null){runsApi={state:'local',list:[],at:0};ui.runsNote='서버 미연결';}return Promise.resolve();}
 if(!force&&Date.now()-runsApi.at<60000)return Promise.resolve();runsBusy=true;runsApi={state:'loading',list:[],at:Date.now()};ui.runsNote='실행기록 조회 중';var e=++runsEpoch;
 return DB.officeRequest('GET','/api/runs?limit=500').then(function(d){if(e!==runsEpoch||syncRunsScope()!==g)return;if(!d||!Array.isArray(d.runs)||d.runs.some(function(r){return !r||typeof r.id!=='string'||!r.id||!Array.isArray(r.evidence)&&r.evidence!=null;}))throw Error('invalid run response');if(d.scope!=null&&!['owner','self'].includes(d.scope))throw Error('invalid run scope');runsApi={state:d.scope==='self'?'scoped':'ok',list:d.runs,at:Date.now()};ui.runsNote=d.scope==='self'?'본인 실행기록만 조회 · 전체 통계 미확인':'';})
  .catch(function(err){if(e!==runsEpoch||syncRunsScope()!==g)return;var st=err&&err.status;runsApi={state:'error',list:[],at:Date.now()};ui.runsNote=RUN_WHY[st]||'실행기록 서버 연결 실패';})
  .then(function(){if(e!==runsEpoch||syncRunsScope()!==g)return;runsBusy=false;paint();});}

try{var saved=root.localStorage&&root.localStorage.getItem('hq-aip-v1');if(saved){saved=JSON.parse(saved);if(['overview','history','perf','dispatch','usage'].indexOf(saved.tab)>=0)ui.tab=saved.tab;if([7,14,30,0].indexOf(saved.days)>=0)ui.days=saved.days;}}catch(e){}
function save(){try{root.localStorage.setItem('hq-aip-v1',JSON.stringify({tab:ui.tab,days:ui.days}));}catch(e){}}
function reports(){try{return root.HQLedger&&root.HQLedger.reports?root.HQLedger.reports():[];}catch(e){return [];}}
var M=null;
function paint(){
 var d=root.document,view=d&&d.getElementById('viewAireport'),box=view&&view.querySelector('#airBody');if(!box||!last)return;
 ui.now=Date.now();loadRuns();M=model(last,reports(),ui.now,ui.days,runsApi);
 var DP=root.HQDispatchPanel,tabs=[['overview','종합 현황'],['history','실행 이력'],['perf','성과 분석'],['usage','사용량·한도']].concat(DP?[['dispatch','실행 관제']]:[]);if(ui.tab==='dispatch'&&!DP)ui.tab='overview';
 var focus=d.activeElement&&box.contains(d.activeElement)?d.activeElement.getAttribute('data-aip-f'):null;
 var keep=['q','dspQ','dspAgent','dspPhase','days','ai','st','lv'].includes(focus)?focus:null;
 var range=keep&&(focus==='q'||focus==='dspQ')?[d.activeElement.selectionStart,d.activeElement.selectionEnd]:null;
 var help=box.querySelector('.dsp6-help'),helpOpen=!!(help&&help.open);
 var focusButton=d.activeElement&&box.contains(d.activeElement)?['data-dsp-copy','data-aip-task','data-dsp-more','data-dsp-reset','data-aip-tab','data-aip-refresh'].find(function(k){return d.activeElement.hasAttribute(k);}):null;
 var focusValue=focusButton?d.activeElement.getAttribute(focusButton):null;
 box.innerHTML='<div class="aip-bar-top"><div class="aip-tabs" role="tablist">'+tabs.map(function(x){return '<button type="button" role="tab" id="aipTab-'+x[0]+'" aria-selected="'+(ui.tab===x[0])+'" tabindex="'+(ui.tab===x[0]?0:-1)+'" data-aip-tab="'+x[0]+'">'+x[1]+'</button>';}).join('')+'</div>'+
  '<div class="aip-tools">'+sel('days',String(ui.days),PERIODS.map(function(p){return [String(p[0]),p[1]];}))+'<button type="button" class="aip-btn" data-aip-refresh>새로고침</button><button type="button" class="aip-btn" data-aip-old>이전 보고 기록</button></div></div>'+
  '<div class="aip-panel" role="tabpanel" aria-labelledby="aipTab-'+ui.tab+'">'+(runsApi.state==='scoped'?'<p class="aip-note" role="status">본인 실행기록만 조회 · 다른 AI의 실행 및 전체 사용량은 미확인입니다.</p>':'')+(ui.tab==='dispatch'?DP.render(last,runsApi.state==='ok'?runsApi.list:null,ui.now,paint,ui):ui.tab==='history'?history(M,ui):ui.tab==='perf'?perf(M,ui):ui.tab==='usage'?usageHTML(runsApi,ui):overview(M,ui))+'</div>';
 if(keep){var i=box.querySelector('[data-aip-f="'+keep+'"]');if(i){i.focus({preventScroll:true});if(range&&range[0]!=null&&i.setSelectionRange){try{i.setSelectionRange(range[0],range[1]);}catch(e){}}}}
 var nextHelp=box.querySelector('.dsp6-help');if(nextHelp&&helpOpen)nextHelp.open=true;
 if(!keep&&focusButton){var next=Array.from(box.querySelectorAll('['+focusButton+']')).find(function(n){return n.getAttribute(focusButton)===focusValue;});if(next)next.focus({preventScroll:true});}
 if(ui.open)openDrawer(ui.open,true);
}
function render(state){if(state)last=state;paint();}
function sheet(){var d=root.document,s=d.getElementById('aipDrawer');if(!s){s=d.createElement('div');s.id='aipDrawer';s.className='aip-drawer';s.hidden=true;
 s.innerHTML='<div class="aip-scrim" data-aip-close></div><aside class="aip-d" role="dialog" aria-modal="true" aria-labelledby="aipDTitle" tabindex="-1"></aside>';d.body.appendChild(s);
 s.addEventListener('click',onClick);s.addEventListener('keydown',function(e){if(e.key==='Escape'){e.preventDefault();closeDrawer();}});}return s;}
function openDrawer(id,quiet){var r=M&&M.rows.filter(function(x){return x.id===id;})[0];if(!r){ui.open=null;return;}
 var s=sheet(),a=s.querySelector('.aip-d');if(!quiet)lastFocus=root.document.activeElement;ui.open=id;a.innerHTML=drawer(r,ui);s.hidden=false;if(!quiet)a.focus();}
function closeDrawer(){var s=root.document.getElementById('aipDrawer');if(s)s.hidden=true;ui.open=null;if(lastFocus&&lastFocus.focus){var sel2=lastFocus.getAttribute&&lastFocus.getAttribute('data-aip-task');var box=root.document.getElementById('airBody');var el=sel2&&box&&box.querySelector('[data-aip-task="'+sel2+'"]');(el||lastFocus).focus();}}
function onClick(e){var b=e.target.closest('button,[data-aip-close]');if(!b)return;var ds=b.dataset;
 if(ds.aipTab){ui.tab=ds.aipTab;save();paint();var tb=root.document.getElementById('aipTab-'+ui.tab);if(tb)tb.focus();return;}
 if(ds.aipGo){var g=ds.aipGo;ui.tab='history';ui.page=1;ui.ai='';ui.q='';ui.lv='';ui.st={doing:'raw:doing',done:'raw:done',review:'review',bare:'bare',idle:'idle',nobody:'nobody',failed:'run:failed'}[g]||'';save();paint();return;}
 if(ds.aipAi){ui.tab='history';ui.ai=ds.aipAi;ui.st='';ui.lv='';ui.q='';ui.page=1;save();paint();return;}
 if(ds.aipTask){openDrawer(ds.aipTask);return;}
 if('aipClose' in ds){closeDrawer();return;}
 if('aipMore' in ds){ui.page++;paint();return;}
 if('aipReset' in ds){ui.q='';ui.ai='';ui.st='';ui.lv='';ui.page=1;paint();return;}
 if('dspReset' in ds){ui.dspQ='';ui.dspAgent='';ui.dspPhase='';ui.dspPage=1;paint();return;}
 if('dspMore' in ds){ui.dspPage++;paint();return;}
 if(ds.dspCopy){var st=root.HQDB&&root.HQDB.getStatus?root.HQDB.getStatus():null;var txt=st&&st.snapshotFresh===true&&root.HQDispatchPanel?root.HQDispatchPanel.copyText(last,ds.dspCopy):'';var nav=root.navigator;if(txt&&nav&&nav.clipboard)nav.clipboard.writeText(txt).then(function(){b.textContent='복사됨';},function(){b.textContent='복사 실패';});return;}
 if('aipRefresh' in ds){b.disabled=true;b.textContent='불러오는 중…';var p=root.HQLedger&&root.HQLedger.reload?root.HQLedger.reload():null;if(root.HQDispatchPanel)root.HQDispatchPanel.reload();Promise.all([Promise.resolve(p).catch(function(){}),loadRuns(true)]).then(paint);return;}
 if('aipQuota' in ds){if(root.HQWorkspace)root.HQWorkspace.open('quota','system');return;}
 if('aipOld' in ds){if(root.HQWorkspace)root.HQWorkspace.open('reports','personal');return;}
 if(ds.aipReports){closeDrawer();if(root.HQLedger&&root.HQLedger.showTaskReports)root.HQLedger.showTaskReports(ds.aipReports);return;}
}
function onInput(e){var f=e.target.getAttribute&&e.target.getAttribute('data-aip-f');if(!f)return;
 if(f==='days'){ui.days=Number(e.target.value)||0;save();}else {ui[f]=e.target.value;if(f.indexOf('dsp')===0)ui.dspPage=1;}ui.page=1;paint();}
function onKey(e){var tb=e.target.closest&&e.target.closest('[role=tab][data-aip-tab]');if(!tb||(e.key!=='ArrowRight'&&e.key!=='ArrowLeft'))return;
 var order=['overview','history','perf','usage'].concat(root.HQDispatchPanel?['dispatch']:[]),i=order.indexOf(ui.tab)+(e.key==='ArrowRight'?1:-1);ui.tab=order[(i+order.length)%order.length];save();paint();var n=root.document.getElementById('aipTab-'+ui.tab);if(n)n.focus();}
function start(){var d=root.document,view=d&&d.getElementById('viewAireport');if(!view||view.dataset.air)return;view.dataset.air='1';
 view.addEventListener('click',onClick);view.addEventListener('change',onInput);view.addEventListener('keydown',onKey);
 view.addEventListener('input',function(e){if(e.target.getAttribute&&['q','dspQ'].includes(e.target.getAttribute('data-aip-f')))onInput(e);});}
if(root.document){if(root.document.readyState==='loading')root.document.addEventListener('DOMContentLoaded',start);else start();}
function openExecution(){if(!root.HQDispatchPanel)return false;ui.tab='dispatch';save();paint();return true;}
function openUsage(){ui.tab='usage';save();paint();return true;}
return Object.freeze({model:model,render:render,refresh:paint,viewState:viewState,openExecution:openExecution,openUsage:openUsage,usageSummary:usageSummary,usageModel:usageModel,usageHTML:usageHTML,dailyCap:dailyCap});
});
