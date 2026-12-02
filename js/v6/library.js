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
var TABS=[['out','출력물','AI에게 요청한 결과물(보고서·md·이미지)이 모여요.'],['notion','노션','개인 노션 페이지와 상황판으로 바로 가요.'],['system','시스템 파일','사무실 시스템의 설계·개발 문서예요.']];
function start(){
 var d=root.document,view=d&&d.getElementById('viewReports');if(!view||view.dataset.lib)return;view.dataset.lib='1';
 var head=view.querySelector('.stage__head'),cols=view.querySelector('.ldg-cols');if(!head||!cols)return;
 var h1=head.querySelector('h1'),sub=head.querySelector('.stage__title p');if(h1)h1.textContent='자료실';
 var bar=d.createElement('div');bar.className='lib-tabs';bar.setAttribute('role','tablist');bar.setAttribute('aria-label','자료실 분류');
 var note=d.createElement('p');note.className='lib-note';
 var notion=d.createElement('div');notion.className='lib-panel';notion.hidden=true;
 var sys=d.createElement('div');sys.className='lib-panel';sys.hidden=true;
 TABS.forEach(function(t){var b=d.createElement('button');b.type='button';b.setAttribute('role','tab');b.dataset.lib=t[0];b.textContent=t[1];bar.append(b);});
 head.after(bar);bar.after(note);cols.after(notion,sys);
 var loaded=false,cur='out';
 function show(k){cur=k;var t=TABS.filter(function(x){return x[0]===k;})[0];note.textContent=t[2];if(sub)sub.textContent=t[2];
  Array.prototype.forEach.call(bar.children,function(b){b.setAttribute('aria-selected',String(b.dataset.lib===k));});
  cols.hidden=k!=='out';var fr=view.querySelector('.hq-fresh');if(fr)fr.hidden=k!=='out';notion.hidden=k!=='notion';sys.hidden=k!=='system';
  if(k==='notion'){var links=Array.prototype.map.call(d.querySelectorAll('.hq-notion-links a[href^="https://"]'),function(a){return {href:a.href,label:a.textContent.replace(/[↗\s]+$/,'').trim()};});notion.innerHTML=notionHTML(links);}
  if(k==='system'&&!loaded){loaded=true;sys.innerHTML='<p class="lib-empty">문서 목록을 불러오는 중…</p>';
   root.fetch(TREE).then(function(r){if(!r.ok)throw new Error(r.status);return r.json();}).then(function(j){sys.innerHTML='<p class="lib-hint">GitHub 저장소 docs 폴더 기준이에요. 누르면 새 창에서 읽기 좋게 열려요.</p>'+docsHTML(groupDocs(j.tree));})
    .catch(function(){loaded=false;sys.innerHTML='<p class="lib-empty">문서 목록을 불러오지 못했어요. <a href="https://github.com/'+REPO+'/tree/main/docs" target="_blank" rel="noopener noreferrer">GitHub에서 보기 ↗</a></p>';});}
 }
 bar.addEventListener('click',function(e){var b=e.target.closest('[data-lib]');if(b)show(b.dataset.lib);});
 show('out');
}
if(root.document){if(root.document.readyState==='loading')root.document.addEventListener('DOMContentLoaded',start);else start();}
return Object.freeze({groupDocs:groupDocs,docsHTML:docsHTML,notionHTML:notionHTML});
});
