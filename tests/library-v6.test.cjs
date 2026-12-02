const {test}=require('node:test');const assert=require('node:assert/strict');
const L=require('../js/v6/library.js');
test('library groups docs by folder, newest folders first, md and images only',()=>{
  const g=L.groupDocs([{type:'blob',path:'docs/p7/a.md'},{type:'blob',path:'docs/v6/README.md'},{type:'blob',path:'docs/x.json'},{type:'blob',path:'js/a.md'},{type:'blob',path:'docs/v3-plush-preview/a.png'}]);
  assert.deepEqual(g.map(x=>x.dir),['docs/v6','docs/p7','docs/v3-plush-preview']);
  assert.match(L.docsHTML(g),/github\.com\/daily-jh\/jh-hq\/blob\/main\/docs\/v6\/README\.md/);
  assert.match(L.notionHTML([{href:'https://app.notion.com/p/x',label:'<b>'}]),/&lt;b&gt;/);
});
const A=require('../js/v6/ai-report.js');
test('AI report summarizes each AI: status, current task, today work, messages',()=>{
  const now=Date.parse('2026-12-02T02:00:00Z');
  const s={members:[{id:'jihun',name:'지훈',status:'busy'},{id:'claude',name:'Claude',status:'busy',task:'V6 개선'},{id:'gpt',name:'GPT',status:'offline'}],
    tasks:[{assigneeId:'claude',status:'done',title:'A',updatedAt:'2026-12-02T01:00:00Z'},{assigneeId:'claude',status:'doing',title:'B'},{assigneeId:'claude',status:'done',title:'old',updatedAt:'2026-11-30T01:00:00Z'}],
    messages:[{authorId:'claude',at:'2026-12-02T00:30:00Z',text:'hi'},{authorId:'claude',at:'2026-12-01T10:00:00Z',text:'yesterday'}]};
  const r=A.build(s,now);
  assert.deepEqual(r.map(x=>x.id),['gpt','claude']);
  const c=r[1];assert.deepEqual(c.doneToday,['A']);assert.deepEqual(c.doing,['B']);assert.equal(c.messages,1);assert.equal(c.label,'업무 중');
  assert.match(A.cardHTML(c),/V6 개선/);
});
