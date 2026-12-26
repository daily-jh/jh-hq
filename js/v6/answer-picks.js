/* 되물음 없이 이어지게 돕는 작은 판단들. 글을 읽기만 하고 AI를 부르거나 서버에 쓰지 않는다.
   - choices: 브리핑 '확인할 일'의 물음에 고를 답을 붙인다.
   - questions: AI가 번호를 매겨 되물은 글에서 물음과 고를 답을 뽑는다.
   - forGemini: 제미에게 보낼 인용문에서 날짜를 점으로 바꾸고 연락처를 가린다. 제미 응답기의 거르개와 짝이다
     (integrations/responders/gemini-responder.js 의 PII).
   - closed: AI가 한도에 걸렸다고 알린 글에서 다시 열리는 시각을 읽는다. */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQPicks=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
var DAY=86400000,KST=9*3600000;

/* ── 확인할 일 ── */
var RULES=[
 [/지원\s*(?:여부|판단|할지)|신청\s*(?:여부|판단|할지)/,['할래','패스','이미 했어']],
 [/결제\s*(?:여부|확인)/,['내가 결제한 것 맞아','모르는 결제야']],
 [/(?:통일|변경|교체)\s*여부/,['바꾸기로 했어','그대로 두기로 했어']],
 [/구매\s?확정\s*여부/,['문제없어','문제 있어']],
 [/(?:등록|제출|완료|발송|예약|방문|작성|신고|납부)\s*여부/,['했어','아직','안 할래']],
 [/참석\s*(?:여부|판단)/,['갈래','못 가']]
];
/* 물음이면 고를 답 목록, 물음이 아니면 null(체크만 하면 된다). */
function choices(text){
 var t=String(text||'').replace(/\([^)]*\)/g,' ').trim(),hit=RULES.filter(function(r){return r[0].test(t);})[0];
 return hit?hit[1].slice():/(?:여부|판단|할지|인지|결정)\s*$|\?\s*$/.test(t)?['응','아니']:null;
}

/* ── AI가 되물은 글 ── */
var askRe=/확인값|필요한 확인|(?:알려|골라|선택해|정해|회신해|말씀해|답해)\s?(?:주시면|주세요|주십시오|주셔야)/;
/* 되묻는 말이 나온 줄 뒤의 '번호) 이름: 가 / 나'만 본다. 고를 답도 물음꼴도 없는 번호 줄은 안내이므로 뺀다. */
function questions(text){
 var on=false,out=[];
 String(text||'').split('\n').forEach(function(l){
  l=l.replace(/\*\*|`/g,'').trim();
  var h=/^(?:(\d{1,2})[).]|([①-⑳]))\s*(.+)$/.exec(l);
  if(!h){if(askRe.test(l)){on=true;out=[];}else if(/^■/.test(l))on=false;return;}
  if(!on)return;
  var body=h[3],c=/:\s/.exec(body),label=(c?body.slice(0,c.index):body).trim(),ask=c?body.slice(c.index+1).trim():body,opts=ask.split(/\s\/\s/).map(clean).filter(Boolean);
  if(opts.length>1&&opts.length<6&&opts.every(function(o){return o.length<=40;}))out.push({label:label,ask:'',opts:opts});
  else if(/인지|여부|할지|\?|까요/.test(ask))out.push({label:label,ask:c?ask:'',opts:['네','아니요']});
  else if(c&&askRe.test(ask))out.push({label:label,ask:ask,opts:[]});
 });
 return out.slice(0,12);
}
function clean(s){return s.replace(/\s*\([^()]*\)\s*$/,'').replace(/[.。]$/,'').trim();}
/* answers: 물음 순서대로 적은 답. 비운 것은 '아직 모름'으로 남겨 AI가 지어내지 않게 한다. */
function answerDraft(id,qs,answers){
 return '[회신 #'+id+'] 물어본 것에 답할게. 답한 것만 반영하고 결과를 알려 줘.\n'+qs.map(function(q,i){return (i+1)+') '+q.label.replace(/@/g,'')+': '+(String(answers[i]||'').trim()||'아직 모름, 그대로 둬');}).join('\n');
}

/* ── 제미에게 보낼 글 ── */
var MASK=[
 [/\d{6}\s*-\s*[1-8]\d{6}/g,'[가림]'],
 [/\d{4}[-\s]\d{4}[-\s]\d{4}[-\s]\d{4}/g,'[가림]'],
 [/(?:01[016789]|0\d{1,3})[-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)/g,'[연락처]'],
 [/[\w.+-]+@[\w-]+\.[\w.]+/g,'[메일]'],
 [/\d{2,6}-\d{2,6}-\d{2,7}/g,'[가림]'],
 [/\b(?:sk-|AIza|ghp_|xox[bp]-)\S{8,}/g,'[가림]']
];
var WORDS=/주민(등록)?번호|계좌|비밀번호|카드번호|여권|사례관리|내담자|대상자|환자|진단명|병명|상담\s*기록|주소지|생년월일|신용정보/;
function forGemini(text){
 var t=String(text||'').replace(/(20\d{2})-(\d{1,2})-(\d{1,2})(?![\d-])/g,'$1.$2.$3');
 MASK.forEach(function(m){t=t.replace(m[0],m[1]);});return t;
}
/* 가려도 제미가 읽지 않는 낱말이 남는 글 */
function geminiRefuses(text){return WORDS.test(String(text||''));}

/* ── 한도에 걸린 AI ── */
/* '12/28 오후 6시', '오후 3시 20분', '내일 오전 9시(KST)'를 글 시각 기준으로 읽는다. 없으면 null. */
function reopensAt(text,at){
 var m=/(?:(\d{1,2})\/(\d{1,2})\s+|(내일)\s+)?(오전|오후)\s*(\d{1,2})시(?:\s*(\d{1,2})분)?(?:\(KST\))?에 다시 열려요/.exec(String(text||'')),from=Date.parse(at);if(!m||!Number.isFinite(from))return null;
 var k=new Date(from+KST),h=+m[5]%12+(m[4]==='오후'?12:0),t=Date.UTC(k.getUTCFullYear(),m[1]?m[1]-1:k.getUTCMonth(),m[1]?+m[2]:k.getUTCDate(),h,+(m[6]||0))-KST;
 if(m[1])return from-t>180*DAY?Date.UTC(k.getUTCFullYear()+1,m[1]-1,+m[2],h,+(m[6]||0))-KST:t;
 return m[3]||t<=from?t+DAY:t;
}
/* 지금 쉬는 AI와 다시 열리는 시각. 그 뒤에 제대로 답한 글이 있으면 열린 것으로 본다. */
function closed(messages,now){
 var out={};(messages||[]).forEach(function(m){
  if(m.authorId!=='claude'&&m.authorId!=='gemini'||!/^\[자동응답/.test(String(m.text||'').trim()))return;
  var t=reopensAt(m.text,m.at);if(t&&t>now)out[m.authorId]=t;else delete out[m.authorId];
 });return out;
}
return Object.freeze({choices:choices,questions:questions,answerDraft:answerDraft,forGemini:forGemini,geminiRefuses:geminiRefuses,reopensAt:reopensAt,closed:closed});
});
