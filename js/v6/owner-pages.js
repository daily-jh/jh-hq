/* 지훈이 쓰는 세 화면의 데이터 정리와 그리기.
   - 오늘(viewDaily 맨 위): 아리의 최신 아침 브리핑에서 '지훈 님 확인 대기'와 일정을 먼저 보여 준다.
   - 맡긴 일(viewAsks): 질문 카드를 '확인할 답 / 기다리는 답 / 답 받음 / 끝남'으로 나눈다.
   - 결과함(viewReports의 첫 칸): AI가 남긴 답과 보고를 다시 찾는다.
   모두 이미 온 비서실 글에서만 만든다. AI를 새로 부르지 않고 서버에 쓰지 않는다.
   체크·보관·완료 표시는 이 기기에만 남는다. 아리에게 알리기는 초안만 넣고 지훈이 직접 보낸다.
   /api/state 는 최근 글 100개만 주므로 지난 글은 GET /api/messages 로 500개까지 따로 읽는다. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQOwnerPages=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var OWNER='jihun',HISTORY=500,DAY=86400000;
var Picks=root.HQPicks||(typeof require==='function'?require('./answer-picks.js'):null);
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
/* '확인 대기' 칸 없이 온 브리핑은 일정·마감 칸의 'D-0: 가 · 나' 줄에서 오늘과 내일 마감을 뽑는다. */
var dRe=/^\s*[-•]?\s*D-([01])\s*[:：]\s*(.+)$/;
function dueWaits(sections,at){
 var out=[];sections.filter(function(s){return /일정|마감/.test(s.title);}).forEach(function(s){s.lines.forEach(function(l){
  var h=dRe.exec(l);if(!h)return;var k=new Date(Date.parse(kst(at).slice(0,10))+h[1]*DAY),day='('+(k.getUTCMonth()+1)+'/'+k.getUTCDate()+')';
  h[2].split(/\s+·\s+/).forEach(function(p){p=p.trim();if(p)out.push(/(?:^|[^\d\/])\d{1,2}\/\d{1,2}(?![\d\/])/.test(p)?p:p+' '+day);});});});
 return out;
}
function parseOne(m,now){
 var sections=[],cur=null;
 String(m.text).split('\n').forEach(function(l){var h=/^\s*■\s*(.+)$/.exec(l);if(h){cur={title:h[1].trim(),lines:[]};sections.push(cur);return;}
  if(cur&&l.trim()&&!/^사례관리·개인정보.*원문은.*않았/.test(l.trim()))cur.lines.push(l.trim());});
 var w=sections.filter(function(s){return /확인 대기/.test(s.title);})[0],plan=sections.filter(function(s){return /일정/.test(s.title);})[0];
 var first=plan,pulled=w?[]:dueWaits(sections,m.at);
 if(plan)plan={title:plan.title,lines:plan.lines.filter(function(l){return !pulled.length||!dRe.test(l);}).reduce(function(a,l){return a.concat(l.split(/(?:,|\s[·/])\s+(?=\d{1,2}\/\d{1,2}(?!\d))/));},[])};
 return {id:String(m.id),at:m.at,today:kst(m.at).slice(0,10)===kst(new Date(now).toISOString()).slice(0,10),
  waits:w?splitWaits(w.lines):pulled,plan:plan||null,rest:sections.filter(function(s){return s!==w&&s!==first;})};
}
function parseBriefing(messages,now){
 var all=(messages||[]).filter(isBriefing).sort(function(a,b){return String(a.at).localeCompare(String(b.at));}),m=all.pop();if(!m)return null;
 var b=parseOne(m,now),later=messages.filter(function(x){return x&&x.authorId!=='system'&&!isBriefing(x)&&String(x.at)>String(m.at);});
 b.before=all.slice(-3).map(function(x){var o=parseOne(x,now);return {id:o.id,waits:o.waits};});
 b.news={};b.waits.concat(b.plan?b.plan.lines:[]).forEach(function(t){var n=newsFor(t,later);if(n)b.news[t]=n;});
 return b;
}
/* 적힌 날짜까지 남은 날. 날짜 없이 '오늘'이나 시각만 있으면 브리핑 날로 본다. 끝 시각이 지난 오늘 일은 '지남'. */
function due(text,at,now){
 var base=kst(at).slice(0,10),n=kst(new Date(now).toISOString()),t=String(text||''),d=null,m=/(?:^|[^\d\/])(\d{1,2})\/(\d{1,2})(?![\d\/])/.exec(t),hm=t.match(/(?:^|[^\d:])([01]?\d|2[0-3]):[0-5]\d(?![\d:])/g);if(!base||!n)return null;
 if(m&&+m[1]>=1&&+m[1]<=12&&+m[2]>=1&&+m[2]<=31){d=Date.UTC(+base.slice(0,4),+m[1]-1,+m[2]);var gap=d-Date.parse(base);if(gap<-180*DAY)d=Date.UTC(+base.slice(0,4)+1,+m[1]-1,+m[2]);else if(gap>180*DAY)d=Date.UTC(+base.slice(0,4)-1,+m[1]-1,+m[2]);}
 else if(/내일/.test(t))d=Date.parse(base)+DAY;else if(/오늘/.test(t)||hm)d=Date.parse(base);
 if(d==null||/일정 없음\s*$/.test(t))return null;
 /* 날짜 없이 적힌 시각이 브리핑보다 이르면 마감이 아니라 이미 있었던 일의 시각이다. */
 if(!m&&!/오늘|내일/.test(t)&&hm&&hm[0].replace(/[^\d:]/g,'').padStart(5,'0')<kst(at).slice(11,16))return null;
 var left=Math.round((d-Date.parse(n.slice(0,10)))/DAY),end=hm?hm.slice(0,2).pop().replace(/[^\d:]/g,''):'';if(end.length===4)end='0'+end;
 if(left<0||(left===0&&end&&end<n.slice(11,16)))return {left:left,label:'지남',past:true};
 return {left:left,label:left===0?'오늘':left===1?'내일':'D-'+left,past:false};
}
/* 가게·서비스 이름처럼 그 일만 가리키는 낱말. 흔한 낱말로는 다른 글과 잇지 않는다. */
var commonRe=/^(?:플랫폼|네이버|요청사항|슈퍼멤버스|체험단|강남맛집|리뷰노트|한줄평|연간일정|연간계획|주간|노션|캘린더|구글|블로그|라스트오더|식사권|정기회의|반복업무|개인정보|비서실|워크스페이스|브리핑|확인|예약|제출|등록|마감|완료|할인|무료|프리미엄|서비스|홈페이지|어린이|복지관|사회복지|결과보고서?|보고서|만족도|담당자|신청서|참석|여부|회신|일정|발표|결제|수단)/;
function keys(text){var t=String(text||'').replace(/https?:\/\/\S+/g,' ').split(/\s+—\s+/)[0].replace(/\([^)]*\)/g,' ').replace(/\[[^\]]*\]/g,' ');return (t.match(/[가-힣A-Za-z][가-힣A-Za-z0-9]{2,}/g)||[]).filter(function(w){return !commonRe.test(w)&&!/^[A-Za-z]{1,3}$/.test(w)&&!/(?:점|하기|해서|까지|에서|으로)$/.test(w);});}
var moveRe=/취소|삭제|추가 제외|(?:예약|제출|등록|방문|결제|교환|신청)\s?완료|정정|변경|확정|해지|연기|대기|보류|불가|미확인|미등록/,offRe=/(?:취소|삭제|추가 제외|연기)(?!\S*\s?(?:않|안 |없))/;
/* 브리핑 뒤에 온 글에서 같은 일을 말하는 구절. 취소·연기를 먼저, 그다음 최신 글을 고른다.
   한 문장에 다른 일의 취소가 섞여도 옮겨 붙지 않게 쉼표에서도 나누고, 이름 뒤에 나온 말만 본다. */
