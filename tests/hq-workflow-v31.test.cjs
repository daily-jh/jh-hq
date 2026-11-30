'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const db=read('js/db.js'), app=read('js/app.js');
const method=db.slice(db.indexOf('  OfficeApiAdapter.prototype.mutateTask ='),db.indexOf('  OfficeApiAdapter.prototype._toBackendMessage ='));
const mutate=new Function('OfficeApiAdapter','nowIso','OFFICE_TASK_ALIAS','officeKey',method+';return OfficeApiAdapter.prototype.mutateTask;')(function(){},()=> '2026-11-30T00:00:00Z',{todo:'todo',doing:'doing',done:'done'},String);
function mock(role,raw,snapshot){let calls=[];return {calls,_resolveIdentity:()=>Promise.resolve(role),_serverAgents:{gpt:true,claude:true},_toRawTaskStatus:x=>x,_taskStatusId:x=>x,_toBackendTask:d=>({title:d.title,assignee:d.assigneeId,status:d.status}),_request:(...args)=>{calls.push(args);return raw instanceof Error?Promise.reject(raw):Promise.resolve(args[0]==='GET'?{tasks:snapshot||[raw]}:raw)},_lastRemote:{tasks:[]},_refreshSoon(){this.refreshed=true}}}
test('POST uses confirmed server ID',async()=>{let m=mock({canWrite:true},{id:35,title:'test',assignee:'gpt',status:'todo'});let t=await mutate.call(m,null,{title:'test',assigneeId:'gpt',status:'todo'});assert.equal(t.id,'35');assert.equal(m.calls.length,2);assert.equal(m.calls[0][0],'POST');assert.deepEqual(m.calls[1].slice(0,2),['GET','/api/state']);assert.ok(m.refreshed);});
test('PATCH uses confirmed server ID',async()=>{let m=mock({canWrite:true},{id:35,status:'doing'});let t=await mutate.call(m,'35',{title:'test',assigneeId:'gpt',status:'doing'});assert.equal(t.status,'doing');assert.equal(m.calls[0][1],'/api/tasks/35');});
for(const [name,role,id,data,raw] of [['legacy blocked',{canWrite:false},null,{assigneeId:'gpt'},{}],['Claude blocked',{canWrite:true},null,{assigneeId:'claude'},{}],['missing ID',{canWrite:true},null,{assigneeId:'gpt'},{}],['wrong ID',{canWrite:true},'35',{status:'done'},{id:36}],['403',{canWrite:true},'35',{status:'done'},new Error('403')]]){
test(name,async()=>{let m=mock(role,raw);await assert.rejects(mutate.call(m,id,data));assert.equal(m._lastRemote.tasks.length,0);assert.ok(m.refreshed);if(name.endsWith('blocked'))assert.equal(m.calls.length,0);});
}
test('readback mismatch cannot claim success',async()=>{let m=mock({canWrite:true},{id:35,status:'doing'},[{id:35,status:'todo'}]);await assert.rejects(mutate.call(m,'35',{status:'doing'}),/저장되지/);assert.equal(m._lastRemote.tasks.length,0);assert.equal(m.calls.length,2);});
const source=app.slice(app.indexOf('  function messageReferenceMarkup('),app.indexOf('  function revealWorkflowTarget('));
const refs=new Function('esc',source+';return messageReferenceMarkup;')(x=>x);
test('deduplicates reference IDs',()=>assert.equal(refs({text:'[회신 #342] [업무 #16] [메시지 #342]'}).match(/data-jump-/g).length,2));
test('malformed references rejected',()=>assert.equal(refs({text:'[업무 #"><script>] [회신 #x/y]'}),''));
test('syntax',()=>{new Function(app);new Function(db);});
