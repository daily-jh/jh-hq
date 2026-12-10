/* Reel downloads are local to the originating page; never poll shared chat for jobs. */
(function (global) {
  'use strict';
  var token = null, consent = false, started = new Set();
  var pattern = /https?:\/\/(?:www\.)?instagram\.com\/(?:reel|p)\/[A-Za-z0-9_-]{1,100}(?=[/?#\s<>"'.,!)]|$)/i;
  function panel() {
    var host = document.getElementById('hq-reel-downloads');
    if (!host) {
      host = document.createElement('section');
      host.id = 'hq-reel-downloads';
      host.setAttribute('aria-label', '기기 다운로드');
      host.style.cssText = 'position:fixed;bottom:16px;left:12px;max-width:min(360px,calc(100vw - 24px));z-index:10000;display:grid;gap:8px';
      document.body.appendChild(host);
    }
    var card = document.createElement('div');
    card.style.cssText = 'background:#fff;color:#15253a;border:1px solid #b5c0ce;border-radius:12px;padding:12px;box-shadow:0 4px 16px #0002;font:14px/1.45 system-ui';
    var msg = document.createElement('div');
    msg.setAttribute('role', 'status');
    var close = document.createElement('button');
    close.type = 'button'; close.textContent = '닫기';
    close.style.marginTop = '8px';
    close.onclick = function () { card.remove(); };
    card.append(msg, close); host.appendChild(card);
    return {card:card, msg:msg, close:close};
  }
  function delay(ms) { return new Promise(function(resolve){ setTimeout(resolve, ms); }); }
  async function start(adapter, text, id, current) {
    if (!pattern.test(text) || id == null || !current() ||
        !adapter._identity || adapter._identity.role !== 'owner' ||
        adapter._identity.actor !== 'jihun' || started.has(String(id))) return;
    started.add(String(id));
    if (!consent) {
      consent = global.confirm('본인 콘텐츠 또는 저장 권한이 있는 인스타그램 영상만 다운로드합니다. 이 탭에서 자동 다운로드를 활성화하시겠습니까?');
      if (!consent) return;
    }
    if (!token) token = Array.from(crypto.getRandomValues(new Uint8Array(32)), function(x){return x.toString(16).padStart(2,'0');}).join('');
    var ui = panel(), objectUrl;
    ui.msg.textContent = '인스타그램 영상 추출 요청 중…';
    async function request(path, body, file) {
      if (!current()) throw new Error('비서실 연결이 변경되었습니다.');
      var headers = adapter._headers(!!body);
      headers['x-reel-token'] = token;
      var ctrl = new AbortController();
      var timeout = setTimeout(function(){ctrl.abort();}, file ? 90000 : 15000);
      try {
        var r = await fetch(adapter.base + path, {method: body ? 'POST' : 'GET', headers:headers,
          body:body ? JSON.stringify(body):undefined, credentials:'omit', redirect:'error', cache:'no-store', signal:ctrl.signal});
        if (!r.ok) throw new Error(r.status === 503 || r.status === 404 ? '서버 추출 기능이 아직 준비되지 않았거나 작업이 만료되었습니다.' :
          r.status === 429 ? '다운로드 대기열이 가득 찼습니다.' : '요청 실패 (HTTP ' + r.status + ')');
        return await (file ? r.blob() : r.json());
      } finally {clearTimeout(timeout);}
    }
    try {
      var job = await request('/api/reels/jobs', {message_id:String(id),text:text,token:token,authorized:true});
      if (!/^[a-f0-9]{32}$/.test(job.id)) throw new Error('작업 ID 오류');
      var path = '/api/reels/jobs/' + job.id, deadline = Date.now()+12*60*1000;
      for (;;) {
        if (Date.now() > deadline) throw new Error('추출 대기 시간이 초과되었습니다.');
        while (document.hidden && Date.now() < deadline && current()) await delay(1000);
        if (!current()) throw new Error('비서실 연결이 변경되었습니다.');
        if (Date.now() > deadline) throw new Error('추출 대기 시간이 초과되었습니다.');
        var state = await request(path);
        if (state.state === 'failed') throw new Error('영상 추출 실패: 접근 권한, 쿠키 만료 또는 영상 제한을 확인하세요.');
        if (state.state === 'ready') {
          if (!/^reel_[A-Za-z0-9_.-]+\.mp4$/.test(state.name)) throw new Error('파일명 오류');
          ui.msg.textContent = '영상 준비 완료 · 기기로 가져오는 중…';
          var blob = await request(path+'/download', null, true);
          if (!current() || !blob.size || blob.size > 50*1024*1024 || blob.type !== 'video/mp4') throw new Error('파일 검증 실패 또는 연결 변경');
          objectUrl = URL.createObjectURL(blob);
          var link = document.createElement('a');
          link.href = objectUrl; link.download = state.name; link.textContent = '영상 저장 / 다시 다운로드';
          link.style.cssText = 'display:block;margin-top:8px;color:#145eb8;text-decoration:underline';
          ui.card.insertBefore(link,ui.close);
          ui.msg.textContent = '자동 다운로드 요청 완료. 저장되지 않았다면 아래 링크를 누르세요. iPhone은 파일 앱에서 사진 앱으로 저장할 수 있습니다.';
          while (document.hidden && current() && Date.now()<deadline) await delay(1000);
          if (current() && !document.hidden && ui.card.isConnected) link.click();
          setTimeout(function(){ URL.revokeObjectURL(objectUrl); link.remove(); ui.msg.textContent='다운로드 링크 만료 · 필요하면 새로 요청하세요.'; }, 5*60*1000);
          return;
        }
        ui.msg.textContent = state.state === 'running' ? '영상 추출 중…' : '영상 추출 대기 중…';
        await delay(2000);
      }
    } catch(e) {
      ui.msg.textContent = '영상 다운로드: ' + String(e.message || '연결 오류') + ' (채팅 전송은 정상 처리되었습니다.)';
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  }
  global.HQReelDownload = {start:start};
})(window);
