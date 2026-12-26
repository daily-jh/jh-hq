/* 서버에 연결되지 않은 기기에서 쓰는 연결 칸.
   - 질문창에는 키 한 칸짜리 연결 폼, 다른 화면에는 연결 단추가 있는 안내 한 줄을 보여 준다.
   - 서버 주소는 정해져 있어 묻지 않는다. 다른 저장소나 주소는 기존 설정창에서 고른다.
   - 키는 저장소에 두지 않는다. 입력한 키는 이 기기에만 남고, 폼이라서 휴대폰 암호 관리에 저장할 수 있다. */
(function(root,factory){var api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.HQConnectCard=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
var SERVER='https://15-165-23-228.sslip.io';
function noteHTML(){return '<p class="own-note is-old conn-note" role="status"><span>이 기기는 아직 비서실 서버에 연결되지 않았어요.</span><button type="button" data-conn-open>연결하기</button></p>';}
function chatHTML(){
 return '<form class="conn-card" data-conn-form><h3>비서실 서버에 연결하기</h3><p>연결하기 전에 쓴 글은 AI에게 가지 않아요. 다른 기기에서 쓰던 키를 한 번만 넣으면 돼요.</p>'+
 '<input class="conn-user" type="text" name="username" value="jh-hq" autocomplete="username" tabindex="-1" aria-hidden="true" readonly>'+
 '<label><span>연결 키</span><input type="password" name="password" data-conn-key autocomplete="current-password" autocapitalize="off" spellcheck="false" required></label>'+
 '<button type="submit">연결하기</button><p class="conn-say" data-conn-say role="status"></p>'+
 '<details><summary>키를 어디서 찾나요?</summary><p>이미 연결된 기기에서 전체 메뉴에서 연결 설정을 열고 키 복사를 누르세요. 홈 화면에 추가한 앱과 브라우저는 따로 저장하므로 각각 한 번씩 연결해야 해요.</p></details>'+
 '<button type="button" class="conn-more" data-conn-settings>다른 방법으로 연결</button></form>';
}
/* 설정창의 긴 설명 대신, 다음에 할 일만 말한다. */
function plain(kind,text){
 if(kind==='wait')return '연결하는 중이에요.';
 if(/401|맞지 않/.test(text))return '키가 맞지 않아요. 앞뒤에 빈칸이 없는지 보고 다시 넣어 주세요.';
 if(/403/.test(text))return '이 키로는 비서실을 볼 수 없어요. 다른 키를 넣어 주세요.';
 if(/연결할 수 없|Failed to fetch|Load failed|NetworkError|HTTP 5|\(5\d\d\)/.test(text))return '서버가 답하지 않아요. 인터넷 연결을 확인하고 잠시 뒤 다시 눌러 주세요.';
 return text;
}
var d=root.document,busy=false;
function key(){return d&&d.querySelector('[data-conn-key]');}
function focus(){var n=key();if(n){n.scrollIntoView({block:'nearest'});n.focus({preventScroll:true});}}
function open(){root.HQWorkspace.open('personalChat','personal');root.setTimeout(focus,80);}
function submit(form){
 var input=form.querySelector('[data-conn-key]'),go=form.querySelector('[type=submit]'),say=form.querySelector('[data-conn-say]'),value=input.value.trim();if(busy)return;
 if(!value){say.textContent='연결 키를 넣어 주세요.';input.focus();return;}
 busy=true;go.disabled=true;
 root.HQConnect.connectWithKey(value,function(kind,text){say.textContent=plain(kind,String(text||''));}).then(function(ok){
  if(ok&&root.navigator.storage&&root.navigator.storage.persist)root.navigator.storage.persist().catch(function(){});
  if(ok){var f=d.getElementById('homeChatFeedback'),box=d.getElementById('homeChatInput');if(f)f.textContent=box&&box.value.trim()?'연결됐어요. 쓰던 글이 남아 있으니 확인하고 보내기를 눌러 주세요.':'연결됐어요.';}
 }).catch(function(){say.textContent='연결하지 못했어요. 잠시 뒤 다시 눌러 주세요.';}).then(function(){busy=false;go.disabled=false;});
}
function copyKey(b){
 var n=d.getElementById('officeKey'),v=n&&n.value.trim(),tell=function(t){b.textContent=t;root.setTimeout(function(){b.textContent='키 복사';},2500);};
 if(!v){tell('저장된 키가 없어요');return;}
 if(!root.navigator.clipboard){tell('복사하지 못했어요');return;}
 root.navigator.clipboard.writeText(v).then(function(){tell('복사했어요');},function(){tell('복사하지 못했어요');});
}
if(d){
 d.addEventListener('submit',function(e){if(e.target.matches&&e.target.matches('[data-conn-form]')){e.preventDefault();submit(e.target);}});
 d.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('[data-conn-open],[data-conn-settings],[data-conn-copy]');if(!b)return;if(b.hasAttribute('data-conn-open'))open();else if(b.hasAttribute('data-conn-copy'))copyKey(b);else root.HQConnect.openSettings();});
}
return Object.freeze({SERVER:SERVER,noteHTML:noteHTML,chatHTML:chatHTML,plain:plain,focus:focus,open:open});
});
