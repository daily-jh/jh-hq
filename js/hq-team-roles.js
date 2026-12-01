/* V4.17 역할 편제·라우팅 — 편제의 단일 출처는 assets/org/roster.json(생성물 js/hq-roster-data-v417.js)이다.
   이 파일은 그 문서를 읽어 화면·업무 분류가 함께 쓰는 함수만 제공한다.
   · 캐릭터(그림)는 6개 역할에만 붙는다. 그림 파일 이름(openai-*, gemini-*)은 모델·계정이 아니다.
   · 가상 역할은 상위 계정에 종속된 전문 역할이며 독립 계정·토큰·병렬 실행 능력을 뜻하지 않는다.
   · 여기서 하는 일은 분류·표기뿐이다. AI 실행·비용·승인은 별개다. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.HQTeamRoles=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var ROSTER=(root&&root.HQROSTER)||(typeof require==='function'?require('./hq-roster-data-v417.js'):null);
if(!ROSTER)throw new Error('HQTeamRoles: roster data(js/hq-roster-data-v417.js)가 먼저 로드되어야 합니다.');

var ACCOUNTS=['gpt','pickle1','pickle2','claude','notion','gemini'];
var ACCOUNT_NAME={gpt:'GPT',pickle1:'피클1',pickle2:'피클2',claude:'Claude',notion:'Notion AI',gemini:'Gemini'};
var ACCOUNT_TAG={gpt:'@GPT',pickle1:'@피클1',pickle2:'@피클2',claude:'@클로드',notion:'@노션',gemini:'@제미나이'};

/* ── 18직무 / 6캐릭터 ─────────────────────────────────────── */
var jobs=[],jobMap={};
(ROSTER.accounts||[]).forEach(function(a){
 (a.roles||[]).forEach(function(r){
  var job={id:r.id,parent:a.id,parentName:a.name,title:r.title,scope:r.scope,capabilities:r.capabilities||[],
   character:r.character||null,name:r.displayName||r.title,team:r.team||'',floor:r.floor||'2f',
   keys:(r.keywords||[]).slice(),standby:r.standby||'',seat:r.seat||null};
  jobs.push(job);jobMap[job.id]=job;
 });
});
var roles=jobs.filter(function(j){return !!j.character;}).map(function(j){
 var s=j.seat||{};
 return {id:j.id,parent:j.parent,floor:j.floor,art:j.character,name:j.name,team:j.team,keys:j.keys,
  title:j.title,standby:j.standby,
  home:s.home||{x:.4,y:.6},work:s.work||{x:.4,y:.45},
  planHome:s.planHome||s.home||{x:.4,y:.7},planWork:s.planWork||s.work||{x:.4,y:.35}};
});
var roleMap={};roles.forEach(function(r){roleMap[r.id]=r;});

var signs={'3f':[{text:'대표실',x:.18,y:.12},{text:'복지기획팀',x:.45,y:.12},{text:'운영지원팀',x:.675,y:.12}],'2f':[{text:'시스템구축팀',x:.20,y:.12},{text:'개발·검수팀',x:.52,y:.12},{text:'일상지원팀',x:.72,y:.12}],'1f':[{text:'문서·자료관리팀',x:.17,y:.12},{text:'전략·조사팀',x:.40,y:.12},{text:'휴식 라운지',x:.65,y:.12}]};
var aliases={'피클1':'pickle1','pickle1':'pickle1','피클2':'pickle2','pickle2':'pickle2','gpt':'gpt','지피티':'gpt','claude':'claude','클로드':'claude','notion':'notion','노션':'notion','gemini':'gemini','제미나이':'gemini'};
var mentionPattern=/@\s*(피클\s?[12]|pickle\s?[12]|gpt|지피티|claude|클로드|notion|노션|gemini|제미나이|전체|everyone|all)(?![A-Za-z0-9_])/gi;

