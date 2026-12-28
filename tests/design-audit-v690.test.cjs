'use strict';
/* V6.90 디자인 검수: 연결 전에는 모르는 것을 말하지 않고, 연결 길은 하나로, 색은 자두색 하나. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const H=require('../js/v6/home-board.js'),S=require('../js/v6/secretary.js'),P=require('../js/v6/owner-pages.js');
const now=Date.parse('2026-12-26T01:00:00Z');
const base={now,live:false,items:[],jobs:[],brief:null,done:{},rows:[],messages:[],presets:[],due:P.due,when:P.when,clock:String};

test('연결 전 AI 칸은 미확인을 일곱 번 쓰지 않는다',()=>{
 const side=H.boardHTML(base).side;assert.doesNotMatch(side,/미확인/);assert.match(side,/<span class="home-s"><\/span>/);
 assert.match(read('css/hq-look-v7.css'),/\.home-s:empty\{display:none\}/);});

test('오늘의 비서가 챙긴 일은 0건을 자두색으로 세지 않고, 연결 전에는 연결 뒤에 보인다고 말한다',()=>{
 const off=S.careHTML([],false),on=S.careHTML([],true);
 assert.doesNotMatch(off+on,/0건/);assert.match(off,/서버에 연결되면 보여요/);assert.match(on,/지금 따로 챙길 일이 없어요/);
 assert.match(S.careHTML([{id:'a',title:'t',sub:'',acts:[]}],true),/<small>1건<\/small>/);});

test('연결 전 아침 브리핑은 없다고 하지 않는다',()=>{
 assert.match(P.briefingHTML(null,{},now,false),/서버에 연결되면 보여요/);
 assert.match(P.briefingHTML(null,{},now,true),/아침 브리핑이 없어요/);});

test('오늘 화면은 연결 전 기기에 옛 주소·공용키 폼 대신 연결 단추 하나를 보인다',()=>{
 const js=read('js/v6/status-board.js');assert.match(js,/if\(!c\)\{if\(root\.HQConnectCard\)\{msg\('서버에 연결되면 노션 할 일이 여기에 보여요\. <button type="button" class="sb-btn" data-conn-open>연결하기<\/button>'\);return;\}keyForm/);});

test('색은 자두색 하나: 채팅 단추 그림과 일일수확 그림에 다른 색을 두지 않는다',()=>{
 const css=read('css/hq-look-v7.css');assert.doesNotMatch(css,/#v5Chat[^{]*\{[^}]*#ffd3b6/);
 assert.match(css,/#v5Chat path:nth-child\(2\)\{fill:var\(--g-ground\);stroke:var\(--g-label\)\}/);
 assert.match(css,/#harvestJump>span\{filter:grayscale\(1\)\}/);
 assert.match(css,/html\[data-theme=dark\] \.home-notice\{[^}]*border-bottom:1px solid var\(--g-sep\)/);
 assert.match(css,/\.conn-note button\{border:1px solid var\(--g-sep2\);background:transparent;color:var\(--g-label\)\}/);});

test('바꾼 파일의 캐시 값을 올렸다',()=>{
 const html=read('index.html');for(const s of ['css/hq-look-v7.css?v=696-coffee','js/v6/home-board.js?v=696-coffee','js/v6/secretary.js?v=691-audit','js/v6/owner-pages.js?v=696-coffee','js/v6/status-board.js?v=690-audit'])assert.ok(html.includes(s),s);});
