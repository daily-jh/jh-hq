/* Readable JH-HQ conversation: actual room vs historical reports; no synthetic replies. */
(function(root){
'use strict';
var ranks={jihun:'대표',gpt:'부장',pickle1:'과장',pickle2:'과장',gemini:'팀장',claude:'운영 제외',notion:'자료실'};
var kinds={'업무 지시':'instruction','업무 확인':'ack','협업 계획':'plan','진행 보고':'progress','장애 보고':'blocked','검수 요청':'review','검수 결과':'review','결과 보고':'result','보완 요청':'review'};
var templates={
 instruction:'[업무 지시]\n담당: @\n요청 업무: \n함께할 직원: \n완료 기준: ',
 ack:'[업무 확인 #번호]\n확인했습니다.\n제가 맡을 업무: \n협업할 직원: \n먼저 할 일: ',
 progress:'[진행 보고 #번호]\n현재까지 한 일: \n다음 작업: \n도움이 필요한 사항: ',
 blocked:'[장애 보고 #번호]\n막힌 이유: \n현재까지 확인한 사항: \n필요한 조치: ',
 review:'[검수 결과 #번호]\n검수 대상: \n판정: 통과 / 보완 필요\n확인 근거: \n남은 문제: ',
 result:'[결과 보고 #번호]\n완료한 내용: \n확인 결과: \n남은 일: \n자료 위치: '
};
function kind(text){
 var m=String(text||'').match(/^\s*\[(업무 지시|업무 확인|협업 계획|진행 보고|장애 보고|검수 요청|검수 결과|결과 보고|보완 요청)(?:\s+#([0-9]+))?\]/);
 return m?{label:m[1],type:kinds[m[1]],ref:m[2]||null}:null;
}
function isReview(m){return !!m&&m.room==='review'}
function historical(m){return !isReview(m)&&/^\s*\[[^\]\r\n]{0,100}(?:QA|검수|테스트|개발 결과|서버 검증)[^\]\r\n]{0,100}\]/i.test(String(m&&m.text||''));}
function select(messages,channel,authorized,includeHistory){
 return (Array.isArray(messages)?messages:[]).filter(function(m){
  if(!m)return false;
  if(channel!=='review')return !isReview(m);
  if(isReview(m))return authorized===true;
  return includeHistory===true&&historical(m);
 });
}
function access(data,identity){
 if(!identity||!['owner','agent'].includes(identity.role)||!identity.actor||!data||!Array.isArray(data.channels))return {read:false,write:false};
 var found=data.channels.filter(c=>c&&c.id==='review');
 if(found.length!==1)return {read:false,write:false};
 return {read:found[0].can_read===true,write:found[0].can_read===true&&found[0].can_write===true};
}
root.HQChatV3={ranks:ranks,kind:kind,select:select,access:access,templates:templates};
})(window);
