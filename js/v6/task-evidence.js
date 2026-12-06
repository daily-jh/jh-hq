/* JH-HQ V6 S3-1 (claude.fe) — 업무 카드의 V6 상태·실행 증거 표시.
 * 지금 서버는 레거시 todo/doing/done 만 준다. 그래서 상태 칸 값만으로 '실행됨'이라 말하지 않고,
 * 비서실 기록에서 찾을 수 있는 근거를 세 단계로 구분해 보여 준다(정책 A07·A10·A11).
 *   reviewed : 명시적 검수 관련 회신 분류 (인증된 독립 검수 승인 아님).
 *   reported : 담당 계정이 직접 [업무 #id] 로 회신·보고함 (자기 보고, 독립 검증 아님)
 *   none     : 상태 칸 값뿐, 비서실에 담당자의 기록 없음 (미확인)
 * 내부 분류 키는 계약 이름을 재사용하지만 실제 V6 상태나 실행권으로 표시하지 않는다.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HQV6TaskEvidence = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Message text is not an authenticated V6 decision. Accept only a narrow
  // standalone positive reply as a *message category*, never as completion.
  var REVIEW_RE = /^(?:검수 통과|검수 완료|승인|완료 확인|qa pass|review passed)[.!。]?$/i;
  var DONE_RE = /^(?:완료|완료 보고|작업 완료)(?:[.!。]|\s*,\s*PR\s*#\d+|\s+https?:\/\/[^\s]+)?$/i;
  function replyText(m) { return String(m.text || '').replace(/^\s*\[업무 #[A-Za-z0-9._:-]{1,120}\]\s*/, '').trim(); }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function refersTo(text, id) {
    var re = /\[업무 #([A-Za-z0-9._:-]{1,120})\]/g, m, s = String(text || '');
    while ((m = re.exec(s))) if (m[1] === String(id)) return true;
    return false;
  }

  function demoId(id) { return /^(msg_|srv_|m\d+$)/.test(String(id || '')); }

  /* task: {id,title,assigneeId,status}, messages: [{id,authorId,text,at}] */
  function evidence(task, messages, opts) {
    opts = opts || {};
    var t = task || {};
    var owner = opts.owner || 'jihun';
    var linked = (messages || []).filter(function (m) {
      return m && !demoId(m.id) && m.authorId && m.authorId !== 'system' && refersTo(m.text, t.id);
    });
    var mine = linked.filter(function (m) { return m.authorId === t.assigneeId; });
    var reviews = linked.filter(function (m) {
      return m.authorId !== t.assigneeId && m.authorId !== owner && REVIEW_RE.test(replyText(m));
    });
    var ownerOk = linked.filter(function (m) { return m.authorId === owner && m.authorId !== t.assigneeId && /^(?:승인|완료 확인)[.!。]?$/.test(replyText(m)); });
    var doneReport = mine.some(function (m) { return DONE_RE.test(replyText(m)); });
    var last = linked.length ? linked[linked.length - 1] : null;

    var status, label, level;
    if (t.status === 'done') {
      if (reviews.length || ownerOk.length) { status = 'REVIEW'; level = 'reviewed'; label = '검수 회신 있음 · 승인 미확인'; }
      else if (doneReport) { status = 'REVIEW'; level = 'reported'; label = '완료 보고 · 독립 검수 없음'; }
      else { status = 'QUEUED'; level = 'none'; label = '완료 표시 · 근거 기록 없음'; }
    } else if (t.status === 'doing') {
      if (mine.length) { status = 'ACKNOWLEDGED'; level = 'reported'; label = '담당 회신 · 실행 미확인'; }
      else { status = 'QUEUED'; level = 'none'; label = '진행 표시 · 실행 기록 없음'; }
    } else {
      if (!t.assigneeId || t.assigneeId === 'all') { status = 'QUEUED'; level = 'none'; label = '담당 미정'; }
      else if (mine.length) { status = 'ACKNOWLEDGED'; level = 'reported'; label = '담당 회신 있음'; }
      else { status = 'QUEUED'; level = 'none'; label = '배정 · 수신 미확인'; }
    }
    return {
      status: status, level: level, label: label,
      counts: { linked: linked.length, assignee: mine.length, review: reviews.length + ownerOk.length },
      last: last ? { id: String(last.id), authorId: last.authorId, at: last.at || null } : null,
    };
  }

  var LEVEL_TEXT = { reviewed: '검수 관련 회신', reported: '자기 보고', none: '미확인' };

  function chipHTML(task, messages, opts) {
    var e = evidence(task, messages, opts);
    var title = '메시지 기반 분류 · 서버 실행권/승인 미확인 · 근거: ' + LEVEL_TEXT[e.level] +
      ' · 관련 기록 ' + e.counts.linked + '건' + (e.last ? ' (최근 #' + e.last.id + ')' : '');
    return '<span class="v6-ev v6-ev--' + e.level + '" data-legacy-evidence-stage="' + esc(e.status) + '" title="' + esc(title) +
      '"><i aria-hidden="true"></i>' + esc(e.label) + '<span class="v6-sr"> (' + esc(LEVEL_TEXT[e.level]) + ')</span></span>';
  }

  function detailHTML(task, messages, opts) {
    var e = evidence(task, messages, opts);
    return '<section class="hq-brief-field v6-ev-detail"><b>업무 관련 회신 (기존 기록)</b><p>' + chipHTML(task, messages, opts) + '</p>' +
      '<ul><li>담당 계정 기록 ' + e.counts.assignee + '건</li><li>다른 계정 검수 관련 회신 ' + e.counts.review + '건</li>' +
      (e.last ? '<li>최근 기록 #' + esc(e.last.id) + '</li>' : '<li>[업무 #' + esc(task && task.id) + '] 로 연결된 기록 없음</li>') +
      '</ul><small>근거는 비서실 메시지의 [업무 #번호] 연결만 셉니다. 자기 보고는 독립 검수가 아닙니다. 검수 관련 회신도 서버의 인증된 승인이나 실행 완료를 증명하지 않습니다.</small></section>';
  }

  return Object.freeze({ evidence: evidence, chipHTML: chipHTML, detailHTML: detailHTML, LEVEL_TEXT: LEVEL_TEXT });
});
