'use strict';
/* V7 겉모습 층: 마지막에 실리고, 얼굴 그림이 실제로 있고, 글자 대비가 지켜진다. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8'),css=read('css/hq-look-v7.css'),html=read('index.html');
const P=require('../js/v6/owner-pages.js');

test('겉모습 층은 모든 스타일 뒤에 실린다',()=>{
 const links=[...html.matchAll(/<link rel="stylesheet" href="(css\/[^"?]+)/g)].map(m=>m[1]);assert.equal(links.at(-1),'css/hq-look-v7.css');assert.match(html,/js\/v6\/look\.js\?v=/);});

test('얼굴 그림 파일이 모두 있고 비서실 AI마다 한 줄씩 있다',()=>{
 const faces=[...css.matchAll(/\[data-who=(\w+)\]\{--look-face:url\(\.\.\/([^)]+)\)/g)];
 for(const id of ['pickle1','pickle2','claude','gpt','gemini','notion','muse'])assert.ok(faces.some(f=>f[1]===id),id);
 for(const f of faces)assert.ok(fs.existsSync(path.join(root,f[2])),f[2]);});

const lum=h=>{h=h.replace('#','');if(h.length===3)h=[...h].map(c=>c+c).join('');const v=[0,2,4].map(i=>parseInt(h.slice(i,i+2),16)/255).map(c=>c<=.03928?c/12.92:((c+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2];};
const ratio=(a,b)=>{const [x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return (x+.05)/(y+.05);};
test('밝은 화면과 어두운 화면 모두 글자 대비가 4.5 이상이다',()=>{
 for(const sel of ['html.hq-shell56.hq-v5-active{','html.hq-shell56.hq-v5-active[data-theme=dark]{']){
  const block=css.slice(css.indexOf(sel),css.indexOf('}',css.indexOf(sel))),t=n=>new RegExp('--g-'+n+':(#[0-9a-f]+)').exec(block)[1];
  for(const [fg,bg] of [['label','ground'],['label2','ground'],['label2','surface'],['label2','fill'],['pri-ink','pri-soft'],['pri-ink','surface']])assert.ok(ratio(t(fg),t(bg))>=4.5,sel+fg+'/'+bg+' '+ratio(t(fg),t(bg)));
  assert.ok(ratio('#fff',t('pri'))>=4.5,sel+'흰 글자/pri');
  for(const h of ['blue','orange','teal','plum','gold','violet']){const c=n=>new RegExp('--h-'+h+n+':(#[0-9a-f]+)').exec(block)[1];
   assert.ok(ratio('#fff',c(''))>=4.5,sel+h+' 흰 글자');assert.ok(ratio(c('-ink'),c('-soft'))>=4.5,sel+h+' 옅은 면');assert.ok(ratio(c('-ink'),t('surface'))>=4.5,sel+h+' 카드');assert.ok(ratio(t('label'),c('-soft'))>=4.5,sel+h+' 말풍선');}}});

test('오늘 첫 문장은 챙길 일과 확인할 일 수만 말하고, 없으면 없다고 한다',()=>{
 const now=Date.parse('2026-12-24T16:00:00Z');assert.match(P.heroHTML(now,3,2),/12월 25일 금요일[\s\S]*챙길 일 3건[\s\S]*확인할 일 2건/);
 assert.doesNotMatch(P.heroHTML(now,0,2),/챙길 일/);assert.match(P.heroHTML(now,0,0),/지금 챙길 일이 없어요/);});

test('글자 크기는 12px 밑으로 내려가지 않고 소수점 크기를 쓰지 않는다',()=>{
 const sizes=[...css.matchAll(/font-size:([\d.]+)px/g)].map(m=>Number(m[1]));assert.ok(sizes.length>20);
 for(const s of sizes)assert.ok(s>=12&&Number.isInteger(s),s+'px');});

test('좁힌 화면에서도 손가락으로 누르는 단추는 36px, 보내기는 44px를 지킨다',()=>{
 const block=css.slice(css.lastIndexOf('@media(max-width:760px),(pointer:coarse){'));
 assert.match(block,/\.home-act[^}]*min-height:36px/);assert.match(block,/\.own-acts button[^}]*min-height:36px/);assert.match(block,/#homeChatSend\{width:44px;height:44px/);});
