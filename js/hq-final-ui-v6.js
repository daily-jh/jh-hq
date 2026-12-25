/* V6.22 adapted from Lucian UX/UI Prompt #475, #046, #001 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/ */
(function(root){
'use strict';
var d=root.document;if(!d)return;
function rm(){return root.matchMedia('(prefers-reduced-motion:reduce)').matches;}
function mountPreset(){
 var box=d.querySelector('#hqCommandTools .u475');if(!box||box.dataset.bound)return;
 box.dataset.bound='1';var sh=box.querySelector('.u475-sh'),tg=box.querySelector('.u475-tg'),mn=box.querySelector('.u475-mn'),hl=box.querySelector('.u475-hl'),items=Array.from(mn.querySelectorAll('[data-command-preset]')),open=false;
 function mark(i){mn.classList.toggle('is-hl',i>=0);if(i>=0)hl.style.setProperty('--u475-y',items[i].offsetTop+'px');}
 function enabled(){return items.filter(function(b){return !b.disabled;});}
 function setOpen(on,focus){open=on;box.classList.toggle('is-open',on);sh.classList.toggle('is-open',on);tg.setAttribute('aria-expanded',String(on));mn.inert=!on;mark(-1);if(on&&focus){var b=enabled()[0];if(b)b.focus({preventScroll:true});}}
 tg.addEventListener('click',function(){setOpen(!open);});
 tg.addEventListener('keydown',function(e){if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setOpen(true,true);}else if(e.key==='Escape'&&open){e.preventDefault();e.stopPropagation();setOpen(false);}});
 items.forEach(function(b,i){b.addEventListener('pointerenter',function(){if(!b.disabled)mark(i);});b.addEventListener('focus',function(){mark(i);});b.addEventListener('click',function(){if(!b.disabled)setOpen(false);});});
 mn.addEventListener('pointerleave',function(){if(!mn.contains(d.activeElement))mark(-1);});
 mn.addEventListener('keydown',function(e){var a=enabled(),i=a.indexOf(d.activeElement),next=-1;if(e.key==='ArrowDown')next=(i+1)%a.length;else if(e.key==='ArrowUp')next=(i-1+a.length)%a.length;else if(e.key==='Home')next=0;else if(e.key==='End')next=a.length-1;else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setOpen(false);tg.focus();return;}else if(e.key==='Tab'){setOpen(false);return;}if(next>=0&&a[next]){e.preventDefault();a[next].focus();}});
 d.addEventListener('pointerdown',function(e){if(open&&!box.contains(e.target))setOpen(false);},true);
}
function mountGlass(){var b=d.getElementById('homeChatSend');if(!b||b.dataset.glassBound)return;b.dataset.glassBound='1';b.addEventListener('pointermove',function(e){if(rm()||e.pointerType!=='mouse')return;var r=b.getBoundingClientRect();if(r.width&&r.height){b.style.setProperty('--mx',((e.clientX-r.left)/r.width*100).toFixed(1)+'%');b.style.setProperty('--my',((e.clientY-r.top)/r.height*100).toFixed(1)+'%');}});b.addEventListener('pointerleave',function(){b.style.removeProperty('--mx');b.style.removeProperty('--my');});}
function mountPalette(tools,head,input,filter){
 if(!tools||!head||!input||!input.isConnected)return false;
 var rows=Array.from(tools.querySelectorAll('button.hq-tool[data-tool],a.hq-tool[href]')).map(function(tile){return {tile:tile,label:tile.querySelector('b').textContent,sub:tile.querySelector('small').textContent,group:tile.closest('.hq-tools-group').querySelector('h3').textContent};});
 if(!rows.length)return false;
 var box=d.createElement('div');box.className='ux u046 is-closed';box.innerHTML='<div class="u046-pal"><label class="u046-field"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg><kbd class="u046-kbd u046-key">Ctrl K</kbd></label><div class="u046-body"><span class="u046-hl" aria-hidden="true"></span><ul class="u046-list" id="hqFinalCommandList" role="listbox" aria-label="비서실 명령"></ul></div><div class="u046-foot" aria-hidden="true"><span>↑↓ 이동</span><span>↵ 열기</span><span>Esc 닫기</span></div></div>';
 var field=box.querySelector('.u046-field'),key=box.querySelector('.u046-key'),body=box.querySelector('.u046-body'),list=box.querySelector('.u046-list'),hl=box.querySelector('.u046-hl'),foot=box.querySelector('.u046-foot'),opts=[],act=0,closed=true;
 input.before(box);field.insertBefore(input,key);input.className='u046-in';input.type='text';input.setAttribute('role','combobox');input.setAttribute('aria-controls',list.id);input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-expanded','false');input.placeholder='메뉴·업무 명령 검색';input.autocomplete='off';input.spellcheck=false;
 var mac=/Mac|iPhone|iPad/.test(root.navigator.platform||'');key.textContent=mac?'⌘K':'Ctrl K';
 function mark(i,instant){if(!opts.length){input.removeAttribute('aria-activedescendant');hl.style.opacity='0';return;}act=(i+opts.length)%opts.length;opts.forEach(function(o,j){o.node.setAttribute('aria-selected',String(j===act));});var o=opts[act].node;input.setAttribute('aria-activedescendant',o.id);if(instant)hl.style.transition='none';hl.style.opacity='1';hl.style.height=o.offsetHeight+'px';hl.style.setProperty('--y',(o.offsetTop+6)+'px');if(instant){void hl.offsetWidth;hl.style.transition='';}if(!closed){var top=o.offsetTop+6;if(top+o.offsetHeight>body.scrollTop+body.clientHeight)body.scrollTo({top:top+o.offsetHeight-body.clientHeight+6,behavior:instant||rm()?'auto':'smooth'});else if(top<body.scrollTop)body.scrollTo({top:top,behavior:instant||rm()?'auto':'smooth'});}}
 function labelText(node,text,q){var i=text.toLowerCase().indexOf(q);if(!q||i<0){node.textContent=text;return;}node.append(d.createTextNode(text.slice(0,i)));var m=d.createElement('mark');m.textContent=text.slice(i,i+q.length);node.append(m,d.createTextNode(text.slice(i+q.length)));}
 function render(){var q=input.value.trim().toLowerCase(),words=q.split(/\s+/).filter(Boolean),found=rows.filter(function(r){return words.every(function(w){return (r.label+' '+r.sub+' '+r.group).toLowerCase().includes(w);});});list.replaceChildren();opts=[];var group='';found.forEach(function(r,i){if(r.group!==group){group=r.group;var g=d.createElement('li');g.className='u046-g';g.setAttribute('role','presentation');g.textContent=group;list.append(g);}var li=d.createElement('li'),ic=d.createElement('span'),tx=d.createElement('span');li.className='u046-op';li.id='hqFinalCommand-'+i;li.setAttribute('role','option');li.setAttribute('aria-selected','false');li.style.setProperty('--i',i);ic.className='u046-ic plain';ic.setAttribute('aria-hidden','true');ic.textContent=r.tile.tagName==='A'?'↗':'→';labelText(tx,r.label,q);li.append(ic,tx);list.append(li);opts.push({node:li,row:r});li.addEventListener('pointermove',function(){if(!closed&&act!==i)mark(i);});li.addEventListener('click',function(){if(!closed){mark(i);run();}});});if(!opts.length){var n=d.createElement('li');n.className='u046-empty';n.setAttribute('role','presentation');n.textContent='일치하는 명령이 없습니다.';list.append(n);}mark(0,true);}
 function setClosed(v){closed=v;box.classList.toggle('is-closed',v);input.setAttribute('aria-expanded',String(!v));body.inert=v;foot.inert=v;key.textContent=v?(mac?'⌘K':'Ctrl K'):'Esc';if(v){input.value='';filter();input.removeAttribute('aria-activedescendant');}else{render();}}
 function run(){if(!opts[act])return;var tile=opts[act].row.tile;if(!tile.isConnected||tile.disabled)return;setClosed(true);tile.click();}
 input.addEventListener('focus',function(){if(closed)setClosed(false);});
 input.addEventListener('input',function(){if(closed)setClosed(false);else render();});
 input.addEventListener('keydown',function(e){if(e.isComposing||e.keyCode===229)return;if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(closed)setClosed(false);else mark(act+(e.key==='ArrowDown'?1:-1));}else if(e.key==='Enter'){e.preventDefault();if(closed)setClosed(false);else run();}else if(e.key==='Escape'&&!closed){e.preventDefault();e.stopPropagation();setClosed(true);input.blur();}});
 field.addEventListener('pointerdown',function(){if(closed)setClosed(false);});
 box.addEventListener('focusout',function(e){if(!box.contains(e.relatedTarget)&&!e.relatedTarget&&!closed)return;
  /* 찾은 타일을 누르는 중이면 그대로 둔다. 지금 비우면 타일이 밀려나 눌리지 않는다. */
  if(e.relatedTarget&&e.relatedTarget.closest&&e.relatedTarget.closest('.hq-tool'))return;if(!box.contains(e.relatedTarget)&&!closed)setClosed(true);});
 body.inert=true;foot.inert=true;return true;
}
function shortcut(e){if(!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey||e.key.toLowerCase()!=='k'||e.defaultPrevented)return;var tools=d.getElementById('hqShellTools');if(!tools||tools.hidden)return;var input=tools.querySelector('.u046-in');if(!input||!input.getClientRects().length)return;var a=d.activeElement;if(a&&a!==input&&a.matches('textarea,input,[contenteditable=true]'))return;e.preventDefault();input.focus();input.select();}
root.HQFinalUI=Object.freeze({mountPalette:mountPalette});
d.addEventListener('keydown',shortcut);
if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',function(){mountPreset();mountGlass();});else{mountPreset();mountGlass();}
})(window);
