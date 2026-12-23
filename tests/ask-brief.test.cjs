'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),W=require('../js/hq-workspace-v32.js'),A=require('../js/hq-ask-cards-v61.js');
const j=(id,text)=>({id:String(id),authorId:'jihun',text:'[개인 업무] '+text}),ai=(id,who,text)=>({id:String(id),authorId:who,text});
const card=ms=>A.group(ms,'jihun',W)[0];
const names=s=>s.map(x=>x.name+':'+x.state+(x.note?'('+x.note+')':''));
const two=[j(1,'@클로 @제미 점심'),ai(2,'claude','[자동응답] (#1 답변) 국밥이 좋아요. 날이 추워요.'),ai(3,'gemini','[자동응답] (#1 답변) **샐러드**를 추천해요\n가볍게')];

test('two answers give one line per AI and fold the answers',()=>{
 const b=A.brief(card(two));assert.equal(b.kind,'lines');
 assert.deepEqual(b.lines,[{who:'claude',line:'국밥이 좋아요.'},{who:'gemini',line:'샐러드를 추천해요'}]);
 assert.equal(b.folded.length,2);assert.equal(b.rest.length,0);
 assert.equal(A.brief(card(two.slice(0,2))),null,'one answer needs no summary');
});
test('a failure notice is not an opinion',()=>{
 const c=card([two[0],two[1],ai(3,'gemini','[자동응답] (#1 답변) 지금은 답을 만들지 못했어요 (한도).')]);
 assert.equal(A.brief(c),null);assert.deepEqual(names(A.stage(c,[])),['답 모으기:done(1명 · 실패 1)','의견 맞추기:off','결론:off']);
});
test('stage follows the posts: waiting, all in, summary asked, summary in',()=>{
 let c=card(two.slice(0,2));assert.equal(names(A.stage(c,c.waiting))[0],'답 모으기:now(1/2)');
 c=card(two);assert.deepEqual(names(A.stage(c,[])),['답 모으기:done(2명)','의견 맞추기:off','결론:off']);
 const asked=two.concat(j(4,'@클로드 '+A.summaryDraft(c,x=>x)));c=card(asked);
 assert.deepEqual(names(A.stage(c,[])).slice(1),['종합:now(답 대기)','결론:off']);
 c=card(asked.concat(ai(5,'claude','[자동응답] (#4 답변) [#1 · 종합]\n• 국밥\n다른 점: 메뉴'),ai(6,'gemini','[자동응답] (#1 답변) 늦은 답')));
 assert.equal(c.summary.message.id,'5','a responder reply to the request is the summary');
 const b=A.brief(c);assert.equal(b.kind,'summary');assert.deepEqual(b.rest.map(e=>e.message.id),['6'],'later posts stay open');
 assert.deepEqual(names(A.stage(c,[])).slice(1),['종합:done','결론:done(나옴)']);
});
test('a failed summary attempt is not taken as the summary',()=>{
 const c=card(two.concat(j(4,'@클로드 [종합 요청 #1] 종합'),ai(5,'claude','[자동응답] (#4 답변) 지금은 답을 만들지 못했어요 (한도).')));
 assert.equal(c.summary,null);
});
test('debate: turns while running, its conclusion on top, a newer debate reopens the stage',()=>{
 const d=two.concat(j(4,'@클로드 @제미나이 '+A.debateDraft({id:'1'},['claude','gemini'])));
 assert.equal(names(A.stage(card(d),[]))[1],'토론:now(첫 의견 대기)');
 const run=d.concat(ai(5,'claude','[자동응답] [토론 #1] (#4 답변) 국밥'));
 assert.equal(names(A.stage(card(run),[]))[1],'토론:now(1/6)');
 const end=run.concat(ai(6,'gemini','[자동응답] [토론 #1] (#5 답변) 결론: 국밥\n갈린 점: 없음\n다음 할 일: 예약'));
 const c=card(end),b=A.brief(c);assert.equal(b.kind,'conclusion');assert.equal(b.answer.message.id,'6');
 assert.deepEqual(names(A.stage(c,[])).slice(1),['토론:done','결론:done(나옴)']);
 const again=card(end.concat(j(7,'@클로드 @제미나이 '+A.debateDraft({id:'1'},['claude','gemini']))));
 assert.equal(A.brief(again).answer.message.id,'6');assert.equal(names(A.stage(again,[]))[1],'토론:now(첫 의견 대기)');
});
test('a question to one AI has no stages',()=>{const c=card([j(1,'@클로 날씨'),two[1]]);assert.equal(A.stage(c,[]),null);});
test('summary draft asks for three lines and wakes only its addressee',()=>{
 const d=A.summaryDraft(card(two),id=>id==='claude'?'Claude':'Gemini');
 assert.match(d,/세 줄/);assert.doesNotMatch(d,/claude|클로드|gemini|제미나이|제미니/i);
});
test('firstLine keeps list numbers and caps long text',()=>{
 assert.equal(A.firstLine('1. 월요일 회의 준비를 먼저 하세요. 그다음'),'1. 월요일 회의 준비를 먼저 하세요.');
 assert.equal(A.firstLine('결론: 3.5% 인상'),'3.5% 인상');assert.ok(A.firstLine('가나 '.repeat(80)).length<=90);
});
test('AIs that cannot be woken from the office match config/owners.json, and @전체 finishes without them',()=>{
 const o=require('../config/owners.json').owners.filter(x=>x.wake==='manual'&&W.personalAccounts[x.id]).map(x=>x.id);
 assert.deepEqual(A.CALL_ONLY.slice().sort(),o.sort());
 const c=card([j(1,'@전체 역할'),...['gemini','claude','pickle2','pickle1'].map((w,i)=>ai(i+2,w,'[#1 · '+w+'] 역할 답이에요.'))]);
 assert.deepEqual(c.waiting.slice().sort(),['gpt','notion']);
 assert.equal(names(A.stage(c,c.waiting.filter(x=>!A.CALL_ONLY.includes(x))))[0],'답 모으기:done(4명)');
});
