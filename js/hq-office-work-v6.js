/* 비서실의 실제 기록 → 오피스맵에서 보여 줄 업무 상태.
   질문 카드·업무·서버 상태 글에 적힌 것만 쓴다. 확인할 수 없는 일(예: 읽는 중)은 만들어 내지 않는다.
   derive(): { actorId: [{state,label,key,title,at,until,...}] } — 앞에 있을수록 우선. 화면은 until 이 지난 것을 건너뛴다. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HQOfficeWork = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var MIN = 60000;
  var RANK = { writing: 0, debate: 1, handoff: 2, received: 3, answered: 4, failed: 4, doing: 5, stopped: 6, waiting: 7 };
  var LABEL = { writing: '답 쓰는 중', debate: '토론 중', handoff: '일 넘기는 중', received: '질문 받음', answered: '답변 완료',
    failed: '답 실패', doing: '업무 진행', stopped: '멈춤', waiting: '회신 대기' };
  /* 이 시간이 지나면 더는 그 일을 하는 중이라고 보지 않는다. */
  var KEEP = { writing: 10 * MIN, debate: 15 * MIN, handoff: 2 * MIN, received: 90000, answered: 3 * MIN, failed: 10 * MIN };
  var BUSY_FRESH = 30 * MIN;
  var WRITING_RE = /^#(\S+) 답변 작성 중/, STOP_RE = /^멈춤 · /, HANDOFF_RE = /\[인계→([a-z0-9-]{1,20})\]\s*$/;
  var IDLE_TASK_RE = /대기 중|미완료 작업 없음/;
  function time(v) { var t = Date.parse(v); return Number.isFinite(t) ? t : null; }

  /* 서버의 '업무 중'은 끝나도 지워지지 않는 일이 많다. 최근에 갱신됐고 쉬는 중이라는 글이 없을 때만 믿는다. */
  function busyIsCurrent(m, now) {
    var at = time(m && m.updatedAt);
    return !!m && at != null && now - at < BUSY_FRESH && !IDLE_TASK_RE.test(m.task || '') && !STOP_RE.test(m.task || '');
  }

  /* o: { cards, tasks, members, now, demo, waiting(card)→[id], skip(card,id)→bool, active(card)→bool, asked(text)→[id], isFail(text), target(account,title)→actorId, debateMax } */
  function derive(o) {
    var out = Object.create(null), now = o.now, writing = {};
    var target = o.target || function (id) { return id; };
    function add(account, title, state, rec) {
      if (!account) return;
      var id = target(account, title || '');
      rec.state = state; rec.title = title || ''; rec.demo = !!o.demo;
      if (!rec.label) rec.label = LABEL[state];
      if (rec.until == null) rec.until = KEEP[state] && rec.at != null ? rec.at + KEEP[state] : Infinity;
      if (rec.until <= now) return;
      (out[id] || (out[id] = [])).push(rec);
    }
    (o.members || []).forEach(function (m) {
      var task = String(m && m.task || ''), hit = WRITING_RE.exec(task), at = time(m && m.updatedAt);
      if (hit && m.status === 'working') writing[m.id] = { ref: hit[1], at: at };
      else if (STOP_RE.test(task)) add(m.id, '', 'stopped', { key: 'stop-' + m.id, at: at, note: task });
    });
    (o.cards || []).forEach(function (c) {
      if (c.cancelled) return;
      var title = c.text || '', entries = c.entries || [], q = c.question;
      var asks = (q ? [{ message: q, seq: -1, kind: 'ask' }] : []).concat(entries.filter(function (e) { return e.kind !== 'answer' && e.kind !== 'summary'; }));
      var answers = entries.filter(function (e) { return e.kind === 'answer' || e.kind === 'summary'; });
      if (c.summary && answers.indexOf(c.summary) < 0) answers = answers.concat(c.summary);
      function lastAsk(id) { return asks.filter(function (e) { return o.asked(e.message.text).indexOf(id) >= 0; }).pop() || null; }
      function lastAnswer(id) { return answers.filter(function (e) { return String(e.message.authorId) === id; }).pop() || null; }
      var ids = {};
      asks.concat(answers).forEach(function (e) { ids[String(e.message.id)] = 1; });

      Object.keys(writing).forEach(function (id) {
        var w = writing[id];
        if (!ids[w.ref] || w.used) return;
        w.used = true;
        var ask = lastAsk(id);
        add(id, title, 'writing', { key: 'write-' + w.ref, at: w.at, debate: talking(), label: ask && ask.kind === 'summary-request' ? '종합 쓰는 중' : undefined });
      });
      /* 토론: 지훈이 연 뒤 결론이 나거나 정해진 횟수를 채울 때까지, 마지막 글이 최근일 때만 */
      function debaters() {
        var head = /^(?:\[개인 업무\]\s*)?\[토론 #[^\]·]+·\s*([^\]]+)\]/.exec(String(c.debate.message.text || '').replace(/^\s*(?:@\S+\s+)+/, ''));
        var names = o.debateNames || {}, list = Object.keys(names).filter(function (id) { return head && head[1].split('→').some(function (n) { return n.trim() === names[id]; }); });
        if (list.length < 2) list = o.asked(c.debate.message.text).slice(0, 2);
        answers.forEach(function (e) { var id = String(e.message.authorId); if (e.debate && list.indexOf(id) < 0) list.push(id); });
        return list;
      }
      function lastDebateAt() {
        return answers.reduce(function (t, e) { return e.debate && e.seq > c.debate.seq ? Math.max(t, time(e.message.at) || 0) : t; }, time(c.debate.message.at) || 0);
      }
      function talking() { return !!(c.debate && !c.debate.concluded && c.debate.turns < (o.debateMax || 6) && now - lastDebateAt() < KEEP.debate); }
      var active = !o.active || o.active(c);
      if (active && talking()) {
        var pair = debaters();
        pair.forEach(function (id) { add(id, title, 'debate', { key: 'debate-' + c.id, at: lastDebateAt(), debate: true, peers: pair.filter(function (p) { return p !== id; }) }); });
      }
      /* 막 올린 답: 넘김 · 완료 · 실패 */
      (c.answeredBy || []).forEach(function (id) {
        var a = lastAnswer(id); if (!a) return;
        var at = time(a.message.at), ask = lastAsk(id), hand = HANDOFF_RE.exec(String(a.message.text || '').trim());
        if (at == null || (ask && ask.seq > a.seq)) return;
        if (o.isFail(a.text)) add(id, title, 'failed', { key: 'fail-' + a.message.id, at: at });
        else if (hand) {
          add(id, title, 'handoff', { key: 'hand-' + a.message.id, at: at, peer: target(hand[1], title) });
        } else add(id, title, 'answered', { key: 'done-' + a.message.id, at: at, label: a.kind === 'summary' ? '종합 완료' : a.conclusion ? '결론 냄' : undefined });
      });
      if (!active || !q) return;
      /* 아직 답이 없는 사람: 첫 질문(카드의 대기 목록) + 답한 뒤에 다시 물은 것 */
      var pend = o.waiting(c).slice();
      (c.answeredBy || []).forEach(function (id) {
        var ask = lastAsk(id), a = lastAnswer(id);
        if (ask && a && ask.seq > a.seq && pend.indexOf(id) < 0 && !o.skip(c, id)) pend.push(id);
      });
      pend.forEach(function (id) {
        var ask = lastAsk(id) || { message: q, kind: 'ask' }, at = time(ask.message.at), team = o.asked(ask.message.text).length > 1;
        if (ask.kind === 'debate' && talking()) return;
        var handed = /^\[회신 #[^\]]+\]\s*\[인계 · /.test(String(ask.message.text || '').replace(/^\[개인 업무\]\s*/, '').trim());
        var sum = ask.kind === 'summary-request', key = 'ask-' + ask.message.id;
        if (at != null) add(id, title, 'received', { key: key, at: at, team: team, label: handed ? '인계 받음' : sum ? '종합 요청 받음' : undefined });
        add(id, title, 'waiting', { key: key, at: at, team: team });
      });
    });
    Object.keys(writing).forEach(function (id) {
      if (!writing[id].used) add(id, '', 'writing', { key: 'write-' + writing[id].ref, at: writing[id].at });
    });
    (o.tasks || []).forEach(function (t) {
      if (t.status === 'doing' && t.assigneeId) add(t.assigneeId, t.title, 'doing', { key: 'task-' + t.id, at: null });
    });
    Object.keys(out).forEach(function (id) {
      out[id].sort(function (a, b) { return RANK[a.state] - RANK[b.state] || (b.at || 0) - (a.at || 0); });
    });
    return out;
  }
  function pick(list, now) {
    for (var i = 0; i < (list || []).length; i++) if (list[i].until > now) return list[i];
    return null;
  }
  return Object.freeze({ derive: derive, pick: pick, busyIsCurrent: busyIsCurrent, LABEL: LABEL, KEEP: KEEP });
});
