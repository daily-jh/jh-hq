const test=require('node:test');
const assert=require('node:assert/strict');
const daily=require('../js/daily-room-v3.js');
const ws=require('../js/hq-workspace-v32.js');
test('daily deadline filters partition open actions without changing original records',()=>{const now=new Date(2026,11,1,12).getTime(),a=[{id:1,status:'open',due_at:'2026-11-30'},{id:2,status:'open',due_at:'2026-12-01'},{id:3,status:'open',due_at:'2026-12-02'},{id:4,status:'open',due_at:'2026-12-08'},{id:5,status:'open',due_at:'2026-12-09'},{id:6,status:'open'},{id:7,status:'open',due_at:'invalid'},{id:8,status:'done'}],before=JSON.stringify(a),r=daily.actionWindows(a,now),ids=x=>x.map(v=>v.id);assert.deepEqual(ids(r.today),[1,2]);assert.deepEqual(ids(r.week),[3,4]);assert.deepEqual(ids(r.later),[5,6,7]);assert.equal(r.all.length,7);assert.equal(JSON.stringify(a),before);});
test('daily source links use existing workspace routing',()=>{assert.match(ws.taskLinks({title:'체험단 블로그'})[0].url,/4202747d09b881c6a70af60b19abc179/);assert.match(ws.taskLinks({title:'여행 사진 커피'})[0].url,/4202747d09b881b3b6eae31c1818c936/);});
