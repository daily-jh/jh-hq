/* 통합 질문창 2단계: groups the owner's chat into question cards.
   Each owner message is a question; replies chained back to it (by leading #id label or [회신 #id])
   are filed under it, one row per AI. AIs named in the question who have not answered yet show as waiting.
   Pure grouping here; app.js renders. Relies on HQWorkspace.replyRefs/ownerThread. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQAskCards=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var mentionRe=/@\s*(GPT|지피티|제미나이|gemini|전체|all|피클\s?1|피클\s?2|pickle\s?1|pickle\s?2|클로드|claude|노션|노티|notion)(?![A-Za-z0-9_])/gi;
var aliases={gpt:'gpt','지피티':'gpt','제미나이':'gemini',gemini:'gemini','피클1':'pickle1',pickle1:'pickle1','피클2':'pickle2',pickle2:'pickle2','클로드':'claude',claude:'claude','노션':'notion','노티':'notion',notion:'notion'};
var ALL=['gpt','pickle1','pickle2','gemini','claude','notion'];
function asked(text){var s=String(text||''),out=[],m,re=new RegExp(mentionRe.source,mentionRe.flags);while((m=re.exec(s))){var k=m[1].toLowerCase().replace(/\s/g,'');if(k==='전체'||k==='all')return ALL.slice();var a=aliases[k];if(a&&out.indexOf(a)<0)out.push(a);}return out;}
// Question text without routing tags: "[개인 업무] [모델 요청: …] @피클1 @피클2 체험단" -> "체험단 …"
function questionText(text){return String(text||'').replace(/^\s*\[개인 업무\]\s*/,'').replace(/^\[모델 요청: [^\]\n]+\]\s*/,'').replace(new RegExp('^(?:\\s*'+mentionRe.source+'\\s*)+','i'),'').trim();}
// Answer text without the AI's own reply label: "[#651 · pickle2.life · 피클2] 본문" -> "본문"
function answerText(text){var s=String(text||'').trim();var head=/^[\[(][^\])\n]{0,160}[\])]\s*/.exec(s);if(head&&/#[0-9A-Za-z]/.test(head[0]))s=s.slice(head[0].length);return s.trim();}
function group(messages,owner,ws){
 owner=owner||'jihun';ws=ws||root.HQWorkspace;if(!ws||!ws.ownerThread)return [];
 var mine=ws.ownerThread(messages,owner),byId=new Map(),rootOf=new Map(),cards=[],byRoot=new Map();
 var list=(messages||[]).filter(function(m){return m&&mine.has(String(m.id));});
 if(list.every(function(m){return /^\d+$/.test(String(m.id));}))list.sort(function(a,b){return Number(a.id)-Number(b.id);});
 list.forEach(function(m){var id=String(m.id);byId.set(id,m);
  if(String(m.authorId)===owner){rootOf.set(id,id);var c={id:id,question:m,text:questionText(m.text),asked:asked(m.text),answers:[]};cards.push(c);byRoot.set(id,c);return;}
  var refs=ws.replyRefs(m.text).filter(function(r){return rootOf.has(r);}),r=refs.length?rootOf.get(refs[0]):null;
  if(!r){var c2={id:id,question:null,text:'',asked:[],answers:[{message:m,text:answerText(m.text)}]};cards.push(c2);rootOf.set(id,id);byRoot.set(id,c2);return;}
  rootOf.set(id,r);byRoot.get(r).answers.push({message:m,text:answerText(m.text)});});
 cards.forEach(function(c){var answered=new Set(c.answers.map(function(a){return String(a.message.authorId);}));c.waiting=c.asked.filter(function(a){return !answered.has(a);});c.answeredBy=Array.from(answered);});
 return cards;
}
return Object.freeze({group:group,asked:asked,questionText:questionText,answerText:answerText});
});
