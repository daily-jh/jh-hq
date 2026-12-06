'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {viewportSize}=require('../js/v6-chat-space.js');
test('visual viewport respects keyboard height and top offset, ignores pinch zoom',()=>{
 assert.deepEqual(viewportSize({height:421.9,offsetTop:12.4,scale:1}),{height:421,top:12});
 assert.equal(viewportSize({height:400,offsetTop:0,scale:2}),null);
 assert.equal(viewportSize({height:0,offsetTop:0,scale:1}),null);
 assert.equal(viewportSize({height:NaN,offsetTop:0,scale:1}),null);
});
test('chat layout overrides loaded after legacy caps and no map mutations',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),css=fs.readFileSync(path.join(__dirname,'../css/v6-chat-space.css'),'utf8');
 assert.ok(html.indexOf('css/v6-chat-space.css')>html.indexOf('css/hq-lucian-v6.css'));
 assert.match(css,/#homeChatLog\{[^}]*max-height:none/);
 assert.match(css,/height:var\(--hq-chat-vv-height,100dvh\)/);
 assert.doesNotMatch(css,/#v5MapViewport|#v5Stage/);
});
