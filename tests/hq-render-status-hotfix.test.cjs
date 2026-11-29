'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','js/app.js'),'utf8');
const start=source.indexOf('  function renderStatus(st) {'),end=source.indexOf('  /* ── 장면 엔진 브리지',start);
assert.ok(start>=0&&end>start);
for(const mode of ['local','office_api','supabase','firebase'])for(const count of [0,1,2]){
  test('renderStatus '+mode+' / '+count+' meeting buttons',()=>{
    const buttons=Array.from({length:count},()=>({title:''})),reset={disabled:null};
    const el={connBtn:{classList:{toggle(){}},title:''},connLabel:{textContent:''},demoBtn:{disabled:false,title:''}};
    const document={querySelector(sel){return sel==='#resetBtn'?reset:buttons[0]||null},querySelectorAll(){return buttons}};
    const helpers='function $(sel,root){return (root||document).querySelector(sel)} function $$(sel,root){return Array.prototype.slice.call((root||document).querySelectorAll(sel))} ';
    const render=new Function('el','HQDB','ui','document',helpers+source.slice(start,end)+';return renderStatus;')(el,{getEndpoint:()=>''},{demo:false},document);
    render({mode,state:mode==='local'?'local':'live'});
    assert.ok(buttons.every(b=>b.title.includes(mode==='local'?'데모':'공동 채팅')));
    assert.equal(reset.disabled,mode!=='local');
    assert.equal(el.demoBtn.disabled,mode!=='local');
  });
}
