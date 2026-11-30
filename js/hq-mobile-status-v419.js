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
 summary.categories.forEach(function(c){if(!c||typeof c.key!=='string'||seen.has(c.key))return;seen.add(c.key);rows.push({key:c.key,label:String(c.label||c.key),owner:String(c.owner||''),status:String(c.status_label||c.status||''),headline:String(c.headline||''),fresh:freshness(c,now)});});
 var counts={reported:rows.length,attention:rows.filter(r=>['error','late'].includes(r.fresh.state)).length,unknown:rows.filter(r=>r.fresh.state==='unknown').length};
 return{rows:rows,counts:counts,revision:Number.isInteger(summary.revision)?summary.revision:null};
}
return{snapshot:snapshot,freshness:freshness,instant:instant};
});