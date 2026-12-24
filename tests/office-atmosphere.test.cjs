const test = require('node:test');
const assert = require('node:assert/strict');
const {weather,expression} = require('../js/crew-atmosphere.js');
const now = 1798080300000;
const c = {time:now/1000,weather_code:1,is_day:1,temperature_2m:2.2};
test('KST, units, freshness and weather categories',()=>{
  assert.deepEqual(weather(c,now),{label:'대체로 맑음',sky:'cloud',temp:'2°C',time:'11:45'});
  for(const [code,sky] of [[0,'sun'],[2,'cloud'],[45,'fog'],[53,'rain'],[66,'rain'],[80,'rain'],[75,'snow'],[86,'snow'],[99,'storm']])
    assert.equal(weather({...c,weather_code:code},now).sky,sky);
  assert.equal(weather({...c,weather_code:0,is_day:0},now).sky,'moon');
  for(const invalid of [null,{}, {...c,weather_code:123},{...c,temperature_2m:null},{...c,time:now/1000+901}])
    assert.equal(weather(invalid,now),null);
  assert.equal(weather(c,now+3600001),null);
});
test('Expressions respect absence, session precedence and work evidence',()=>{
  assert.equal(expression({off:true},'working'),-1);
  assert.equal(expression({sessionKind:'permission_wait'},'working'),1);
  assert.equal(expression({sessionKind:'working',workState:'failed'}),0);
  assert.equal(expression({workState:'answered'}),2);
  assert.equal(expression({},'qa_failed'),3);
  assert.equal(expression({slot:{kind:'rest'}}),4);
  assert.equal(expression({}),5);
});
