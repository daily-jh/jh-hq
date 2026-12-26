/* 첫 화면(내 비서)의 홈 판. 왼쪽에 사무실 그림과 AI, 오른쪽에 오늘 필요한 것을 모은다.
   - 지금 챙길 것 · 다음 일정 · 맡긴 일 · AI 비서 · 바로가기 · 빠른 부탁(폰) · 메모
   오늘·맡긴 일 화면이 이미 정리한 값만 다시 보여 준다. AI를 부르지 않고 서버에 쓰지 않는다.
   지도는 원래 것을 그대로 옮겨 담고, '크게 보기'를 누르면 예전처럼 화면을 채운다. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQHomeBoard=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var DAY=86400000,CREW=['pickle1','pickle2','claude','gemini','gpt','notion','muse'];
var NAMES={pickle1:'아리',pickle2:'피클',claude:'클로',gemini:'제미',gpt:'이음',notion:'노티',muse:'뮤즈'};
var DOES={pickle1:'일정·브리핑',pickle2:'체험단·미니앱',claude:'글·개발',gemini:'검색·정리',gpt:'문서·기획',notion:'노션 정리',muse:'가격 비교'};
var LINKS=[
 {go:'memo',label:'메모'},{go:'harvest',label:'일일수확'},{go:'meeting',label:'회의실'},
 {href:'https://daily-jh.github.io/travel-planner/',blank:true,label:'여행 플래너'},{href:'https://daily-jh.github.io/brew-recipes/',blank:true,label:'브루 레시피'},{href:'personal-platforms.html#finance',label:'주식 대시보드'},{go:'quota',scope:'system',label:'AI 한도'}
];
var OFF='서버에 연결되면 보여요.';
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function cut(s,n){s=String(s||'');return s.length>n?s.slice(0,n-1)+'…':s;}
/* 칸 머리는 모두 같다: 제목, 가는 줄, 오른쪽 끝에 개수나 이동. */
function card(key,title,more,body){return '<section class="home-card home-'+key+'"><header><h2>'+title+'</h2>'+(more||'')+'</header>'+body+'</section>';}
function goBtn(view,label){return '<button type="button" class="home-more" data-home-go="'+view+'">'+label+'</button>';}
/* AI마다 확인할 답(내 차례)·기다리는 답(AI 차례) 수와 마지막 글 시각만 말한다. 일하는 중인지는 알 수 없으므로 적지 않는다. */
function crewRows(rows,messages){
 return CREW.map(function(id){var wait=(rows||[]).filter(function(r){return r.waiting.indexOf(id)>=0;}).length,check=(rows||[]).filter(function(r){return r.lane==='check'&&r.last&&r.last.message&&r.last.message.authorId===id;}).length,last='';(messages||[]).forEach(function(m){if(m&&m.authorId===id&&String(m.at)>last)last=String(m.at);});return {id:id,wait:wait,check:check,last:last};});
}
function today(now){var t=new Date(now+9*3600000);return (t.getUTCMonth()+1)+'월 '+t.getUTCDate()+'일 '+'일월화수목금토'[t.getUTCDay()]+'요일';}
/* 사무실 그림 위에 얹는 글. 수는 '지금 챙길 것'과 같다. */
function captionHTML(x){
 var n=x.live?todo(x).length:0;
 return '<section class="home-cap"><p>'+today(x.now)+'</p><h2>'+(!x.live?'서버에 연결되면 챙길 일을 보여 드려요':n?'챙길 일 '+n+'건이 있어요':'지금 챙길 일이 없어요')+'</h2></section>';
}
/* 맨 위 검은 줄: 가장 가까운 일정 하나. 누르면 오늘 화면이 열린다. */
function noticeHTML(x){
 var p=plan(x)[0];
 return '<button type="button" data-home-go="daily">'+(p?'<b>'+esc(p.due.label)+'</b><span>'+esc(cut(p.text,70))+'</span>':'<span>'+today(x.now)+(x.live?', 받은 브리핑에 남은 일정이 없어요':'')+'</span>')+'</button>';
}
/* 비서가 챙긴 일을 먼저, 그다음 오늘·내일 마감. 체크한 일과 지난 일은 뺀다. */
function todo(x){
 var out=(x.items||[]).map(function(it){return {title:it.title,sub:it.sub,act:it.acts[0]&&(!it.acts[0].to||x.live)?{id:it.id,label:it.acts[0].label}:null};});
 if(x.brief&&x.brief.today)x.brief.waits.forEach(function(w,i){var key=x.brief.id+':'+i,d=x.due(w,x.brief.at,x.now);if(!x.done[key]&&d&&!d.past&&d.left<=1)out.push({title:w,check:key,due:d});});
 return out;
}
function plan(x){
 var b=x.brief;if(!b||!b.plan)return [];
 return b.plan.lines.map(function(l){l=l.replace(/^[-•]\s*/,'');return {text:l,due:x.due(l,b.at,x.now)};}).filter(function(p){return p.due&&!p.due.past;}).sort(function(a,c){return a.due.left-c.due.left;}).slice(0,4);
}
function dueTag(d){return d?'<em class="own-due'+(d.left<=1?' is-near':'')+'">'+esc(d.label)+'</em>':'';}
function careCard(x){
 var list=todo(x),shown=list.slice(0,5);
 return card('care','지금 챙길 것',goBtn('daily',(list.length?list.length+'건 ':'')+'모두 보기'),shown.length?'<ul>'+shown.map(function(t){return t.check?'<li class="is-check"><label><input type="checkbox" data-own-check="'+esc(t.check)+'"><span>'+esc(cut(t.title,60))+'</span>'+dueTag(t.due)+'</label></li>':'<li><span class="home-t"><b>'+esc(t.title)+'</b><small>'+esc(t.sub)+'</small></span>'+(t.act?'<button type="button" class="home-act" data-sec-act="'+esc(t.act.id)+'" data-i="0">'+esc(t.act.label)+'</button>':'')+'</li>';}).join('')+'</ul>':'<p class="home-empty">'+(x.live?'지금 따로 챙길 일이 없어요.':OFF)+'</p>');
}
function planCard(x){
 var p=plan(x),jobs=(x.jobs||[]).filter(function(j){return j.next!=null;}).slice(0,2);
 return card('plan','다음 일정',goBtn('daily','오늘 보기'),(p.length?'<ul>'+p.map(function(i){return '<li>'+dueTag(i.due)+'<span>'+esc(cut(i.text,70))+'</span></li>';}).join('')+'</ul>':'<p class="home-empty">'+(x.live?'받은 브리핑에 남은 일정이 없어요.':OFF)+'</p>')+
 (jobs.length?'<h3>AI가 곧 할 일</h3><ul>'+jobs.map(function(j){return '<li><em class="own-due">'+esc(x.clock(j.next,x.now))+'</em><span>'+esc(j.name)+' <small>'+NAMES[j.who]+'</small></span></li>';}).join('')+'</ul>':''));
}
var LANES=[['check','확인할 답'],['wait','기다리는 답'],['got','답 받음']];
function asksCard(x){
 var rows=x.rows||[],order={check:0,got:1,wait:2},top=rows.filter(function(r){return r.lane!=='done';}).slice().sort(function(a,b){return order[a.lane]-order[b.lane];}).slice(0,5);
 return card('asks','맡긴 일',goBtn('asks',(x.live?rows.length+'건 ':'')+'모두 보기'),'<div class="home-lanes">'+LANES.map(function(l){return '<button type="button" data-home-lane="'+l[0]+'"><b>'+(x.live?rows.filter(function(r){return r.lane===l[0];}).length:'–')+'</b>'+l[1]+'</button>';}).join('')+'</div>'+
 (top.length?'<ul>'+top.map(function(r){var who=r.last?r.last.message.authorId:(r.waiting[0]||(r.people[0]||{}).id);return '<li><button type="button" data-home-lane="'+r.lane+'"><i class="hq-face" data-who="'+esc(who||'')+'" aria-hidden="true"></i><span class="home-t"><b>'+esc(cut(r.title,60))+'</b><small>'+esc(r.lane==='wait'?r.badge:NAMES[who]?NAMES[who]+': '+r.line:r.line)+'</small></span></button></li>';}).join('')+'</ul>':'<p class="home-empty">'+(x.live?'맡긴 일이 없어요. 질문창에서 AI에게 부탁해 보세요.':OFF)+'</p>'));
}
function crewCard(x){
 return card('crew','누구에게 맡길까요?','<span class="home-more">AI '+CREW.length+'명</span>','<ul>'+crewRows(x.live?x.rows:[],x.messages).map(function(c){return '<li><button type="button" data-home-who="'+c.id+'" data-who="'+c.id+'"><span class="home-pic"><i class="hq-face" data-who="'+c.id+'" aria-hidden="true"></i>'+(c.check?'<em>확인할 답 '+c.check+'</em>':c.wait?'<em class="is-wait">기다리는 답 '+c.wait+'</em>':'')+'</span><span class="home-t"><b>'+NAMES[c.id]+'</b> <small>'+DOES[c.id]+'</small></span><span class="home-s">'+(c.last?esc(x.when(c.last,x.now)):x.live?'글 없음':'')+'</span></button></li>';}).join('')+'</ul>');
}
function linksCard(){
 return card('links','바로가기','','<div class="home-tiles">'+LINKS.map(function(l){return l.href?'<a href="'+l.href+'"'+(l.blank?' target="_blank" rel="noopener noreferrer"':'')+'>'+l.label+'</a>':'<button type="button" data-home-go="'+l.go+'"'+(l.scope?' data-scope="'+l.scope+'"':'')+'>'+l.label+'</button>';}).join('')+'</div>');
}
function quickCard(x){
 return x.presets&&x.presets.length?card('quick','빠른 부탁','','<div class="home-chips">'+x.presets.slice(0,6).map(function(p){return '<button type="button" data-home-ask="'+esc(p.id)+'">'+esc(p.label)+'</button>';}).join('')+'</div>'):'';
}
function boardHTML(x){return {side:crewCard(x)+linksCard(),rest:quickCard(x)+careCard(x)+asksCard(x)+planCard(x)};}

