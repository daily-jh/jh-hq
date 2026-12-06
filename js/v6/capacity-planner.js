/* V6.31 manual capacity planning. No provider calls, server writes, or scheduling. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQCapacityPlanner=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var profiles={pickle1:'피클1',pickle2:'피클2',gpt:'GPT',claude:'Claude',gemini:'Gemini 앱',antigravity:'Antigravity',flow:'Google Flow',notion:'Notion',ieum:'이음'};
var units={percent:'%',credits:'크레딧',requests:'회',tokens:'토큰',minutes:'분'};
function integer(v,min,max){return Number.isSafeInteger(v)&&v>=min&&v<=max;}
function requireInt(v,min,max,label){if(!integer(v,min,max))throw Error(label+' 입력 확인');return v;}
function remaining(cap,used,reserved,unknown,safety){
 [cap,used,reserved,unknown,safety].forEach(function(v){requireInt(v,0,1000000000,'한도·사용·예약·미확정·여유');});
 return Math.max(0,cap-used-reserved-unknown-safety);
}
function plan(x,now){
 if(!x||!Object.prototype.hasOwnProperty.call(profiles,x.account)||!Object.prototype.hasOwnProperty.call(units,x.unit)||!integer(now,0,8640000000000000))throw Error('계정·단위·시각 확인');
 var max=x.unit==='percent'?100:1000000000;
 var cap=requireInt(x.cap,1,max,'기준 한도'),used=requireInt(x.used,0,max,'사용량'),res=requireInt(x.reserved,0,max,'예약량'),unknown=requireInt(x.unknown,0,max,'미확정량'),safety=requireInt(x.safety,0,max,'안전 여유'),cost=requireInt(x.cost,1,max,'업무당 예상 소모');
 var rem=remaining(cap,used,res,unknown,safety),capacity=Math.floor(rem/cost),secondary=null;
 if(x.secondary!==null&&x.secondary!==undefined){
  var s=x.secondary;
  if(!s||!Object.prototype.hasOwnProperty.call(units,s.unit))throw Error('추가 한도 단위 확인');
  var m=s.unit==='percent'?100:1000000000;
  requireInt(s.cap,1,m,'추가 한도');requireInt(s.used,0,m,'추가 사용량');requireInt(s.reserved,0,m,'추가 예약량');requireInt(s.unknown,0,m,'추가 미확정량');requireInt(s.safety,0,m,'추가 안전 여유');
  var r=remaining(s.cap,s.used,s.reserved,s.unknown,s.safety);
  secondary=Math.floor(r/requireInt(s.cost,1,m,'추가 업무당 소모'));capacity=Math.min(capacity,secondary);
 }
 var duration=requireInt(x.duration,1,1440,'업무 예상 시간'),buffer=requireInt(x.buffer,0,1440,'초기화 전 여유');
 var reset=x.reset;
 if(reset!==null&&!integer(reset,0,8640000000000000))throw Error('초기화 시각 확인');
 var deadline=reset===null?null:reset-buffer*60000;
 var valid=deadline!==null&&deadline>now;
 var slots=valid?Math.min(capacity,Math.floor((deadline-now)/(duration*60000))):null;
 // Only a single pool's sequential preview. No simultaneous work or cross-account quota aggregation.
 var count=slots===null?0:Math.min(slots,100),rows=[],spacing=count?Math.floor((deadline-now)/count/60000):0;
 for(var i=0;i<count;i++){var start=now+i*spacing*60000;rows.push({start:start,end:start+duration*60000});}
 var future=[];
 // Future resets are explicitly hypothetical; secondary/shared constraints or reservations suppress projection.
 if(x.forecast===true&&integer(x.cycleMinutes,1,1440)&&reset!==null&&reset>now&&x.secondary==null&&res===0&&unknown===0){
  var interval=x.cycleMinutes*60000,limit=now+24*3600000;
  var per=Math.min(Math.floor(Math.max(0,cap-safety)/cost),Math.max(0,Math.floor((x.cycleMinutes-buffer)/duration)));
  for(var start=reset;start<limit&&future.length<24;start+=interval){
   var end=start+interval-buffer*60000;
   if(end>limit)break; // show full windows only
   future.push({start:start,deadline:end,count:per});
  }
 }
 return {remaining:rem,capacity:capacity,secondaryCapacity:secondary,slots:slots,rows:rows,spacing:spacing,deadline:deadline,future:future,estimated:true,executionAllowed:false};
}
function kst(v){
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v))throw Error('초기화 시각 형식 확인');
 var t=Date.parse(v+':00+09:00');if(!Number.isFinite(t)||new Date(t+9*3600000).toISOString().slice(0,16)!==v)throw Error('유효한 한국시간 입력');return t;
}
function fmt(t){return new Date(t+9*3600000).toISOString().slice(5,16).replace('T',' ');}
function el(tag,attrs,value){var n=root.document.createElement(tag);Object.keys(attrs||{}).forEach(function(k){n.setAttribute(k,attrs[k]);});if(value!==undefined)n.textContent=value;return n;}
function btn(t,fn){var b=el('button',{type:'button',class:'aip-btn'},t);b.addEventListener('click',fn);return b;}
var dlg,opener,fields={},out,log=[],inputsByAccount={},current='gpt',result=null;
function label(parent,t,input){input.setAttribute('aria-label',t);var l=el('label');l.append(el('span',{},t),input);parent.append(l);return input;}
function sel(parent,t,options){var s=el('select');Object.keys(options).forEach(function(k){s.append(el('option',{value:k},options[k]));});return label(parent,t,s);}
function num(parent,k,t){fields[k]=label(parent,t,el('input',{type:'number',min:'0',max:'1000000000',step:'1',placeholder:'직접 입력'}));}
function value(k){var a=fields[k];return a.value.trim()===''?NaN:a.valueAsNumber;}
function capture(){var m={};Object.keys(fields).forEach(function(k){if(k==='account')return;m[k]=fields[k].type==='checkbox'?fields[k].checked:fields[k].value;});inputsByAccount[current]=m;}
function restore(){var m=inputsByAccount[current]||{};Object.keys(fields).forEach(function(k){if(k==='account')return;var a=fields[k];if(a.type==='checkbox')a.checked=m[k]===true;else if(a.tagName==='SELECT')a.value=m[k]||'requests';else a.value=m[k]||'';});}
function collect(){
 var x={account:current,unit:fields.unit.value,cap:value('cap'),used:value('used'),reserved:value('reserved'),unknown:value('unknown'),safety:value('safety'),cost:value('cost'),duration:value('duration'),buffer:value('buffer'),reset:fields.reset.value?kst(fields.reset.value):null,forecast:fields.forecast.checked,cycleMinutes:fields.forecast.checked?value('cycleMinutes'):null,secondary:null};
 if(fields.secondary.checked){x.secondary={unit:fields.sUnit.value,cap:value('sCap'),used:value('sUsed'),reserved:value('sReserved'),unknown:value('sUnknown'),safety:value('sSafety'),cost:value('sCost')};}
 return x;
}
function table(parent,headers,rows){var wrap=el('div',{class:'cap631-table-wrap'}),t=el('table'),h=el('thead'),tr=el('tr');headers.forEach(function(v){tr.append(el('th',{scope:'col'},v));});h.append(tr);t.append(h);var b=el('tbody');rows.forEach(function(r){var row=el('tr');r.forEach(function(v){row.append(el('td',{},String(v)));});b.append(row);});t.append(b);wrap.append(t);parent.append(wrap);}
function invalidate(){result=null;out.replaceChildren(el('p',{},'입력값 변경 · 다시 계산하세요.'));}
function calculate(){
 out.replaceChildren();result=null;
 try{var x=collect(),now=Date.now(),p=plan(x,now);result={account:x.account,unit:x.unit,calculated_at:new Date(now).toISOString(),input:x,estimate:p};capture();
 var summary=el('div',{class:'cap631-summary'});[[p.remaining+' '+units[x.unit],'안전 여유 제외 잔량'],[p.capacity+'건','한도 기준 예상 작업'],[p.slots===null?'미확인':p.slots+'건','초기화 전 시간 기준']].forEach(function(a){var c=el('div');c.append(el('strong',{},a[0]),el('small',{},a[1]));summary.append(c);});out.append(summary,el('p',{},'수동 입력 추정 · 실제 잔여 한도 및 승인된 실행 예약이 아닙니다. 계산 시각 '+fmt(now)+' KST'));
 if(p.secondaryCapacity!==null)out.append(el('p',{},'추가 한도 기준 '+p.secondaryCapacity+'건까지 가능하다고 가정했습니다.'));
 if(p.slots===null)out.append(el('p',{},'초기화 시각이 없거나 안전 마감이 지나 시간표를 제시하지 않습니다.'));
 else if(!p.slots)out.append(el('p',{},'현재 입력값으로 안전하게 배치할 수 있는 작업이 없습니다.'));
 else{out.append(el('h3',{},'이번 주기 순차 작업 배치 초안'));table(out,['순서','시작(KST)','종료 예상(KST)'],p.rows.map(function(r,i){return [i+1,fmt(r.start),fmt(r.end)];}));if(p.slots>100)out.append(el('p',{},'표는 최대 100건만 표시합니다.'));}
 if(p.future.length){out.append(el('h3',{},'다음 24시간 가정 시나리오 (완전 초기화 가정)'));table(out,['초기화(KST)','안전 마감(KST)','예상 작업'],p.future.map(function(r){return [fmt(r.start),fmt(r.deadline),r.count];}));if(p.future.length===24)out.append(el('p',{},'최대 24개 주기 표시 · 이후 주기는 생략합니다.'));}
 else if(x.forecast)out.append(el('p',{},'추가 한도·예약·미확정량 또는 초기화 정보 때문에 다음 주기 추정을 보류했습니다.'));
 out.append(btn('계산 기록에 추가',function(){if(!result)return;log.unshift(JSON.parse(JSON.stringify(result)));log=log.slice(0,30);renderLog();}),btn('계산 초안 JSON 내보내기',function(){if(!result)return;var u=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)+'\n'],{type:'application/json'}));var a=el('a',{href:u,download:'jhq-capacity-estimate.json'});root.document.body.append(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(u);},1000);}));
 }catch(e){out.append(el('p',{role:'alert'},e.message));}
}
function renderLog(){var area=dlg.querySelector('.cap631-log');area.replaceChildren();if(log.length)table(area,['계산시각(KST)','도구','예상 작업'],log.map(function(r){return [fmt(Date.parse(r.calculated_at)),profiles[r.account],r.estimate.capacity+'건'];}));else area.append(el('p',{},'기록 없음 · 직접 추가한 계산만 표시')); }
function open(from){opener=from||root.document.activeElement;
 if(!dlg){dlg=el('dialog',{class:'sch6-dialog cap631-dialog','aria-labelledby':'cap631-title'});var h=el('header',{class:'sch6-head'});h.append(el('h2',{id:'cap631-title'},'AI 사용량·작업량 계산기'),btn('닫기',function(){dlg.close();}));dlg.append(h,el('p',{class:'sch6-warning'},'수동 추정 전용 · 운영 데이터와 분리 · 자동 실행 없음'),el('p',{},'실제 계정의 사용량을 직접 확인한 뒤 입력하세요. 같은 한도를 공유하는 계정·도구는 별도로 합산하지 마세요. 스크린샷 수치는 기본값으로 적용하지 않습니다.'));
 var grid=el('div',{class:'cap631-grid'});dlg.append(grid);fields.account=sel(grid,'대상 AI·도구',profiles);fields.account.value=current;fields.unit=sel(grid,'한도 단위',units);
 [['cap','기준 한도'],['used','현재 사용량'],['reserved','이미 예약된 양'],['unknown','미확정 사용량'],['safety','안전 여유'],['cost','작업 1건 예상 소모'],['duration','작업 1건 예상 시간(분)'],['buffer','초기화 전 여유(분)']].forEach(function(a){num(grid,a[0],a[1]);});
 fields.reset=label(grid,'다음 초기화 (KST, 선택)',el('input',{type:'datetime-local'}));fields.forecast=label(grid,'24시간 완전 초기화 가정 시나리오',el('input',{type:'checkbox'}));num(grid,'cycleMinutes','가정 초기화 주기(분)');
 var secondary=el('details');secondary.append(el('summary',{},'추가 한도 (주간·공유 등)'));fields.secondary=label(secondary,'추가 한도 적용',el('input',{type:'checkbox'}));var sg=el('div',{class:'cap631-grid'});secondary.append(sg);fields.sUnit=sel(sg,'추가 한도 단위',units);[['sCap','추가 기준 한도'],['sUsed','추가 사용량'],['sReserved','추가 예약량'],['sUnknown','추가 미확정량'],['sSafety','추가 안전 여유'],['sCost','추가 작업당 소모']].forEach(function(a){num(sg,a[0],a[1]);});dlg.append(secondary,btn('작업량·시간표 계산',calculate));out=el('div',{class:'cap631-output','aria-live':'polite'});dlg.append(out,el('h3',{},'이번 브라우저 계산 기록'),el('div',{class:'cap631-log'}),btn('기록 및 입력 초기화',function(){log=[];inputsByAccount={};restore();invalidate();renderLog();}));
 fields.account.addEventListener('change',function(){capture();current=fields.account.value;restore();invalidate();});Object.keys(fields).filter(function(k){return k!=='account';}).forEach(function(k){fields[k].addEventListener('input',invalidate);});
 root.document.body.append(dlg);dlg.addEventListener('close',function(){capture();invalidate();var a=root.document.activeElement;if(opener&&opener.isConnected&&(!a||a===root.document.body||dlg.contains(a)))opener.focus();});restore();renderLog();}
 if(!dlg.open)dlg.showModal();
}
if(root.document)root.document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('[data-cap631-open]');if(b){e.preventDefault();open(b);}});
return Object.freeze({plan:plan,kst:kst,open:open});
});
