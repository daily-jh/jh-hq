'use strict';
/* 각 AI의 원래 기능: 비서실에서 맡길 수 있는 것과 앱에서만 되는 것을 섞지 않는다. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const A=require('../js/v6/ai-menu.js'),owners=require('../config/owners.json').owners,wake=id=>owners.find(o=>o.id===id).wake;

test('직접 불러야 하는 AI에게는 맡기기 버튼이 없고, 앱 전용 기능에는 앱 주소가 있다',()=>{
 A.MENU.forEach(a=>{assert.equal(a.name,owners.find(o=>o.id===a.id).name);
  if(wake(a.id)==='manual'){assert.equal(a.ask.length,0,a.name);assert.doesNotMatch(A.html(a.id,true),/data-ai-ask/);}else assert.ok(a.ask.length,a.name);
  if(a.app.length)assert.match(a.url,/^https:\/\//);
  a.ask.concat(a.app).forEach(f=>assert.ok(f.label&&f.does&&f.text));});
 A.PROPOSE.to.forEach(id=>assert.equal(wake(id),'office'));});

test('돈이 들거나 확정되는 일은 먼저 묻게 하고, 뮤즈에게는 결제와 예약을 시키지 않는다',()=>{
 const f=(id,l)=>A.MENU.find(a=>a.id===id).ask.find(x=>x.label===l).text;
 [f('pickle2','찾아서 주문'),f('pickle2','취소표·빈자리 지키기'),f('pickle1','예약·예매'),f('pickle1','전화 대신 걸기')].forEach(t=>assert.match(t,/먼저 물어봐/));
 assert.match(f('muse','가격 비교'),/결제는 하지 마/);assert.match(f('muse','여행 계획'),/예약은 하지 마/);assert.match(A.PROPOSE.text,/실행하지는 마/);});

test('서버에 연결되지 않으면 맡기기를 감추고, 이 화면은 AI를 부르지 않는다',()=>{
 assert.doesNotMatch(A.html('pickle2',false),/data-ai-(?:ask|propose)/);assert.match(A.html('claude',false),/data-ai-copy/);
 assert.doesNotMatch(fs.readFileSync(path.join(__dirname,'../js/v6/ai-menu.js'),'utf8'),/fetch\(|XMLHttpRequest|homeChatSend/);
 const i=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');assert.ok(i.indexOf('js/v6/ai-menu.js')<i.indexOf('js/v6/secretary.js'));});
