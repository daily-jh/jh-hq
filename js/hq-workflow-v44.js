/* Shared workflow projections. Never mutate server data or infer attendance from a receipt. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQWorkflow44=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
var accounts=['jihun','gpt','pickle1','pickle2','claude','notion','gemini'];
function id(v){return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(String(v||''))&&!/^(msg_|srv_)/.test(String(v));}
function clean(v){return String(v||'').replace(/^\s*\[(?:개인 업무|시스템 개편|시스템 업무)\]\s*/,'').trim();}
function sessions(messages){
 var out=Object.create(null),seen=new Set(),list=(messages||[]).filter(m=>m&&id(m.id)&&Number.isFinite(Date.parse(m.at))).slice().sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
 list.forEach(m=>{var key=String(m.id);if(seen.has(key))return;seen.add(key);var body=clean(m.text);
  if(m.authorId==='jihun'&&/^(?:@[^\s]+\s+)*(?:\[업무 #[A-Za-z0-9._:-]{1,120}\]\s+)?\[회의 요청\]/.test(body)){out[key]={id:key,request:m,closed:null,people:Object.create(null),events:[]};return;}
  var match=/^\[회의 (입실|퇴실|종료)\]\s+\[회신 #([A-Za-z0-9._:-]{1,120})\](?:\s|$)/.exec(body);
  if(!match||!accounts.includes(m.authorId))return;
  var s=out[match[2]];if(!s||s.closed)return;
  if(match[1]==='종료'){if(m.authorId!=='jihun')return;s.closed=m;}
  else s.people[m.authorId]={joined:match[1]==='입실',at:m.at,id:key};
  s.events.push(m);
 });
 return Object.values(out).reverse();
}
function eventText(action,request){if(!['입실','퇴실','종료'].includes(action)||!id(request))throw Error('회의 요청 번호 확인 필요');return '[회의 '+action+'] [회신 #'+request+']';}
function priority(t){var p=String(t.priority||'').toLowerCase();return /^(urgent|critical|p0|긴급)$/.test(p)?{rank:0,label:'긴급'}:/^(high|p1|높음|상)$/.test(p)?{rank:1,label:'높음'}:/^(low|p3|낮음|하)$/.test(p)?{rank:3,label:'낮음'}:{rank:2,label:p?'보통':'미지정'};}
function sortTasks(list){return (list||[]).slice().sort((a,b)=>priority(a).rank-priority(b).rank||String(b.updatedAt||'').localeCompare(String(a.updatedAt||''))||String(a.id).localeCompare(String(b.id)));}
function taskFilter(list,q,assignee){var needle=String(q||'').normalize('NFKC').trim().toLowerCase().split(/\s+/);return sortTasks((list||[]).filter(t=>(!assignee||String(t.assigneeId||'')===assignee)&&needle.every(k=>[t.id,t.title,t.note,t.assigneeId].join(' ').normalize('NFKC').toLowerCase().includes(k))));}
function artifactTask(rows,task){return (rows||[]).filter(r=>!task||String(r.task_id||'')===String(task));}
return {sessions,eventText,priority,sortTasks,taskFilter,artifactTask};
});