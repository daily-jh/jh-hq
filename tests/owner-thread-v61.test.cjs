'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),H=require('../js/hq-workspace-v32.js');
const msgs=[
 {id:'619',authorId:'pickle2',text:'[#608 · pickle2.qa · 피클2] PR #91 독립 QA'},
 {id:'621',authorId:'claude',text:'(#609·#610 답변) ACK JHQ-OPS-V6'},
 {id:'651',authorId:'jihun',text:'[개인 업무] @피클1 @피클2 체험단 진행사항 정리'},
 {id:'652',authorId:'pickle2',text:'[#651 · pickle2.life · 피클2] 지훈 님, 체험단 정리'},
 {id:'655',authorId:'gpt',text:'[#654 GPT · 블로그 인계 반영] 대조 완료'},
 {id:'654',authorId:'jihun',text:'[개인 업무] @GPT 피클 내용 분석'},
 {id:'656',authorId:'pickle2',text:'[#655 · pickle2.life · 피클2] @GPT 확인 결과'},
 {id:'660',authorId:'claude',text:'[Claude | V6 | S3-1 | claude.fe] PR #102 병합'},
 {id:'661',authorId:'jihun',text:'[시스템 개편] 화면 정리'},
 {id:'662',authorId:'gpt',text:'[회신 #661] 확인'},
 {id:'663',authorId:'gpt',text:'(#651 답변) 추가 의견'}
];
test('owner thread keeps the owner question and replies chained to it',()=>{
 const c=H.classifier([],msgs),mine=msgs.filter(m=>c(m)==='personal').map(m=>m.id);
 assert.deepEqual(mine,['651','652','655','654','656','663']);
});
test('numeric ids are chained in id order even when the list is shuffled',()=>{
 const shuffled=msgs.slice().reverse(),c2=H.classifier([],shuffled);
 assert.equal(c2(shuffled.find(m=>m.id==='655')),'personal');assert.equal(c2(shuffled.find(m=>m.id==='656')),'personal');
});
test('AI progress, ACK, QA and owner system work go to the workroom',()=>{
 const c=H.classifier([],msgs);for(const id of ['619','621','660','661','662'])assert.equal(c(msgs.find(m=>m.id===id)),'system',id);
});
test('reply refs read only the leading label and explicit reply tags',()=>{
 assert.deepEqual(H.replyRefs('[#640 · #642 · pickle2.qa] PR #94'),['640','642']);
 assert.deepEqual(H.replyRefs('(#620 답변 · #433/#440) 본문 #999'),['620','433','440']);
 assert.deepEqual(H.replyRefs('본문 [회신 #a1] 끝'),['a1']);
 assert.deepEqual(H.replyRefs('PR #91 검수'),[]);
});
test('records without an author keep the old tag rules',()=>{
 const c=H.classifier([],msgs);assert.equal(c({text:'[개인 업무] 일정'}),'personal');assert.equal(c({text:'[시스템 개편] x'}),'system');
});
