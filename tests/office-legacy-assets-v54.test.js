'use strict';
/* V5.4 — legacy 오피스(`?office=legacy`) 자산 404 회귀 방지.
   배경: 계정 6종(gpt·pickle1·pickle2·notion·gemini·jihun)은 기존 원화가 13컷뿐인데,
   엔진은 4방향 걷기 포즈(walk/walk-front-01·walk/walk-left-01·walk/walk-right-01)를 그대로 요청해
   assets/characters/<계정>/walk/ 아래 없는 파일을 불러 404가 났다(QA 관측 12건).
   그래서 (1) 매핑이 실물 프레임만 가리키는지, (2) 엔진이 쓰는 모든 포즈 키가 계정별 실물 파일로
   해석되는지, (3) spriteUrl 이 실제 존재하는 경로만 돌려주는지를 코드와 파일 양쪽에서 확인한다. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8'),exists=p=>fs.existsSync(path.join(root,p));
const source=read('js/hq-engine.js');
const ACCOUNTS=['jihun','gpt','pickle1','pickle2','claude','notion','gemini'];
const slice=source.slice(source.indexOf('  function legacyClaudePose('),source.indexOf('  function poseFor('));
const H=new Function('PLUSH','window',slice+';return {legacyPose,legacyClaudePose,spriteUrl};')({on:false},{});
const frameKeys=Object.keys(new Function(slice+';return LEGACY_FRAME;')());
/* 엔진·로밍·이벤트 코드와 레이아웃이 실제로 넘기는 포즈 키 전체 */
const poses=new Set();
for(const f of fs.readdirSync(path.join(root,'js')).filter(f=>f.endsWith('.js'))){
  for(const m of read('js/'+f).matchAll(/['"]((?:idle|working|rest|walk|transition)\/[a-z0-9-]+)['"]/g))poses.add(m[1]);
}
for(const dir of ['assets/plush-v3/layouts','assets/layouts']){
  if(!fs.existsSync(path.join(root,dir)))continue;
  for(const f of fs.readdirSync(path.join(root,dir)).filter(f=>f.endsWith('.json'))){
    const doc=JSON.parse(read(dir+'/'+f));
    const walk=o=>{if(Array.isArray(o))return o.forEach(walk);if(o&&typeof o==='object')for(const [k,v] of Object.entries(o)){if(k==='poses'&&v&&typeof v==='object')Object.values(v).forEach(x=>{if(typeof x==='string')poses.add(x);});walk(v);}};
    walk(doc);
  }
}
test('legacy pose map only points at frames that exist for every account',()=>{
 assert.ok(frameKeys.length===13,'기존 원화는 계정별 13컷이다: '+frameKeys.length);
 for(const key of frameKeys)for(const a of ACCOUNTS)assert.ok(exists('assets/characters/'+a+'/'+key+'.webp'),a+' 계정에 '+key+' 프레임이 없다');
 /* 별칭이 실물 프레임 밖을 가리키면 같은 404가 되돌아온다 */
 for(const pose of poses){
   const out=H.legacyPose(pose);
   assert.ok(frameKeys.includes(out),pose+' → '+out+' 는 실물 프레임 목록 밖이다');
   for(const a of ACCOUNTS)assert.ok(exists('assets/characters/'+a+'/'+out+'.webp'),a+' 계정에 '+pose+'→'+out+' 파일이 없다');
 }
});
test('four-direction walk keys resolve to the two walk frames that ship',()=>{
 assert.equal(H.legacyPose('walk/walk-front-01'),'walk/walk-side-01');
 assert.equal(H.legacyPose('walk/walk-left-01'),'walk/walk-side-01');
 assert.equal(H.legacyPose('walk/walk-right-01'),'walk/walk-side-01');
 assert.equal(H.legacyPose('walk/walk-back-01'),'walk/walk-back-01');
 assert.equal(H.legacyPose('walk/walk-side-01'),'walk/walk-side-01');
 /* 실물이 있는 포즈는 그대로 둔다(있는 그림을 다른 그림으로 덮지 않는다) */
 for(const keep of ['idle/stand-front-01','rest/cheer-01','rest/clap-01','working/desk-01'])assert.equal(H.legacyPose(keep),keep);
});
test('legacy sprite urls for every account and pose point at files that ship',()=>{
 assert.ok(poses.size>10,'포즈 키를 찾지 못했다');
 let checked=0;
 for(const a of ACCOUNTS)for(const pose of poses){
   const url=H.spriteUrl(a,pose);
   assert.ok(/^assets\/characters\/(jihun|gpt|pickle1|pickle2|claude|notion|gemini)\//.test(url),url);
   assert.ok(!/walk-front|walk-left|walk-right/.test(url),'없는 걷기 프레임을 요청한다: '+url);
   assert.ok(exists(url),'404 예상: '+url);
   checked++;
 }
 assert.ok(checked>=ACCOUNTS.length*poses.size);
});
test('claude keeps its verified legacy pose mapping',()=>{
 assert.equal(H.spriteUrl('claude','walk/walk-front-01'),'assets/characters/claude/walk/walk-side-01.webp');
 assert.equal(H.spriteUrl('claude','rest/chair-01'),'assets/characters/claude/rest/sofa-01.webp');
 assert.ok(exists(H.spriteUrl('claude','working/review-01')));
});
test('the shipped index loads the engine build that carries the fix',()=>{
 assert.ok(read('index.html').includes('js/hq-engine.js?v=54-legacy-walk'));
});
