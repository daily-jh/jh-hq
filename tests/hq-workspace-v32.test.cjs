'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),H=require('../js/hq-workspace-v32.js');
test('explicit development classification and all-record escape',()=>{assert.equal(H.category('[V3.2 공동개발] test'),'system');assert.equal(H.category('[V3-06] test'),'system');assert.equal(H.category('복지관 업무'),'personal');assert.equal(H.include('[시스템 개편] test','personal'),false);assert.equal(H.include('[시스템 개편] test','all'),true)});
test('new development records explicitly tagged and length checked',()=>{assert.equal(H.tagged('test','system',120),'[시스템 개편] test');assert.equal(H.tagged('test','personal',120),'test');assert.throws(()=>H.tagged('x'.repeat(120),'system',120))});