function newsFor(text,later){
 var ks=keys(text),best=null;if(!ks.length)return null;
 later.slice().sort(function(a,b){return String(b.at).localeCompare(String(a.at));}).forEach(function(m){
  String(m.text||'').replace(/([.!?])\s+/g,'$1\n').split(/\n|\s(?=[①-⑳])|\s·\s|,\s+/).forEach(function(l){l=l.replace(/^\s*(?:[-•*·]|\d+\))\s*/,'').trim();
   var at=ks.map(function(k){return l.indexOf(k);}).filter(function(i){return i>=0;});if(!at.length)return;var tail=l.slice(Math.min.apply(null,at));if(!moveRe.test(tail))return;var off=offRe.test(tail);if(!best||(off&&!best.off))best={who:m.authorId,at:m.at,id:String(m.id),text:l.length>150?l.slice(0,149)+'…':l,off:off};});});
 return best;
}
/* 지난 브리핑에서 이미 체크한 일이 다시 올라왔는지. 자동으로 체크하지는 않고 알려만 준다. */
function doneBefore(text,b,done){var ks=keys(text),flat=function(t){return String(t).replace(/\s+/g,'');};return (b.before||[]).some(function(p){return p.waits.some(function(w,i){return !!done[p.id+':'+i]&&(flat(w)===flat(text)||ks.length>0&&keys(w).join()===ks.join());});});}
/* done 값은 체크만 하면 1, 답을 골랐으면 그 글이다. 답을 함께 보내야 아리가 되묻지 않고 기록한다. */
function doneDraft(b,done){
 var asked=false,list=b.waits.map(function(w,i){var v=done[b.id+':'+i];if(!v)return '';if(typeof v==='string'){asked=true;return '- '+w+': '+v;}return '- '+w+': 끝냄';}).filter(Boolean);
 return '아침 브리핑(#'+b.id+') 확인할 일의 결과예요. 노션 할 일과 일정에 반영해 주세요.'+(asked?' 적힌 답대로만 기록하고, 결제·신청·취소는 하지 마세요.':'')+'\n'+list.join('\n');
}

