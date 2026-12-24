/* 지훈이 쓰는 세 화면의 데이터 정리와 그리기.
   - 오늘(viewDaily 맨 위): 아리의 최신 아침 브리핑에서 '지훈 님 확인 대기'와 일정을 먼저 보여 준다.
   - 맡긴 일(viewAsks): 질문 카드를 '확인할 답 / 기다리는 중 / 답 받음 / 끝남'으로 나눈다.
   - 결과함(viewReports의 첫 칸): AI가 남긴 답과 보고를 다시 찾는다.
   모두 이미 온 비서실 글에서만 만든다. AI를 새로 부르지 않고 서버에 쓰지 않는다.
   /api/state 는 최근 글 100개만 주므로 지난 글은 GET /api/messages 로 500개까지 따로 읽는다. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQOwnerPages=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var OWNER='jihun',HISTORY=500,DAY=86400000;
var NAMES={pickle1:'아리',pickle2:'피클',claude:'클로',gemini:'제미',gpt:'이음',notion:'노티',muse:'뮤즈',jihun:'지훈'};
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function name(id){return NAMES[id]||String(id||'비서실');}
function kst(at){var n=Date.parse(at);return Number.isFinite(n)?new Date(n+9*3600000).toISOString():'';}
function when(at,now){var k=kst(at);if(!k)return '시각 미확인';var today=new Date(now+9*3600000).toISOString().slice(0,10);return (k.slice(0,10)===today?'오늘 ':Number(k.slice(5,7))+'/'+Number(k.slice(8,10))+' ')+k.slice(11,16);}
/* 이스케이프를 먼저 하고 굵게·코드·https 주소만 살린다. 문장 끝 부호와 괄호는 주소에서 뺀다. */
function rich(text){return esc(text).replace(/`([^`\n]+)`/g,'<code>$1</code>').replace(/\*\*([^*\n]+?)\*\*/g,'<b>$1</b>')
 .replace(/https:\/\/(?:(?!&(?:lt|gt|quot|#39);)[^\s<>()])+/g,function(u){var tail=(/[.,;:!?·]+$/.exec(u)||[''])[0],url=u.slice(0,u.length-tail.length);return '<a href="'+url+'" target="_blank" rel="noopener noreferrer">'+url+'</a>'+tail;});}

/* ── 아침 브리핑 ── */
function isBriefing(m){return !!m&&m.authorId==='pickle1'&&/^\[일일 보고[^\]]*\]/.test(String(m.text||'').trim())&&/아침 브리핑/.test(String(m.text).slice(0,200));}
function splitWaits(lines){
 var out=[];lines.forEach(function(l){
  var s=l.replace(/^\s*[-•]\s*/,'').trim();if(!s)return;
  var parts=/^\d{1,2}\)\s/.test(s)?s.split(/(?:^|\s)\d{1,2}\)\s+/):s.split(/\s+·\s+/);
  parts.forEach(function(p){p=p.trim();if(p)out.push(p);});});
 return out;
}
function parseBriefing(messages,now){
 var m=(messages||[]).filter(isBriefing).sort(function(a,b){return String(a.at).localeCompare(String(b.at));}).pop();if(!m)return null;
 var sections=[],cur=null;
 String(m.text).split('\n').forEach(function(l){var h=/^\s*■\s*(.+)$/.exec(l);if(h){cur={title:h[1].trim(),lines:[]};sections.push(cur);return;}
  if(cur&&l.trim()&&!/^사례관리·개인정보 원문은/.test(l.trim()))cur.lines.push(l.trim());});
 var w=sections.filter(function(s){return /확인 대기/.test(s.title);})[0],plan=sections.filter(function(s){return /일정/.test(s.title);})[0];
 return {id:String(m.id),at:m.at,today:kst(m.at).slice(0,10)===new Date(now+9*3600000).toISOString().slice(0,10),
  waits:w?splitWaits(w.lines):[],plan:plan||null,rest:sections.filter(function(s){return s!==w&&s!==plan;})};
}

/* ── 맡긴 일 ── */
/* 답 안에서 지훈에게 되묻거나 결정을 부탁한 표현. 추정이므로 화면에서는 '확인할 답'이라고만 부른다. */
var needRe=/(?:알려|골라|정해|선택해|말씀해|확인해|보내|회신해|결정해|승인해)\s?주(?:시면|세요|실|십시오)|(?:회신|결정|승인)\s?부탁|\?\s*$/;
function needsOwner(text){return String(text||'').split('\n').map(function(l){return l.trim();}).filter(Boolean).slice(-2).some(function(l){return needRe.test(l);});}
/* 질문 제목: 슬랙 표시와 앞쪽 부름말은 뺀다. */
function cleanTitle(text){return String(text||'').replace(/^\s*\[슬랙\]\s*/,'').replace(/^(?:\s*@[^\s@]+)+\s*/,'').replace(/\s+/g,' ').trim();}
/* 사람마다 '마지막으로 부른 글'이 '마지막 답'보다 뒤면 기다리는 중. 같은 AI를 다시 부른 추가 질문도 센다. */
function pending(c,asked,callOnly,fail){
 var req=new Map(),ans=new Map(),seqs=c.entries.concat(c.summary?[c.summary]:[]).slice().sort(function(a,b){return a.seq-b.seq;});
 (c.question?asked(c.question.text):[]).forEach(function(id){req.set(id,-1);});
 seqs.forEach(function(e){if(e.kind==='answer'||e.kind==='summary'){ans.set(String(e.message.authorId),{seq:e.seq,fail:fail(e.text)});return;}asked(e.message.text).forEach(function(id){req.set(id,e.seq);});});
 return Array.from(req.keys()).filter(function(id){var a=ans.get(id);return callOnly.indexOf(id)<0&&(!a||a.seq<req.get(id));});
}
function askRows(cards,opts){
 var A=opts.ask;
 return (cards||[]).filter(function(c){return c.question;}).map(function(c){
  var state=opts.status(c),off=!!c.cancelled||opts.hidden(c),wait=off||state!=='active'?[]:pending(c,A.asked,A.CALL_ONLY,A.isFailText).filter(function(id){return !opts.skipped(c.id,id);});
  var all=c.entries.concat(c.summary?[c.summary]:[]).sort(function(a,b){return a.seq-b.seq;}),lastE=all[all.length-1]||null,answers=all.filter(function(e){return (e.kind==='answer'||e.kind==='summary')&&!A.isFailText(e.text);}),last=answers[answers.length-1]||null;
  var lane=off||state==='done'||state==='hold'?'done':wait.length?'wait':!last?'wait':lastE&&lastE===last&&needsOwner(last.text)?'check':'got';
  var called=lane==='wait'&&!wait.length;
  return {id:c.id,lane:lane,badge:off?'취소':state==='hold'?'보류':state==='done'?'완료':lane==='wait'?(called?'직접 불러야 함':'기다리는 중'):lane==='check'?'확인할 답':'답 받음',
   title:cleanTitle(c.text)||'(내용 없음)',asked:c.asked,waiting:wait,late:wait.length>0&&opts.now-Date.parse(all.filter(function(e){return e.kind!=='answer'&&e.kind!=='summary';}).reduce(function(at,e){return e.message.at;},c.question.at))>DAY,
   at:lastE?lastE.message.at:c.question.at,askedAt:c.question.at,last:last,entries:all,line:last?A.firstLine(last.text):''};
 }).sort(function(a,b){return String(b.at).localeCompare(String(a.at));});
}

/* ── 결과함 ── */
function resultRows(messages,ask,cards){
 var titles=new Map();(cards||[]).forEach(function(c){c.entries.concat(c.summary?[c.summary]:[]).forEach(function(e){if(c.question)titles.set(String(e.message.id),cleanTitle(c.text));});});
 return (messages||[]).filter(function(m){if(!m||m.authorId===OWNER||m.authorId==='system'||!NAMES[m.authorId])return false;var t=String(m.text||'').trim(),b=ask.answerText(t);
  return !/^\[ACK\b/i.test(t)&&!/\[인계→[a-z0-9]+\]/.test(t)&&!ask.isFailText(b)&&b.length>=40;}).map(function(m){
  var brief=isBriefing(m),body=brief?String(m.text).trim():ask.answerText(m.text),q=titles.get(String(m.id))||'';
  return {id:String(m.id),who:m.authorId,at:m.at,brief:brief,question:q,title:brief?kst(m.at).slice(5,10).replace('-','/')+' 아침 브리핑':ask.firstLine(body)||q||'제목 없음',line:q?'질문: '+q:'',text:body,links:(body.match(/https:\/\//g)||[]).length};
 }).sort(function(a,b){return String(b.at).localeCompare(String(a.at));});
}
function filterResults(rows,q,who){var words=String(q||'').toLowerCase().split(/\s+/).filter(Boolean);return rows.filter(function(r){if(who==='brief'?!r.brief:who&&(r.who!==who||r.brief))return false;var hay=(r.title+' '+r.question+' '+r.text+' '+name(r.who)).toLowerCase();return words.every(function(w){return hay.indexOf(w)>=0;});});}
function mergeMessages(old,live){var by=new Map();(old||[]).concat(live||[]).forEach(function(m){if(m&&m.id!=null)by.set(String(m.id),m);});return Array.from(by.values()).sort(function(a,b){return String(a.at).localeCompare(String(b.at));});}

/* ── 화면 ── */
function briefingHTML(b,done,now){
 if(!b)return '<section class="own-card"><h2>아침 브리핑</h2><p class="own-empty">받은 글 안에 아침 브리핑이 없어요. 아리가 올리면 여기에 보여요.</p></section>';
 var left=b.waits.filter(function(w,i){return !done[b.id+':'+i];}).length;
 return (b.today?'':'<p class="own-note is-old" role="status">오늘 브리핑이 아직 없어요. '+esc(when(b.at,now))+'에 온 브리핑을 보여 드려요.</p>')+
 '<section class="own-card"><header><h2>확인할 일 <small>'+left+'건</small></h2><span>아리 브리핑 · '+esc(when(b.at,now))+'</span></header>'+
 (b.waits.length?'<ul class="own-checks">'+b.waits.map(function(w,i){var k=b.id+':'+i,on=!!done[k];return '<li><label class="'+(on?'is-on':'')+'"><input type="checkbox" data-own-check="'+esc(k)+'"'+(on?' checked':'')+'><span>'+rich(w)+'</span></label></li>';}).join('')+'</ul><p class="own-hint">체크는 이 기기에만 남아요. 노션 할 일은 바뀌지 않아요.</p>':'<p class="own-empty">브리핑에 확인할 일이 없어요.</p>')+'</section>'+
 (b.plan?'<section class="own-card"><header><h2>'+esc(b.plan.title)+'</h2></header><ul class="own-lines">'+b.plan.lines.map(function(l){return '<li>'+rich(l.replace(/^[-•]\s*/,''))+'</li>';}).join('')+'</ul></section>':'')+
 (b.rest.length?'<details class="own-card own-more" data-own-open="brief-rest"><summary>브리핑 나머지 보기 <small>'+esc(b.rest.map(function(s){return s.title;}).join(', '))+'</small></summary>'+b.rest.map(function(s){return '<h3>'+esc(s.title)+'</h3><ul class="own-lines">'+s.lines.map(function(l){return '<li>'+rich(l.replace(/^[-•]\s*/,''))+'</li>';}).join('')+'</ul>';}).join('')+'</details>':'');
}
var LANES=[['all','전체'],['check','확인할 답'],['wait','기다리는 중'],['got','답 받음'],['done','끝남']];
var EMPTY={all:'아직 맡긴 일이 없어요. 내 비서 채팅에서 AI를 불러 물어보세요.',check:'확인할 답이 없어요.',wait:'기다리는 답이 없어요.',got:'답만 받고 남아 있는 일이 없어요.',done:'끝낸 일이 없어요.'};
function asksHTML(rows,lane,now,live){
 var n={all:0,check:0,wait:0,got:0,done:0};rows.forEach(function(r){n[r.lane]++;if(r.lane!=='done')n.all++;});
 var list=rows.filter(function(r){return lane==='all'?r.lane!=='done':r.lane===lane;});if(lane==='all'){var order={check:0,wait:1,got:2};list=list.slice().sort(function(a,b){return order[a.lane]-order[b.lane];});}
 return '<div class="own-chips" role="group" aria-label="맡긴 일 상태">'+LANES.map(function(l){return '<button type="button" data-own-lane="'+l[0]+'" aria-pressed="'+(l[0]===lane)+'">'+l[1]+' <b>'+n[l[0]]+'</b></button>';}).join('')+'</div>'+
 (list.length?'<div class="own-list">'+list.map(function(r){
  var sub=r.waiting.length?r.waiting.map(name).join(', ')+' 답 기다리는 중'+(r.late?' · 하루 넘음':''):r.last?name(r.last.message.authorId)+': '+r.line:'직접 불러야 답하는 AI예요';
  return '<details class="own-row" data-own-open="ask-'+esc(r.id)+'"><summary><span class="own-badge is-'+r.lane+'">'+esc(r.badge)+'</span><span class="own-main"><b>'+esc(r.title.length>110?r.title.slice(0,109)+'…':r.title)+'</b><small'+(r.late?' class="is-late"':'')+'>'+esc(sub)+'</small></span><time>'+esc(when(r.at,now))+'</time></summary><div class="own-body">'+
   r.entries.map(function(e){var mine=e.kind!=='answer'&&e.kind!=='summary';return '<section class="'+(mine?'is-mine':'')+'"><header><b>'+esc(mine?'내가 이어서 쓴 글':name(e.message.authorId))+'</b><time>'+esc(when(e.message.at,now))+'</time></header><div class="own-text">'+rich(e.text)+'</div></section>';}).join('')+
   '<div class="own-acts">'+(live&&r.lane!=='done'?'<button type="button" class="is-main" data-own-act="follow" data-id="'+esc(r.id)+'">이어서 묻기</button>'+(r.waiting.length?'<button type="button" data-own-act="again" data-id="'+esc(r.id)+'">다시 부르기</button>':''):'')+
   (r.badge==='취소'?'':'<button type="button" data-own-act="'+(r.lane==='done'?'active':'done')+'" data-id="'+esc(r.id)+'">'+(r.lane==='done'?'다시 진행':'완료')+'</button>')+'</div></div></details>';}).join('')+'</div>':'<p class="own-empty">'+EMPTY[lane]+'</p>');
}
function resultsHTML(rows,ui,now){
 var who=['brief'].concat(Object.keys(NAMES).filter(function(k){return k!==OWNER&&rows.some(function(r){return r.who===k&&!r.brief;});})),list=filterResults(rows,ui.q,ui.who),shown=list.slice(0,ui.max);
 return '<div class="own-chips" role="group" aria-label="누가 쓴 글"><button type="button" data-own-who="" aria-pressed="'+!ui.who+'">전체</button>'+who.map(function(k){return '<button type="button" data-own-who="'+k+'" aria-pressed="'+(ui.who===k)+'">'+(k==='brief'?'아침 브리핑':esc(name(k)))+'</button>';}).join('')+'</div><p class="own-hint" role="status">'+list.length+'건'+(ui.q?' 찾음':'')+'</p>'+
 (shown.length?'<div class="own-list">'+shown.map(function(r){return '<details class="own-row" data-own-open="res-'+esc(r.id)+'"><summary><span class="own-badge">'+esc(name(r.who))+'</span><span class="own-main"><b>'+esc(r.title.length>110?r.title.slice(0,109)+'…':r.title)+'</b>'+(r.line?'<small>'+esc(r.line)+'</small>':'')+'</span><time>'+(r.links?'링크 '+r.links+' · ':'')+esc(when(r.at,now))+'</time></summary><div class="own-body"><section><div class="own-text">'+rich(r.text)+'</div></section></div></details>';}).join('')+'</div>'+(list.length>shown.length?'<button type="button" class="own-moreb" data-own-more>더 보기 ('+(list.length-shown.length)+'건 남음)</button>':''):'<p class="own-empty">'+(ui.q||ui.who?'찾는 글이 없어요. 다른 낱말이나 전체로 찾아보세요.':'받은 답이 아직 없어요.')+'</p>');
}

var bridge=null,state=null,history=[],histAt=0,histBusy=false,histError=false,lane='all',ui={q:'',who:'',max:30},opened={},rows=[];
var CHECK_KEY='hq-brief-checks-v1';
function checks(){try{return JSON.parse(root.localStorage.getItem(CHECK_KEY)||'{}')||{};}catch(e){return {};}}
function setCheck(k,on){var v=checks(),keep={};Object.keys(v).slice(-60).forEach(function(x){keep[x]=v[x];});if(on)keep[k]=1;else delete keep[k];try{root.localStorage.setItem(CHECK_KEY,JSON.stringify(keep));}catch(e){}}
function office(){try{var c=JSON.parse(root.localStorage.getItem('pickle-hq:config:v1')||'{}'),o=c.office||{};return c.mode==='office_api'&&o.baseUrl&&o.key?{base:String(o.baseUrl).replace(/\/+$/,''),key:String(o.key)}:null;}catch(e){return null;}}
function loadHistory(){
 var c=office();if(!c||histBusy||!state||(histAt&&Date.now()-histAt<300000))return;
 var last=state.messages.reduce(function(n,m){return /^\d+$/.test(String(m.id))?Math.max(n,Number(m.id)):n;},0);if(!last)return;
 histBusy=true;histAt=Date.now();
 root.fetch(c.base+'/api/messages?since='+Math.max(0,last-HISTORY)+'&limit='+HISTORY,{headers:{'x-api-key':c.key}}).then(function(r){if(!r.ok)throw Error('HTTP '+r.status);return r.json();}).then(function(j){
  var list=Array.isArray(j)?j:j&&j.messages;if(!Array.isArray(list))throw Error('형식 미확인');var now=office();if(!now||now.base!==c.base||now.key!==c.key){history=[];histAt=0;return;}
  history=list.filter(function(m){return m&&m.id!=null;}).map(function(m){return {id:String(m.id),authorId:String(m.sender||'system'),text:String(m.text||''),at:m.created_at,room:m.room||'',mentions:m.mentions||[]};});histError=false;
 }).catch(function(){histError=true;}).then(function(){histBusy=false;paint();});
}
function put(host,html){if(!host||host._html===html)return;host._html=html;host.innerHTML=html;Array.prototype.forEach.call(host.querySelectorAll('[data-own-open]'),function(n){if(opened[n.dataset.ownOpen])n.open=true;});}
function paint(){
 var d=root.document,A=root.HQAskCards;if(!d||!state||!bridge||!A)return;
 var known=bridge.known(),now=Date.now(),msgs=mergeMessages(office()?history:[],state.messages),cards=A.group(msgs,OWNER,root.HQWorkspace);
 var note=!known?'<p class="own-note is-old" role="status">서버에 연결되지 않아 이 기기에 있는 예시 기록만 보여요.</p>':histError?'<p class="own-note is-old" role="status">지난 글을 읽지 못해 최근 글 100개에서만 보여요.</p>':'';
 rows=askRows(cards,{ask:A,status:bridge.status,hidden:bridge.hidden,skipped:bridge.skipped,now:now});
 put(d.getElementById('ownToday'),note+briefingHTML(parseBriefing(msgs,now),checks(),now));
 put(d.getElementById('ownAsks'),note+asksHTML(rows,lane,now,known));
 put(d.getElementById('ownResults'),note+resultsHTML(resultRows(msgs,A,cards),ui,now));
 var n=rows.filter(function(r){return r.lane==='check';}).length;
 Array.prototype.forEach.call(d.querySelectorAll('.v54-dock-links [data-dock-view="asks"]'),function(b){var s=b.querySelector('.hq-tab-n');if(!s){s=d.createElement('span');s.className='hq-tab-n';b.append(s);}if(s.textContent!==String(n))s.textContent=String(n);s.hidden=!n;b.setAttribute('aria-label',n?'맡긴 일, 확인할 답 '+n+'건':'맡긴 일');});
}
function render(next,hooks){state=next;bridge=hooks;loadHistory();paint();}
function start(){
 var d=root.document;if(!d||d.documentElement.dataset.ownPages)return;d.documentElement.dataset.ownPages='1';
 d.addEventListener('toggle',function(e){var k=e.target.dataset&&e.target.dataset.ownOpen;if(k)opened[k]=e.target.open;},true);
 d.addEventListener('change',function(e){var k=e.target.dataset&&e.target.dataset.ownCheck;if(!k)return;setCheck(k,e.target.checked);paint();var again=d.querySelector('[data-own-check="'+k+'"]');if(again)again.focus({preventScroll:true});});
 d.addEventListener('input',function(e){if(e.target.id!=='ownFind')return;ui.q=e.target.value;ui.max=30;paint();});
 d.addEventListener('click',function(e){
  var b=e.target.closest&&e.target.closest('[data-own-lane],[data-own-who],[data-own-more],[data-own-act]');if(!b||!bridge)return;var sel=null;
  if(b.dataset.ownLane){lane=b.dataset.ownLane;sel='[data-own-lane="'+lane+'"]';}
  else if(b.hasAttribute('data-own-who')){ui.who=b.dataset.ownWho;ui.max=30;sel='[data-own-who="'+ui.who+'"]';}
  else if(b.hasAttribute('data-own-more'))ui.max+=30;
  else{var r=rows.filter(function(x){return x.id===b.dataset.id;})[0],act=b.dataset.ownAct;if(!r)return;
   if(act==='follow')bridge.draft(r.last?[String(r.last.message.authorId)]:r.asked,'[회신 #'+r.id+'] ');
   else if(act==='again')bridge.draft(r.waiting,'[회신 #'+r.id+'] 아직 답이 없어서 다시 물어봐요. '+r.title.slice(0,300));
   else bridge.setState(r.id,act);
   return;}
  paint();var again=sel&&d.querySelector(sel);if(again)again.focus({preventScroll:true});});
}
if(root.document)start();
return Object.freeze({parseBriefing:parseBriefing,askRows:askRows,resultRows:resultRows,filterResults:filterResults,mergeMessages:mergeMessages,needsOwner:needsOwner,rich:rich,briefingHTML:briefingHTML,asksHTML:asksHTML,resultsHTML:resultsHTML,render:render});
});
