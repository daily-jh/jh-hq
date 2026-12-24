/* 자료실: '내 자료'(보고함)를 세 칸으로 나눈다.
   - 출력물: AI에게 요청한 결과물(보고서·md·이미지). 기존 보고 목록을 그대로 쓴다(서버 키로 보호된 데이터).
   - 노션: 개인 노션 바로가기 + 상황판.
   - 시스템 파일: 이 저장소 docs/ 의 개발 문서(공개 저장소라 GitHub 트리 API 로 목록만 읽는다). */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQLibrary=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var REPO='daily-jh/jh-hq',TREE='https://api.github.com/repos/'+REPO+'/git/trees/main?recursive=1';
var FOLDER={'docs/v6':'V6 운영·개발','docs/p7':'P7 개발 기록','docs/p5-p6':'P5·P6 개발 기록','docs/p3-p4':'P3·P4 개발 기록','docs/v3-plush-preview':'캐릭터 아트 미리보기','docs':'공통 문서'};
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
/* 트리 응답 → 폴더별 md·이미지 목록 (최신 폴더 먼저) */
function groupDocs(tree){
 var g={};(tree||[]).forEach(function(n){if(n.type!=='blob'||!/^docs\//.test(n.path)||!/\.(md|png|jpe?g|webp|svg)$/i.test(n.path))return;var dir=n.path.replace(/\/[^/]+$/,'');(g[dir]||(g[dir]=[])).push(n.path);});
 var order=Object.keys(FOLDER);
 return Object.keys(g).sort(function(a,b){var ia=order.indexOf(a),ib=order.indexOf(b);ia=ia<0?99:ia;ib=ib<0?99:ib;return ia-ib||a.localeCompare(b);}).map(function(dir){return {dir:dir,label:FOLDER[dir]||dir.replace(/^docs\//,''),files:g[dir].sort()};});
}
function docsHTML(groups){
 if(!groups.length)return '<p class="lib-empty">문서가 없어요.</p>';
 return groups.map(function(g,i){return '<details class="lib-group"'+(i<2?' open':'')+'><summary><b>'+esc(g.label)+'</b><small>'+g.files.length+'개</small></summary><ul>'+g.files.map(function(p){var name=p.split('/').pop(),img=/\.(png|jpe?g|webp|svg)$/i.test(p);
  return '<li><a href="https://github.com/'+REPO+'/blob/main/'+p.split('/').map(encodeURIComponent).join('/')+'" target="_blank" rel="noopener noreferrer"><span class="lib-kind">'+(img?'이미지':'MD')+'</span>'+esc(name)+'</a></li>';}).join('')+'</ul></details>';}).join('');
}
function notionHTML(links){
 var items=links.map(function(l){return '<a class="lib-card" href="'+esc(l.href)+'" target="_blank" rel="noopener noreferrer"><b>'+esc(l.label)+'</b><small>노션에서 열기 ↗</small></a>';});
 items.push('<a class="lib-card" href="board.html"><b>상황판</b><small>노션 TASK 진행 현황</small></a>');
 return '<div class="lib-cards">'+items.join('')+'</div><p class="lib-hint">노션 작업실 주소는 화면 위 \'주소 설정\'에서 바꿀 수 있어요.</p>';
}
var TABS=[['answers','받은 답','AI가 비서실에 남긴 답과 브리핑을 다시 찾아요.'],['out','보고서','AI가 서버에 등록한 보고서·md·이미지가 모여요.'],['notion','노션','개인 노션 페이지와 상황판으로 바로 가요.'],['system','시스템 파일','사무실 시스템의 설계·개발 문서예요.']];
function start(){
 var d=root.document,view=d&&d.getElementById('viewReports');if(!view||view.dataset.lib)return;view.dataset.lib='1';
 var head=view.querySelector('.stage__head'),cols=view.querySelector('.ldg-cols');if(!head||!cols)return;
 var h1=head.querySelector('h1'),sub=head.querySelector('.stage__title p');if(h1)h1.textContent='결과함';
 var bar=d.createElement('div');bar.className='lib-tabs';bar.setAttribute('role','tablist');bar.setAttribute('aria-label','결과함 분류');
 var note=d.createElement('p');note.className='lib-note';
 var notion=d.createElement('div');notion.className='lib-panel';notion.hidden=true;
 var sys=d.createElement('div');sys.className='lib-panel';sys.hidden=true;
 TABS.forEach(function(t){var b=d.createElement('button');b.type='button';b.setAttribute('role','tab');b.dataset.lib=t[0];b.textContent=t[1];bar.append(b);});
 head.after(bar);bar.after(note);cols.after(notion,sys);
 var answers=d.createElement('div');answers.className='lib-panel own-page';answers.hidden=true;answers.innerHTML='<label class="own-find"><span class="sr-only">받은 답 찾기</span><input type="search" id="ownFind" placeholder="답 찾기 (예: 렌터카, 예약)" autocomplete="off"></label><div id="ownResults"></div>';cols.before(answers);
 var stats=head.querySelector('.stats');
 function moveIndicator(){var b=bar.querySelector('[aria-selected="true"]');if(!b||!bar.getClientRects().length)return;var r=b.getBoundingClientRect(),p=bar.getBoundingClientRect();bar.style.setProperty('--v618-tab-x',(r.left-p.left-bar.clientLeft+bar.scrollLeft)+'px');bar.style.setProperty('--v618-tab-y',(r.top-p.top-bar.clientTop+bar.scrollTop)+'px');bar.style.setProperty('--v618-tab-w',r.width+'px');bar.style.setProperty('--v618-tab-h',r.height+'px');bar.classList.add('v618-indicator-ready');}
 if(root.ResizeObserver)new root.ResizeObserver(moveIndicator).observe(bar);
 root.addEventListener('resize',moveIndicator);
 var loaded=false,cur='out',groups=[],previewRequest=0,controller=null;
 function stopPreview(){previewRequest++;if(controller)controller.abort();controller=null;}
 function setupFiles(){
  sys.innerHTML='<div class="lib-file-tools"><label>파일 검색 <input type="search" class="lib-file-search" placeholder="폴더·파일명" autocomplete="off"></label><button type="button" class="lib-focus" aria-pressed="false">문서 집중 보기</button></div><div class="lib-split"><div class="lib-tree" aria-label="파일 목록"></div><section class="lib-preview" aria-label="문서 미리보기"><p class="lib-empty">왼쪽에서 파일을 선택하세요.</p></section></div>';
  var tree=sys.querySelector('.lib-tree'),preview=sys.querySelector('.lib-preview'),search=sys.querySelector('input'),focus=sys.querySelector('.lib-focus');
  var selectedPath='',allowed=new Set(groups.reduce(function(a,g){return a.concat(g.files);},[]));
  focus.disabled=true;
  function setFocus(on){if(on&&!selectedPath)return;sys.classList.toggle('lib-focus-on',on);focus.setAttribute('aria-pressed',String(on));focus.textContent=on?'파일 목록 보기':'문서 집중 보기';}
  focus.addEventListener('click',function(){setFocus(!sys.classList.contains('lib-focus-on'));});
  sys.addEventListener('keydown',function(e){if(e.key==='Escape'&&sys.classList.contains('lib-focus-on')){e.stopPropagation();setFocus(false);focus.focus();}});
  function filter(){var q=search.value.trim().toLowerCase();var matched=groups.map(function(g){return {label:g.label,files:g.files.filter(function(p){return !q||(g.label+' '+p).toLowerCase().includes(q);})};}).filter(function(g){return g.files.length;});
   tree.innerHTML=docsHTML(matched);if(q)tree.querySelectorAll('details').forEach(function(n){n.open=true;});if(!matched.length)tree.innerHTML='<div class="lib-empty-state"><b>검색 결과 없음</b><p>다른 파일명으로 검색하세요.</p></div>';
   tree.querySelectorAll('a').forEach(function(a){var prefix='https://github.com/'+REPO+'/blob/main/';var raw=a.getAttribute('href');if(!raw||!raw.startsWith(prefix))return;var p;try{p=decodeURIComponent(raw.slice(prefix.length));}catch(e){return;}if(!allowed.has(p))return;var b=d.createElement('button');b.type='button';b.className='lib-file';b.dataset.path=p;b.textContent=a.textContent;b.title=p;if(p===selectedPath)b.setAttribute('aria-current','true');a.replaceWith(b);});
  }
  search.addEventListener('input',filter);filter();
  function openFile(p,b){if(!allowed.has(p))return;stopPreview();var token=previewRequest;var rel=p.split('/').map(encodeURIComponent).join('/');var url=new URL(rel,root.location.href);if(url.origin!==root.location.origin)return;selectedPath=p;focus.disabled=false;
   tree.querySelectorAll('[aria-current]').forEach(function(n){n.removeAttribute('aria-current');});b.setAttribute('aria-current','true');
   preview.scrollTop=0;preview.replaceChildren();var header=d.createElement('header'),title=d.createElement('h3'),link=d.createElement('a'),body=d.createElement('div');title.textContent=p.split('/').pop();link.href='https://github.com/'+REPO+'/blob/main/'+rel;link.target='_blank';link.rel='noopener noreferrer';link.textContent='원본 열기 ↗';header.append(title,link);body.className='lib-preview-body';preview.append(header,body);
   if(/\.(png|jpe?g|webp|svg)$/i.test(p)){var img=d.createElement('img');img.alt=title.textContent;img.src=url.href;img.addEventListener('error',function(){if(token===previewRequest)body.textContent='이미지를 읽지 못했습니다. 원본을 확인하세요.';});body.append(img);if(root.matchMedia('(max-width:760px)').matches)preview.scrollIntoView({block:'nearest'});return;}
   body.innerHTML='<div class="lib-skeleton" role="status" aria-label="문서 불러오는 중"><i></i><i></i><i></i></div>';controller=new AbortController();if(root.matchMedia('(max-width:760px)').matches)preview.scrollIntoView({block:'nearest'});
   root.fetch(url.href,{signal:controller.signal,credentials:'same-origin'}).then(function(r){if(!r.ok)throw Error('HTTP '+r.status);if(Number(r.headers.get('content-length'))>524288)throw Error('파일 크기 제한');return r.text();}).then(function(t){if(token!==previewRequest)return;body.replaceChildren();var pre=d.createElement('pre');pre.textContent=t.slice(0,524288);body.append(pre);if(t.length>524288){var note=d.createElement('p');note.textContent='미리보기 일부만 표시합니다.';body.append(note);}}).catch(function(e){if(token!==previewRequest||e.name==='AbortError')return;body.textContent='문서를 읽지 못했습니다. 원본 링크를 이용하세요.';});
  }
  tree.addEventListener('click',function(e){var b=e.target.closest('button[data-path]');if(b)openFile(b.dataset.path,b);});
 }

 function show(k){cur=k;view.dataset.libTab=k;var t=TABS.filter(function(x){return x[0]===k;})[0];note.textContent=t[2];if(sub)sub.textContent=t[2];
  Array.prototype.forEach.call(bar.children,function(b){b.setAttribute('aria-selected',String(b.dataset.lib===k));b.tabIndex=b.dataset.lib===k?0:-1;});
  root.requestAnimationFrame(moveIndicator);
  cols.hidden=k!=='out';var fr=view.querySelector('.hq-fresh');if(fr)fr.hidden=k!=='out';answers.hidden=k!=='answers';if(stats)stats.hidden=k!=='out';notion.hidden=k!=='notion';sys.hidden=k!=='system';
  if(k==='notion'){var links=Array.prototype.map.call(d.querySelectorAll('.hq-notion-links a[href^="https://"]'),function(a){return {href:a.href,label:a.textContent.replace(/[↗\s]+$/,'').trim()};});notion.innerHTML=notionHTML(links);}
  if(k==='system'&&!loaded){loaded=true;sys.innerHTML='<div class="lib-skeleton" role="status" aria-label="파일 목록 불러오는 중"><i></i><i></i><i></i></div>';
   root.fetch(TREE).then(function(r){if(!r.ok)throw new Error(r.status);return r.json();}).then(function(j){if(!j||!Array.isArray(j.tree))throw Error('문서 목록 형식 미확인');groups=groupDocs(j.tree);setupFiles();if(j.truncated){var warn=d.createElement('p');warn.className='lib-hint';warn.textContent='저장소 목록이 일부만 반환되었습니다.';sys.prepend(warn);}})
    .catch(function(){loaded=false;sys.innerHTML='<p class="lib-empty">문서 목록을 불러오지 못했어요. <button type="button" class="lib-retry">다시 시도</button> <a href="https://github.com/'+REPO+'/tree/main/docs" target="_blank" rel="noopener noreferrer">GitHub에서 보기 ↗</a></p>';sys.querySelector('.lib-retry').addEventListener('click',function(){show('system');});});}
 }
 bar.addEventListener('click',function(e){var b=e.target.closest('[data-lib]');if(b)show(b.dataset.lib);});
 bar.addEventListener('keydown',function(e){if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;var i=TABS.findIndex(function(t){return t[0]===cur;});i=e.key==='Home'?0:e.key==='End'?TABS.length-1:(i+(e.key==='ArrowRight'?1:-1)+TABS.length)%TABS.length;e.preventDefault();show(TABS[i][0]);bar.children[i].focus();});
 api.show=show;show('answers');
}
var api={groupDocs:groupDocs,docsHTML:docsHTML,notionHTML:notionHTML,show:function(){}};
if(root.document){if(root.document.readyState==='loading')root.document.addEventListener('DOMContentLoaded',start);else start();}
return api;
});
