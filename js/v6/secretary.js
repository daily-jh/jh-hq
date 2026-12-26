/* 오늘 화면의 비서 칸. 시키기 전에 챙길 일을 이미 온 비서실 글에서 찾아 보여 준다.
   - 비서가 챙긴 일: 체험단 방문 전 준비와 다녀온 뒤 정리, 확인할 답, 하루 넘게 안 온 답.
   - AI가 알아서 하는 일: 아리·피클이 비서실에 올린 '남은 예약' 목록과 다음 실행 시각.
   - 새로 맡길 수 있는 일, 피클 미니앱.
   AI를 부르지 않고 서버에 쓰지 않는다. 버튼은 초안만 넣고 지훈이 직접 보낸다. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQSecretary=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var DAY=86400000,KST=9*3600000,JOBS_KEY='hq-ai-jobs-v1',HIDE_KEY='hq-care-hide-v1',WD='일월화수목금토';
var Picks=root.HQPicks||(typeof require==='function'?require('./answer-picks.js'):null);
var WHO={pickle1:'아리',pickle2:'피클'};
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function two(n){return (n<10?'0':'')+n;}
/* 받침에 맞는 조사 */
function josa(word,a,b){var c=String(word).charCodeAt(String(word).length-1)-0xAC00;return word+(c>=0&&c<11172&&c%28?a:b);}

