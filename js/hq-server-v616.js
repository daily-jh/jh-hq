/* V6.16: read-only connection diagnostics, reusing the quota probe. */
(function(){
'use strict';
var d=document,host=null,sig='';
function el(tag,text,cls){var n=d.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;}
function summarize(st,guard,diag,now){
 var office=st.mode==='office_api',last=office&&diag.last,known=office&&st.snapshotFresh===true;
 return {mode:office?'AWS API':st.mode==='local'?'로컬 데모':'별도 저장소',connection:office?(known?'상태 수신 확인': '상태 미확인'):'AWS 연결 대상 아님',access:!office?'서버 권한 대상 아님':!known||!guard?'미확인':guard.readOnly?(guard.label||'읽기 전용'):'쓰기 제한 표시 없음 · 실전송 미검증',latency:last?(last.ok?'':'실패 요청 · ')+last.ms+' ms':'미측정',fresh:last?Math.max(0,Math.floor((now-last.at)/1000))+'초 전':'기록 없음',history:office?diag.history.slice(-10).reverse():[]};
}
function paint(){
 if(d.hidden||!window.HQDB||!window.HQQuota||!HQQuota.diagnostics)return;
 var view=d.getElementById('viewQuota');if(!view||!view.getClientRects().length)return;
 if(!host||!host.isConnected){host=el('details',null,'v616-diagnostics');host.append(el('summary','서버 연결 진단'),el('div',null,'v616-body'));var quota=view.querySelector('.quota');if(!quota)return;quota.before(host);sig='';}
 var st=HQDB.getStatus(),guard=window.HQReadonlyGuard&&HQReadonlyGuard.state(),data=summarize(st,guard,HQQuota.diagnostics(),Date.now());var next=JSON.stringify(data);if(sig===next)return;sig=next;
 var body=host.lastElementChild,grid=el('dl',null,'v616-grid');[['저장소',data.mode],['전체 상태',data.connection],['현재 화면 권한',data.access],['최근 조회 소요',data.latency],['조회 시점',data.fresh]].forEach(function(p){var cell=el('div');cell.append(el('dt',p[0]),el('dd',p[1]));grid.append(cell);});
 body.replaceChildren(grid,el('p','조회 소요는 브라우저의 기존 /api/state 요청 왕복 및 응답 처리 시간입니다. AI 응답 속도와는 다릅니다.','v616-note'));
 body.append(el('h3','최근 조회 이력'));if(!data.history.length)body.append(el('p','현재 연결의 이 브라우저 관측 기록이 없습니다.','v616-note'));
 else {var list=el('ol',null,'v616-history');data.history.forEach(function(x){var line=el('li');line.append(el('time',new Date(x.at).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul'})),el('span',x.ok?'수신 성공':x.status?'HTTP '+x.status:'조회 실패'),el('b',x.ms+' ms'));list.append(line);});body.append(list);}
 body.append(el('p','이 브라우저 세션에서 수집한 최근 조회 기록입니다. 실제 서버 장애 전체 이력이나 AI별 권한표는 아닙니다.','v616-note'));
}
window.HQServerDiagnostics={summarize:summarize};setInterval(paint,2000);paint();
})();