'use strict';
/* 홈의 오늘의 커피: 읽기만 하고, 비서실에 연결된 기기에서만 묻고, 모르는 것은 말하지 않는다. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'../js/v6/coffee.js'),'utf8'),C=require('../js/v6/coffee.js'),now=Date.parse('2026-12-28T05:00:00Z');
const it=v=>({v:v===null?null:JSON.stringify(v),r:1});
const items={
 'bean/a':it({id:'a',name:'예가체프',left:120,boughtAt:'2026-12-10T00:00:00Z'}),'bean/b':it({id:'b',name:'우일라',left:30,boughtAt:'2026-12-20T00:00:00Z'}),'bean/c':it({id:'c',name:'빈 봉투',left:0}),'bean/d':it(null),
 'brew/1':it({id:'1',at:'2026-12-27T23:10:00Z',title:'스위트',beanId:'b',beanName:'우일라',dose:15,taste:0}),
 'brew/2':it({id:'2',at:'2026-12-27T14:00:00Z',title:'어제 잔',beanId:'a',dose:15,taste:null}),
 'brew/3':it({id:'3',at:'2026-12-28T01:00:00Z',title:'비밀 레시피',beanName:'비밀 원두',beanId:'a',dose:15,taste:1,duel:'x'}),
 'brew/4':{v:'{깨진 글',r:1},'recipe/z':it({slug:'z'})};

test('한국 시간으로 오늘 잔만 보이고 남은 잔 수를 센다',()=>{
 const h=C.cardHTML(C.parse({items}),now);assert.match(h,/08:10/);assert.match(h,/오늘 2잔/);assert.match(h,/08:10 스위트/);assert.doesNotMatch(h,/어제 잔|빈 봉투/);
 assert.match(h,/우일라 <b class="is-near">2잔/);assert.match(h,/예가체프 <b>8잔/);});
test('끝나지 않은 맛 대결은 이름과 맛을 가리고, 끝나면 보인다',()=>{
 const h=C.cardHTML(C.parse({items}),now);assert.doesNotMatch(h,/비밀|썼어요/);assert.match(h,/맛 대결한 잔/);
 assert.match(C.cardHTML(C.parse({items:{...items,'duel/x':it({id:'x'})}}),now),/비밀 레시피/);});
test('기록이 없거나 오늘 잔이 없으면 그렇게만 말하고, 받은 글은 이스케이프한다',()=>{
 assert.match(C.cardHTML(C.parse({items:{}}),now),/아직 기록이 없어요/);assert.match(C.cardHTML(C.parse({items:{'brew/2':items['brew/2']}}),now),/아직 내린 잔이 없어요. <small>마지막 잔 12\/27 어제 잔/);
 assert.match(C.cardHTML(C.parse({items:{'bean/a':it({id:'a',name:'<img src=x>',left:90})}}),now),/&lt;img/);});

function page(fetch,seen){const store=new Map(seen?[['hq-coffee-seen-v1','1']]:[]),calls=[];
 const w={setTimeout:()=>1,clearTimeout(){},AbortController,localStorage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v)},document:{hidden:false},fetch:(...a)=>{calls.push(a);return fetch();}};
 vm.runInNewContext(src,{globalThis:w});return {C:w.HQCoffee,calls,store};}
const tick=()=>new Promise(r=>setImmediate(r));
test('비서실에 연결되지 않은 기기에서는 묻지 않고, 연결되면 5분에 한 번만 묻는다',async()=>{
 const p=page(async()=>({ok:true,json:async()=>({items})}));let n=0;const done=()=>n++;
 assert.equal(p.C.card(now,false,done),'');assert.equal(p.calls.length,0);
 assert.equal(p.C.card(now,true,done),'');await tick();await tick();assert.equal(n,1);assert.match(p.C.card(now+1000,true,done),/오늘의 커피/);assert.equal(p.calls.length,1);
 p.C.card(now+300001,true,done);assert.equal(p.calls.length,2);assert.equal(p.calls[0][1].credentials,'omit');assert.equal(p.calls[0][1].method,undefined);assert.equal(p.calls[0][1].body,undefined);});
test('못 닿으면 처음 보는 기기에는 칸을 두지 않고, 닿던 기기에는 이유를 말한다',async()=>{
 for(const [seen,want] of [[false,/^$/],[true,/Tailscale을 켜면 보여요/]]){const p=page(async()=>{throw new TypeError('x');},seen);p.C.card(now,true,()=>{});await tick();await tick();assert.match(p.C.card(now+1,true,()=>{}),want);}});
test('홈 판보다 먼저 실리고 서버에 쓰지 않는다',()=>{
 const h=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');assert.ok(h.indexOf('js/v6/coffee.js?v=')>0&&h.indexOf('js/v6/coffee.js?v=')<h.indexOf('js/v6/home-board.js?v='));assert.doesNotMatch(src,/POST|\/api\/push|method:/);});
