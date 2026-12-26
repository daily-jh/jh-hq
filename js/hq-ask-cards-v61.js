/* 통합 질문창 2단계: groups the owner's chat into question cards.
   Each owner message is a question; replies chained back to it (by leading #id label or [회신 #id])
   are filed under it, one row per AI. AIs named in the question who have not answered yet show as waiting.
   Pure grouping here; app.js renders. Relies on HQWorkspace.replyRefs/ownerThread. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQAskCards=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var mentionRe=/@\s*(GPT|지피티|이음|제미나이|제미니|제미|gemini|전체|all|아리|피클\s?1|피클\s?2|피클(?!\s?[12])|pickle\s?1|pickle\s?2|클로드|클로|claude|노션|노티|notion|뮤즈|muse)(?![A-Za-z0-9_])/gi;
var aliases={gpt:'gpt','지피티':'gpt','이음':'gpt','제미나이':'gemini','제미니':'gemini','제미':'gemini',gemini:'gemini','아리':'pickle1','피클1':'pickle1',pickle1:'pickle1','피클':'pickle2','피클2':'pickle2',pickle2:'pickle2','클로드':'claude','클로':'claude',claude:'claude','노션':'notion','노티':'notion',notion:'notion','뮤즈':'muse',muse:'muse'};
var ALL=['gpt','pickle1','pickle2','gemini','claude','notion'];
function asked(text){var s=String(text||''),out=[],m,re=new RegExp(mentionRe.source,mentionRe.flags);while((m=re.exec(s))){var k=m[1].toLowerCase().replace(/\s/g,'');if(k==='전체'||k==='all')return ALL.slice();var a=aliases[k];if(a&&out.indexOf(a)<0)out.push(a);}return out;}
// Question text without routing tags: "[개인 업무] [모델 요청: …] @피클1 @피클2 체험단" -> "체험단 …"
function questionText(text){return String(text||'').replace(/^\s*\[개인 업무\]\s*/,'').replace(/^\[모델 요청: [^\]\n]+\]\s*/,'').replace(new RegExp('^(?:\\s*'+mentionRe.source+'\\s*)+','i'),'').trim();}
// Answer text without the AI's own reply label: "[#651 · pickle2.life · 피클2] 본문" -> "본문"
function answerText(text){var s=String(text||'').trim().replace(/^\[개인 업무\]\s*/,'').replace(/^\[자동응답[^\]\n]{0,20}\]\s*/,'').replace(new RegExp('^(?:\\s*'+mentionRe.source+'\\s*)+','i'),'').trim();for(var i=0;i<2;i++){var head=/^(?:\[[^\]\n]{0,160}\]|\([^)\n]{0,160}\))\s*/.exec(s);if(head&&/#[0-9A-Za-z]/.test(head[0]))s=s.slice(head[0].length);else break;}return s.trim();}
// 3단계: the owner's follow-ups ("[회신 #651] …", "[종합 요청 #651] …") join the card they point at instead of opening a new one.
// A summary is the reply whose own label says 종합 after a 종합 request on that card.
var sumReqRe=/\[종합 요청 #([0-9A-Za-z._:-]{1,120})\]/;
// 4단계: "[질문 취소 #651] …" from the owner cancels that card on every device (AIs see it too).
var cancelRe=/\[질문 취소 #([0-9A-Za-z._:-]{1,120})\]/;
// V6.4 P0-4: "[질문 완료|보류|다시진행 #651]" updates the thread status across devices.
var statusRe=/\[질문 (완료|보류|다시진행) #([0-9A-Za-z._:-]{1,120})\]/;
// V6.51 AI 토론: the owner's "[토론 #651 · Claude→Gemini] …" opens a bounded AI-to-AI debate on card 651;
// AI replies carry "[토론 #651]" and file back under the same card (marked as debate turns).
var debateRe=/^\[토론 #([0-9A-Za-z._:-]{1,120})(?:\s*[·:]?\s*[^\]\n]{0,80})?\]\s*/;
var debateTagRe=/^(?:\[자동응답[^\]\n]{0,20}\]\s*)?\[토론 #/;
// 비서실 글로는 깨울 수 없어 직접 불러야 하는 AI(config/owners.json 의 wake: manual). 답이 오면 붙이되 기다리지는 않는다.
var CALL_ONLY=['gpt','notion'];
var DEBATE_MAX=6;
var debateNames={claude:'Claude',gemini:'Gemini',gpt:'GPT',pickle1:'피클1',pickle2:'피클2'};
var DEBATE_LIVE=['claude','gemini'];
function debateDraft(c,order){var a=debateNames[order[0]]||order[0],b=debateNames[order[1]]||order[1];return '[토론 #'+c.id+' · '+a+'→'+b+'] 이 질문을 두고 '+a+', '+b+' 두 분이 의견을 주고받아 주세요. 먼저 '+a+' 의견을 내고 '+b+'에게 물어보면 됩니다. 합의하면 "결론:"으로 정리해 주세요.';}
// "토론 @클로 @제미 주제" typed in the web panel, same as in Slack. Null when it is an ordinary question.
// The topic is posted first without a call; bare "클로드/제미나이" in it would wake the responders, so use the short names.
function debateCommand(text,ws){
 ws=ws||root.HQWorkspace;var h=/^\s*토론(?=[\s:@])\s*:?\s*([\s\S]+)$/.exec(String(text||''));if(!h)return null;
 var order=ws.mentionedAccounts(h[1]);if(order.length<2)return null;
 if(order.length>2||order.some(function(k){return DEBATE_LIVE.indexOf(k)<0;}))throw Error('바로 토론할 수 있는 AI는 클로와 제미예요. "토론 @클로 @제미 주제"로 써 주세요.');
 var topic=h[1].replace(new RegExp(mentionRe.source,'gi'),' ').replace(/클로드|claude/gi,'클로').replace(/제미나이|제미니|gemini/gi,'제미').replace(/[ \t]+/g,' ').trim();
 if(!topic)throw Error('토론할 주제를 함께 써 주세요.');
 return {order:order,topic:topic};
}
function isSummaryLabel(text){var h=/^(?:\[[^\]\n]{0,160}\]|\([^)\n]{0,160}\))/.exec(String(text||'').trim());return !!(h&&/종합/.test(h[0]));}
// V6.72 카드 맨 위 요약과 단계. AI를 새로 부르지 않고 이미 온 글에서만 뽑는다.
// 자동응답기가 실패·한도 안내로 남긴 글(responder-core failText / cap notice)은 의견으로 세지 않는다.
var failRe=/^(?:지금은 답을 만들지 못했어요|개인정보로 보이는 내용이 있어 Gemini로 보내지 않았어요|오늘 .{1,20} 자동응답 한도\()/;
function isFailText(text){return failRe.test(String(text||'').trim());}
var LINE_MAX=90;
function firstLine(text){
 var s=String(text||'').split('\n').map(function(l){return l.replace(/^\s*(?:#{1,6}\s+|[-*•]\s+|>\s*)+/,'').replace(/\*\*|`/g,'').trim();}).filter(Boolean)[0]||'';
 s=s.replace(/^결론\s*[:：]\s*/,'');
 var m=/^.{4,}?[^\d\s][.!?。](?=\s|$)/.exec(s);if(m)s=m[0];
 return s.length>LINE_MAX?s.slice(0,LINE_MAX-1).replace(/\s+\S*$/,'')+'…':s;
}
// 종합 답과 토론 결론 중 더 늦게 온 것. 둘 다 없으면 마지막 내 글 뒤에 온 답이 2명 이상일 때 AI별 첫 문장.
// folded = 접어 둘 글, rest = 그 뒤에 새로 와서 펼쳐 둘 글.
function brief(c){
 var top=null;c.entries.forEach(function(e){if(e.conclusion)top={kind:'conclusion',answer:e};});
 if(c.summary&&(!top||c.summary.seq>top.answer.seq))top={kind:'summary',answer:c.summary};
 if(top){top.folded=c.entries.filter(function(e){return e.seq<=top.answer.seq;});top.rest=c.entries.filter(function(e){return e.seq>top.answer.seq;});return top;}
 var from=0;c.entries.forEach(function(e,i){if(e.kind!=='answer')from=i+1;});
 var last=new Map();c.entries.slice(from).forEach(function(e){if(isFailText(e.text))return;var line=firstLine(e.text),who=String(e.message.authorId);if(line){last.delete(who);last.set(who,{who:who,line:line});}});
 return last.size<2?null:{kind:'lines',lines:Array.from(last.values()),folded:c.entries.slice(),rest:[]};
}
// 답 모으기 → 의견 맞추기 → 결론. 실제로 온 글로만 정한다. AI 한 명에게만 물은 질문은 단계가 없어 null.
function stage(c,waiting){
 waiting=waiting||[];var got=new Set(),failed=new Set();
 c.answers.forEach(function(a){var w=String(a.message.authorId);if(isFailText(a.text)){if(!got.has(w))failed.add(w);}else{got.add(w);failed.delete(w);}});
 if(c.asked.length<2&&got.size<2&&!c.debate&&!c.summaryRequest)return null;
 var n=got.size,f=failed.size,first={name:'답 모으기',state:waiting.length?'now':n?'done':'off',note:waiting.length?n+'/'+(n+f+waiting.length):n?n+'명':'답 없음'};
 if(f)first.note+=' · 실패 '+f;
 var mid={name:'의견 맞추기',state:'off',note:''},end={name:'결론',state:'off',note:''},b=brief(c),at=b&&b.answer?b.answer.seq:-1;
 var d=c.debate&&c.debate.seq>at?c.debate:null,sr=c.summaryRequest&&!c.summary?c.summaryRequest:null;
 if(d&&(!sr||d.seq>c.summaryRequestSeq)){mid.name='토론';if(d.turns>=DEBATE_MAX){mid.state='done';mid.note='결론 없이 끝남';}else{mid.state='now';mid.note=d.turns?d.turns+'/'+DEBATE_MAX:'첫 의견 대기';}}
 else if(sr){mid.name='종합';mid.state='now';mid.note='답 대기';}
 else if(at>=0){mid.name=b.kind==='summary'?'종합':'토론';mid.state='done';end.state='done';end.note='나옴';}
 return [first,mid,end];
}
function group(messages,owner,ws){
 owner=owner||'jihun';ws=ws||root.HQWorkspace;if(!ws||!ws.ownerThread)return [];
 var mine=ws.ownerThread(messages,owner),rootOf=new Map(),cards=[],byRoot=new Map();
 var list=(messages||[]).filter(function(m){return m&&mine.has(String(m.id));});
 if(list.every(function(m){return /^\d+$/.test(String(m.id));}))list.sort(function(a,b){return Number(a.id)-Number(b.id);});
 function card(id,q,text,askedList){var c={id:id,question:q,text:text,asked:askedList,answers:[],entries:[],summaryRequest:null,summary:null,cancelled:null,debate:null,status:'active'};cards.push(c);byRoot.set(id,c);return c;}
 list.forEach(function(m,seq){var id=String(m.id);
  if(String(m.authorId)===owner){
   var body=questionText(m.text),sr=sumReqRe.exec(body),cx=cancelRe.exec(body),sx=statusRe.exec(body),refs=(cx?[cx[1]]:sx?[sx[2]]:sr?[sr[1]]:[]).concat(ws.replyRefs(body)).filter(function(r){return rootOf.has(r);});
   if(refs.length){var c0=byRoot.get(rootOf.get(refs[0]));rootOf.set(id,c0.id);if(cx){c0.cancelled=m;return;}if(sx){c0.status=sx[1]==='완료'?'done':sx[1]==='보류'?'hold':'active';return;}var dx=debateRe.test(body),follow=body.replace(/^\[(?:회신|종합 요청) #[^\]]+\]\s*/,'').replace(debateRe,'');if(sr){c0.summaryRequest=m;c0.summaryRequestSeq=seq;}if(dx)c0.debate={message:m,turns:0,seq:seq};c0.entries.push({seq:seq,kind:sr?'summary-request':dx?'debate':'ask',message:m,text:follow});asked(m.text).forEach(function(a){if(c0.asked.indexOf(a)<0)c0.asked.push(a);});return;}
   rootOf.set(id,id);card(id,m,body,asked(m.text));return;}
  var rs=ws.replyRefs(m.text).filter(function(r){return rootOf.has(r);}),r=rs.length?rootOf.get(rs[0]):null,a={kind:'answer',seq:seq,message:m,text:answerText(m.text),debate:debateTagRe.test(String(m.text||'').trim())};
  /* 번호표(#id)를 못 다는 AI(웹 화면으로만 쓰는 Gemini 등)의 답: 그 AI를 불렀는데 아직 답이 없는 가장 최근 질문에 붙인다. */
  if(!r){var who=String(m.authorId);for(var k=cards.length-1;k>=0;k--){var ck=cards[k];if(!ck.question||ck.asked.indexOf(who)<0)continue;if(ck.answers.some(function(x){return String(x.message.authorId)===who;}))continue;r=ck.id;break;}}
  if(!r){var c2=card(id,null,'',[]);c2.answers.push(a);c2.entries.push(a);rootOf.set(id,id);return;}
  rootOf.set(id,r);var c=byRoot.get(r);
  /* 자동응답기 답은 "[자동응답] (#종합요청 답변) …"으로 시작해 종합 표시가 맨 앞에 없다. 종합 요청 글에 달린 답이면 종합으로 본다. */
  if(c.summaryRequest&&!c.summary&&!a.debate&&!isFailText(a.text)&&(isSummaryLabel(m.text)||/^\[자동응답/.test(String(m.text||'').trim())&&rs[0]===String(c.summaryRequest.id))){a.kind='summary';c.summary=a;return;}
  if(a.debate&&c.debate){c.debate.turns++;if(c.debate.turns>1&&/^[\s*]*결론/.test(a.text)){c.debate.concluded=true;a.conclusion=true;}}
  c.answers.push(a);c.entries.push(a);});
 cards.forEach(function(c){var answered=new Set(c.answers.map(function(a){return String(a.message.authorId);}));if(c.summary)answered.add(String(c.summary.message.authorId));c.waiting=c.asked.filter(function(a){return !answered.has(a);});c.answeredBy=Array.from(new Set(c.answers.map(function(a){return String(a.message.authorId);})));});
 return cards;
}
// Draft for asking one AI to combine a card's answers. Starts with the card's own id so the reply files back here.
// Draft telling the AIs a card is cancelled; group() files it back as the card's cancel mark.
function cancelDraft(c){return '[질문 취소 #'+c.id+'] 이 질문은 취소했어요. 답하지 않아도 됩니다.';}
function statusDraft(c,st){var lbl=st==='done'?'완료':st==='hold'?'보류':'다시진행';return '[질문 '+lbl+' #'+c.id+']';}
// 이름을 그대로 쓰면 받는 AI 말고도 깨어나므로(응답기는 본문의 Claude·Gemini 이름에도 답한다) 짧은 이름으로 바꾼다.
function summaryDraft(c,name){var refs=c.answers.filter(function(a){return !isFailText(a.text);}).map(function(a){return '#'+a.message.id+' '+String(name(a.message.authorId)).replace(/클로드|claude/gi,'클로').replace(/제미나이|제미니|gemini/gi,'제미');}).join(', ');return '[종합 요청 #'+c.id+'] 이 질문에 온 답('+refs+')을 지훈 님이 바로 쓸 수 있게 한 답으로 종합해 주세요. 첫 줄은 [#'+c.id+' · 종합]으로 시작하고, 핵심만 "• "로 시작하는 세 줄로 적어 주세요. 답끼리 다른 점이 있으면 마지막에 "다른 점:" 줄로 따로 적어 주세요.';}
// Splits a summary into the combined answer and its "다른 점:" lines.
function splitSummary(text){var s=String(text||''),i=s.search(/(^|\n)\s*(?:\*\*)?다른 점\s*(?:\*\*)?\s*[:：]/);if(i<0)return {body:s.trim(),diff:''};return {body:s.slice(0,i).trim(),diff:s.slice(i).replace(/^\s*(?:\*\*)?다른 점\s*(?:\*\*)?\s*[:：]\s*/,'').trim()};}
return Object.freeze({group:group,CALL_ONLY:CALL_ONLY,brief:brief,stage:stage,firstLine:firstLine,isFailText:isFailText,debateCommand:debateCommand,asked:asked,debateDraft:debateDraft,debateNames:debateNames,DEBATE_LIVE:DEBATE_LIVE,DEBATE_MAX:DEBATE_MAX,questionText:questionText,answerText:answerText,summaryDraft:summaryDraft,cancelDraft:cancelDraft,statusDraft:statusDraft,splitSummary:splitSummary,isSummaryLabel:isSummaryLabel});
});
