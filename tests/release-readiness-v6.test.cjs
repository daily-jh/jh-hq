const test=require('node:test'),assert=require('node:assert/strict');
const api=require('../js/v6/release-readiness.js'),m=require('../assets/org/v6-release-readiness.json');
const clone=()=>JSON.parse(JSON.stringify(m));
test('eight gates remain unverified even with inventory',()=>{const rows=api.model(clone());assert.equal(rows.length,8);assert.ok(rows.every(x=>x.runtime==='미검증'));});
test('reject activated, duplicate and missing gates',()=>{for(const mut of [c=>c.status='active',c=>c.gates[1]=c.gates[0],c=>c.gates.pop(),c=>c.gates[0].runtime='ready']){const c=clone();mut(c);assert.equal(api.model(c),null);}});
test('reject invalid paths and strings',()=>{for(const p of ['../secret','/etc/passwd','a/../b','https://x','a\\b']){const c=clone();c.gates[0].files=[p];assert.equal(api.model(c),null);}const c=clone();c.gates[0].label={};assert.equal(api.model(c),null);});
