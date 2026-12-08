const test=require('node:test'),assert=require('node:assert/strict');
const api=require('../js/v6/session-observation.js');
const now=200000;
const row={account:'claude',working:1,permission_wait:0,idle:0,unknown:0,ended:0};
const data={status:'observed',observed_at:200,execution_authority:false,accounts:[row]};
test('read-only fresh session evidence and labels',()=>{const m=api.model(data,now);assert.equal(api.describe(m.accounts.claude).kind,'working');assert.equal(api.describe({...row,permission_wait:1}).kind,'permission_wait');});
test('expired future missing and authority claim rejected',()=>{for(const d of [{...data,observed_at:109},{...data,observed_at:201},{...data,execution_authority:true},{...data,status:'unknown'},null])assert.equal(api.model(d,now),null);});
test('duplicate, invalid counts, extra fields and virtual identities denied',()=>{for(const rows of [[row,row],[{...row,working:-1}],[{...row,working:1.5}],[{...row,command:'secret'}],[{...row,account:'claude.be'}]])assert.equal(api.model({...data,accounts:rows},now),null);});
test('missing, stale and ended do not become idle or completion',()=>{assert.equal(api.describe(null).kind,'unknown');assert.equal(api.describe({...row,working:0,ended:1}).kind,'unknown');assert.equal(api.describe({...row,working:0,unknown:1,idle:1}).kind,'unknown');});

// ── V6.46: 미지원 엔드포인트(403/404)는 폴링을 멈춘다 ────────────────────
function stub(status){
  const calls={n:0};let generation=7;
  global.HQDB={
    getMode:()=>'office_api',
    getConnectionGeneration:()=>generation,
    officeRequest:()=>{calls.n++;const e=new Error('HTTP '+status);e.status=status;return Promise.reject(e);}
  };
  return {calls,reconnect(){generation++;},setStatus(s){status=s;}};
}
const flush=()=>new Promise(r=>setImmediate(r));
async function withClock(fn){
  const real=Date.now;let t=1600000000000;Date.now=()=>t;
  const clock={advance(ms){t+=ms;}};
  try{await fn(clock);}finally{Date.now=real;delete global.HQDB;}
}
test('403 stops the 15s/60s polling and keeps the chip silent until the connection changes',async()=>{
  await withClock(async clock=>{
    const s=stub(403);
    api.poll(true);await flush();
    assert.equal(s.calls.n,1,'첫 요청은 보낸다');
    clock.advance(15000);api.poll(true);await flush();
    clock.advance(60000);api.poll(true);await flush();
    clock.advance(600000);api.poll(true);await flush();
    assert.equal(s.calls.n,1,'403 이후에는 다시 요청하지 않는다');
    assert.equal(api.unsupported(),true);
    assert.deepEqual(api.read(),{status:'unknown',accounts:[]},'관측 없음은 조용한 미확인으로 남는다');
    assert.equal(api.account('claude').kind,'unknown');

    s.reconnect();api.poll(true);await flush();
    assert.equal(s.calls.n,2,'연결이 바뀌면 한 번만 다시 시도한다');
    clock.advance(60000);api.poll(true);await flush();
    clock.advance(600000);api.poll(true);await flush();
    assert.equal(s.calls.n,2,'새 연결에서도 403 이면 다시 멈춘다');
  });
});
test('404 is latched the same way',async()=>{
  await withClock(async clock=>{
    const s=stub(404);
    api.poll(true);await flush();
    clock.advance(60000);api.poll(true);await flush();
    assert.equal(s.calls.n,1);
    assert.equal(api.unsupported(),true);
    s.reconnect();api.poll(true);await flush();
    assert.equal(s.calls.n,2);
  });
});
test('other failures (500, network) still retry slowly instead of latching',async()=>{
  await withClock(async clock=>{
    const s=stub(500);
    api.poll(true);await flush();
    assert.equal(s.calls.n,1);
    assert.equal(api.unsupported(),false,'500 은 미지원이 아니다');
    clock.advance(15000);api.poll(true);await flush();
    assert.equal(s.calls.n,1,'다음 주기(60초) 전에는 부르지 않는다');
    clock.advance(45000);api.poll(true);await flush();
    assert.equal(s.calls.n,2,'60초 뒤에는 다시 시도한다');
  });
});
test('a hidden office never polls',async()=>{
  await withClock(async ()=>{
    const s=stub(403);
    api.poll(false);await flush();
    assert.equal(s.calls.n,0);
  });
});
