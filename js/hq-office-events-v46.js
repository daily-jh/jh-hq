/* V4.6: confirmed message events and presentation-only poses. No writes or AI calls. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQOfficeEvents=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
var labels={handoff:'업무 인계 요청',meeting:'회의 요청',report:'보고 메시지',approval:'결재 요청'};
var tags={'업무 인계':'handoff','회의 요청':'meeting','보고':'report','결과 보고':'report','결재 요청':'approval'};
var ids=['jihun','gpt','pickle1','pickle2','claude','notion','gemini'];
function records(messages,now,live,parse){
 if(!live)return [];
 var seen=new Set(),out=[];
 (messages||[]).forEach(m=>{
  if(!m||!ids.includes(m.authorId)||!m.id||/^(msg_|srv_)/.test(String(m.id))||seen.has(String(m.id)))return;
  var at=Date.parse(m.at),age=now-at;if(!Number.isFinite(at)||age<0||age>90000)return;
  var body=String(m.text||'').replace(/^\s*\[(?:개인 업무|시스템 개편|시스템 업무)\]\s*/,'').trim();
  if(/^\[ACK\b/i.test(body))return;
  var match=/^(?:@[^\s]+\s+)*(?:\[업무 #[A-Za-z0-9._:-]{1,120}\]\s+)?\[(업무 인계|회의 요청|보고|결과 보고|결재 요청)\](?:\s|$)/.exec(body);
  if(!match)return;var kind=tags[match[1]],targets=Object.keys(parse(m)||{}).filter(x=>ids.includes(x)&&x!==m.authorId);
  // A handoff must explicitly name its receiver on the designated line or in a leading mention.
  if(kind==='handoff'){var line=/^인계 대상(?:\(@멘션\))?\s*:\s*([^\n]*)/m.exec(body),head=body.slice(0,body.indexOf('[업무 인계]'));targets=Object.keys(parse({text:(line?line[1]+' ':'')+head+' 인계 대상'})||{}).filter(x=>ids.includes(x)&&x!==m.authorId);if(!targets.length&&Array.isArray(m.mentions))targets=m.mentions.filter(x=>ids.includes(x)&&x!==m.authorId);}
  seen.add(String(m.id));out.push({id:String(m.id),from:m.authorId,to:Array.from(new Set(targets)),kind:kind,label:labels[kind],at:at,text:body.slice(0,500)});
 });return out.sort((a,b)=>b.at-a.at||b.id.localeCompare(a.id));
}
function pose(state,phase,assignment,event,side,elapsed){
 if(phase==='lift')return 'idle/front';
 if(phase==='handoff')return 'work/handoff';
 if(phase==='rest')return Math.floor(Math.max(0,elapsed)/3500)%2===0?'rest/drink':'work/read';
 if(event&&event.kind==='handoff')return side==='sender'?'work/handoff':'work/review';
 if(event&&event.kind==='report'&&side==='sender')return 'work/present';
 if(event&&(event.kind==='meeting'||event.kind==='approval'))return 'work/review';
 if(state==='working'||state==='assigned'){
  var s=String(assignment&&assignment.text||'');
  if(/검수|검토|review|qa|평가/i.test(s))return 'work/review';
  if(/조사|자료|읽기|분석|read/i.test(s))return 'work/read';
  if(/발표|보고|present/i.test(s))return 'work/present';
  return 'work/type';
 }
 return 'idle/front';
}
function participant(event,id){if(!event)return '';return event.from===id?'sender':event.to.includes(id)?'receiver':'';}
return {records,pose,participant};
});