var d=root.document,html=d&&d.documentElement,host=null,parts={},hooks=null;
function put(n,h){if(n._html===h)return;var had=n.contains(d.activeElement)&&d.activeElement,key=had&&Array.prototype.map.call(had.attributes,function(a){return /^data-/.test(a.name)?'['+a.name+'="'+root.CSS.escape(a.value)+'"]':'';}).join('');n._html=h;n.innerHTML=h;var back=key&&n.querySelector(key);if(back)back.focus({preventScroll:true});}
function el(cls){var n=d.createElement('div');n.className=cls;return n;}
function big(on){html.classList.toggle('look-map-big',on);var b=parts.size;b.textContent=on?'작게 보기':'크게 보기';b.setAttribute('aria-pressed',String(on));if(on)host.scrollTop=0;root.dispatchEvent(new root.Event('resize'));}
function sky(){var w=d.querySelector('#hqSingleOffice>.crew-weather');if(w)parts.top.append(w);}
function mount(){
 if(host)return true;
 var shell=d.getElementById('hqSingleOffice'),view=d.getElementById('v5MapViewport');if(!shell||!view||!html.classList.contains('hq-shell56'))return false;
 host=el('');host.id='hqHome';host.setAttribute('role','region');host.setAttribute('aria-label','내 비서 홈');
 parts.note=el('home-note');parts.top=el('home-hero');parts.hero=el('');parts.top.append(parts.hero);parts.map=el('home-map');parts.side=el('home-side');parts.rest=el('home-rest');parts.memo=d.createElement('form');parts.memo.className='home-memo';
 parts.memo.innerHTML='<input type="text" maxlength="500" aria-label="메모 남기기" placeholder="떠오른 것 메모하기" autocomplete="off"><button type="submit">저장</button>';
 parts.size=d.createElement('button');parts.size.type='button';parts.size.className='home-size';
 shell.insertBefore(host,shell.firstChild);host.append(parts.note,parts.map,parts.top,parts.rest,parts.side,parts.memo);
 parts.bar=el('home-notice');shell.append(parts.bar);parts.map.append(view,parts.size);
 html.classList.add('look-home');
 /* 날씨 표시는 지도가 준비된 뒤에 생긴다. */
 var mo=new root.MutationObserver(function(){sky();if(parts.top.querySelector('.crew-weather'))mo.disconnect();});mo.observe(shell,{childList:true});
 /* '위치 확대'는 큰 지도에서 보여 준다. */
 d.getElementById('v5Stage').addEventListener('hq:locate',function(){if(!html.classList.contains('look-map-big'))big(true);},true);
 parts.size.addEventListener('click',function(){big(!html.classList.contains('look-map-big'));});big(false);
 /* 작은 지도 위에서 굴린 바퀴는 지도 확대가 아니라 화면 넘기기다. */
 parts.map.addEventListener('wheel',function(e){if(!html.classList.contains('look-map-big')&&!e.ctrlKey)e.stopPropagation();},true);
 d.addEventListener('keydown',function(e){if(e.key==='Escape'&&!e.defaultPrevented&&html.classList.contains('look-map-big')&&!html.classList.contains('hq-shell-page')&&!d.querySelector('dialog[open]')){big(false);parts.size.focus();}});
 parts.memo.addEventListener('submit',function(e){e.preventDefault();var mine=parts.memo.querySelector('input'),input=d.getElementById('memoInput'),form=d.getElementById('memoForm'),t=mine.value.trim();if(!t||!input||!form)return;input.value=t;form.dispatchEvent(new root.Event('submit',{bubbles:true,cancelable:true}));if(!input.value)mine.value='';});
 var go=function(e){
  var b=e.target.closest('[data-home-go],[data-home-lane],[data-home-who],[data-home-ask]');if(!b||!hooks)return;var s=b.dataset;
  if(s.homeLane)hooks.lane(s.homeLane);
  else if(s.homeWho)hooks.pick(s.homeWho);
  else if(s.homeAsk)root.HQQuickAsks.ask(s.homeAsk);
  else if(s.homeGo==='harvest'){var h=d.getElementById('harvestJump');if(h)h.click();}
  else root.HQWorkspace.open(s.homeGo,s.scope||'personal');};
 host.addEventListener('click',go);parts.bar.addEventListener('click',go);
 return true;
}
/* x: {note, now, live, items, jobs, brief, done, rows, messages, presets, due, when, clock, hooks} */
function render(x){
 if(!mount())return;hooks=x.hooks;var h=boardHTML(x);put(parts.note,x.note||'');put(parts.bar,noticeHTML(x));put(parts.hero,captionHTML(x));sky();put(parts.side,h.side);put(parts.rest,h.rest);
}
return Object.freeze({crewRows:crewRows,todo:todo,plan:plan,boardHTML:boardHTML,captionHTML:captionHTML,noticeHTML:noticeHTML,LINKS:LINKS,render:render});
});
