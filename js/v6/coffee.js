/* 비서실 홈의 '오늘의 커피'. 브루 레시피가 토스 서버에 모아 둔 기록(brew-recipes 저장소의 server/brew-store)을 읽기만 한다.
   - 지훈의 Tailscale 기기에서만 열리는 주소다. 비서실에 연결된 기기에서만 5분에 한 번 묻고, 아무것도 보내거나 저장하지 않는다.
   - 한 번도 닿은 적 없는 기기에는 칸을 두지 않는다. 닿던 기기가 못 닿으면 그렇게만 말한다. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQCoffee=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var STORE='https://toss-server.tail4391eb.ts.net:8444',SITE='https://daily-jh.github.io/brew-recipes/',SEEN='hq-coffee-seen-v1',EVERY=300000;
var TASTE={'-2':'많이 시었어요','-1':'조금 시었어요','0':'딱 좋았어요','1':'조금 썼어요','2':'많이 썼어요'};
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function dayKey(t){return new Date(t+9*3600000).toISOString().slice(0,10);}
function clock(at){return new Date(Date.parse(at)+9*3600000).toISOString().slice(11,16);}
/* 서버의 항목을 원두와 잔으로 나눈다. 지운 것과 못 읽는 것은 뺀다. 끝나지 않은 맛 대결의 잔은 이름을 가린다. */
function parse(got){
 var items=got&&got.items||{},beans=[],brews=[],duels={};
 Object.keys(items).forEach(function(k){
  var kind=k.slice(0,k.indexOf('/')),v=null;if(!items[k]||typeof items[k].v!=='string')return;
  if(kind==='duel'){duels[k.slice(5)]=1;return;}
  if(kind!=='bean'&&kind!=='brew')return;
  try{v=JSON.parse(items[k].v);}catch(e){return;}if(!v||typeof v!=='object')return;
  if(kind==='bean'&&v.name&&Number(v.left)>0)beans.push({name:String(v.name),left:Number(v.left),at:Date.parse(v.boughtAt)||0,id:String(v.id)});
  if(kind==='brew'&&isFinite(Date.parse(v.at)))brews.push({at:v.at,title:String(v.title||''),bean:String(v.beanName||''),beanId:String(v.beanId||''),dose:Number(v.dose)||0,taste:v.taste==null?null:v.taste,duel:v.duel?String(v.duel):''});
 });
 brews.forEach(function(b){if(b.duel&&!duels[b.duel]){b.title='맛 대결한 잔';b.bean='';b.taste=null;}});
 brews.sort(function(a,b){return Date.parse(b.at)-Date.parse(a.at);});
 /* 가장 최근에 마신 원두부터, 그다음 새로 산 순 */
 var last={};brews.forEach(function(b){if(!last[b.beanId])last[b.beanId]=Date.parse(b.at);});
 beans.sort(function(a,b){return (last[b.id]||0)-(last[a.id]||0)||b.at-a.at;});
 return {beans:beans,brews:brews};
}
function md(t){var k=dayKey(t);return Number(k.slice(5,7))+'/'+Number(k.slice(8));}
function line(label,html){return '<li><em class="own-due">'+label+'</em><span>'+html+'</span></li>';}
/* PC 첫 화면이 1440×900에서 넘치지 않게 두 줄로만 쓴다. data 가 없으면 닿지 못한 것이다. */
function cardHTML(data,now){
 var head='<section class="home-card home-plan home-coffee"><header><h2>오늘의 커피</h2><a class="home-more" href="'+SITE+'" target="_blank" rel="noopener noreferrer">브루 레시피 열기</a></header>',say=function(t){return head+'<p class="home-empty">'+t+'</p></section>';};
 if(!data)return say('Tailscale을 켜면 보여요.');
 if(!data.brews.length&&!data.beans.length)return say('아직 기록이 없어요. 브루 레시피에서 원두를 등록하면 보여요.');
 var mine=data.brews.filter(function(b){return dayKey(Date.parse(b.at))===dayKey(now);}),last=data.brews[0],dose=(last||{}).dose||15,bags=data.beans.slice(0,3),more=data.beans.length-bags.length;
 return head+'<ul>'+(mine.length?line('오늘 '+mine.length+'잔',mine.slice(0,4).map(function(b,i){return clock(b.at)+' '+esc(b.title||'추출')+(!i&&TASTE[b.taste]?' <small>'+TASTE[b.taste]+'</small>':'');}).join(', ')):line('오늘',last?'아직 내린 잔이 없어요. <small>마지막 잔 '+md(Date.parse(last.at))+' '+esc(last.title)+'</small>':'아직 내린 잔이 없어요.'))+
  line('남은 원두',bags.length?bags.map(function(b){var n=Math.floor(b.left/dose);return esc(b.name)+' <b'+(n<=3?' class="is-near"':'')+'>'+n+'잔</b>';}).join(', ')+(more?' 외 '+more+'개':''):'없어요')+'</ul></section>';
}
var data=null,asked=0,busy=false,down=false;
function seen(v){try{if(v){root.localStorage.setItem(SEEN,'1');return true;}return root.localStorage.getItem(SEEN)==='1';}catch(e){return false;}}
function load(now,done){
 if(busy||(asked&&now-asked<EVERY)||!root.fetch||(root.document&&root.document.hidden))return;
 busy=true;asked=now;var stop=root.AbortController?new root.AbortController():null,t=root.setTimeout(function(){if(stop)stop.abort();},8000);
 root.fetch(STORE+'/api/state?since=0',{credentials:'omit',cache:'no-store',signal:stop?stop.signal:undefined}).then(function(r){if(!r.ok)throw Error('HTTP '+r.status);return r.json();}).then(function(j){data=parse(j);down=false;seen(true);},function(){down=true;}).then(function(){root.clearTimeout(t);busy=false;done();});
}
/* live: 비서실 서버에 연결된 기기인가. 아닌 기기에서는 묻지도 않는다. */
function card(now,live,done){
 if(live)load(now,done);
 if(data)return cardHTML(data,now);
 return live&&down&&seen()?cardHTML(null,now):'';
}
return Object.freeze({STORE:STORE,parse:parse,cardHTML:cardHTML,card:card});
});
