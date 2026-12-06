const test=require('node:test'),assert=require('node:assert/strict');
const api=require('../js/v6/session-observation.js');
const now=200000;
const row={account:'claude',working:1,permission_wait:0,idle:0,unknown:0,ended:0};
const data={status:'observed',observed_at:200,execution_authority:false,accounts:[row]};
test('read-only fresh session evidence and labels',()=>{const m=api.model(data,now);assert.equal(api.describe(m.accounts.claude).kind,'working');assert.equal(api.describe({...row,permission_wait:1}).kind,'permission_wait');});
test('expired future missing and authority claim rejected',()=>{for(const d of [{...data,observed_at:109},{...data,observed_at:201},{...data,execution_authority:true},{...data,status:'unknown'},null])assert.equal(api.model(d,now),null);});
test('duplicate, invalid counts, extra fields and virtual identities denied',()=>{for(const rows of [[row,row],[{...row,working:-1}],[{...row,working:1.5}],[{...row,command:'secret'}],[{...row,account:'claude.be'}]])assert.equal(api.model({...data,accounts:rows},now),null);});
test('missing, stale and ended do not become idle or completion',()=>{assert.equal(api.describe(null).kind,'unknown');assert.equal(api.describe({...row,working:0,ended:1}).kind,'unknown');assert.equal(api.describe({...row,working:0,unknown:1,idle:1}).kind,'unknown');});
