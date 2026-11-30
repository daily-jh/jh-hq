/* Independent visual assistants. Artwork keys are illustrations, not runtime model IDs. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.HQTeamRoles=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
var roles=[
{id:'gpt.plan',parent:'gpt',floor:'3f',art:'openai-general',name:'복지기획 담당',team:'복지기획팀',keys:['복지','사례','기획','사업','보고서','성과','계획','자문','포럼'],home:{x:.315,y:.66},work:{x:.38,y:.59},planHome:{x:.59,y:.70},planWork:{x:.59,y:.39}},
{id:'gpt.ux',parent:'gpt',floor:'3f',art:'openai-astra',name:'업무·디자인 담당',team:'운영지원팀',keys:['디자인','ui','ux','문서','ppt','일정','정리','업무조정'],home:{x:.49,y:.50},work:{x:.60,y:.52},planHome:{x:.73,y:.78},planWork:{x:.70,y:.32}},
{id:'pickle1.infra',parent:'pickle1',floor:'2f',art:'openai-mini',name:'피클1 실무지원',team:'시스템구축팀',keys:['서버','보안','배포','인프라','체험단','리뷰','업로드','시스템','검수'],home:{x:.30,y:.64},work:{x:.31,y:.45},planHome:{x:.28,y:.67},planWork:{x:.28,y:.32}},
{id:'pickle2.life',parent:'pickle2',floor:'2f',art:'gemini-lite',name:'피클2 일상지원',team:'일상지원팀',keys:['항공','여행','맛집','특가','체험단','리뷰','포인트','일정','검수','qa'],home:{x:.84,y:.67},work:{x:.84,y:.49},planHome:{x:.63,y:.79},planWork:{x:.63,y:.30}},
{id:'claude.fe',parent:'claude',floor:'2f',art:'gemini-flash',name:'프론트엔드 담당',team:'시스템구축팀',keys:['프론트','디자인','화면','ui','ux','html','css','웹','접근성'],home:{x:.48,y:.57},work:{x:.48,y:.39},planHome:{x:.37,y:.79},planWork:{x:.37,y:.31}},
{id:'claude.be',parent:'claude',floor:'2f',art:'gemini-pro',name:'백엔드 담당',team:'시스템구축팀',keys:['백엔드','api','서버','db','데이터베이스','보안','연동','배포','계약'],home:{x:.59,y:.81},work:{x:.59,y:.48},planHome:{x:.55,y:.85},planWork:{x:.55,y:.57}}
];
var signs={'3f':[{text:'대표실',x:.18,y:.12},{text:'복지기획팀',x:.45,y:.12},{text:'운영지원팀',x:.675,y:.12}],'2f':[{text:'시스템구축팀',x:.20,y:.12},{text:'개발·검수팀',x:.52,y:.12},{text:'일상지원팀',x:.72,y:.12}],'1f':[{text:'문서·자료관리팀',x:.17,y:.12},{text:'전략·조사팀',x:.40,y:.12},{text:'휴식 라운지',x:.65,y:.12}]};
var aliases={'피클1':'pickle1','pickle1':'pickle1','피클2':'pickle2','pickle2':'pickle2','gpt':'gpt','지피티':'gpt','claude':'claude','클로드':'claude','notion':'notion','노션':'notion','gemini':'gemini','제미나이':'gemini'};
function targets(text){var result=new Set(),re=/@\s*(피클\s?[12]|pickle\s?[12]|gpt|지피티|claude|클로드|notion|노션|gemini|제미나이|전체|everyone|all)(?![\w])/gi,m;while((m=re.exec(String(text||'')))){var k=m[1].toLowerCase().replace(/\s/g,'');if(['전체','all','everyone'].includes(k))roles.forEach(r=>result.add(r.parent));else if(aliases[k])result.add(aliases[k]);}return result;}
function choose(parent,text){var group=roles.filter(r=>r.parent===parent),body=String(text||'').toLowerCase();if(!group.length)return null;var ranked=group.map(r=>({r,score:r.keys.reduce((n,k)=>n+(body.includes(k)?1:0),0)})).sort((a,b)=>b.score-a.score);return ranked[0].r;}
function assignments(tasks,messages,now){var out={};(tasks||[]).filter(t=>t&&t.status==='doing').forEach(t=>{var r=choose(t.assigneeId,t.title);if(r)out[r.id]={id:'task:'+t.id,text:t.title,state:'working',source:'업무보드 진행 중'};});
(messages||[]).filter(m=>m&&m.authorId==='jihun'&&Number.isFinite(Date.parse(m.at))&&now-Date.parse(m.at)>=0&&now-Date.parse(m.at)<=120000&&!String(m.id).startsWith('msg_')).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).forEach(m=>{targets(m.text).forEach(parent=>{var r=choose(parent,m.text);if(r&&!out[r.id])out[r.id]={id:'message:'+m.id,text:String(m.text).replace(/\[개인 업무\]/g,'').trim(),state:'assigned',source:'지시 접수 · 실행 미확인'};});});return out;}
return {roles,signs,targets,choose,assignments};
});