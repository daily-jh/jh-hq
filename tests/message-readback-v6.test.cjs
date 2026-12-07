const {test}=require('node:test'),assert=require('node:assert/strict');
const {verify}=require('../js/v6/message-readback.js');
const expected={sender:'jihun',room:'lounge',text:'@피클2 수신 확인',mentions:['pickle2']};
const row={id:1074,...expected};
test('exact persisted row, numeric/string ID compatibility',async()=>{
 let n=0;const result=await verify(expected,row,async mid=>{n++;assert.equal(mid,1074);return {messages:[{...row,id:'1074'}]};});
 assert.equal(result.id,'1074');assert.equal(n,1);
});
test('mismatched post receipt never re-reads or retries',async()=>{
 let reads=0;
 for(const bad of [{...row,mentions:[]},{...row,sender:'gpt'},{...row,id:'01'},{...row,room:'other'},{...row,text:'other'}])
   await assert.rejects(verify(expected,bad,()=>{reads++;}),/미확인/);
 assert.equal(reads,0);
});
test('missing, conflicting or duplicate readback stays unknown',async()=>{
 for(const rows of [[],[{...row,mentions:[]}],[row,row],[{...row,mentions:['pickle2','all']}],[{...row,mentions:['pickle2','pickle2']}],null])
   await assert.rejects(verify(expected,row,()=>rows),/재전송하지/);
});
test('read failure and invalid ID never create a success',async()=>{
 await assert.rejects(verify(expected,row,()=>Promise.reject(Error('timeout'))),/미확인/);
 await assert.rejects(verify(expected,{...row,id:Number.MAX_SAFE_INTEGER+1},()=>[row]),/미확인/);
});
test('exact set order may differ, no wake or execution inferred',async()=>{
 const a={...expected,mentions:['pickle1','pickle2']};
 const r={...row,...a};
 assert.equal(await verify(a,r,()=>[{...r,mentions:['pickle2','pickle1']}]).then(x=>x.id),1074);
});
