const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const src = fs.readFileSync(path.join(__dirname,'../js/app.js'),'utf8');
const fn = vm.runInNewContext(src.slice(src.indexOf('  function projectOfficeJobs('),src.indexOf('  function syncOfficeJobs('))+'\nprojectOfficeJobs;');
const roles = {roleOfTitle: s => (String(s).match(/^\[(gpt\.ux|pickle2\.life)\]/)||[])[1], accountOfRole: s => s && s.split('.')[0]};
const card = (id,text,asked=['gpt']) => ({id,text,asked,waiting:asked,question:{at:'2026-12-04T04:10:00Z'}});
test('explicit role routes to the role, not an unrelated parent or other recipient',()=>{
 const c=card('1','[gpt.ux] design',['gpt','pickle2']);
 const jobs=fn([], [c], x=>x.waiting, roles,false);
 assert.equal(jobs['gpt.ux'][0].key,'ask-1');
 assert.equal(jobs.pickle2[0].team,true);
 assert.equal(jobs.gpt,undefined);
});
test('latest active assignment wins, tasks stay visible, cancelled and answered cards do not count',()=>{
 const c=card('3','new'); const cancelled={...card('4','cancel'),cancelled:true};
 const jobs=fn([{id:5,title:'[pickle2.life] task',assigneeId:'pickle2',status:'doing'}],[card('1','old'),{...card('2','answered'),waiting:[]},c,cancelled],x=>x.waiting,roles,true);
 assert.deepEqual(Array.from(jobs.gpt,x=>x.key),['ask-3','ask-1']);
 assert.equal(jobs['pickle2.life'][0].doing,true);
 assert.equal(jobs.gpt[0].demo,true);
});
test('demo chip is staged, not an actual execution claim',()=>{
 const V=require('../js/hq-office-v6.js');
 const s={off:false,intent:{},jobLabel:'회신 대기',jobDemo:true};
 assert.equal(V.Scene.prototype.chipText.call({},s).kind,'staged');
});
