/* V6.6 workspace quick search: navigation only; no write/API permissions. */
(function () {
  'use strict';
  var dialog = document.getElementById('hqWorkspaceDialog');
  var menu = document.getElementById('hqWorkspaceMenu');
  var input = document.getElementById('hqWorkspaceSearch');
  var status = document.getElementById('hqWorkspaceSearchStatus');
  if (!dialog || !menu || !input || !status) return;
  var aliases = {personalChat:'업무지시 담당자 명령 개인 비서 GPT',chat:'협업 대화 메시지 AI',work:'칸반 할일 진행 업무 작업',reports:'자료실 결과물 파일 보고 성과',approval:'승인 결재 검토',daily:'일상 일정 오늘',memo:'기록 메모',meeting:'회의 소집',org:'조직 역할 담당자',crew:'AI 상태 비서 현황',quota:'토큰 사용량 한도'};
  function norm(s) { return String(s || '').toLowerCase().replace(/\s+/g, ''); }
  function filter() {
    var q = norm(input.value), matches = [];
    menu.querySelectorAll('button').forEach(function (b) {
      b.removeAttribute('data-quick-hidden');
      var txt = norm(b.textContent + ' ' + (aliases[b.dataset.wsOpen] || ''));
      if (q && !txt.includes(q)) b.setAttribute('data-quick-hidden', 'true');
      else if (!b.disabled && b.getClientRects().length) matches.push(b);
    });
    status.textContent = q ? (matches.length ? matches.length + '개 메뉴' : '일치하는 메뉴 없음') : '';
    return matches;
  }
  input.addEventListener('input', filter);
  input.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== 'ArrowDown') return;
    var matches = filter();
    if (!matches.length) return;
    e.preventDefault();
    if (e.key === 'Enter' && matches.length === 1) matches[0].click();
    else matches[0].focus();
  });
  menu.addEventListener('click', function (e) {
    if (e.target.closest('button')) { input.value = ''; filter(); }
  });
  dialog.addEventListener('close', function () { input.value = ''; filter(); });
  document.addEventListener('keydown', function (e) {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== 'k') return;
    if (!dialog.open) return;
    var open = Array.from(document.querySelectorAll('dialog[open]'));
    if (open.length !== 1 || input.getClientRects().length === 0) return;
    e.preventDefault(); input.focus(); input.select();
  });
})();
