'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const source=read('js/hq-engine.js'),html=read('index.html');
const catalogue=JSON.parse(read('assets/plush-v3/catalogue.json'));
const roster=JSON.parse(read('assets/org/roster.json'));
const H=new Function('HQOfficeArt',source.slice(source.indexOf('  function bodyIdle('),source.indexOf('  function spriteUrl('))+'return {bodyIdle,overviewBodyHeight,legacyClaudePose};')({floors:['1f','2f','3f']});
const people=['jihun',...roster.accounts.map(a=>a.id),...roster.accounts.flatMap(a=>(a.roles||[]).filter(r=>r.character).map(r=>r.character))];
test('13 distinct map characters retain their own idle art',()=>{
 assert.equal(people.length,13);assert.equal(new Set(people).size,13);
 for(const id of people){if(id==='claude'){assert.equal(H.bodyIdle(id),'assets/characters/claude/idle/stand-front-01.webp');continue;}assert.equal(H.bodyIdle(id),'assets/plush-v3/'+catalogue.characters[id].poses['idle/front'][0]);}
});
test('the office actor node never constructs a circular portrait',()=>{
 const node=source.slice(source.indexOf('  function actorNode('),source.indexOf('  function slideLayer('));
 assert.ok(node.includes("hq-actor__img"));assert.ok(!node.includes("hq-actor__face"));assert.ok(!node.includes("assets/avatars/"));
 assert.ok(!html.includes("hq-actor__face"));
});
test('the map has a shared full-body scale in all art views',()=>{
 for(const [view,h] of [['plan','.080'],['section','.10'],['1f','.21'],['2f','.21'],['3f','.21']])assert.equal(H.overviewBodyHeight(view),h);
 assert.ok(source.includes("building?overviewBodyHeight(S.artView)"));assert.ok(source.includes("setProperty('--h',overviewBodyHeight(S.artView))"));
 assert.ok(html.includes('.hq-actor__img:not([hidden])'));assert.ok(html.includes('.hq-role__img:not([hidden])'));
});
test('same-person fallback is used instead of face icons',()=>{
 assert.ok(source.includes('img._bodyIdle=bodyIdle(id)'));
 assert.ok(source.includes('bindBodySprite(img,node,fallback,character)'));
 assert.ok(source.includes('if(AGENTS[id])bindBodySprite(img,node,fallback,id)'));
 assert.ok(source.includes('spriteFailures.add(url)'));
});
test('legacy Claude uses verified existing full-body pose paths',()=>{
 const cases={'working/desk-01':'working/desk-01','working/present-01':'working/present-01','working/review-01':'idle/stand-tablet-01','working/handoff-01':'idle/stand-tablet-01','rest/chair-01':'rest/sofa-01','rest/sofa-mug-01':'rest/sofa-mug-01','walk/walk-front-01':'walk/walk-side-01','walk/walk-back-01':'walk/walk-back-01','walk/walk-left-01':'walk/walk-side-01','walk/walk-right-01':'walk/walk-side-01'};
 for(const [pose,expected] of Object.entries(cases))assert.equal(H.legacyClaudePose(pose),expected);
});
test('settled overview actor refreshes the state pose without restarting a route',()=>{
 assert.ok(source.includes("if(!a.ov.route.length&&a.ov.signature===d.floor+'|'+d.seatId+'|'+d.state)setPose"));
 assert.ok(html.includes('v=418-fullbody'));
});

test('visual meeting room uses seated body art while chat and roster retain portraits',()=>{
 const app=read('js/app.js'),line=app.split('\n').find(l=>l.includes('if(el.meetingPeople)'));
 assert.ok(line.includes('meeting__body'));
 assert.ok(line.includes('/rest/chair/01.webp'));
 assert.ok(line.includes('assets/characters/claude/rest/sofa-01.webp'));
 assert.ok(!line.includes('assets/avatars/'));
 assert.ok(html.includes('img.meeting__body'));
});
