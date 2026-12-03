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
test('summary request and follow-ups join their card; the 종합 reply becomes the summary',()=>{
 const m=[
  {id:'1',authorId:'jihun',text:'[개인 업무] @GPT @피클1 일정'},
  {id:'2',authorId:'gpt',text:'[#1 GPT] A'},
  {id:'3',authorId:'pickle1',text:'[#1 · 피클1] B'},
  {id:'4',authorId:'jihun',text:'[개인 업무] @GPT [종합 요청 #1] 종합해 주세요'},
  {id:'5',authorId:'gpt',text:'[#1 · 종합] 합친 답\n\n다른 점: 날짜가 다름'},
  {id:'6',authorId:'jihun',text:'[개인 업무] @노션 [회신 #5] 노션에 저장'},
  {id:'7',authorId:'notion',text:'[#6 · Notion] 저장했습니다'}
 ];
 const c=A.group(m,'jihun',W);assert.equal(c.length,1);const k=c[0];
 assert.equal(k.summaryRequest.id,'4');assert.equal(k.summary.message.id,'5');
 assert.deepEqual(k.entries.map(e=>e.kind+':'+e.message.id),['answer:2','answer:3','summary-request:4','ask:6','answer:7']);
 assert.ok(k.asked.includes('notion'));assert.deepEqual(k.waiting,[]);
 assert.deepEqual(A.splitSummary(k.summary.text),{body:'합친 답',diff:'날짜가 다름'});
});
test('summary draft points back at the card and asks for a 다른 점 line',()=>{
 const c=A.group([{id:'1',authorId:'jihun',text:'[개인 업무] @GPT q'},{id:'2',authorId:'gpt',text:'[#1 GPT] a'}],'jihun',W)[0];
 const d=A.summaryDraft(c,id=>id.toUpperCase());assert.match(d,/^\[종합 요청 #1\]/);assert.match(d,/#2 GPT/);assert.match(d,/\[#1 · 종합\]/);assert.match(d,/다른 점:/);
 assert.equal(W.personalMultiPayload(d,['gpt']).startsWith('[개인 업무] @GPT [종합 요청 #1]'),true);
});

test('an AI answer without a #id label joins the latest question that asked that AI and is still waiting',()=>{
  const W=require('../js/hq-workspace-v32.js');const A=require('../js/hq-ask-cards-v61.js');
  const ms=[{id:'1',authorId:'jihun',text:'@제미나이 첫 질문'},{id:'2',authorId:'jihun',text:'@제미나이 @피클1 숙박 체험단 정리'},{id:'3',authorId:'pickle1',text:'[#2 · pickle1] 답1'},{id:'4',authorId:'gemini',text:'[개인 업무] @제미나이 [Gemini · 숙박] 1) 답'}];
  const c=A.group(ms,'jihun',W);
  assert.equal(c.length,2);assert.deepEqual(c[1].waiting,[]);assert.deepEqual(c[0].waiting,['gemini']);
  assert.equal(c[1].answers[1].text,'[Gemini · 숙박] 1) 답');
});
test('[질문 취소 #id] from the owner cancels that card instead of opening a new one',()=>{
 const m=[{id:'1',authorId:'jihun',text:'[개인 업무] @GPT @제미나이 q'},{id:'2',authorId:'jihun',text:'[개인 업무] @GPT @제미나이 [질문 취소 #1] 이 질문은 취소했어요.'}];
 const c=A.group(m,'jihun',W);assert.equal(c.length,1);assert.equal(c[0].cancelled.id,'2');assert.deepEqual(c[0].entries,[]);
 assert.match(A.cancelDraft(c[0]),/^\[질문 취소 #1\]/);
});
test('[질문 완료|보류|다시진행 #id] updates card status across devices',()=>{
 const m=[
  {id:'1',authorId:'jihun',text:'[개인 업무] @GPT @피클1 q'},
  {id:'2',authorId:'jihun',text:'[개인 업무] [질문 보류 #1]'},
  {id:'3',authorId:'jihun',text:'[개인 업무] [질문 완료 #1]'},
  {id:'4',authorId:'jihun',text:'[개인 업무] [질문 다시진행 #1]'}
 ];
 assert.equal(A.group(m.slice(0,2),'jihun',W)[0].status,'hold');
 assert.equal(A.group(m.slice(0,3),'jihun',W)[0].status,'done');
 assert.equal(A.group(m,'jihun',W)[0].status,'active');
 assert.equal(A.statusDraft({id:'1'},'done'),'[질문 완료 #1]');
});
