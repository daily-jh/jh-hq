/* Offline browser-contract checks; no external network or real downloads. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync('js/v6/reel-download.js','utf8');
function fixture() {
  let requests=[], clicks=0, confirms=0, nodes={};
  function node(tag) {
    return {tag,children:[],style:{},isConnected:true,textContent:'',
      setAttribute(){}, append(...children){this.children.push(...children);},
      appendChild(c){this.children.push(c);if(c.id)nodes[c.id]=c;},
      insertBefore(c, before){this.children.splice(this.children.indexOf(before),0,c);},
      remove(){this.isConnected=false;},click(){clicks++;}};
  }
  const document={hidden:false,body:node('body'),createElement:node,getElementById:id=>nodes[id]||null};
  const window={confirm:()=>{confirms++;return true;}};
  const context={window,document,crypto:{getRandomValues(a){a.fill(7);return a;}},
    URL:{createObjectURL:()=> 'blob:test',revokeObjectURL(){}},
    AbortController, setTimeout:()=>1,clearTimeout(){},fetch:async (url,opt)=>{
      requests.push({url,opt});
      if(url.endsWith('/jobs')) return {ok:true,json:async()=>({id:'a'.repeat(32)})};
      if(url.endsWith('/download')) return {ok:true,blob:async()=>({size:8,type:'video/mp4'})};
      return {ok:true,json:async()=>({state:'ready',name:'reel_test.mp4'})};
    }};
  vm.runInNewContext(src,context);
  const adapter={base:'https://hq.test',_identity:{role:'owner',actor:'jihun'},_headers:()=>({'x-api-key':'fixture'})};
  return {start:window.HQReelDownload.start,adapter,requests,counts:()=>({clicks,confirms}),nodes};
}
(async()=>{
  const f=fixture(), text='https://instagram.com/reel/abc/';
  await f.start(f.adapter,'no link',1,()=>true);
  await f.start({...f.adapter,_identity:{role:'agent',actor:'pickle1'}},text,2,()=>true);
  await f.start(f.adapter,text,3,()=>false);
  assert.equal(f.requests.length,0);
  await f.start(f.adapter,text,4,()=>true);
  assert.equal(f.requests.length,3);
  assert.deepEqual(f.counts(),{clicks:1,confirms:1});
  const job=JSON.parse(f.requests[0].opt.body);
  assert.equal(job.message_id,'4');
  assert.equal(job.authorized,true);
  assert.match(job.token,/^[a-f0-9]{64}$/);
  assert.ok(f.requests.every(r=>r.opt.headers['x-reel-token']===job.token));
  const card=f.nodes['hq-reel-downloads'].children[0];
  assert.ok(card.children.some(n=>n.tag==='a'&&n.download==='reel_test.mp4'));
  await f.start(f.adapter,text,4,()=>true);
  assert.equal(f.requests.length,3);
  const other=fixture();
  assert.equal(other.requests.length,0);
  assert.deepEqual(other.counts(),{clicks:0,confirms:0});
  console.log('Browser contract: role gating, tab-local request, automatic trigger, fallback link, deduplication passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