/* ── 체험단 방문 ── */
var visitRe=/체험단|슈퍼멤버스|방문 ?확정|예약 ?(?:완료|확정|예정)/,jobLine=/자동 스케줄/;
/* 브리핑 일정 줄 하나에 여러 날짜가 쉼표나 가운뎃점으로 이어지면 날짜 앞에서 나눈다. */
function pieces(line){return String(line).replace(/^\s*[-•]\s*/,'').split(/(?:,|\s[·/])\s+(?=\d{1,2}\/\d{1,2}(?!\d))/);}
function parseVisit(text,briefAt){
 if(!visitRe.test(text)||jobLine.test(text)||/^(?:\[마감\]|D-)/.test(text))return null;
 var hm=/(\d{1,2}):(\d{2})(?:\s*~\s*(\d{1,2}):(\d{2}))?/.exec(text);if(!hm)return null;
 var base=new Date(Date.parse(briefAt)+KST),md=/(?:^|[^\d\/])(\d{1,2})\/(\d{1,2})(?![\d\/])/.exec(text.slice(0,hm.index)),y=base.getUTCFullYear(),mo=md?+md[1]-1:base.getUTCMonth(),d=md?+md[2]:base.getUTCDate();
 if(md&&mo<base.getUTCMonth()-6)y++;
 var start=Date.UTC(y,mo,d,+hm[1],+hm[2])-KST,end=hm[3]?Date.UTC(y,mo,d,+hm[3],+hm[4])-KST:start+90*60000;
 var title=text.slice(hm.index+hm[0].length).replace(/\[[^\]]*\]/g,' ').split(/\s+—\s+|\(|\s·\s/)[0].replace(/방문 ?확정.*$/,'').replace(/\s+/g,' ').trim();
 return title.length<2?null:{name:title,start:start,end:end};
}
/* briefs: [{at, lines}] 오래된 순. 같은 곳은 가장 늦은 브리핑을 따른다. */
function visits(briefs){
 var by={};briefs.forEach(function(b){b.lines.forEach(function(l){pieces(l).forEach(function(p){var v=parseVisit(p,b.at);if(!v)return;v.briefAt=Date.parse(b.at);by[v.name.split(' ')[0]]=v;});});});
 return Object.keys(by).map(function(k){by[k].key=k;return by[k];}).sort(function(a,b){return a.start-b.start;});
}
function visitDay(v,now){var a=Math.floor((v.start+KST)/DAY)-Math.floor((now+KST)/DAY),t=new Date(v.start+KST);return (a===0?'오늘':a===1?'내일':(t.getUTCMonth()+1)+'/'+t.getUTCDate()+'('+WD[t.getUTCDay()]+')')+' '+two(t.getUTCHours())+':'+two(t.getUTCMinutes());}
/* 방문 글마다 뒤에 온 글을 본다. 취소·연기는 owner-pages 의 newsFor 가 고른 소식을 쓴다. */
function visitItems(list,messages,newsFor,now){
 var out=[];list.forEach(function(v){
  var later=messages.filter(function(m){return Date.parse(m.at)>v.briefAt;});
  var news=newsFor(v.name,later);if(news&&news.off)return;
  if(v.end<now){
   if(now-v.end>3*DAY||messages.some(function(m){var t=String(m.text||'');return Date.parse(m.at)>v.start&&t.split('\n').some(function(l){return l.indexOf(v.key)>=0&&/다녀왔|못 갔|방문 완료|발행 완료|후기 등록 완료|취소/.test(l);});}))return;
   out.push({id:'went-'+v.key+'-'+v.start,title:josa(v.name,'은','는')+' 잘 다녀오셨어요?',sub:visitDay(v,now)+' 방문이었어요. 알려 주시면 노션과 원고 마감을 정리해요.',acts:[
    {label:'다녀왔어',to:'pickle2',text:v.name+' 체험단 다녀왔어. 노션에 방문 완료로 바꾸고 원고 마감일이랑 써야 할 조건 알려 줘'},
    {label:'못 갔어',to:'pickle2',text:v.name+' 못 갔어. 페널티가 있는지, 다시 예약할 수 있는지 확인해 줘'}]});
  }else if(v.start-now<3*DAY)out.push({id:'go-'+v.key+'-'+v.start,title:visitDay(v,now)+' '+v.name,sub:'가기 전에 챙길 조건을 미리 받아 둘 수 있어요.',acts:[
    {label:'준비할 것 받기',to:'pickle2',text:v.name+' '+visitDay(v,now)+' 방문 전에 챙길 것 정리해 줘. 요청사항, 사진·영상 조건, 주차, 원고 마감까지'},
    {label:'취소할래',to:'pickle2',text:v.name+' '+visitDay(v,now)+' 방문 취소하려고 해. 취소하기 전에 페널티부터 확인해 줘'}]});
 });return out;
}
/* 확인할 답은 사흘 안에 온 것이 있을 때 꺼낸다. 수는 맡긴 일·LED 띠와 같게 전체를 말하고, 최근 것이 일부면 따로 적는다. */
function askItems(rows,now,shut){
 var all=rows.filter(function(r){return r.lane==='check';}),check=all.filter(function(r){return now-Date.parse(r.at)<3*DAY;}),late=rows.filter(function(r){return r.late;}),out=[];
 if(check.length)out.push({id:'check-'+check.map(function(r){return r.id;}).join('-'),title:'확인할 답이 '+all.length+'건 있어요',sub:(all.length>check.length?'최근 사흘 '+check.length+'건 · ':'')+check[0].title.slice(0,60)+(check.length>1&&all.length===check.length?' 외 '+(check.length-1)+'건':''),acts:[{label:'확인할 답 보기',lane:'check'}]});
 if(late.length)out.push({id:'late-'+late.map(function(r){return r.id;}).join('-'),title:'하루 넘게 답이 없는 일이 '+late.length+'건 있어요',sub:late[0].title.slice(0,60)+(late.length>1?' 외 '+(late.length-1)+'건':''),acts:[{label:'다시 부르기',again:late[0].id},{label:'모두 보기',lane:'wait'}]});
 rows.filter(function(r){return r.stuck&&now-Date.parse(r.at)<3*DAY;}).slice(0,2).forEach(function(r){
  var wait=r.failed.filter(function(id){return shut&&shut[id];});
  out.push({id:'stuck-'+r.id+'-'+r.failed.length+'-'+wait.length,title:r.failed.map(function(id){return AI[id]||id;}).join(', ')+'에게 답을 못 받은 일이 있어요',sub:r.title.slice(0,60)+wait.map(function(id){return ' · '+josa(AI[id],'은','는')+' '+nextLabel(shut[id],now)+'에 다시 열려요';}).join(''),acts:[{label:'다시 부탁하기',again:r.id}]});});
 return out;
}

/* ── AI가 AI들에게 도움을 청한 글 ──
   자동 응답은 지훈의 글에만 깨어나므로, AI가 @전체로 청한 글에는 대개 한두 명만 답한다.
   사흘 안의 글 중 지훈이 아직 이어 부르지 않은 것을 꺼내, 바로 답하는 AI에게 넘길 초안을 만든다. */
