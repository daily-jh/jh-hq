/* V3.2/V4.17 natural-language routing: suggestion/assignment, NOT provider execution.
   18직무 규칙은 편제 단일 출처(assets/org/roster.json → js/hq-roster-data-v417.js)의 직무 id를 쓴다.
   tests/roster-ssot-v417.test.js 가 규칙·편제의 1:1 일치를 검사한다. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQAutoRoute=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
var rules=[
['pickle1.security','보안·권한',/권한|인증|api\s*키|보안|cors|acl|rbac|시크릿/i],
['pickle1.infra','서버·인프라',/서버|aws|nginx|인프라|백업|복구|worker|워커|데이터베이스 장애/i],
['claude.api','API 계약',/openapi|api\s*(?:계약|명세|문서|설계)|엔드포인트|인터페이스\s*계약|오류\s*규격/i],
['claude.fe','프론트엔드',/프론트(?:엔드)?|frontend|react|vue|반응형|css|html|퍼블리싱|접근성/i],
['claude.be','백엔드',/백엔드|backend|스키마|schema|sql|쿼리|엔드포인트\s*구현/i],
['pickle1.deploy','개발·배포',/배포|병합|깃허브|github|pull request|코드|구현|개발|버그|핫픽스/i],
['pickle2.qa','독립 검수',/독립\s*검수|회귀\s*검수|품질\s*검수|qa\b|테스트|재현|검수/i],
['pickle2.life','생활지원',/체험단|항공권|특가|레뷰|예약|블로그/i],
['pickle2.schedule','일정',/일정|캘린더|마감|스케줄|리마인더/i],
['notion.db','업무 DB',/노션|notion|데이터베이스|업무\s*db|동기화/i],
['notion.docs','문서',/회의록|보고서|매뉴얼|문서|인수인계|양식/i],
['notion.knowledge','지식관리',/자료실|지식|색인|카탈로그/i],
['gemini.research','조사',/검색|조사|출처|벤치마크|자료\s*수집|구글|google/i],
['gemini.analysis','분석',/분석|비교|통계|계산|시장|동향/i],
['gemini.strategy','전략',/전략|시나리오|위험|리스크/i],
['gpt.ux','UI/UX',/ui\s*\/?\s*ux|화면|디자인|사용성|버튼|인터페이스|모바일/i],
['gpt.plan','기획',/기획|계획|로드맵|우선순위|요구사항/i],
['gpt.coord','업무조정',/조정|배분|협업|인계|총괄/i]
];
function classify(text,members,options){
 var input=String(text||'').trim();
 /* 제목에 붙은 역할 접두([pickle1.deploy] …)는 사람이 이미 고른 역할이다 — 문장 추측보다 먼저 본다. */
 var tagged=/^\s*(?:\[(?:개인 업무|시스템 개편|시스템 업무|모델 요청:[^\]\n]*)\]\s*)*\[([a-z0-9._-]{2,40})\]\s*/.exec(input);
 input=input.replace(/^\[메시지 #[A-Za-z0-9_-]+\]\s*/,'');
 if(!input)return {state:'empty'};
 var available=new Set((members||[]).filter(function(m){return m&&['online','busy','idle','meeting','approval','reporting','review'].indexOf(m.status)>=0;}).map(function(m){return m.id;}));
 var allowed=new Set(options||[]);
 function eligible(id){return available.has(id)&&allowed.has(id)&&id!=='jihun';}
 var match=null;
 if(tagged&&rules.some(function(r){return r[0]===tagged[1];})){match=rules.filter(function(r){return r[0]===tagged[1];})[0];}
 if(!match)match=rules.find(function(r){return r[2].test(input);})||['gpt.coord','업무조정'];
 var id=match[0].split('.')[0];
 if(!eligible(id))return {state:'unavailable',account:id,role:match[0],label:match[1]};
 return {state:'suggested',account:id,role:match[0],label:match[1]};
}
return Object.freeze({classify:classify,roleIds:rules.map(function(r){return r[0];})});
});
