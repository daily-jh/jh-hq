'use strict';
/* V6.84: 직접 써 보며 찾은 문제가 다시 생기지 않게 한다. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8'),app=read('js/app.js'),css=read('css/hq-look-v7.css'),html=read('index.html');
test('전체 메뉴에서 찾은 목록이 보이고, 찾은 타일을 눌러도 밀리지 않는다',()=>{
 assert.match(css,/\.u046:not\(\.is-closed\) \.u046-pal\{height:auto;max-height:340px/);
 assert.match(read('js/hq-final-ui-v6.js'),/e\.relatedTarget\.closest\('\.hq-tool'\)\)return;/);
});
test('처음 고른 AI는 바로 답하는 AI이고, 화면 이름은 부르는 이름 하나로 맞춘다',()=>{
 const checked=[...html.matchAll(/data-home-account="(\w+)" checked/g)].map(m=>m[1]);assert.deepEqual(checked,['gemini']);
 const nick=Object.fromEntries([...app.match(/var NICK=\{([^}]+)\}/)[1].matchAll(/(\w+):'([^']+)'/g)].map(m=>[m[1],m[2]]));
 for(const [id,n] of Object.entries(nick))assert.match(html,new RegExp('data-home-account="'+id+'"(?: checked)?><span>'+n+'</span>'));
 for(const o of JSON.parse(read('config/owners.json')).owners)if(nick[o.id])assert.equal(nick[o.id],o.name);
});
test('AI에게 보내는 종합 요청 글에는 등록된 이름을 쓴다',()=>assert.match(app,/summaryDraft\(c,memberName\)/));
test('화면을 그리는 동안에는 권한 안내를 띄우지 않는다',()=>assert.doesNotMatch(app.match(/canWrite: function \(\) \{[^}]+\}/)[0],/readOnlyBlocked/));
test('답 크게 보기가 열려 있으면 ESC가 뒤의 채팅을 닫지 않는다',()=>assert.match(read('js/hq-polish-v62.js'),/dialog\[open\]:not\(#hqWorkspaceDialog\)/));
