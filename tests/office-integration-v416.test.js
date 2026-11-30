'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../js/db.js'),'utf8');
const req=source.slice(source.indexOf('    officeRequest: function'),source.indexOf('    // Binary result delivery'));
const identity=source.slice(source.indexOf('    officeIdentity: function'),source.indexOf('    sendOfficeMessage: function'));
function harness(){
 const factory=new Function('initial','var adapter=initial,connectionGeneration=1;var api={'+req+identity+'};return {api,switchTo:function(a){adapter=a;connectionGeneration++;}};');
 return factory;
}
function delayed(){let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};}
test('officeRequest returns current adapter response',async()=>{
 const a={mode:'office_api',_request:()=>Promise.resolve({ok:true})},h=harness()(a);
 assert.deepEqual(await h.api.officeRequest('GET','/test'),{ok:true});
});
test('officeRequest rejects prior connection result after A-B-A',async()=>{
 const d=delayed(),a={mode:'office_api',_request:()=>d.promise},b={mode:'office_api'},h=harness()(a);
 const pending=h.api.officeRequest('GET','/test');h.switchTo(b);h.switchTo(a);d.resolve({old:true});
 await assert.rejects(pending,e=>e.code==='connection_changed');
});
test('officeIdentity rejects stale role identity after connection changes',async()=>{
 const d=delayed(),a={mode:'office_api',_resolveIdentity:()=>d.promise},h=harness()(a);
 const pending=h.api.officeIdentity();h.switchTo({mode:'local'});d.resolve({actor:'jihun',canWrite:true});
 await assert.rejects(pending,e=>e.code==='connection_changed');
});
test('officeRequest unavailable in demo and officeIdentity does not invent identity',async()=>{
 const h=harness()({mode:'local'});
 await assert.rejects(h.api.officeRequest('GET','/test'),e=>e.code==='no_server');
 assert.equal(await h.api.officeIdentity(),null);
});
test('connection generation increments on all three adapter replacement paths',()=>{
 for(const marker of ['adapter = build(cfg);connectionGeneration++;','adapter = cand;connectionGeneration++;','adapter = new LocalAdapter();connectionGeneration++;'])assert.ok(source.includes(marker));
});
