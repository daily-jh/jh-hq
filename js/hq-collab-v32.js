/* Collaboration records are requests/replies, never execution or attendance evidence. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQCollab=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
function dayKey(at){var n=Date.parse(at);return Number.isFinite(n)?new Date(n+9*3600000).toISOString().slice(0,10):'';}
function dayLabel(key,now){if(!key)return '날짜 미확인';var d=new Date(key+'T00:00:00Z');return key.slice(0,4)+'년 '+Number(key.slice(5,7))+'월 '+Number(key.slice(8,10))+'일 ('+'일월화수목금토'[d.getUTCDay()]+')'+(key===dayKey(now)?' · 오늘':'');}
function refs(text){var out=[],seen=new Set(),re=/\[회신 #([A-Za-z0-9._:-]{1,120})\]/g,m;while((m=re.exec(String(text||''))))if(!seen.has(m[1])){seen.add(m[1]);out.push(m[1]);}return out;}
function replyIndex(messages){var out=Object.create(null);(messages||[]).forEach(function(m){refs(m.text).forEach(function(id){if(String(m.id)!==id)(out[id]||(out[id]=[])).push(m);});});return out;}
function meetingItems(messages){var all=messages||[],ids=new Set();all.forEach(function(m){if(m.room==='strategy'||/\[회의 요청\]/.test(String(m.text||'')))ids.add(String(m.id));});return all.filter(function(m){return ids.has(String(m.id))||refs(m.text).some(function(id){return ids.has(id);});}).slice(-30);}
function draft(kind,id,mention,title){var prefix=(mention?mention+' ':'')+'[업무 #'+String(id)+'] ';var t=String(title||'').replace(/\s+/g,' ').trim().slice(0,90);if(kind==='meeting')return prefix+'[회의 요청] '+t+'\n협의 안건: \n참여 요청 대상: \n회신 요청: ';if(kind==='handoff')return prefix+'[업무 인계] '+t+'\n인계 대상(@멘션): \n완료 사항: \n남은 작업·자료: ';throw Error('unknown collaboration kind');}
function meetingScene(members,messages,now,known,demo){
 var order=['jihun','gpt','pickle1','pickle2','claude','notion','gemini'];
 var seen=new Set(),people=(members||[]).filter(m=>m&&m.id&&!m.scenePlaceholder&&!seen.has(m.id)&&seen.add(m.id));
 var log=meetingItems(messages).filter(m=>m&&m.id&&(demo||!/^msg_|^srv_/.test(String(m.id)))).slice().sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
 var actual=known?people.filter(m=>m.status==='meeting').sort((a,b)=>(order.includes(a.id)?order.indexOf(a.id):99)-(order.includes(b.id)?order.indexOf(b.id):99)||String(a.id).localeCompare(String(b.id))):[],speakers=[];
 if(known)log.slice().reverse().forEach(m=>{var age=now-Date.parse(m.at);if(age>=0&&age<=300000&&m.authorId&&m.authorId!=='system'&&!/^\s*\[ACK\b/i.test(String(m.text||''))&&!speakers.some(x=>x.id===m.authorId)){speakers.push({id:m.authorId,text:String(m.text||'').slice(0,160),at:m.at});}});
 return {attendees:actual,speakers:speakers.slice(0,7),count:known?actual.length:null,demo:!!demo,known:!!known,log:log};
}
return Object.freeze({dayKey,dayLabel,refs,replyIndex,meetingItems,draft,meetingScene});
});