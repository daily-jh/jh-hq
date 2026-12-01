const test=require('node:test');
const assert=require('node:assert/strict');
const o=require('../js/hq-single-office-v5.js');
const layout=require('../assets/office/backgrounds/single/layout.json');
const alpha={approved:true,semantics:'foreground-alpha',units:'normalized-xyxy',width:8,height:8,alignedAllMoods:true,image:'assets/office/backgrounds/single/foreground_desks_mask.png',layers:[{id:'desk1',bbox:[.125,.125,.5,.5],occludeBelowY:.5},{id:'desk2',bbox:[.5,.5,.875,.875],occludeBelowY:.8}]};
const seat={actor:'gpt',target:'home',x:.2,y:.3,h:.1,sitPose:'work/sit',facing:'front',maskId:'desk1'};
const c=(a=alpha,seats=[seat],approved=true)=>({width:8,height:8,occlusion:{approved,alpha:a,seats}});
test('alpha contract validates exact local asset and aligned source dimensions',()=>{
 const p=o.alphaForegroundPlan(c());assert.equal(p.length,2);assert.equal(p[0].clip,'inset(12.500% 50.000% 50.000% 12.500%)');
 assert.deepEqual(o.alphaForegroundPlan(layout),[]);
 assert.deepEqual(o.alphaForegroundPlan(c(alpha,[seat],false)),[]);
 for(const bad of [{...alpha,width:9},{...alpha,alignedAllMoods:false},{...alpha,image:'https://example.com/a.png'},{...alpha,layers:[{...alpha.layers[0],bbox:[.8,.1,.2,.5]}]},{...alpha,layers:[alpha.layers[0],alpha.layers[0]]}])assert.deepEqual(o.alphaForegroundPlan(c(bad)),[]);
});
test('alpha pixel checks reject empty, opaque or incomplete layers',()=>{
 const p=o.alphaForegroundPlan(c()),pixels=new Uint8Array(256);
 assert.equal(o.alphaCoverage(pixels,8,8,p),false);
 pixels[(2*8+2)*4+3]=255;assert.equal(o.alphaCoverage(pixels,8,8,p),false);
 pixels[(5*8+5)*4+3]=255;assert.equal(o.alphaCoverage(pixels,8,8,p),true);
 assert.equal(o.alphaCoverage(new Uint8Array(256).fill(255),8,8,p),false);
 pixels[3]=255;assert.equal(o.alphaCoverage(pixels,8,8,p),false,'stray alpha outside measured rectangles');pixels[3]=0;
 const fullDesk=pixels.slice();for(let y=1;y<4;y++)for(let x=1;x<4;x++)fullDesk[(y*8+x)*4+3]=255;
 assert.equal(o.alphaCoverage(fullDesk,8,8,p),false,'opaque rectangular copy is not a foreground silhouette');
});
test('seat pose only on exact stationary approved seat with matching mask',()=>{
 const p={x:.2,y:.3};assert.equal(o.seatPresentation(c(),'gpt','home',p,'busy',false).pose,'work/sit');
 assert.equal(o.seatPresentation(c(),'gpt','home',p,'busy',true),null);
 assert.equal(o.seatPresentation(c(),'gpt','home',p,'unknown',false),null);
 assert.equal(o.seatPresentation(c(),'gpt','home',{x:.9,y:.9},'busy',false),null);
 assert.equal(o.seatPresentation(c(alpha,[{...seat,maskId:'wrong'}]),'gpt','home',p,'busy',false),null);
 assert.equal(typeof o.syncAuditMotion,'function');assert.equal(typeof o.teamHuddles,'function');
});
