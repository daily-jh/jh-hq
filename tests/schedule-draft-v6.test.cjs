const test=require('node:test'),assert=require('node:assert/strict');
const api=require('../js/v6/schedule-draft.js'),defaults=require('../assets/org/agent-schedules.json');
const clone=()=>JSON.parse(JSON.stringify(defaults));
test('public defaults match editor schema and remain disabled',()=>{assert.equal(api.validate(clone()).status,'proposed_disabled');});
test('multiple windows and overnight allowed, overlap rejected',()=>{let c=clone();c.profiles.gpt.windows=[['22:00','04:00'],['09:00','10:00']];api.validate(c);c.profiles.gpt.windows.push(['03:00','05:00']);assert.throws(()=>api.validate(c));});
test('invalid intervals, enabled status, keys and manual mode fail closed',()=>{for(const mutate of [c=>c.status='active',c=>c.profiles.gpt.poll_minutes=4,c=>c.profiles.gpt.poll_minutes=5.5,c=>c.profiles.ieum.windows=[['09:00','10:00']],c=>c.profiles.gpt.windows=[['24:00','01:00']],c=>c.profiles.gpt.windows=[['09:00','09:00']],c=>c.profiles.gpt.extra=true]){let c=clone();mutate(c);assert.throws(()=>api.validate(c));}});
const reservation={message_id:'186',work_item:'root',account:'gpt',not_before:'2026-12-08T09:00',expires_at:'2026-12-08T10:00'};
test('reservation is explicit KST draft only',()=>{assert.deepEqual(api.reservation(reservation),{...reservation,status:'proposed_disabled',not_before:'2026-12-08T09:00:00+09:00',expires_at:'2026-12-08T10:00:00+09:00'});});
test('invalid reservation date, scope, and expiry rejected',()=>{for(const patch of [{account:'ieum'},{message_id:'0186'},{work_item:'../x'},{not_before:'2026-02-30T09:00'},{expires_at:'2026-12-08T08:00'},{not_before:'2026-12-08T24:00'},{active:true}])assert.throws(()=>api.reservation({...reservation,...patch}));});
