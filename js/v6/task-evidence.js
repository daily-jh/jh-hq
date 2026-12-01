/* JH-HQ V6 S3-1 (claude.fe) — 업무 카드의 V6 상태·실행 증거 표시.
 * 지금 서버는 레거시 todo/doing/done 만 준다. 그래서 상태 칸 값만으로 '실행됨'이라 말하지 않고,
 * 비서실 기록에서 찾을 수 있는 근거를 세 단계로 구분해 보여 준다(정책 A07·A10·A11).
 *   reviewed : 담당이 아닌 계정이 [업무 #id] 로 검수 기록을 남김 (독립 검수 기록)
 *   reported : 담당 계정이 직접 [업무 #id] 로 회신·보고함 (자기 보고, 독립 검증 아님)
 *   none     : 상태 칸 값뿐, 비서실에 담당자의 기록 없음 (미확인)
 * V6 상태 이름은 docs/v6/contract-v6.json 을 따르며, 근거가 없으면 승격하지 않는다(레거시 doing → RUNNING 아님).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HQV6TaskEvidence = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var REVIEW_RE = /검수|qa\b|리뷰|review|승인|통과/i;
  var DONE_RE = /완료|산출물|결과물|pr\s*#?\d+|https?:\/\//i;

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
      return m.authorId !== t.assigneeId && m.authorId !== owner && REVIEW_RE.test(String(m.text || ''));
    });
    var ownerOk = linked.filter(function (m) { return m.authorId === owner && /승인|완료 확인/.test(String(m.text || '')); });
    var doneReport = mine.some(function (m) { return DONE_RE.test(String(m.text || '')); });
    var last = linked.length ? linked[linked.length - 1] : null;

    var status, label, level;
    if (t.status === 'done') {
      if (reviews.length || ownerOk.length) { status = 'COMPLETED'; level = 'reviewed'; label = '완료 · 검수 기록 있음'; }
      else if (doneReport) { status = 'REVIEW'; level = 'reported'; label = '완료 보고 · 독립 검수 없음'; }
      else { status = 'COMPLETED'; level = 'none'; label = '완료 표시 · 근거 기록 없음'; }
    } else if (t.status === 'doing') {
      if (mine.length) { status = 'RUNNING'; level = 'reported'; label = '진행 · 담당 보고 있음'; }
      else { status = 'QUEUED'; level = 'none'; label = '진행 표시 · 실행 기록 없음'; }
    } else {
      if (!t.assigneeId || t.assigneeId === 'all') { status = 'QUEUED'; level = 'none'; label = '담당 미정'; }
      else if (mine.length) { status = 'ACKNOWLEDGED'; level = 'reported'; label = '수신 확인'; }
      else { status = 'QUEUED'; level = 'none'; label = '배정 · 수신 미확인'; }
    }
    return {
      status: status, level: level, label: label,
      counts: { linked: linked.length, assignee: mine.length, review: reviews.length + ownerOk.length },
      last: last ? { id: String(last.id), authorId: last.authorId, at: last.at || null } : null,
    };
  }

  var LEVEL_TEXT = { reviewed: '검수 기록', reported: '자기 보고', none: '미확인' };

  function chipHTML(task, messages, opts) {
    var e = evidence(task, messages, opts);
    var title = 'V6 상태 ' + e.status + ' · 근거: ' + LEVEL_TEXT[e.level] +
      ' · 관련 기록 ' + e.counts.linked + '건' + (e.last ? ' (최근 #' + e.last.id + ')' : '');
    return '<span class="v6-ev v6-ev--' + e.level + '" data-v6-status="' + esc(e.status) + '" title="' + esc(title) +
      '"><i aria-hidden="true"></i>' + esc(e.label) + '<span class="v6-sr"> (' + esc(LEVEL_TEXT[e.level]) + ')</span></span>';
  }

  function detailHTML(task, messages, opts) {
    var e = evidence(task, messages, opts);
    return '<section class="hq-brief-field v6-ev-detail"><b>실행 근거 (V6)</b><p>' + chipHTML(task, messages, opts) + '</p>' +
      '<ul><li>담당 계정 기록 ' + e.counts.assignee + '건</li><li>다른 계정 검수·승인 기록 ' + e.counts.review + '건</li>' +
      (e.last ? '<li>최근 기록 #' + esc(e.last.id) + '</li>' : '<li>[업무 #' + esc(task && task.id) + '] 로 연결된 기록 없음</li>') +
      '</ul><small>근거는 비서실 메시지의 [업무 #번호] 연결만 셉니다. 자기 보고는 독립 검수가 아닙니다.</small></section>';
  }

  return Object.freeze({ evidence: evidence, chipHTML: chipHTML, detailHTML: detailHTML, LEVEL_TEXT: LEVEL_TEXT });
});