/* ── 맡긴 일 ── */
/* 답 안에서 지훈에게 되묻거나 결정을 부탁한 표현. 추정이므로 화면에서는 '확인할 답'이라고만 부른다. */
var needRe=/(?:알려|골라|정해|선택해|말씀해|확인해|보내|회신해|결정해|승인해|맡겨|불러)\s?주(?:시면|셔야|세요|실|십시오)|(?:회신|결정|승인)\s?부탁|\?\s*$/;
/* 뮤즈가 모든 답 끝에 붙이는 안내는 되묻는 말이 아니다. */
var tailRe=/진행하려면 뮤즈 앱에서 승인해 주세요\.?|\*다음을 사용하여 보냄\*\s*Muse/g;
function needsOwner(text){return String(text||'').replace(tailRe,'').split('\n').map(function(l){return l.trim();}).filter(Boolean).slice(-2).some(function(l){return needRe.test(l);});}
/* 질문 제목: 슬랙 표시와 앞쪽 부름말은 뺀다. */
function cleanTitle(text){return String(text||'').replace(/^\s*\[슬랙\]\s*/,'').replace(/^(?:\s*@[^\s@]+)+\s*/,'').replace(/^\[회신 #\d+\]\s*/,'').replace(/\s+/g,' ').trim();}
/* 사람마다 '마지막으로 부른 글'이 '마지막 답'보다 뒤면 기다리는 중. 같은 AI를 다시 부른 추가 질문도 센다. */
function people(c,asked,callOnly,fail){
 var req=new Map(),ans=new Map(),seqs=c.entries.concat(c.summary?[c.summary]:[]).slice().sort(function(a,b){return a.seq-b.seq;});
 (c.question?asked(c.question.text):[]).forEach(function(id){req.set(id,-1);});
 seqs.forEach(function(e){if(e.kind==='answer'||e.kind==='summary'){ans.set(String(e.message.authorId),{seq:e.seq,fail:fail(e.text)});return;}asked(e.message.text).forEach(function(id){req.set(id,e.seq);});});
 return Array.from(req.keys()).filter(function(id){return id!==OWNER;}).map(function(id){var a=ans.get(id);return {id:id,s:a&&a.seq>=req.get(id)?(a.fail?'fail':'got'):callOnly.indexOf(id)>=0?'call':'wait'};});
}
function askRows(cards,opts){
 var A=opts.ask;
 return (cards||[]).filter(function(c){return c.question;}).map(function(c){
  var state=opts.status(c),off=!!c.cancelled||opts.hidden(c),who=people(c,A.asked,A.CALL_ONLY,A.isFailText).map(function(p){return p.s==='wait'&&opts.skipped(c.id,p.id)?{id:p.id,s:'skip'}:p;}),wait=off||state!=='active'?[]:who.filter(function(p){return p.s==='wait';}).map(function(p){return p.id;});
  var all=c.entries.concat(c.summary?[c.summary]:[]).sort(function(a,b){return a.seq-b.seq;}),lastE=all[all.length-1]||null,answers=all.filter(function(e){return (e.kind==='answer'||e.kind==='summary')&&!A.isFailText(e.text);}),last=answers[answers.length-1]||null,failed=off?[]:who.filter(function(p){return p.s==='fail';}).map(function(p){return p.id;}),qs=lastE&&lastE===last?Picks.questions(last.text):[];
  var lane=off||state==='done'||state==='hold'?'done':wait.length?'wait':!last?'wait':lastE&&lastE===last&&(qs.length||needsOwner(last.text))?'check':'got';
  var stuck=lane==='wait'&&!wait.length&&failed.length>0,called=lane==='wait'&&!wait.length&&!stuck;
  return {id:c.id,lane:lane,badge:off?'취소':state==='hold'?'보류':state==='done'?'완료':lane==='wait'?(stuck?'답 못 받음':called?'직접 불러야 함':'기다리는 중'):lane==='check'?'확인할 답':'답 받음',
   title:cleanTitle(c.text)||'(내용 없음)',asked:c.asked,people:who,waiting:wait,failed:failed,stuck:stuck,qs:lane==='check'?qs:[],body:String(c.text||''),late:wait.length>0&&opts.now-Date.parse(all.filter(function(e){return e.kind!=='answer'&&e.kind!=='summary';}).reduce(function(at,e){return e.message.at;},c.question.at))>DAY,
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
/* 답한 AI의 얼굴. 그림은 css/hq-look-v7.css 의 data-who 가 고른다. 이름은 옆 글자에 있다. */
function face(id){return '<i class="hq-face" data-who="'+esc(NAMES[id]?id:'')+'" aria-hidden="true"></i>';}
/* 오늘 화면 첫 문장: 날짜와 챙길 일·확인할 일 수. */
function heroHTML(now,care,left,off){
 var t=new Date(now+9*3600000),parts=[];if(care)parts.push('<span>챙길 일 '+care+'건</span>');if(left)parts.push('<span>확인할 일 '+left+'건</span>');
 return '<section class="own-hero"><div><p class="own-hero__d">'+(t.getUTCMonth()+1)+'월 '+t.getUTCDate()+'일 '+'일월화수목금토'[t.getUTCDay()]+'요일</p><h2>'+(parts.length?parts.join(', ')+'이 <span>있어요</span>':off?'서버에 연결되면 챙길 일을 보여 드려요':'지금 챙길 일이 없어요')+'</h2></div></section>';
}
function dueHTML(d){return d?'<em class="own-due'+(d.past?' is-past':d.left<=1?' is-near':'')+'">'+d.label+'</em>':'';}
function newsHTML(n,now){return n?'<small class="own-news'+(n.off?' is-off':'')+'">브리핑 뒤 소식 · '+esc(name(n.who))+' '+esc(when(n.at,now))+'<br>'+rich(n.text)+'</small>':'';}
/* 물음마다 고를 답과 직접 쓰는 칸. on 은 지금 고른 답이다. */
function pickHTML(key,opts,on){
 if(!opts)return '';var said=typeof on==='string'?on:'',free=said&&opts.indexOf(said)<0?said:'';
 return '<div class="own-picks" role="group" aria-label="답 고르기">'+opts.map(function(o){return '<button type="button" data-own-pick="'+esc(key)+'" data-v="'+esc(o)+'" aria-pressed="'+(o===said)+'">'+esc(o)+'</button>';}).join('')+'<input type="text" maxlength="200" data-own-free="'+esc(key)+'" value="'+esc(free)+'" placeholder="직접 쓰기" aria-label="답 직접 쓰기" autocomplete="off"></div>';
}
function briefingHTML(b,done,now,live){
 if(!b)return '<section class="own-card"><h2>아침 브리핑</h2><p class="own-empty">'+(live===false?'서버에 연결되면 보여요.':'받은 글 안에 아침 브리핑이 없어요. 아리가 올리면 여기에 보여요.')+'</p></section>';
 var news=b.news||{},left=b.waits.filter(function(w,i){return !done[b.id+':'+i];}).length;
 return (b.today?'':'<p class="own-note is-old" role="status">오늘 브리핑이 아직 없어요. '+esc(when(b.at,now))+'에 온 브리핑을 보여 드려요.</p>')+
 '<section class="own-card"><header><h2>확인할 일 <small>'+left+'건</small></h2><span>아리 브리핑 · '+esc(when(b.at,now))+'</span></header>'+
 (b.waits.length?'<ul class="own-checks">'+b.waits.map(function(w,i){var k=b.id+':'+i,on=!!done[k];return '<li><label class="'+(on?'is-on':'')+'"><input type="checkbox" data-own-check="'+esc(k)+'"'+(on?' checked':'')+'><span class="own-what"><span class="own-t">'+dueHTML(due(w,b.at,now))+rich(w)+'</span>'+(!on&&doneBefore(w,b,done)?'<small class="own-news">지난 브리핑에서 체크한 일이에요</small>':'')+newsHTML(news[w],now)+'</span></label>'+pickHTML(k,Picks.choices(w),done[k])+'</li>';}).join('')+'</ul><p class="own-hint">체크와 답은 이 기기에만 남아요. 노션에 반영하려면 아리에게 알려 주세요.</p>'+(live&&left<b.waits.length?'<div class="own-acts"><button type="button" class="is-main" data-own-tell>확인한 일 '+(b.waits.length-left)+'건 아리에게 알리기</button></div>':''):'<p class="own-empty">브리핑에 확인할 일이 없어요.</p>')+'</section>'+
 (b.plan?'<section class="own-card"><header><h2>'+esc(b.plan.title)+'</h2></header><ul class="own-lines">'+b.plan.lines.map(function(l){var d=due(l,b.at,now);return '<li'+(d&&d.past?' class="is-past"':'')+'><span class="own-t">'+dueHTML(d)+rich(l.replace(/^[-•]\s*/,''))+'</span>'+newsHTML(news[l],now)+'</li>';}).join('')+'</ul></section>':'')+
 (b.rest.length?'<details class="own-card own-more" data-own-open="brief-rest"><summary>브리핑 나머지 보기 <small>'+esc(b.rest.map(function(s){return s.title;}).join(', '))+'</small></summary>'+b.rest.map(function(s){return '<h3>'+esc(s.title)+'</h3><ul class="own-lines">'+s.lines.map(function(l){return '<li>'+rich(l.replace(/^[-•]\s*/,''))+'</li>';}).join('')+'</ul>';}).join('')+'</details>':'');
}
var LANES=[['all','전체'],['check','확인할 답'],['wait','기다리는 답'],['got','답 받음'],['done','끝남']];
var EMPTY={all:'아직 맡긴 일이 없어요. 내 비서 채팅에서 AI를 불러 물어보세요.',check:'확인할 답이 없어요.',wait:'기다리는 답이 없어요.',got:'답만 받고 남아 있는 일이 없어요.',done:'끝낸 일이 없어요.'};
var PEOPLE=[['got','답함'],['wait','기다리는 중'],['fail','답을 만들지 못함'],['call','직접 불러야 함'],['skip','그만 기다림']];
function peopleHTML(list){return list.length?'<p class="own-people">'+PEOPLE.map(function(k){var v=list.filter(function(p){return p.s===k[0];});return v.length?'<span class="is-'+k[0]+'">'+k[1]+' <b>'+esc(v.map(function(p){return name(p.id);}).join(', '))+'</b></span>':'';}).join('')+'</p>':'';}
/* 되묻지 않은 답이 이틀 넘게 그대로면 한꺼번에 끝낼 수 있게 한다. */
function oldGot(rows,now){return rows.filter(function(r){return r.lane==='got'&&now-Date.parse(r.at)>2*DAY;}).map(function(r){return r.id;});}
/* AI가 번호로 되물은 답이면 물음마다 고르고 한 번에 보낸다. */
function qsHTML(r,replies){
 return '<section class="own-qs"><header><b>'+esc(name(r.last.message.authorId))+'의 물음 '+r.qs.length+'개</b></header><ol>'+r.qs.map(function(q,i){var k='q:'+r.last.message.id+':'+i;return '<li><span class="own-t">'+esc(q.label)+'</span>'+(q.ask?'<small class="own-news">'+esc(q.ask)+'</small>':'')+pickHTML(k,q.opts,replies[k])+'</li>';}).join('')+'</ol><div class="own-acts"><button type="button" class="is-main" data-own-act="reply" data-id="'+esc(r.id)+'">고른 답 보내기 준비</button></div></section>';
}
function asksHTML(rows,lane,now,live,undo,replies){
 var n={all:0,check:0,wait:0,got:0,done:0};rows.forEach(function(r){n[r.lane]++;if(r.lane!=='done')n.all++;});
 var list=rows.filter(function(r){return lane==='all'?r.lane!=='done':r.lane===lane;});if(lane==='all'){var order={check:0,wait:1,got:2};list=list.slice().sort(function(a,b){return order[a.lane]-order[b.lane];});}
 var old=lane==='got'||lane==='all'?oldGot(rows,now):[],off=live===false&&!rows.length;
 return '<div class="own-chips" role="group" aria-label="맡긴 일 상태">'+LANES.map(function(l){return '<button type="button" data-own-lane="'+l[0]+'" aria-pressed="'+(l[0]===lane)+'">'+l[1]+(off?'':' <b>'+n[l[0]]+'</b>')+'</button>';}).join('')+'</div>'+
 (undo?'<p class="own-note own-bar" role="status"><span>'+undo+'건을 완료로 정리했어요.</span><button type="button" data-own-undo>되돌리기</button></p>':old.length?'<p class="own-note own-bar"><span>답을 받고 이틀 넘게 지난 일이 '+old.length+'건 있어요.</span><button type="button" data-own-tidy>모두 완료로 정리</button></p>':'')+
 (list.length?'<div class="own-list">'+list.map(function(r){
  var sub=r.waiting.length?r.waiting.map(name).join(', ')+' 답 기다리는 중'+(r.late?' · 하루 넘음':''):r.stuck?r.failed.map(name).join(', ')+' 답을 만들지 못했어요':r.last?name(r.last.message.authorId)+': '+r.line:'직접 불러야 답하는 AI예요';
  return '<details class="own-row" data-own-open="ask-'+esc(r.id)+'"><summary>'+face(r.last?r.last.message.authorId:(r.people[0]||{}).id)+'<span class="own-badge is-'+r.lane+'">'+esc(r.badge)+'</span><span class="own-main"><b>'+esc(r.title.length>110?r.title.slice(0,109)+'…':r.title)+'</b><small'+(r.late?' class="is-late"':'')+'>'+esc(sub)+'</small></span><time>'+esc(when(r.at,now))+'</time></summary><div class="own-body">'+peopleHTML(r.people)+
   r.entries.map(function(e){var mine=e.kind!=='answer'&&e.kind!=='summary';return '<section class="'+(mine?'is-mine':'')+'"><header><b>'+esc(mine?'내가 이어서 쓴 글':name(e.message.authorId))+'</b><time>'+esc(when(e.message.at,now))+'</time></header><div class="own-text">'+rich(e.text)+'</div></section>';}).join('')+
   (live&&r.qs.length?qsHTML(r,replies||{}):'')+'<div class="own-acts">'+(live&&r.lane!=='done'?'<button type="button"'+(r.qs.length?'':' class="is-main"')+' data-own-act="follow" data-id="'+esc(r.id)+'">이어서 묻기</button>'+(r.waiting.length||r.stuck?'<button type="button" data-own-act="again" data-id="'+esc(r.id)+'">다시 부르기</button>':''):'')+
   (r.badge==='취소'?'':'<button type="button" data-own-act="'+(r.lane==='done'?'active':'done')+'" data-id="'+esc(r.id)+'">'+(r.lane==='done'?'다시 진행':'완료')+'</button>')+'</div></div></details>';}).join('')+'</div>':'<p class="own-empty">'+(off?'서버에 연결되면 보여요.':EMPTY[lane])+'</p>');
}
function resultsHTML(rows,ui,now,kept,older,live){
 kept=kept||{};var keptRows=mergeMessages(Object.keys(kept).map(function(k){return kept[k];}),rows.filter(function(r){return kept[r.id];})).reverse();
 var who=['brief'].concat(Object.keys(NAMES).filter(function(k){return k!==OWNER&&rows.some(function(r){return r.who===k&&!r.brief;});})),list=ui.who==='keep'?filterResults(keptRows,ui.q,''):filterResults(rows,ui.q,ui.who),shown=list.slice(0,ui.max);
 return '<div class="own-chips" role="group" aria-label="누가 쓴 글"><button type="button" data-own-who="" aria-pressed="'+!ui.who+'">전체</button><button type="button" data-own-who="keep" aria-pressed="'+(ui.who==='keep')+'">보관함 <b>'+keptRows.length+'</b></button>'+who.map(function(k){return '<button type="button" data-own-who="'+k+'" aria-pressed="'+(ui.who===k)+'">'+(k==='brief'?'아침 브리핑':esc(name(k)))+'</button>';}).join('')+'</div>'+(live===false&&!rows.length&&!ui.q?'':'<p class="own-hint" role="status">'+list.length+'건'+(ui.q?' 찾음':'')+'</p>')+
 (shown.length?'<div class="own-list">'+shown.map(function(r){return '<details class="own-row" data-own-open="res-'+esc(r.id)+'"><summary>'+face(r.who)+'<span class="own-badge">'+esc(name(r.who))+'</span><span class="own-main"><b>'+esc(r.title.length>110?r.title.slice(0,109)+'…':r.title)+'</b>'+(r.line?'<small>'+esc(r.line)+'</small>':'')+'</span><time>'+(kept[r.id]?'보관 · ':'')+(r.links?'링크 '+r.links+' · ':'')+esc(when(r.at,now))+'</time></summary><div class="own-body"><section><div class="own-text">'+rich(r.text)+'</div></section><div class="own-acts"><button type="button" data-own-keep="'+esc(r.id)+'" aria-pressed="'+!!kept[r.id]+'">'+(kept[r.id]?'보관 취소':'보관')+'</button><button type="button" data-own-copy="'+esc(r.id)+'">복사</button></div></div></details>';}).join('')+'</div>'+(list.length>shown.length?'<button type="button" class="own-moreb" data-own-more>더 보기 ('+(list.length-shown.length)+'건 남음)</button>':''):'<p class="own-empty">'+(ui.who==='keep'&&!ui.q?'보관한 답이 없어요. 답을 펼쳐 보관을 누르면 여기에 모여요.':ui.q||ui.who?'찾는 글이 없어요. 다른 낱말이나 전체로 찾아보세요.':live===false&&!rows.length?'서버에 연결되면 보여요.':'받은 답이 아직 없어요.')+'</p>')+
 (older&&ui.who!=='keep'?'<button type="button" class="own-moreb" data-own-older'+(older==='busy'?' disabled':'')+'>'+(older==='busy'?'불러오는 중':'더 지난 글까지 찾기')+'</button>':'');
}

var bridge=null,state=null,history=[],histAt=0,histBusy=false,histError=false,lane='all',ui={q:'',who:'',max:30},opened={},rows=[],results=[],brief=null,floor=0,undo=[],replies={},shut={};
var CHECK_KEY='hq-brief-checks-v1',KEEP_KEY='hq-kept-results-v1';
function checks(){try{return JSON.parse(root.localStorage.getItem(CHECK_KEY)||'{}')||{};}catch(e){return {};}}
/* on: 참이면 체크, 글이면 고른 답, 거짓이면 지움 */
function setCheck(k,on){var v=checks(),keep={};Object.keys(v).slice(-60).forEach(function(x){keep[x]=v[x];});if(on)keep[k]=typeof on==='string'?on.slice(0,200):1;else delete keep[k];try{root.localStorage.setItem(CHECK_KEY,JSON.stringify(keep));}catch(e){}}
function kept(){try{return JSON.parse(root.localStorage.getItem(KEEP_KEY)||'{}')||{};}catch(e){return {};}}
function toggleKeep(row){var v=kept();if(v[row.id])delete v[row.id];else v[row.id]=row;try{root.localStorage.setItem(KEEP_KEY,JSON.stringify(v));return true;}catch(e){return false;}}
function office(){try{var c=JSON.parse(root.localStorage.getItem('pickle-hq:config:v1')||'{}'),o=c.office||{};return c.mode==='office_api'&&o.baseUrl&&o.key?{base:String(o.baseUrl).replace(/\/+$/,''),key:String(o.key)}:null;}catch(e){return null;}}
/* before 를 주면 그보다 앞선 글 500개를 더 읽어 합친다. */
function loadHistory(before){
 var c=office();if(!c||histBusy||!state||(!before&&histAt&&Date.now()-histAt<300000))return;
 var last=before||state.messages.reduce(function(n,m){return /^\d+$/.test(String(m.id))?Math.max(n,Number(m.id)):n;},0),from=Math.max(0,last-HISTORY);if(!last)return;
 histBusy=true;if(!before)histAt=Date.now();
 root.fetch(c.base+'/api/messages?since='+from+'&limit='+HISTORY,{headers:{'x-api-key':c.key}}).then(function(r){if(!r.ok)throw Error('HTTP '+r.status);return r.json();}).then(function(j){
  var list=Array.isArray(j)?j:j&&j.messages;if(!Array.isArray(list))throw Error('형식 미확인');var now=office();if(!now||now.base!==c.base||now.key!==c.key){history=[];histAt=0;floor=0;return;}
  floor=history.length?Math.min(floor,from):from;
  history=mergeMessages(history,list.filter(function(m){return m&&m.id!=null;}).map(function(m){return {id:String(m.id),authorId:String(m.sender||'system'),text:String(m.text||''),at:m.created_at,room:m.room||'',mentions:m.mentions||[]};}));histError=false;
 }).catch(function(){histError=true;}).then(function(){histBusy=false;paint();});
}
function put(host,html){if(!host||host._html===html)return;var a=root.document.activeElement;if(a&&a.matches('[data-own-free]')&&host.contains(a))return;host._html=html;host.innerHTML=html;Array.prototype.forEach.call(host.querySelectorAll('[data-own-open]'),function(n){if(opened[n.dataset.ownOpen])n.open=true;});}
function paint(){
 var d=root.document,A=root.HQAskCards;if(!d||!state||!bridge||!A)return;
 /* 연결 전 기기의 예시 글은 진짜 기록처럼 보이므로 여기서는 쓰지 않는다. */
 var known=bridge.known(),now=Date.now(),msgs=office()?mergeMessages(history,state.messages):[],cards=A.group(msgs,OWNER,root.HQWorkspace);
 var local=!office(),note=!known?(local&&root.HQConnectCard?root.HQConnectCard.noteHTML():'<p class="own-note is-old" role="status">'+(msgs.length?'서버와 잠시 끊겨서 마지막으로 받은 기록을 보여요. 다시 연결되면 저절로 바뀌어요.':'서버에 연결하지 못했어요. 다시 연결되면 저절로 보여요.')+'</p>'):histError?'<p class="own-note is-old" role="status">지난 글을 읽지 못해 이미 받은 글에서만 보여요.</p>':'';
 shut=Picks.closed(msgs,now);
 rows=askRows(cards,{ask:A,status:bridge.status,hidden:bridge.hidden,skipped:bridge.skipped,now:now});
 brief=parseBriefing(msgs,now);var done=checks(),sec=root.HQSecretary?root.HQSecretary.render({messages:msgs,briefs:planLines(msgs),rows:rows,now:now,live:known,newsFor:newsFor,when:when,shut:shut,
  hooks:{draft:bridge.draft,again:again,paint:paint,lane:function(l){lane=l;undo=[];paint();bridge.open('asks');}}}):{count:0,top:'',bottom:''};
 var left=brief&&brief.today?brief.waits.filter(function(w,i){return !done[brief.id+':'+i];}).length:0;
 put(d.getElementById('ownToday'),note+heroHTML(now,known?sec.count:0,left,!known)+sec.top+briefingHTML(brief,done,now,known)+sec.bottom);
 if(root.HQHomeBoard){var S=root.HQSecretary,snap=S?S.snapshot():{items:[],rows:[]},Q=root.HQQuickAsks;
  root.HQHomeBoard.render({note:note,now:now,live:known,items:snap.items,jobs:snap.rows,brief:brief,done:done,rows:rows,messages:msgs,presets:Q&&bridge.quick&&bridge.quick.canWrite()?Q.order(msgs,now):[],due:due,when:when,clock:S?S.nextLabel:String,coffee:root.HQCoffee?root.HQCoffee.card(now,known,paint):'',
   hooks:{lane:function(l){lane=l;undo=[];paint();bridge.open('asks');},pick:function(id){if(!bridge.quick)return;bridge.quick.select([id]);bridge.quick.focus();}}});}
 if(root.HQQuickAsks&&bridge.quick)root.HQQuickAsks.render(msgs,bridge.quick,known?sec.count+dueNow(brief,done,now):0);
 put(d.getElementById('ownAsks'),note+asksHTML(rows,lane,now,known,undo.length,replies));
 put(d.getElementById('ownResults'),note+resultsHTML(results=resultRows(msgs,A,cards),ui,now,kept(),office()&&floor>0?(histBusy?'busy':'more'):'',known));
 var n=rows.filter(function(r){return r.lane==='check';}).length;
 Array.prototype.forEach.call(d.querySelectorAll('.v54-dock-links [data-dock-view="asks"]'),function(b){var s=b.querySelector('.hq-tab-n');if(!s){s=d.createElement('span');s.className='hq-tab-n';b.append(s);}if(s.textContent!==String(n))s.textContent=String(n);s.hidden=!n;b.setAttribute('aria-label',n?'맡긴 일, 확인할 답 '+n+'건':'맡긴 일');});
}
/* 방문 일정을 찾을 최근 브리핑 네 개의 일정 줄 */
function planLines(msgs){return msgs.filter(isBriefing).slice(-4).map(function(m){var b=parseOne(m,Date.now());return {at:m.at,lines:b.plan?b.plan.lines:[]};});}
/* 오늘까지이고 아직 체크하지 않은 확인할 일. 어제 브리핑이면 세지 않는다. */
function dueNow(b,done,now){return !b||!b.today?0:b.waits.filter(function(w,i){var d=due(w,b.at,now);return !done[b.id+':'+i]&&d&&d.left===0;}).length;}
/* 답을 만들지 못한 AI는 이유를 피해 다시 부른다: 한도에 걸린 AI는 빼고, 제미에게는 가린 글을 보낸다.
   쓸 수 있는 AI가 없으면 to 가 빈다. */
function retry(r,closed){
 var body=r.body.replace(/^\s*\[(?:슬랙|개인 업무)\]\s*/,'').replace(/^(?:\s*@[^\s@]+)+\s*/,'').replace(/^\[회신 #\d+\]\s*/,'').replace(/@/g,'').trim();
 if(body.length>1200)body=body.slice(0,1199)+'…';
 var to=r.failed.filter(function(id){return !closed[id]&&!(id==='gemini'&&Picks.geminiRefuses(body));});
 if(!to.length)['gemini','claude'].some(function(id){if(r.failed.indexOf(id)>=0||closed[id]||(id==='gemini'&&Picks.geminiRefuses(body)))return false;to=[id];return true;});
 return {to:to,text:'[회신 #'+r.id+'] 앞에서 답을 받지 못해 다시 부탁해.\n\n'+(to.indexOf('gemini')>=0?Picks.forGemini(body):body)};
}
function again(id){
 var r=rows.filter(function(x){return x.id===id;})[0];if(!r)return;
 if(!r.stuck){bridge.draft(r.waiting,'[회신 #'+r.id+'] 아직 답이 없어서 다시 물어봐요. '+r.title.slice(0,300));return;}
 var t=retry(r,shut);if(t.to.length)bridge.draft(t.to,t.text);else if(bridge.quick)bridge.quick.say('지금 다시 부를 수 있는 AI가 없어요. 한도가 다시 열린 뒤 눌러 주세요.');
}
function render(next,hooks){state=next;bridge=hooks;loadHistory();paint();}
function start(){
 var d=root.document;if(!d||d.documentElement.dataset.ownPages)return;d.documentElement.dataset.ownPages='1';
 d.addEventListener('toggle',function(e){var k=e.target.dataset&&e.target.dataset.ownOpen;if(k)opened[k]=e.target.open;},true);
 d.addEventListener('change',function(e){var k=e.target.dataset&&e.target.dataset.ownCheck;if(!k)return;setCheck(k,e.target.checked);paint();var again=d.querySelector('[data-own-check="'+k+'"]');if(again)again.focus({preventScroll:true});});
 d.addEventListener('input',function(e){var fk=e.target.dataset&&e.target.dataset.ownFree;if(fk){setAnswer(fk,e.target.value.trim());return;}if(e.target.id!=='ownFind')return;ui.q=e.target.value;ui.max=30;paint();});
 d.addEventListener('focusout',function(e){if(e.target.dataset&&e.target.dataset.ownFree)root.setTimeout(paint,150);});
 d.addEventListener('click',function(e){
  var b=e.target.closest&&e.target.closest('[data-own-pick],[data-own-lane],[data-own-who],[data-own-more],[data-own-act],[data-own-tell],[data-own-tidy],[data-own-undo],[data-own-keep],[data-own-copy],[data-own-older]');if(!b||!bridge)return;var sel=null;
  if(b.dataset.ownPick){var pk=b.dataset.ownPick,pv=b.dataset.v;setAnswer(pk,b.getAttribute('aria-pressed')==='true'?'':pv);sel='[data-own-pick="'+pk+'"][data-v="'+root.CSS.escape(pv)+'"]';}
  else if(b.dataset.ownLane){lane=b.dataset.ownLane;undo=[];sel='[data-own-lane="'+lane+'"]';}
  else if(b.hasAttribute('data-own-who')){ui.who=b.dataset.ownWho;ui.max=30;sel='[data-own-who="'+ui.who+'"]';}
  else if(b.hasAttribute('data-own-more'))ui.max+=30;
  else if(b.hasAttribute('data-own-older')){loadHistory(floor);sel='[data-own-older]';}
  else if(b.hasAttribute('data-own-tell')){if(brief)bridge.draft(['pickle1'],doneDraft(brief,checks()));return;}
  else if(b.hasAttribute('data-own-tidy')){undo=oldGot(rows,Date.now());bridge.setMany(undo,'done');sel='[data-own-undo]';}
  else if(b.hasAttribute('data-own-undo')){var back=undo;undo=[];bridge.setMany(back,'');sel='[data-own-tidy]';}
  else if(b.dataset.ownKeep||b.dataset.ownCopy){var rid=b.dataset.ownKeep||b.dataset.ownCopy,row=results.filter(function(x){return x.id===rid;})[0]||kept()[rid];if(!row)return;
   if(b.dataset.ownCopy){var say=function(t){b.textContent=t;root.setTimeout(function(){b.textContent='복사';},2000);};
    try{root.navigator.clipboard.writeText(row.text).then(function(){say('복사했어요');},function(){say('복사하지 못했어요');});}catch(x){say('복사하지 못했어요');}return;}
   if(!toggleKeep(row)){b.textContent='저장 공간이 부족해요';return;}sel='[data-own-keep="'+rid+'"]';}
  else{var r=rows.filter(function(x){return x.id===b.dataset.id;})[0],act=b.dataset.ownAct;if(!r)return;
   if(act==='follow')bridge.draft(r.last?[String(r.last.message.authorId)]:r.asked,'[회신 #'+r.id+'] ');
   else if(act==='reply')bridge.draft([String(r.last.message.authorId)],Picks.answerDraft(r.id,r.qs,r.qs.map(function(q,i){return replies['q:'+r.last.message.id+':'+i];})));
   else if(act==='again')again(r.id);
   else bridge.setState(r.id,act);
   return;}
  paint();var back2=sel&&d.querySelector(sel);if(back2)back2.focus({preventScroll:true});});
}
/* 확인할 일의 답은 체크와 함께 기기에 남기고, 되물음의 답은 보낼 때까지만 둔다. */
function setAnswer(k,v){if(k.slice(0,2)==='q:'){if(v)replies[k]=v;else delete replies[k];}else setCheck(k,v);}
if(root.document)start();
return Object.freeze({heroHTML:heroHTML,parseBriefing:parseBriefing,due:due,doneBefore:doneBefore,dueNow:dueNow,newsFor:newsFor,planLines:planLines,when:when,doneDraft:doneDraft,oldGot:oldGot,askRows:askRows,retry:retry,resultRows:resultRows,filterResults:filterResults,mergeMessages:mergeMessages,needsOwner:needsOwner,rich:rich,briefingHTML:briefingHTML,asksHTML:asksHTML,resultsHTML:resultsHTML,render:render});
});
