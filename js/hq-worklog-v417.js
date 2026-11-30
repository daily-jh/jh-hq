/* V4.17 역할별 작업시간 원장 — 감시 실행이 남긴 worklog(JSONL)를 읽어 '오늘 역할별 작업시간 순위'를 만든다.
 *  · 측정값만 표시한다. 기록이 없으면 0분이 아니라 '미집계'로 적는다(연출 금지).
 *  · 원장 형식(한 줄 = 한 작업):
 *      {"actor":"pickle1","role":"pickle1.deploy","task_id":"41","message_id":"478",
 *       "started_at":"2026-11-30T10:02:11+09:00","ended_at":"2026-11-30T10:06:40+09:00",
 *       "seconds":269,"outcome":"done","source":"watch-run"}
 *  · 읽는 곳: 서버 GET /api/v3/worklog?day=YYYY-MM-DD → 없으면 게시된 집계 assets/org/worklog.json.
 */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQWorklog=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var DAY_FMT=null;
function dayKey(value){
 var d=value instanceof Date?value:new Date(value);
 if(!Number.isFinite(d.getTime()))return '';
 try{
  if(!DAY_FMT&&typeof Intl!=='undefined')DAY_FMT=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
  if(DAY_FMT)return DAY_FMT.format(d);
 }catch(e){}
 return new Date(d.getTime()+9*3600000).toISOString().slice(0,10);
}
function valid(r){
 if(!r||typeof r!=='object')return false;
 var role=String(r.role||'');
 if(!/^[a-z0-9._-]{2,40}$/.test(role))return false;
 var secs=Number(r.seconds);
 if(!Number.isFinite(secs)||secs<0||secs>86400)return false;
 return Number.isFinite(Date.parse(r.started_at||''))&&Number.isFinite(Date.parse(r.ended_at||''));
}
function parse(text){
 var out=[],lines=String(text||'').split(/\r?\n/);
 lines.forEach(function(line){var s=line.trim();if(!s)return;var row;try{row=JSON.parse(s);}catch(e){return;}if(valid(row))out.push({actor:String(row.actor||''),role:String(row.role),task_id:String(row.task_id||''),message_id:String(row.message_id||''),started_at:row.started_at,ended_at:row.ended_at,seconds:Math.round(Number(row.seconds)),outcome:String(row.outcome||''),source:String(row.source||'')});});
 return out;
}
function entriesOfDay(records,day){
 return (records||[]).filter(function(r){return valid(r)&&(!day||dayKey(r.started_at)===day);});
}
/** 역할별 합계 — 기록이 있는 역할만 돌려준다(없는 역할은 화면이 '미집계'로 적는다). */
function ranks(records,day,roles){
 var by={};
 entriesOfDay(records,day).forEach(function(r){var k=r.role;if(!by[k])by[k]={role:k,seconds:0,count:0,last:0};by[k].seconds+=r.seconds;by[k].count+=1;var t=Date.parse(r.ended_at);if(t>by[k].last)by[k].last=t;});
 var list=Object.keys(by).map(function(k){var x=by[k];return {role:x.role,seconds:x.seconds,minutes:Math.round(x.seconds/6)/10,count:x.count,last:x.last,measured:true};});
 var titles={};(roles||[]).forEach(function(r){titles[r.id]=r;});
 list.forEach(function(x){var j=titles[x.role]||null;x.title=j?(j.title||j.name):x.role;x.parent=j?j.parent:'';x.character=j?!!j.character:false;});
 return list.sort(function(a,b){return b.seconds-a.seconds||a.role.localeCompare(b.role);});
}
function unmeasured(records,day,roles){
 var seen={};entriesOfDay(records,day).forEach(function(r){seen[r.role]=1;});
 return (roles||[]).filter(function(r){return !seen[r.id];}).map(function(r){return r.id;});
}
function format(seconds){
 var s=Math.max(0,Math.round(Number(seconds)||0)),m=Math.floor(s/60),rest=s%60;
 if(s<=0)return '0분';
 return (m?m+'분':'')+(rest?(m?' ':'')+rest+'초':'');
}
function summary(records,day,roles){
 var rows=ranks(records,day,roles);
 return {day:day,rows:rows,totalSeconds:rows.reduce(function(n,x){return n+x.seconds;},0),
  measuredRoles:rows.length,unmeasuredRoles:unmeasured(records,day,roles),state:rows.length?'measured':'none'};
}
/** 서버 worklog → 게시된 집계 순서로 시도한다. 실패해도 예외를 던지지 않고 상태로 돌려준다. */
function load(options){
 var opts=options||{},day=opts.day||dayKey(new Date()),roles=opts.roles||[];
 function done(source,rows,error){return {source:source,day:day,entries:rows,error:error||'',summary:summary(rows,day,roles)};}
 function fromServer(){
  if(!opts.officeRequest)return Promise.reject(new Error('no_office'));
  return opts.officeRequest('GET','/api/v3/worklog?day='+encodeURIComponent(day)).then(function(data){
   if(!data||!Array.isArray(data.entries))throw new Error('unexpected_worklog');
   return done('server',data.entries.filter(valid));
  });
 }
 function fromPublished(){
  if(typeof fetch!=='function')return Promise.reject(new Error('no_fetch'));
  return fetch('assets/org/worklog.json',{cache:'no-store'}).then(function(r){if(!r.ok)throw new Error('http '+r.status);return r.json();}).then(function(doc){
   var rows=(doc&&Array.isArray(doc.entries)?doc.entries:[]).filter(valid);
   return done('published',rows);
  });
 }
 return Promise.resolve().then(fromServer).catch(function(err){
  return fromPublished().catch(function(err2){return done('none',[],(err&&err.message?err.message:'')||(err2&&err2.message)||'');});
 });
}
return {dayKey:dayKey,valid:valid,parse:parse,entriesOfDay:entriesOfDay,ranks:ranks,unmeasured:unmeasured,format:format,summary:summary,load:load};
});
