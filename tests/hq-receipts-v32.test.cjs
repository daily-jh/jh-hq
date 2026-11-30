'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),R=require('../js/hq-receipts-v32.js');
const r={recipient:'gpt',state:'delivered',work_status:null};
test('strict message ID and receipt response',()=>{assert.ok(R.validId('123'));assert.ok(!R.validId('../foo'));assert.throws(()=>R.parse({message_id:'1',receipts:[]},'2'));assert.equal(R.parse({message_id:'1',receipts:[r]},'1').length,1)});
test('only authenticated recipient may act',()=>{assert.deepEqual(R.actions(r,false),[]);assert.deepEqual(R.actions(r,true),['seen','ack','accept','reject']);assert.ok(R.actions({...r,state:'accepted',acked_at:'x',work_status:'accepted'},true).includes('complete'));assert.deepEqual(R.actions({...r,state:'completed'},true),[])});
test('exact server actor/message/action and transition required',()=>{const d={message_id:'123',actor:'gpt',action:'accept',receipt:{recipient:'gpt',work_status:'accepted'}};assert.ok(R.validateResult(d,'123','gpt','accept'));assert.ok(!R.validateResult(d,'124','gpt','accept'));assert.ok(!R.validateResult(d,'123','pickle1','accept'));assert.ok(!R.validateResult(d,'123','gpt','complete'))});