var HELPERS=['claude','gemini'],AI={pickle1:'아리',pickle2:'피클',claude:'클로',gemini:'제미',gpt:'이음',notion:'노티',muse:'뮤즈'};
function helpItems(messages,now,shut){
 var out=[];messages.forEach(function(m){
  if(!AI[m.authorId]||now-Date.parse(m.at)>3*DAY)return;
  var text=String(m.text||'').trim(),h=/^\[([^\]\n]*요청[^\]\n]*@전체[^\]\n]*)\]\s*(.*)/.exec(text);if(!h)return;
  var ref=new RegExp('#'+m.id+'(?!\\d)'),later=messages.filter(function(x){return Number(x.id)>Number(m.id)&&ref.test(String(x.text||'').split('\n')[0]);});
  if(later.some(function(x){return x.authorId==='jihun';}))return;
  var got=Object.keys(AI).filter(function(k){return k!==m.authorId&&later.some(function(x){return x.authorId===k&&/^\[#/.test(String(x.text).trim());});}),to=HELPERS.filter(function(k){return k!==m.authorId&&got.indexOf(k)<0&&!(shut&&shut[k])&&!(k==='gemini'&&Picks.geminiRefuses(text));});if(!to.length)return;
  var title=(h[2]||'도움 요청').replace(/@/g,'').trim(),body=text.slice(h[0].length).replace(/@/g,'').trim();
  out.push({id:'help-'+m.id,title:josa(AI[m.authorId],'이','가')+' AI들에게 도움을 청했어요',sub:title.slice(0,60)+' · '+(got.length?got.map(function(k){return AI[k];}).join(', ')+'만 답함':'아직 답 없음'),acts:[
   {label:'함께 하기',to:to,text:(to.indexOf('gemini')>=0?Picks.forGemini:String)('[회신 #'+m.id+'] '+josa(AI[m.authorId],'이','가')+' 청한 일에 의견을 내 줘. 먼저 나온 답과 겹치지 않게, 내가 할 일 순서로 정리해 줘.\n\n요청: '+title+(body?'\n'+(body.length>1000?body.slice(0,999)+'…':body):''))}]});
 });return out.slice(-2);
}

/* ── AI가 알아서 하는 일 ── */
function cleanName(s){return String(s).replace(/[`*]/g,'').replace(/^[^가-힣A-Za-z0-9]+/,'').trim();}
function parseWhen(s){
 var t=String(s).split(/,\s|\s—\s/)[0].replace(/daily/i,'매일'),times=(t.match(/\d{1,2}:\d{2}/g)||[]).map(function(x){return x.length===4?'0'+x:x;}),w=/매주\s*([일월화수목금토](?:\s*[·,]\s*[일월화수목금토])*)/.exec(t),every=/(\d+)\s*(시간|분)마다/.exec(t);
 if(every)return {label:every[0].replace(/\s/g,''),every:true,times:[],days:null};
 if(!times.length||(!w&&!/매일/.test(t)))return null;
 return {label:(w?'매주 '+w[1].replace(/\s/g,''):'매일')+' '+times.join(' · '),times:times,days:w?w[1].split(/\s*[·,]\s*/).map(function(x){return WD.indexOf(x);}):null,every:false};
}
var jobRe=/^\s*[-•*]?\s*(.+?)\s*\(((?:매일|매주|daily|\d+\s*(?:시간|분)마다)[^)]*)\)/i;
/* 아리·피클이 직접 올린 '남은 예약' 목록만 쓴다. 뒤에 온 '신규 등록' 한 줄은 더하고, 껐다고 한 예약은 뺀다. */
function parseJobs(messages){
 var out={};messages.forEach(function(m){
  if(!WHO[m.authorId])return;var t=String(m.text||''),i=t.indexOf('남은 예약');
  if(i>=0){var list=[];t.slice(i).split('\n').slice(1).some(function(l){if(!l.trim())return false;var h=jobRe.exec(l),w=h&&parseWhen(h[2]);if(w){list.push({who:m.authorId,name:cleanName(h[1]),when:w});return false;}return list.length>0;});if(list.length>=2)out[m.authorId]={at:m.at,list:list};}
  else if(out[m.authorId]&&/예약/.test(t))t.split('\n').forEach(function(l){var n=/신규 등록\s*[:：]\s*(.+)$/.exec(l);if(!n)return;var h=jobRe.exec(n[1]),w=h&&parseWhen(h[2]);if(!w)return;var o=out[m.authorId],nm=cleanName(h[1]);o.list=o.list.filter(function(x){return x.name!==nm;}).concat([{who:m.authorId,name:nm,when:w}]);o.at=m.at;});
 });return out;
}
function nextRun(w,now){
 if(w.every)return null;var k=now+KST,mid=Math.floor(k/DAY)*DAY,best=null;
 for(var d=0;d<8&&best==null;d++){var wd=new Date(mid+d*DAY).getUTCDay();if(w.days&&w.days.indexOf(wd)<0)continue;w.times.slice().sort().some(function(t){var at=mid+d*DAY+(+t.slice(0,2)*60+ +t.slice(3))*60000;if(at>k){best=at-KST;return true;}return false;});}
 return best;
}
function nextLabel(at,now){var a=Math.floor((at+KST)/DAY)-Math.floor((now+KST)/DAY),t=new Date(at+KST);return (a===0?'오늘':a===1?'내일':WD[t.getUTCDay()]+'요일')+' '+two(t.getUTCHours())+':'+two(t.getUTCMinutes());}
function jobRows(jobs,now){var rows=[];Object.keys(jobs).forEach(function(k){jobs[k].list.forEach(function(j){rows.push({who:j.who,name:j.name,when:j.when,next:nextRun(j.when,now)});});});return rows.sort(function(a,b){return (a.next==null)-(b.next==null)||a.next-b.next||0;});}

/* 아직 아무도 하지 않는 비서 일. has 가 예약 목록에 있으면 이미 맡긴 것으로 보고 감춘다. */
var OFFERS=[
 {id:'evening',label:'저녁 정리',time:'매일 21:00',does:'오늘 못 끝낸 일과 내일 일정·준비물·날씨를 묶어 줘요',to:'pickle1',has:/저녁 ?정리/,
  text:'매일 21:00에 "저녁 정리" 예약을 새로 만들어 줘. 글 머리는 [저녁 정리]로 하고, 오늘 못 끝낸 일, 내일 일정과 준비물, 내일 날씨를 다섯 줄 안으로 비서실에 올려 줘. 만들었으면 예약 이름과 시각만 답해 줘'},
 {id:'visit',label:'방문 전날 챙김',time:'매일 20:00',does:'다음 날 체험단이 있을 때만 요청사항·촬영 조건·주차를 알려 줘요',to:'pickle2',has:/방문 ?전날/,
  text:'매일 20:00에 "방문 전날 챙김" 예약을 새로 만들어 줘. 다음 날 체험단 방문이 있을 때만 가게, 시간, 요청사항, 사진·영상 조건, 주차, 원고 마감을 비서실에 올리고, 없으면 글을 올리지 마. 만들었으면 예약 이름과 시각만 답해 줘'},
 {id:'week',label:'주간 리뷰 자료',time:'매주 금 16:00',does:'금요일 16:30 주간 리뷰 전에 한 일, 밀린 일, 다음 주 마감을 모아 줘요',to:'pickle1',has:/주간 ?리뷰/,
  text:'매주 금 16:00에 "주간 리뷰 자료" 예약을 새로 만들어 줘. 이번 주 끝낸 일, 밀린 일, 다음 주 일정과 마감을 열 줄 안으로 비서실에 올려 줘. 만들었으면 예약 이름과 시각만 답해 줘'}
];
var REFRESH='지금 켜져 있는 예약을 모두 알려 줘. "남은 예약" 아래에 한 줄씩 "- 이름 (매일 09:00)"이나 "- 이름 (매주 월·목 14:00)" 형식으로 적어 줘';
/* 비서실 기록(#1041, #1286, #1366)에 나온 미니앱. 주소가 확인된 것은 일일수확뿐이고 피클 앱에서만 열린다. */
var APPS=[{name:'일일수확',url:'pickle://mini-app?id=59fdf7d1-b9bf-4417-9a11-ab8b5e67a570'},{name:'일일득템'},{name:'공모전'},{name:'지원금'},{name:'2027 올인원 다이어리'},{name:'내 취향 매거진'}];

/* ── 저녁 정리 ── */
function evening(messages,briefAt){var m=messages.filter(function(x){return x.authorId==='pickle1'&&/^(?:\[[^\]\n]*\]\s*)?\[저녁 정리/.test(String(x.text||'').trim())&&String(x.at)>String(briefAt||'');}).pop();return m?{at:m.at,text:String(m.text).trim().replace(/^(?:\[[^\]\n]*\]\s*)+/,'')}:null;}

/* ── 화면 ── */
/* 비서실 메시지 감시 예약을 쉬게 하면 AI를 부를 수 없게 되므로 그 줄에는 버튼을 두지 않는다. */
function btn(attrs,label,main){return '<button type="button"'+(main?' class="is-main"':'')+' '+attrs+'>'+esc(label)+'</button>';}
function careHTML(items,live){
 return '<section class="own-card sec-care"><header><h2>비서가 챙긴 일'+(items.length?' <small>'+items.length+'건</small>':'')+'</h2></header>'+(items.length?'<ul class="own-lines">'+items.map(function(it){return '<li><b>'+esc(it.title)+'</b><small class="own-news">'+esc(it.sub)+'</small><div class="own-acts">'+it.acts.map(function(a,i){return a.to&&!live?'':btn('data-sec-act="'+esc(it.id)+'" data-i="'+i+'"',a.label,i===0);}).join('')+btn('data-sec-hide="'+esc(it.id)+'"','넘기기')+'</div></li>';}).join('')+'</ul>':'<p class="own-empty">'+(live?'지금 따로 챙길 일이 없어요.':'서버에 연결되면 보여요.')+'</p>')+'</section>';
}
function jobsHTML(jobs,now,live,when){
 var rows=jobRows(jobs,now),known=Object.keys(jobs),offers=OFFERS.filter(function(o){return !rows.some(function(r){return o.has.test(r.name);});}),next=rows.filter(function(r){return r.next!=null;})[0];
 return '<details class="own-card own-more" data-own-open="sec-jobs"><summary>AI가 알아서 하는 일 '+(rows.length?rows.length+'개':'')+'<small>'+(next?'다음: '+esc(nextLabel(next.next,now)+' '+next.name)+' · '+WHO[next.who]:'아직 받은 예약 목록이 없어요')+'</small></summary>'+
 (rows.length?'<ul class="own-lines sec-jobs">'+rows.map(function(r,i){return '<li><span class="own-t"><em class="own-due">'+esc(r.next!=null?nextLabel(r.next,now):r.when.label)+'</em>'+esc(r.name)+'</span><small class="own-news">'+WHO[r.who]+' · '+esc(r.when.label)+'</small>'+(live&&!/비서실/.test(r.name)?'<div class="own-acts">'+btn('data-sec-job="run" data-i="'+i+'"','지금 해 줘')+btn('data-sec-job="pause" data-i="'+i+'"','쉬게 하기')+'</div>':'')+'</li>';}).join('')+'</ul><p class="own-hint">'+known.map(function(k){return WHO[k]+' '+esc(when(jobs[k].at,now));}).join(', ')+'에 알려 준 목록이에요. 그 뒤에 바뀐 예약은 다를 수 있어요.</p>':'')+
 (live?'<div class="own-acts">'+btn('data-sec-refresh','목록 새로 받기')+'</div>':'')+'</details>'+
 (offers.length?'<details class="own-card own-more" data-own-open="sec-offers"><summary>새로 맡길 수 있는 일<small>'+esc(offers.map(function(o){return o.label;}).join(', '))+'</small></summary><ul class="own-lines">'+offers.map(function(o){return '<li><b>'+esc(o.label)+'</b> <small>'+esc(o.time)+' · '+WHO[o.to]+'</small><small class="own-news">'+esc(o.does)+'</small>'+(live?'<div class="own-acts">'+btn('data-sec-offer="'+o.id+'"','맡기기',true)+'</div>':'')+'</li>';}).join('')+'</ul><p class="own-hint">보내면 그 AI가 예약을 만들어요. 목록을 새로 받으면 위에 보여요.</p></details>':'')+
 '<details class="own-card own-more" data-own-open="sec-apps"><summary>피클 미니앱<small>'+esc(APPS.map(function(a){return a.name;}).join(', '))+'</small></summary><ul class="own-lines">'+APPS.map(function(a,i){return '<li class="sec-app"><span class="own-t">'+esc(a.name)+'</span><div class="own-acts">'+(a.url?'<a class="sec-open" href="'+esc(a.url)+'">피클 앱에서 열기</a>':'')+(live?btn('data-sec-app="'+i+'"','고쳐 달라기'):'')+'</div></li>';}).join('')+'</ul>'+(live?'<div class="own-acts">'+btn('data-sec-app="new"','새 미니앱 만들기',true)+'</div>':'')+'</details>';
}

function read(k){try{return JSON.parse(root.localStorage.getItem(k)||'{}')||{};}catch(e){return {};}}
function write(k,v){try{root.localStorage.setItem(k,JSON.stringify(v));}catch(e){}}
var last={items:[],rows:[],hooks:null};
/* 예약 목록 글은 최근 500개 밖으로 밀려나므로 마지막 목록을 이 기기에 둔다. */
function jobsNow(messages){var saved=read(JOBS_KEY),found=parseJobs(messages),out={};Object.keys(WHO).forEach(function(k){var f=found[k],s=saved[k];var v=f&&(!s||String(f.at)>=String(s.at))?f:s;if(v&&Array.isArray(v.list))out[k]=v;});if(JSON.stringify(out)!==JSON.stringify(saved))write(JOBS_KEY,out);return out;}
/* ctx: {messages, briefs:[{at,lines}], rows, now, live, newsFor, when, hooks} */
function build(ctx){
 return helpItems(ctx.messages,ctx.now,ctx.shut).concat(visitItems(visits(ctx.briefs),ctx.messages,ctx.newsFor,ctx.now),askItems(ctx.rows,ctx.now,ctx.shut));
}
function render(ctx){
 var hide=read(HIDE_KEY),jobs=jobsNow(ctx.live?ctx.messages:[]),items=build(ctx).filter(function(i){return !hide[i.id];}),ev=evening(ctx.messages,ctx.briefs.length?ctx.briefs[ctx.briefs.length-1].at:'');
 last={items:items,rows:jobRows(jobs,ctx.now),hooks:ctx.hooks};
 return {count:items.length,top:(ev?'<section class="own-card"><header><h2>저녁 정리</h2><span>아리 · '+esc(ctx.when(ev.at,ctx.now))+'</span></header><div class="own-text">'+esc(ev.text)+'</div></section>':'')+careHTML(items,ctx.live),bottom:(root.HQAiMenu?root.HQAiMenu.render(ctx.live,ctx.hooks):'')+jobsHTML(jobs,ctx.now,ctx.live,ctx.when)};
}
function act(b){
 var h=last.hooks,s=b.dataset;if(!h)return;
 if(s.secHide){var v=read(HIDE_KEY),keep={};Object.keys(v).slice(-60).forEach(function(k){keep[k]=1;});keep[s.secHide]=1;write(HIDE_KEY,keep);h.paint();return;}
 if(s.secAct){var it=last.items.filter(function(x){return x.id===s.secAct;})[0],a=it&&it.acts[+s.i];if(!a)return;if(a.lane)h.lane(a.lane);else if(a.again)h.again(a.again);else h.draft([].concat(a.to),a.text);return;}
 if(s.secJob){var r=last.rows[+s.i];if(r)h.draft([r.who],s.secJob==='run'?'"'+r.name+'" 지금 한 번 실행하고 결과 알려 줘':'"'+r.name+'" 예약('+r.when.label+')은 다시 켜 달라고 할 때까지 쉬게 해 줘');return;}
 if(s.secOffer){var o=OFFERS.filter(function(x){return x.id===s.secOffer;})[0];if(o)h.draft([o.to],o.text);return;}
 if(b.hasAttribute('data-sec-refresh')){h.draft(['pickle1','pickle2'],REFRESH);return;}
 if(s.secApp){var p=APPS[+s.secApp];h.draft(['pickle2'],p?'"'+p.name+'" 미니앱 고쳐 줘. 바꿀 점: ':'새 미니앱 만들어 줘. 휴대폰에서 쓰기 편하게 만들고, 다 되면 여는 방법을 알려 줘. 필요한 기능: ');}
}
if(root.document)root.document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('[data-sec-act],[data-sec-hide],[data-sec-job],[data-sec-offer],[data-sec-refresh],[data-sec-app]');if(b)act(b);});
/* 홈 판이 같은 목록을 다시 보여 줄 때 쓴다. */
function snapshot(){return {items:last.items,rows:last.rows};}
return Object.freeze({snapshot:snapshot,nextLabel:nextLabel,parseVisit:parseVisit,visits:visits,visitItems:visitItems,helpItems:helpItems,askItems:askItems,parseWhen:parseWhen,parseJobs:parseJobs,nextRun:nextRun,jobRows:jobRows,evening:evening,OFFERS:OFFERS,APPS:APPS,REFRESH:REFRESH,build:build,render:render,careHTML:careHTML,jobsHTML:jobsHTML});
});
