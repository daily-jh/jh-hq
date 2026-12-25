/* 첫 화면(내 비서)의 홈 판. 사무실 지도를 작은 칸으로 줄이고, 남는 자리에 오늘 필요한 것을 모은다.
   - 지금 챙길 것 · 다음 일정 · 맡긴 일 · AI 비서 · 바로가기 · 빠른 부탁(폰) · 메모
   오늘·맡긴 일 화면이 이미 정리한 값만 다시 보여 준다. AI를 부르지 않고 서버에 쓰지 않는다.
   지도는 원래 것을 그대로 옮겨 담고, '크게 보기'를 누르면 예전처럼 화면을 채운다. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQHomeBoard=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var DAY=86400000,CREW=['pickle1','pickle2','claude','gemini','gpt','notion','muse'];
var NAMES={pickle1:'아리',pickle2:'피클',claude:'클로',gemini:'제미',gpt:'이음',notion:'노티',muse:'뮤즈'};
var DOES={pickle1:'일정·브리핑',pickle2:'체험단·미니앱',claude:'글·개발',gemini:'검색·정리',gpt:'문서·기획',notion:'노션 정리',muse:'가격 비교'};
var IC={memo:'<path d="M6 18 17 7l-2-2L4 16v2z"/>',harvest:'<path d="M12 20V9M12 13c-3.5 0-5-2-5-5 3.5 0 5 2 5 5zM12 11c3.5 0 5-2 5-5-3.5 0-5 2-5 5z"/>',meeting:'<circle cx="9" cy="9" r="2.5"/><circle cx="16" cy="10" r="2"/><path d="M4.5 18c.5-3 2.4-4.5 4.5-4.5s4 1.5 4.5 4.5M14 14.5c2.4-.4 4.5 1 5 3.5"/>',quota:'<path d="M5 17a7 7 0 1 1 14 0"/><path d="m12 17 3.5-5"/>',travel:'<path d="M4 13.5 20 5l-4.5 15-3.5-6z"/>',finance:'<path d="M5 5v14h14"/><path d="m8.5 14 3-4 2.5 2.5L18 7"/>'};
/* 여섯 색은 css/hq-look-v7.css 의 data-hue 가 정한다. */
var LINKS=[
 {go:'memo',label:'메모',hue:'gold',icon:'memo'},{go:'harvest',label:'일일수확',hue:'teal',icon:'harvest'},{go:'meeting',label:'회의실',hue:'violet',icon:'meeting'},
 {href:'https://daily-jh.github.io/travel-planner/',blank:true,label:'여행 플래너',hue:'blue',icon:'travel'},{href:'personal-platforms.html#finance',label:'주식 대시보드',hue:'plum',icon:'finance'},{go:'quota',scope:'system',label:'AI 한도',hue:'orange',icon:'quota'}
];
var HUES=['orange','blue','teal','plum','gold','violet'];
var OFF='서버에 연결되면 보여요.';
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function cut(s,n){s=String(s||'');return s.length>n?s.slice(0,n-1)+'…':s;}
function svg(k){return '<svg viewBox="0 0 24 24" aria-hidden="true">'+IC[k]+'</svg>';}
function card(key,hue,title,more,body){return '<section class="home-card home-'+key+'" data-hue="'+hue+'"><header><h2>'+title+'</h2>'+(more||'')+'</header>'+body+'</section>';}
function goBtn(view,label){return '<button type="button" class="home-more" data-home-go="'+view+'">'+label+'</button>';}
/* AI마다 기다리는 답 수와 마지막 글 시각만 말한다. 일하는 중인지는 알 수 없으므로 적지 않는다. */
function crewRows(rows,messages){
 return CREW.map(function(id){var wait=(rows||[]).filter(function(r){return r.waiting.indexOf(id)>=0;}).length,last='';(messages||[]).forEach(function(m){if(m&&m.authorId===id&&String(m.at)>last)last=String(m.at);});return {id:id,wait:wait,last:last};});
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
 return card('care','orange','지금 챙길 것'+(list.length?' <small>'+list.length+'</small>':''),goBtn('daily','모두 보기'),shown.length?'<ul>'+shown.map(function(t){return t.check?'<li class="is-check"><label><input type="checkbox" data-own-check="'+esc(t.check)+'"><span>'+esc(cut(t.title,60))+'</span>'+dueTag(t.due)+'</label></li>':'<li><span class="home-t"><b>'+esc(t.title)+'</b><small>'+esc(t.sub)+'</small></span>'+(t.act?'<button type="button" class="home-act" data-sec-act="'+esc(t.act.id)+'" data-i="0">'+esc(t.act.label)+'</button>':'')+'</li>';}).join('')+'</ul>':'<p class="home-empty">'+(x.live?'지금 따로 챙길 일이 없어요.':OFF)+'</p>');
}
function planCard(x){
 var p=plan(x),jobs=(x.jobs||[]).filter(function(j){return j.next!=null;}).slice(0,2);
 return card('plan','blue','다음 일정','',(p.length?'<ul>'+p.map(function(i){return '<li>'+dueTag(i.due)+'<span>'+esc(cut(i.text,70))+'</span></li>';}).join('')+'</ul>':'<p class="home-empty">'+(x.live?'받은 브리핑에 남은 일정이 없어요.':OFF)+'</p>')+
 (jobs.length?'<h3>AI가 곧 할 일</h3><ul>'+jobs.map(function(j){return '<li><em class="own-due">'+esc(x.clock(j.next,x.now))+'</em><span>'+esc(j.name)+' <small>'+NAMES[j.who]+'</small></span></li>';}).join('')+'</ul>':''));
}
var LANES=[['check','확인할 답'],['wait','기다리는 중'],['got','답 받음']];
function asksCard(x){
 var rows=x.rows||[],order={check:0,got:1,wait:2},top=rows.filter(function(r){return r.lane!=='done';}).slice().sort(function(a,b){return order[a.lane]-order[b.lane];}).slice(0,3);
 return card('asks','teal','맡긴 일','','<div class="home-lanes">'+LANES.map(function(l){return '<button type="button" data-home-lane="'+l[0]+'"><b>'+(x.live?rows.filter(function(r){return r.lane===l[0];}).length:'–')+'</b>'+l[1]+'</button>';}).join('')+'</div>'+
 (top.length?'<ul>'+top.map(function(r){var who=r.last?r.last.message.authorId:(r.waiting[0]||(r.people[0]||{}).id);return '<li><button type="button" data-home-lane="'+r.lane+'"><i class="hq-face" data-who="'+esc(who||'')+'" aria-hidden="true"></i><span class="home-t"><b>'+esc(cut(r.title,60))+'</b><small>'+esc(r.lane==='wait'?r.badge:NAMES[who]?NAMES[who]+': '+r.line:r.line)+'</small></span></button></li>';}).join('')+'</ul>':'<p class="home-empty">'+(x.live?'맡긴 일이 없어요. 질문창에서 AI에게 부탁해 보세요.':OFF)+'</p>'));
}
function crewCard(x){
 return card('crew','violet','누구에게 맡길까요?','','<ul>'+crewRows(x.live?x.rows:[],x.messages).map(function(c){return '<li><button type="button" data-home-who="'+c.id+'" data-who="'+c.id+'"><i class="hq-face" data-who="'+c.id+'" aria-hidden="true"></i><span class="home-t"><b>'+NAMES[c.id]+'</b><small>'+DOES[c.id]+'</small></span><span class="home-s'+(c.wait?' is-wait':'')+'">'+(c.wait?'답 기다림 '+c.wait:c.last?esc(x.when(c.last,x.now)):x.live?'글 없음':'미확인')+'</span></button></li>';}).join('')+'</ul>');
}
function linksCard(){
 return card('links','plum','바로가기',goBtn('tools','전체 메뉴'),'<div class="home-tiles">'+LINKS.map(function(l){var inner='<i>'+svg(l.icon)+'</i>'+l.label;return l.href?'<a data-hue="'+l.hue+'" href="'+l.href+'"'+(l.blank?' target="_blank" rel="noopener noreferrer"':'')+'>'+inner+'</a>':'<button type="button" data-hue="'+l.hue+'" data-home-go="'+l.go+'"'+(l.scope?' data-scope="'+l.scope+'"':'')+'>'+inner+'</button>';}).join('')+'</div>');
}
function quickCard(x){
 return x.presets&&x.presets.length?card('quick','gold','빠른 부탁','','<div class="home-chips">'+x.presets.slice(0,6).map(function(p,i){return '<button type="button" data-hue="'+HUES[i%6]+'" data-home-ask="'+esc(p.id)+'">'+esc(p.label)+'</button>';}).join('')+'</div>'):'';
}
function boardHTML(x){return {side:crewCard(x),rest:quickCard(x)+careCard(x)+planCard(x)+asksCard(x)+linksCard()};}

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
 shell.insertBefore(host,shell.firstChild);host.append(parts.note,parts.top,parts.map,parts.side,parts.memo,parts.rest);parts.map.append(view,parts.size);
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
 host.addEventListener('click',function(e){
  var b=e.target.closest('[data-home-go],[data-home-lane],[data-home-who],[data-home-ask]');if(!b||!hooks)return;var s=b.dataset;
  if(s.homeLane)hooks.lane(s.homeLane);
  else if(s.homeWho)hooks.pick(s.homeWho);
  else if(s.homeAsk)root.HQQuickAsks.ask(s.homeAsk);
  else if(s.homeGo==='tools'){var m=d.querySelector('.v54-dock-more > summary');if(m)m.click();}
  else if(s.homeGo==='harvest'){var h=d.getElementById('harvestJump');if(h)h.click();}
  else root.HQWorkspace.open(s.homeGo,s.scope||'personal');});
 return true;
}
/* x: {note, hero, now, live, items, jobs, brief, done, rows, messages, presets, due, when, clock, hooks} */
function render(x){
 if(!mount())return;hooks=x.hooks;var h=boardHTML(x);put(parts.note,x.note||'');put(parts.hero,x.hero);sky();put(parts.side,h.side);put(parts.rest,h.rest);
}
return Object.freeze({crewRows:crewRows,todo:todo,plan:plan,boardHTML:boardHTML,LINKS:LINKS,render:render});
});
