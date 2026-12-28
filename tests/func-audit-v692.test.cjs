'use strict';
/* V6.92 기능 검수: 연결 전 맡긴 일·받은 답은 0을 세지 않고, 폰 '내 비서'는 다른 화면에서 첫 화면으로 돌아가며, 결과함 보고서는 V7 규칙을 따른다. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const P=require('../js/v6/owner-pages.js');
const NOW=Date.parse('2026-12-26T11:00:00Z'),ui={q:'',who:'',max:30};

test('연결 전 맡긴 일은 0을 세지 않고 연결 뒤에 보인다고 말한다',()=>{
 const off=P.asksHTML([],'all',NOW,false,0,{});assert.doesNotMatch(off,/<b>0<\/b>/);assert.match(off,/서버에 연결되면 보여요/);
 const on=P.asksHTML([],'all',NOW,true,0,{});assert.match(on,/<b>0<\/b>/);assert.match(on,/아직 맡긴 일이 없어요/);});

test('연결 전 받은 답은 0건이라 하지 않고, 찾기 중이면 수를 보인다',()=>{
 const off=P.resultsHTML([],ui,NOW,{},'',false);assert.doesNotMatch(off,/own-hint[^>]*>0건/);assert.match(off,/서버에 연결되면 보여요/);
 assert.match(P.resultsHTML([],{...ui,q:'예약'},NOW,{},'',false),/0건 찾음/);
 assert.match(P.resultsHTML([],ui,NOW,{},'',true),/받은 답이 아직 없어요/);});

test('폰 아래 메뉴의 내 비서는 열린 화면이나 전체 메뉴를 먼저 닫는다',()=>{
 const js=read('js/hq-shell-v56.js');
 assert.match(js,/closest\('\.v54-dock-links \[data-dock-view="personalChat"\]'\);if\(!b\|\|!small\(\)\|\|!\(base\.isOpen\(\)\|\|toolsOn\)\)return;e\.preventDefault\(\);e\.stopImmediatePropagation\(\);toolsOn=false;/);
 assert.match(js,/shell\.addEventListener\('click',function\(e\)\{var b=e\.target\.closest[\s\S]{0,400}\},true\);/);});

test('결과함 보고서 줄은 상자·색 딱지 없이, 안 읽음은 자두색 글자, 고른 단추는 밑줄',()=>{
 const css=read('css/hq-look-v7.css');
 assert.match(css,/#viewReports \.rep\{border:0;border-bottom:1px solid var\(--g-sep\);border-radius:0;background:transparent;box-shadow:none\}/);
 assert.match(css,/#viewReports \.rep\.is-unread\{border-color:var\(--g-sep\);box-shadow:none\}/);
 assert.match(css,/#viewReports \.rep__new\{[^}]*color:var\(--g-accent\)/);
 assert.match(css,/#viewReports \.stat--toggle::after\{content:none\}/);});

test('바꾼 파일의 캐시 값을 올렸다',()=>{
 const html=read('index.html');for(const s of ['css/hq-look-v7.css?v=696-coffee','js/v6/owner-pages.js?v=696-coffee','js/hq-shell-v56.js?v=692-func'])assert.ok(html.includes(s),s);});

test('V6.95 폰 첫 화면 지도 칸은 높이를 칸 폭의 3/4로 직접 줘서 지도 전체가 보이고 아래 칸을 덮지 않는다',()=>{
 const css=read('css/hq-look-v7.css');assert.doesNotMatch(css,/\.home-map\{height:216px\}/);
 assert.match(css,/@media\(max-width:760px\)\{[\s\S]{0,600}html:not\(\.look-map-big\) \.home-map\{height:75vw;height:75cqi\}/);});
