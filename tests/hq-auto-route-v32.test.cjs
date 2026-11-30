'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {classify}=require('../js/hq-auto-route-v32.js');
const members=['gpt','pickle1','pickle2','notion','gemini','jihun','claude'].map(id=>({id,status:'online'})),ids=members.map(m=>m.id);
for(const [title,role] of [["AWS 서버 복구","pickle1.infra"],["권한 보안 검토","pickle1.security"],["모바일 UI 개선","gpt.ux"],["독립 QA","pickle2.qa"],["레뷰 확인","pickle2.life"],["노션 데이터베이스","notion.db"],["회의록 정리","notion.docs"],["구글 출처 검색","gemini.research"],["통계 비교","gemini.analysis"],["새로운 일 부탁","gpt.coord"],["[메시지 #18] 배포","pickle1.deploy"]])test(title,()=>assert.equal(classify(title,members,ids).role,role));
test('offline specialist not silently reassigned',()=>assert.equal(classify('출처 검색',members.map(m=>m.id==='gemini'?{...m,status:'offline'}:m),ids).state,'unavailable'));
test('not in allowed roster',()=>assert.equal(classify('서버 복구',members,ids.filter(x=>x!=='pickle1')).state,'unavailable'));
test('empty task',()=>assert.equal(classify(' ',members,ids).state,'empty'));
