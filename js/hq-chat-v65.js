/* JH-HQ V6.5 — PC personal chat: fullscreen toggle + answer reader modal (markdown tables/code, copy). */
(function(root){
'use strict';
var d=root.document;if(!d)return;
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function inline(s){return esc(s).replace(/`([^`\n]+)`/g,'<code>$1</code>').replace(/\*\*([^*\n]+?)\*\*/g,'<b>$1</b>').replace(/(https?:\/\/[^\s<]+[^\s<.,)])/g,'<a href="$1" target="_blank" rel="noopener">$1</a>');}
function cells(line){return line.trim().replace(/^\|/,'').replace(/\|$/,'').split('|').map(function(c){return c.trim();});}
/* Small, safe markdown subset: fenced code, tables, headings, lists, quotes, paragraphs. */
function md(text){
 var lines=String(text||'').replace(/\r/g,'').split('\n'),out=[],i=0,para=[];
 function flush(){if(para.length){out.push('<p>'+para.map(inline).join('<br>')+'</p>');para=[];}}
 while(i<lines.length){var l=lines[i];
  if(/^\s*```/.test(l)){flush();var buf=[];i++;while(i<lines.length&&!/^\s*```/.test(lines[i])){buf.push(lines[i]);i++;}i++;out.push('<pre><code>'+esc(buf.join('\n'))+'</code></pre>');continue;}
  if(/^\s*\|.*\|\s*$/.test(l)&&i+1<lines.length&&/^\s*\|?\s*:?-{2,}/.test(lines[i+1])){flush();var head=cells(l),rows=[];i+=2;while(i<lines.length&&/^\s*\|.*\|\s*$/.test(lines[i])){rows.push(cells(lines[i]));i++;}
   out.push('<div class="v65-table"><table><thead><tr>'+head.map(function(c){return '<th>'+inline(c)+'</th>';}).join('')+'</tr></thead><tbody>'+rows.map(function(r){return '<tr>'+r.map(function(c){return '<td>'+inline(c)+'</td>';}).join('')+'</tr>';}).join('')+'</tbody></table></div>');continue;}
  var h=/^\s*(#{1,4})\s+(.*)$/.exec(l);if(h){flush();out.push('<h'+(h[1].length+2)+'>'+inline(h[2])+'</h'+(h[1].length+2)+'>');i++;continue;}
  if(/^\s*([-*•]|\d+[.)])\s+/.test(l)){flush();var ol=/^\s*\d/.test(l),items=[];while(i<lines.length&&/^\s*([-*•]|\d+[.)])\s+/.test(lines[i])){items.push(lines[i].replace(/^\s*([-*•]|\d+[.)])\s+/,''));i++;}out.push((ol?'<ol>':'<ul>')+items.map(function(x){return '<li>'+inline(x)+'</li>';}).join('')+(ol?'</ol>':'</ul>'));continue;}
  if(/^\s*>\s?/.test(l)){flush();var q=[];while(i<lines.length&&/^\s*>\s?/.test(lines[i])){q.push(lines[i].replace(/^\s*>\s?/,''));i++;}out.push('<blockquote>'+q.map(inline).join('<br>')+'</blockquote>');continue;}
  if(!l.trim()){flush();i++;continue;}
  para.push(l);i++;}
 flush();return out.join('');
}
var reader=null,raw='';
function ensureReader(){
 if(reader)return reader;
 reader=d.createElement('dialog');reader.id='hqChatReader';reader.className='v65-reader';reader.setAttribute('aria-labelledby','hqChatReaderTitle');
 reader.innerHTML='<header class="v65-reader-head"><div><h2 id="hqChatReaderTitle"></h2><p class="v65-reader-meta"></p></div><div class="v65-reader-acts"><button type="button" class="btn btn--sm" data-v65-copy>복사</button><button type="button" class="btn btn--sm v65-x" data-v65-close aria-label="닫기">✕</button></div></header><p class="v65-reader-q"></p><div class="v65-reader-body"></div>';
 reader.addEventListener('click',function(e){
  if(e.target===reader||e.target.closest('[data-v65-close]')){reader.close();return;}
  var cp=e.target.closest('[data-v65-copy]');if(cp)copy(cp);
 });
 d.body.appendChild(reader);return reader;
}
function copy(btn){
 function done(ok){btn.textContent=ok?'복사됨 ✓':'복사 실패';setTimeout(function(){btn.textContent='복사';},1600);}
 if(root.navigator&&navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(raw).then(function(){done(true);},function(){done(fallback());});}else done(fallback());
 function fallback(){try{var t=d.createElement('textarea');t.value=raw;t.style.position='fixed';t.style.opacity='0';reader.appendChild(t);t.select();var ok=d.execCommand('copy');t.remove();return ok;}catch(e){return false;}}
}
function openReader(o){
 var r=ensureReader();raw=String(o.text||'');
 r.querySelector('#hqChatReaderTitle').textContent=o.title||'답변 크게 보기';
 r.querySelector('.v65-reader-meta').textContent=o.meta||'';
 var q=r.querySelector('.v65-reader-q');q.textContent=o.question?'질문 · '+o.question:'';q.hidden=!o.question;
 r.querySelector('.v65-reader-body').innerHTML=md(raw);
 if(!r.open){if(r.showModal)r.showModal();else r.setAttribute('open','');}
 r.querySelector('.v65-reader-body').scrollTop=0;
}
/* Fullscreen toggle for the fixed right-hand chat column (PC only). */
var html=d.documentElement,btn=null,scrim=null;
function isFull(){return html.classList.contains('hq-chat-max');}
/* Keep existing composer nodes and event listeners; relocate only in wide fullscreen. */
var wide=root.matchMedia('(min-width:960px)'),side=null,slots=[],toc=null,tocSig='',tocObserver=null;
function buildThreadIndex(){
 if(!toc)return;var log=d.getElementById('homeChatLog');if(!log)return;
 var rows=Array.from(log.querySelectorAll('.hq-ask-card[data-personal-id]')).map(function(n){var title=n.querySelector('.hq-ask-qtext'),st=n.querySelector('.hq-ask-status');return {id:n.dataset.personalId,title:(title?title.textContent:'질문').trim().replace(/\s+/g,' ').slice(0,100),status:st?st.textContent.trim():n.classList.contains('is-cancelled')?'취소':'상태 미확인'};});
 var sig=JSON.stringify(rows);if(sig===tocSig)return;tocSig=sig;
 var focused=d.activeElement&&toc.contains(d.activeElement)?d.activeElement.dataset.threadId:null,scroll=toc.scrollTop;toc.replaceChildren();
 if(!rows.length){var p=d.createElement('p');p.textContent='표시된 질문이 없습니다.';toc.append(p);}
 rows.slice().reverse().forEach(function(row){var b=d.createElement('button'),label=d.createElement('span'),status=d.createElement('small');b.type='button';b.dataset.threadId=row.id;label.textContent=row.title||'질문';status.textContent=row.status;b.append(label,status);b.addEventListener('click',function(){var target=Array.from(log.querySelectorAll('.hq-ask-card[data-personal-id]')).find(function(n){return n.dataset.personalId===row.id;});if(target){target.scrollIntoView({block:'start',behavior:root.matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth'});}});toc.append(b);});
 toc.scrollTop=scroll;if(focused){var next=Array.from(toc.querySelectorAll('button')).find(function(b){return b.dataset.threadId===focused;});if(next)next.focus({preventScroll:true});}
}
function syncWide(){
 var chat=d.getElementById('homePersonalChat'),log=d.getElementById('homeChatLog');if(!chat||!log)return;
 var on=isFull()&&wide.matches;
 if(on&&!side){
  side=d.createElement('aside');side.className='v620-chat-side';side.setAttribute('aria-label','질문 목차 및 업무 지시');
  var heading=d.createElement('h3');heading.textContent='질문 목차';toc=d.createElement('nav');toc.className='v620-thread-index';toc.setAttribute('aria-label','현재 대화 질문 목록');
  var index=d.createElement('section');index.className='v620-index';index.append(heading,toc);side.append(index);
  var nodes=Array.from(chat.children).filter(function(n){return n.matches('.hq-personal-meta,#homeChatRoom,.hq-chat-options,#homeChatFeedback,#homeWriteHelp,#homeChatForm');});
  nodes.forEach(function(n){var mark=d.createComment('v620 original position');n.before(mark);slots.push([n,mark]);side.append(n);});
  chat.append(side);chat.classList.add('v620-wide');tocSig='';buildThreadIndex();
  tocObserver=new root.MutationObserver(buildThreadIndex);tocObserver.observe(log,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class']});
 }else if(!on&&side){
  if(tocObserver)tocObserver.disconnect();tocObserver=null;slots.forEach(function(pair){pair[1].replaceWith(pair[0]);});slots=[];side.remove();side=null;toc=null;tocSig='';chat.classList.remove('v620-wide');
 }
}
if(wide.addEventListener)wide.addEventListener('change',syncWide);
function setFull(on){
 html.classList.toggle('hq-chat-max',!!on);syncWide();
 if(btn){btn.textContent=on?'✕ 닫기':'⤢ 전체화면';btn.setAttribute('aria-pressed',on?'true':'false');btn.setAttribute('aria-label',on?'전체화면 닫기':'채팅 전체화면으로 보기');}
 var log=d.getElementById('homeChatLog');if(log)log.scrollTop=log.scrollHeight;
}
function mount(){
 var head=d.querySelector('#homePersonalChat .hq-personal-head');if(!head||btn)return;
 btn=d.createElement('button');btn.type='button';btn.className='btn btn--sm v65-max-btn';btn.id='homeChatMax';
 btn.addEventListener('click',function(){setFull(!isFull());});
 head.appendChild(btn);
 scrim=d.createElement('div');scrim.className='v65-scrim';scrim.addEventListener('click',function(){setFull(false);});d.body.appendChild(scrim);
 setFull(false);
 var log=d.getElementById('homeChatLog');
 if(log)log.addEventListener('click',function(e){
  if(e.target.closest('a,button,summary,input,label'))return;
  var body=e.target.closest('.hq-ask-ans .hq-ask-body,.hq-ask-sum .hq-ask-body');if(!body)return;
  var sel=root.getSelection&&root.getSelection();if(sel&&!sel.isCollapsed)return;
  var sec=body.closest('.hq-ask-ans,.hq-ask-sum'),rb=sec&&sec.querySelector('[data-ask-read]');if(rb)rb.click();
 });
}
d.addEventListener('keydown',function(e){if(e.key==='Escape'&&isFull()&&!(reader&&reader.open)){setFull(false);}});
if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',mount);else mount();
root.HQChatV65={openReader:openReader,setFull:setFull,md:md};
})(typeof window!=='undefined'?window:this);
