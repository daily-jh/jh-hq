'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),H=require('../js/hq-collab-v32.js');
const msgs=[{"id":"1","room":"lounge","text":"회의 자료를 조사"},{"id":"2","room":"lounge","text":"[회의 요청] 협업"},{"id":"3","room":"lounge","text":"[회신 #2] 수락"},{"id":"4","room":"strategy","text":"안건"},{"id":"5","room":"lounge","text":"[회신 #2] [회신 #2] 검토"},{"id":"6","room":"lounge","text":"[회신 #6] 자기 참조"}];
test('KST day boundary',()=>{assert.equal(H.dayKey('2026-11-29T15:01:00Z'),'2026-11-30');assert.equal(H.dayKey('bad'),'');assert.ok(H.dayLabel('2026-11-30','2026-11-29T15:01:00Z').endsWith('오늘'))});
test('explicit meeting requests and replies only',()=>assert.deepEqual(H.meetingItems(msgs).map(m=>m.id),['2','3','4','5']));
test('duplicate and self-reply excluded',()=>{assert.equal(H.replyIndex(msgs)['2'].length,2);assert.equal(H.replyIndex(msgs)['6'],undefined)});
test('drafts link task and never mass mention',()=>{assert.ok(H.draft('meeting','7','@GPT','검수').includes('@GPT [업무 #7] [회의 요청]'));assert.ok(H.draft('handoff','7','','검수').includes('인계 대상(@멘션)'));assert.ok(!H.draft('handoff','7','','검수').includes('@전체'))});
