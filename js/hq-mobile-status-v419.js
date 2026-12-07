/* V4.19: one authenticated daily summary, no public status.json and no extra polling. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQMobileStatus=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
function instant(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v))return null;var n=Date.parse(v);return Number.isFinite(n)?n:null;}
function freshness(row,now){
 var m=row.metrics||{},report=instant(row.updated_at),last=instant(m.last_success_at),next=instant(m.next_run_at),interval=Number(m.interval_minutes),run=String(m.run_status||'');
 if(last!==null&&last>now+60000)last=null;
 if(report!==null&&report>now+60000)report=null;
 var state='unknown',label='실행 미확인';
 if(run==='error'||run==='blocked'){state='error';label='오류·차단 보고';}
 else if(next!==null&&now>next+15*60000){state='late';label='예정 시각 경과';}
 else if(last!==null&&Number.isFinite(interval)&&interval>0&&now-last>(interval+15)*60000){state='late';label='갱신 확인 필요';}
 else if(run==='running'){state='reported';label='실행 중 보고';}
 else if(last!==null){state='reported';label='최근 성공 보고';}
 return {state:state,label:label,report:report,last:last,next:next,interval:Number.isFinite(interval)&&interval>0?interval:null};
}
function snapshot(summary,now){
 if(!summary||!Array.isArray(summary.categories)||!Array.isArray(summary.actions))return null;
 var seen=new Set(),rows=[];
 summary.categories.forEach(function(c){if(!c||typeof c.key!=='string'||seen.has(c.key))return;seen.add(c.key);rows.push({key:c.key,label:c.key==='ssalmuk'?'일일수확':String(c.label||c.key),owner:String(c.owner||''),status:String(c.status_label||c.status||''),headline:String(c.headline||''),fresh:freshness(c,now)});});
 var counts={reported:rows.length,attention:rows.filter(r=>['error','late'].includes(r.fresh.state)).length,unknown:rows.filter(r=>r.fresh.state==='unknown').length};
 return{rows:rows,counts:counts,revision:Number.isInteger(summary.revision)?summary.revision:null};
}
 var LABELS={pending_total:'전체 대기',review_pending:'후기 대기',selected_total:'선정',selected_count:'선정',pending:'대기',done:'완료',total:'전체',count:'건수',active:'활성',active_count:'활성',completed:'완료',completed_count:'완료',points:'포인트',balance:'잔액',rank:'순위',last_success_at:'최근 성공 보고',next_run_at:'다음 실행 예정',interval_minutes:'실행 간격(분)',run_status:'실행 상태',lowest_krw:'최저가(원)',price_krw:'가격(원)',delta_krw:'변동액(원)',budget_krw:'예산(원)',review_count:'리뷰 수',application_count:'신청 수',available_count:'작성 가능',activity_score:'활동 점수',awarded:'당첨',due_soon:'마감 임박',open_actions:'열린 업무',decisions_open:'결정 필요'};
 function metricsForDisplay(metrics){
  if(!metrics||typeof metrics!=='object')return [];
  return Object.entries(metrics).filter(function(pair){return Object.prototype.hasOwnProperty.call(LABELS,pair[0])&&pair[1]!==null&&['string','number','boolean'].includes(typeof pair[1]);}).map(function(pair){
   var k=pair[0],v=pair[1];
   if(k==='run_status')v=({running:'실행 중 보고',success:'성공 보고',error:'오류 보고',blocked:'차단 보고'})[v]||'미확인';
   else if(k==='last_success_at'||k==='next_run_at'){var t=instant(v);v=t===null?'미확인':new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(t);}
   else if(typeof v==='number')v=v.toLocaleString('ko-KR');
   return {label:LABELS[k],value:String(v)};
  });
 }
return{snapshot:snapshot,freshness:freshness,instant:instant,metricsForDisplay:metricsForDisplay};
});