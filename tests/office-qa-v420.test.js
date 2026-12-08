'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const H=require('../js/hq-mobile-status-v419.js');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('known metrics are localized; unknown technical keys are not rendered',()=>{
 const m=H.metricsForDisplay({pending_total:116,review_pending:31,unknown_debug_key:'hidden',run_status:'success',price_krw:378942,invalid:null});
 assert.deepEqual(m.map(x=>x.label),['전체 대기','후기 대기','실행 상태','가격(원)']);
 assert.equal(m[0].value,'116');assert.equal(m[2].value,'성공 보고');assert.equal(m[3].value,'378,942');
});
test('malformed or unknown execution metadata remains unverified',()=>{
 assert.deepEqual(H.metricsForDisplay(null),[]);
 assert.equal(H.metricsForDisplay({last_success_at:'2026-11-30'} )[0].value,'미확인');
 assert.equal(H.metricsForDisplay({run_status:'unknown'})[0].value,'미확인');
});
test('daily reports share the same metric dictionary',()=>{
 const d=read('js/daily-room-v3.js');assert.ok(d.includes('dictionary.metricsForDisplay(reported.metrics)'));assert.ok(!d.includes('esc(k) + \' \' + esc(metrics[k])'));
});
test('home remains office-first with a compact mobile summary and opt-in details',()=>{
 const h=read('index.html'),a=read('js/app.js');
 assert.ok(h.includes('class="layout hq-home-layout is-office"'));
 assert.ok(h.includes('id="hqMapDailyStrip"'));assert.ok(h.includes('<details><summary>분야별 실행 기록</summary>'));
 assert.ok(h.indexOf('id="hqMapDailyStrip"')>h.indexOf('id="viewMap"'));
 assert.ok(a.includes("if(strip)strip.textContent=status.textContent"));
 assert.ok(a.includes("if(strip)strip.textContent='보고 '"));
});
test('mobile task layout and PC pin stacking use dedicated QA overrides',()=>{
 const h=read('index.html');assert.ok(h.includes('.tcard .tcard__actions{position:static'));
 assert.ok(h.includes('.taskadd--wide input:not([type=checkbox]){flex:1 1 100%'));
 assert.ok(h.includes('#viewMap .hq-pins{z-index:21}'));
 assert.ok(h.includes('aria-labelledby="hqInstallTitle"'));
});
test('full body office art and existing installation remain enabled',()=>{
 const h=read('index.html');assert.ok(h.includes('hq-fullbody-v418'));assert.ok(h.includes('manifest.webmanifest'));
 /* V4.20 캐시버스터(v=420-qa)는 V5 단층 오피스에서 app.js?v=5.2-single 로 대체됐다.
    이후 릴리스마다 버전 값이 바뀌므로 V6.46 부터는 “버전이 붙은 app.js 로드”만 고정한다. */
 assert.match(h, /js\/app\.js\?v=[0-9A-Za-z.\-]+/);
});