/* ── 역할 표기([역할id]) ──────────────────────────────────── */
var WORK_TAGS=/^(?:\[(?:개인 업무|시스템 개편|시스템 업무|모델 요청:[^\]\n]*|회의 요청)\]\s*)+/;
function leadingTags(text){var out=[],s=String(text||''),m,re=/^\s*\[([^\]\n]{1,60})\]\s*/;while((m=re.exec(s))){out.push(m[1]);s=s.slice(m[0].length);}return out;}
function roleOfTitle(title){var tags=leadingTags(title);for(var i=0;i<tags.length;i++){if(jobMap[tags[i]])return tags[i];}return null;}
function accountOfRole(roleId){var j=jobMap[roleId];return j?j.parent:'';}
/** 제목에 역할 접두를 넣는다. 이미 있으면 그대로, 기존 업무 구분 태그 뒤에 붙인다. */
function tagTitle(title,roleId,max){
 var s=String(title||'').trim();
 if(!roleId||!jobMap[roleId])return s;
 var found=roleOfTitle(s);if(found)return s;
 var tag='['+roleId+'] ';
 var m=WORK_TAGS.exec(s);
 var head=m?m[0]:'',body=m?s.slice(m[0].length):s;
 var out=head+tag+body.trim();
 var cap=Number(max)||120;
 if(out.length>cap){var room=cap-head.length-tag.length;out=head+tag+(body.trim().slice(0,Math.max(0,room-1))+'…');}
 return out;
}
/** 제목에서 역할 접두만 뺀 표시용 제목. */
function stripRoleTag(title){var s=String(title||'').trim();return s.replace(/\[([A-Za-z0-9._-]{2,40})\]\s*/g,function(all,id){return jobMap[id]?'':all;}).trim();}

