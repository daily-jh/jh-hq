'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),W=require('../js/hq-workspace-v32.js'),A=require('../js/hq-ask-cards-v61.js');
const msgs=[
 {id:'651',authorId:'jihun',text:'[개인 업무] @피클1 @피클2 체험단 진행사항 정리'},
 {id:'652',authorId:'pickle2',text:'[#651 · pickle2.life · 피클2] 지훈 님, 정리'},
 {id:'653',authorId:'claude',text:'[Claude | V6] 진행 보고'},
 {id:'654',authorId:'jihun',text:'[개인 업무] [모델 요청: GPT=Astra] @GPT @제미나이 분석해 줘'},
 {id:'655',authorId:'gpt',text:'[#654 GPT · 블로그] 대조 완료'},
 {id:'656',authorId:'pickle2',text:'[#655 · pickle2.life] @GPT 확인 결과'}
];
test('questions collect chained answers and list who has not answered',()=>{
 const c=A.group(msgs,'jihun',W);assert.equal(c.length,2);
 assert.equal(c[0].text,'체험단 진행사항 정리');assert.deepEqual(c[0].answers.map(a=>a.message.id),['652']);assert.deepEqual(c[0].waiting,['pickle1']);
 assert.equal(c[0].answers[0].text,'지훈 님, 정리');
 assert.equal(c[1].text,'분석해 줘');assert.deepEqual(c[1].answers.map(a=>a.message.id),['655','656']);assert.deepEqual(c[1].waiting,['gemini']);
});
test('@전체 asks all six AIs',()=>{assert.equal(A.asked('@전체 오늘 일정').length,6);});
test('answer label is stripped only when it carries a #ref',()=>{assert.equal(A.answerText('[#1 · x] 본문'),'본문');assert.equal(A.answerText('[중요] 본문'),'[중요] 본문');});
