'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const S=require('../js/hq-shell-v56.js');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('menu search supports Korean, multiple tokens, case and empty query',()=>{assert.equal(S.matchesMenu('토스 주식 대시보드 개인 플랫폼','주식 플랫폼'),true);assert.equal(S.matchesMenu('AI 업무성과','ai 성과'),true);assert.equal(S.matchesMenu('여행 플래너','주식'),false);assert.equal(S.matchesMenu('여행 플래너','  '),true);});
test('design layer follows scroll layer and avoids changing its scroll ownership',()=>{const h=read('index.html'),c=read('css/hq-design-v63.css');assert.ok(h.indexOf('css/hq-design-v63.css')>h.indexOf('css/hq-scroll-v6.css'));assert.ok(c.includes('@container performance (max-width:860px)'));assert.ok(c.includes('zoom:1'));assert.ok(c.includes('[hidden]{display:none!important}'));assert.doesNotMatch(c,/#v5MapViewport|#v5Stage|overflow:hidden|overflow:auto|height:100%/);});
test('existing menu services remain intact',()=>{const m=S.toolGroups({},[]).flatMap(g=>g.items);assert.ok(m.some(x=>x.href==='https://daily-jh.github.io/travel-planner/'));assert.ok(m.some(x=>x.href==='personal-platforms.html#finance'));});