/* ── 응답 머리말 [#메시지 · 역할id · 계정] / [역할id] ─────────── */
var REPLY_RE=/^\s*\[(?:#([A-Za-z0-9._:-]{1,120})\s*·\s*)?([a-z0-9._-]{2,40})(?:\s*·\s*([^\]]{1,40}))?\]\s*/;
function parseReplyHeader(text){
 var m=REPLY_RE.exec(String(text||''));
 if(!m||!jobMap[m[2]])return null;
 return {messageId:m[1]||'',roleId:m[2],account:String(m[3]||'').trim(),parent:jobMap[m[2]].parent};
}

/* ── 메시지 → 계정별 지시문 ───────────────────────────────── */
function clean(text){return String(text||'').replace(/^\s*\[(?:개인 업무|시스템 개편|시스템 업무)\]\s*/,'').replace(/^\s*\[모델 요청:[^\]\n]*\]\s*/,'').trim();}
function accounts(value){var k=String(value||'').replace(/^@/,'').toLowerCase().replace(/\s/g,'');return ['전체','all','everyone'].includes(k)?ACCOUNTS.slice():aliases[k]?[aliases[k]]:[];}
function instructions(message){
 var body=clean(message&&message.text),re=new RegExp(mentionPattern.source,mentionPattern.flags),found=[],m;
 while((m=re.exec(body)))found.push({from:m.index,to:re.lastIndex,parents:accounts(m[1])});
 var out={},group=[];
 function add(parents,content){content=content.trim().replace(/^[,;:]+\s*/,'');if(!content)return;parents.forEach(function(p){out[p]=(out[p]?out[p]+' · ':'')+content;});}
 found.forEach(function(f,i){group=Array.from(new Set(group.concat(f.parents)));var next=found[i+1],content=body.slice(f.to,next?next.from:body.length).trim();if(content&&/[^\s,;:]/.test(content)){add(group,content);group=[];}});
 if(!found.length&&message&&Array.isArray(message.mentions))add(Array.from(new Set(message.mentions.flatMap(accounts))),body);
 return out;
}
function targets(text){return new Set(Object.keys(instructions({text:text})));}
/** 같은 상위 계정의 캐릭터 역할 중 문장에 가장 잘 맞는 하나. (그림이 있는 역할만 고른다) */
function choose(parent,text){var group=roles.filter(function(r){return r.parent===parent;}),body=String(text||'').toLowerCase();if(!group.length)return null;var ranked=group.map(function(r){return {r:r,score:r.keys.reduce(function(n,k){return n+(body.indexOf(String(k).toLowerCase())>=0?1:0);},0)};}).sort(function(a,b){return b.score-a.score;});return ranked[0].r;}
function norm(text){return String(text||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();}
/** 업무 제목의 역할 접두 → 같은 계정의 캐릭터 역할(없으면 문장 분류). */
function roleForTitle(parent,title){var rid=roleOfTitle(title);if(rid){if(roleMap[rid]&&roleMap[rid].parent===parent)return roleMap[rid];var job=jobMap[rid];if(job&&job.parent===parent)return choose(parent,stripRoleTag(title))||null;}return choose(parent,title);}

/** 진행 중 업무·대표 지시·역할 응답을 역할별 '지금 상태'로 모은다. */
function assignments(tasks,messages,now,options){
 var opts=options||{},out={},list=Array.isArray(tasks)?tasks:[],windowMs=Number(opts.replyWindowMs)||900000;
 list.filter(function(t){return t&&t.id&&t.status==='doing';}).sort(function(a,b){return String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||''));}).forEach(function(t){
  var r=roleForTitle(t.assigneeId,t.title);if(r&&!out[r.id])out[r.id]={id:'task:'+t.id,text:stripRoleTag(t.title),state:'working',role:r.id,source:'업무보드 진행 중 · 실측'};
 });
 (messages||[]).filter(function(m){return m&&m.id&&m.authorId==='jihun'&&Number.isFinite(Date.parse(m.at))&&now-Date.parse(m.at)>=0&&now-Date.parse(m.at)<=120000&&!/^(msg_|srv_)/.test(String(m.id));}).sort(function(a,b){return Date.parse(b.at)-Date.parse(a.at);}).forEach(function(m){
  var cmds=instructions(m);Object.keys(cmds).forEach(function(parent){
   var text=cmds[parent],explicit=roleOfTitle(m.text),job=jobMap[explicit],r=job&&job.parent===parent?roleForTitle(parent,m.text):choose(parent,text);if(!r||out[r.id])return;
   var completed=list.some(function(t){return t&&t.status==='done'&&t.assigneeId===parent&&norm(stripRoleTag(t.title))===norm(text)&&Date.parse(t.updatedAt)>=Date.parse(m.at);});
   if(completed)return;
   out[r.id]={id:'message:'+m.id,text:text,state:'assigned',role:r.id,source:'지시 접수 · 실행 미확인'};
  });
 });
 if(opts.replies!==false){
  var best={};
  (messages||[]).filter(function(m){return m&&m.id&&ACCOUNTS.indexOf(m.authorId)>=0&&!/^(msg_|srv_)/.test(String(m.id));}).forEach(function(m){
   var at=Date.parse(m.at);if(!Number.isFinite(at)||now-at<0||now-at>windowMs)return;
   var head=parseReplyHeader(m.text);if(!head||head.parent!==m.authorId)return;
   var prev=best[head.roleId];if(!prev||at>prev.at)best[head.roleId]={at:at,messageId:String(m.id),text:String(m.text||'').slice(0,160),account:m.authorId};
  });
  Object.keys(best).forEach(function(rid){if(out[rid])return;var b=best[rid];out[rid]={id:'reply:'+b.messageId,text:b.text,state:'reply',role:rid,source:'역할 응답 확인 · '+ACCOUNT_NAME[b.account]};});
 }
 return out;
}

/* ── '이 역할로 지시' 문장 ─────────────────────────────────── */
function tag(account){return ACCOUNT_TAG[account]||('@'+(ACCOUNT_NAME[account]||account));}
function orderDraft(roleId){var j=jobMap[roleId];if(!j)throw new Error('알 수 없는 역할입니다.');return '['+roleId+'] '+tag(j.parent)+' ';}

return {roles:roles,jobs:jobs,signs:signs,targets:targets,choose:choose,assignments:assignments,instructions:instructions,
 roleMap:roleMap,jobMap:jobMap,tag:tag,accounts:ACCOUNTS,accountName:ACCOUNT_NAME,
 roleOfTitle:roleOfTitle,tagTitle:tagTitle,stripRoleTag:stripRoleTag,parseReplyHeader:parseReplyHeader,orderDraft:orderDraft,accountOfRole:accountOfRole};
});
