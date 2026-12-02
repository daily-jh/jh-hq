const {test}=require('node:test');const assert=require('node:assert/strict');
const L=require('../js/v6/library.js');
test('library groups docs by folder, newest folders first, md and images only',()=>{
  const g=L.groupDocs([{type:'blob',path:'docs/p7/a.md'},{type:'blob',path:'docs/v6/README.md'},{type:'blob',path:'docs/x.json'},{type:'blob',path:'js/a.md'},{type:'blob',path:'docs/v3-plush-preview/a.png'}]);
  assert.deepEqual(g.map(x=>x.dir),['docs/v6','docs/p7','docs/v3-plush-preview']);
  assert.match(L.docsHTML(g),/github\.com\/daily-jh\/jh-hq\/blob\/main\/docs\/v6\/README\.md/);
  assert.match(L.notionHTML([{href:'https://app.notion.com/p/x',label:'<b>'}]),/&lt;b&gt;/);
});
