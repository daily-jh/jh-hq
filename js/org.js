/*!
 * HQ Org — 조직도 (P5)
 *
 *  · 실제 6계정 + 대표는 그대로 두고, 각 계정에 종속된 18개 가상 직무를 함께 보여 준다.
 *  · 배지는 세 가지로 구분한다:  실제 계정 / 가상 역할 / 연결대기
 *  · 가상 역할은 독립 계정·토큰·병렬 실행 능력이 아니다. 상위 계정이 offline·waiting 이면
 *    자동 배정을 차단하고 그 사실을 화면에 적는다(허위 표시 금지).
 *  · 연결 상태는 하드코딩하지 않고 화면이 실제로 받은 members.status 에서 계산한다.
 */
(function () {
  'use strict';

  var ROSTER_URL = 'assets/org/roster.json';
  var S = { roster: null, members: [], sel: null, error: '', loading: true };
  var D = {};
  // Registration is separate from presence, model execution and the static art catalog.
  var live = { generation: null, at: 0, pending: false, upgrade: null, v3: null, upgradeState: '', v3State: '' };
  function officeMode() { return !!(window.HQDB && HQDB.getMode() === 'office_api'); }
  function readRows(data) { var rows = Array.isArray(data) ? data : data && (data.agents || data.items || data.accounts || data.data || data.results); if (!Array.isArray(rows)) throw new Error('invalid roster'); var map = Object.create(null); rows.forEach(function (r) { if (!r || typeof r.id !== 'string' || map[r.id]) throw new Error('invalid roster id'); map[r.id] = r; }); return map; }
  function registration(id, parent) { if (!officeMode()) return '로컬 편제'; if (live.generation !== HQDB.getConnectionGeneration() || !live.upgrade) return '서버 등록 미확인'; var r = live.upgrade[id]; return r && (parent ? r.kind === 'virtual' && r.parent_id === parent : r.kind !== 'virtual') ? '서버 등록 확인' : '서버 명부 불일치'; }
  function verifiedRole(id, parent) { return !officeMode() || registration(id, parent) === '서버 등록 확인'; }
  function refreshRoster() {
    if (!officeMode()) { if (live.generation !== null) live = { generation: null, at: 0, pending: false, upgrade: null, v3: null, upgradeState: '', v3State: '' }; return; }
    var generation = HQDB.getConnectionGeneration();
    if (live.generation !== generation) live = { generation: generation, at: 0, pending: false, upgrade: null, v3: null, upgradeState: '', v3State: '' };
    var current = live;
    if (current.pending || (current.at && Date.now() - current.at < 60000)) return;
    current.pending = true; current.at = Date.now();
    function get(path, field) { return HQDB.officeRequest('GET', path).then(function (d) { current[field] = readRows(d); current[field+'State'] = '확인'; }).catch(function (e) { current[field] = null; current[field+'State'] = e && e.status ? 'HTTP '+e.status : '조회 실패'; }); }
    Promise.all([get('/api/upgrade/agents', 'upgrade'), get('/api/v3/agents', 'v3')]).then(function () { current.pending = false; if (live === current && officeMode() && HQDB.getConnectionGeneration() === generation) render(); });
  }
  function rosterSummary() { if (!officeMode()) return '로컬 편제 · 실제 서버 등록 미확인'; var u = live.upgrade, v = live.v3, accounts = allAccounts(), ids = [], good = 0, real = 0; accounts.forEach(function (a) { ids.push(a.id); if (u && registration(a.id) === '서버 등록 확인') good++; if (v && v[a.id]) real++; (a.roles || []).forEach(function (r) { ids.push(r.id); if (u && verifiedRole(r.id,a.id)) good++; }); }); var extra = u ? Object.keys(u).filter(function (id) { return ids.indexOf(id)<0; }).length : 0; return '확장 명부 '+(u ? good+'/'+ids.length+' 일치'+(extra?' · 추가 '+extra+'개':'') : live.upgradeState || '조회 중')+' · V3 계정 '+(v ? real+'/'+accounts.length+' 일치' : live.v3State || '조회 중')+' · 등록 확인은 실행 증거가 아닙니다.'; }

  function $(s, r) { return (r || document).querySelector(s); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function memberOf(id) {
    return S.members.filter(function (m) { return m.id === id; })[0] || null;
  }
  function statusOf(m) { return (m && m.status) || 'offline'; }
  function presence(m) {
    if (!m || !window.HQDB || HQDB.getMode() !== 'office_api' || !window.HQQuota || !HQQuota.connection) return null;
    return HQQuota.connection(m.id, Date.now());
  }
  function connected(m) {
    var p = presence(m);
    if (window.HQDB && HQDB.getMode() === 'office_api') return !!p && p.k === 'online';
    return !!m && m.status !== 'offline' && m.status !== 'waiting';
  }
  function statusLabel(m) {
    var p = presence(m);
    if (window.HQDB && HQDB.getMode() === 'office_api') return p ? p.label : '접속 확인 대기';
    var map = {
      online: '온라인', busy: '업무 중', approval: '승인 대기', meeting: '회의 중',
      idle: '휴식 중', waiting: '합류 대기', away: '자리 비움', offline: '오프라인'
    };
    return map[statusOf(m)] || '오프라인';
  }
  function relTime(iso) {
    var t = Date.parse(iso);
    if (isNaN(t)) return '—';
    var min = Math.floor(Math.max(0, Date.now() - t) / 60000);
    if (min < 1) return '방금 전';
    if (min < 60) return min + '분 전';
    var h = Math.floor(min / 60);
    if (h < 24) return h + '시간 전';
    return Math.floor(h / 24) + '일 전';
  }
  function avatar(id, name) {
    return '<img class="org-ava" src="assets/avatars/' + esc(id) + '.png?v=2" alt="" aria-hidden="true" decoding="async" data-fallback="' + esc((name || id || '?').slice(0, 1)) + '">';
  }
  function bindAvatarFallback(root) {
    root.querySelectorAll('img.org-ava').forEach(function (img) {
      img.addEventListener('error', function () {
        var span = document.createElement('span');
        span.className = 'org-ava org-ava--txt';
        span.textContent = img.dataset.fallback || '?';
        img.replaceWith(span);
      }, { once: true });
    });
  }
  function badge(kind, text) {
    return '<span class="obadge obadge--' + kind + '">' + esc(text) + '</span>';
  }

  /* ── 계산 ─────────────────────────────────────────────── */
  function allAccounts() {
    if (!S.roster) return [];
    return [S.roster.owner].concat(S.roster.accounts || []);
  }
  function isOwner(a) { return a && S.roster && a.id === S.roster.owner.id; }
  function accountState(a) {
    var m = memberOf(a.id);
    var ok = connected(m);
    return { member: m, connected: ok, status: ok ? 'online' : (presence(m) ? 'waiting' : statusOf(m)), label: statusLabel(m) };
  }
  function roleState(a, role) {
    var st = accountState(a);
    var verified = verifiedRole(role.id, a.id) && (!officeMode() || (live.v3 && live.v3[a.id]));
    return {
      account: a,
      role: role,
      assignable: !!(st.connected && verified),
      reason: !verified ? '서버 역할 또는 V3 계정 미확인 · 자동 배정 차단' : st.connected ? '상위 계정 연결됨 · 자동 배정 가능' : '상위 계정 ' + st.label + ' · 자동 배정 차단'
    };
  }
  function counts() {
    var accts = (S.roster && S.roster.accounts) || [];
    var roles = 0, assignable = 0, blocked = 0, pending = 0;
    accts.forEach(function (a) {
      var st = accountState(a);
      if (!st.connected) pending++;
      (a.roles || []).forEach(function (r) {
        roles++;
        if (roleState(a, r).assignable) assignable++; else blocked++;
      });
    });
    return {
      real: accts.length + (S.roster ? 1 : 0),
      accounts: accts.length,
      roles: roles,
      assignable: assignable,
      blocked: blocked,
      pending: pending
    };
  }

  /* ── 렌더 ─────────────────────────────────────────────── */
  function render(members) {
    if (members) S.members = members || [];
    if (!D.chart) return;
    refreshRoster();
    paintStats();
    if (S.loading) {
      D.chart.innerHTML = '<p class="org-note">조직 편제를 불러오는 중입니다…</p>';
      return;
    }
    if (S.error) {
      D.chart.innerHTML = '<div class="org-note org-note--err"><b>조직 편제를 읽지 못했습니다</b>' +
        '<span>' + esc(S.error) + ' — assets/org/roster.json 경로와 로컬 서버 실행을 확인해 주세요.</span></div>';
      return;
    }
    var roster = S.roster;
    var owner = roster.owner;
    var ownerM = memberOf(owner.id);
    var host = [];

    host.push('<p class="org-note" role="status">'+esc(rosterSummary())+'</p>');
    host.push('<p class="org-legend">' +
      badge('real', '실제 계정') + ' 계정 6 + 대표 1 · ' +
      badge('virtual', '가상 역할') + ' 상위 계정에 종속된 전문 역할 18 · ' +
      badge('pending', '연결대기') + ' 지금 연결되지 않은 계정과 그 역할은 자동 배정하지 않습니다.' +
      '</p>');

    host.push('<div class="org-top">' +
      '<article class="org-owner' + (connected(ownerM) ? '' : ' is-pending') + '" data-org-account="' + esc(owner.id) + '">' +
        '<span class="org-owner__ava">' + avatar(owner.id, owner.name) + '</span>' +
        '<div class="org-owner__id"><b>' + esc(owner.name) + '</b><i>' + esc(owner.title) + '</i></div>' +
        '<div class="org-owner__badges">' + badge('real', '실제 계정') + badge('owner', '최종 결재') + '</div>' +
        '<button type="button" class="org-open" data-org-account="' + esc(owner.id) + '" aria-label="' + esc(owner.name) + ' 대표 상세 보기">상세 ›</button>' +
      '</article>' +
      '<div class="org-stem" aria-hidden="true"></div>' +
    '</div>');

    host.push('<div class="org-grid">');
    (roster.accounts || []).forEach(function (a, ai) {
      var st = accountState(a);
      var roles = a.roles || [];
      host.push('<article class="org-acct' + (st.connected ? '' : ' is-pending') + '" data-acct="' + esc(a.id) + '" style="--i:' + ai + '">');
      host.push('<button type="button" class="org-acct__head" data-org-account="' + esc(a.id) + '" aria-label="' + esc(a.name) + ' 계정 상세 보기">' +
        '<span class="org-acct__ava">' + avatar(a.id, a.name) + '</span>' +
        '<span class="org-acct__id"><b>' + esc(a.name) + '</b><i>' + esc(a.title) + '</i></span>' +
        '<span class="org-acct__badges">' + badge('real', '실제 계정') +
          (st.connected ? '' : badge('pending', '연결대기')) + '</span>' +
        '<span class="org-acct__st" data-status="' + esc(st.status) + '">' + esc(st.label) + '</span>' +
      '</button>');
      host.push('<div class="org-acct__meta"><span>' + esc(a.dept) + '</span><span>동시 실행 ' + esc(a.concurrency) + ' <em>가안</em></span></div>');
      host.push('<ul class="org-roles" aria-label="' + esc(a.name) + ' 하위 가상 역할">');
      roles.forEach(function (r) {
        var rs = roleState(a, r);
        host.push('<li><button type="button" class="org-role' + (rs.assignable ? '' : ' is-blocked') + '" data-org-role="' + esc(r.id) + '" data-org-acct="' + esc(a.id) + '" aria-label="' + esc(r.title) + ' 가상 역할 상세 보기">' +
          '<span class="org-role__t"><b>' + esc(r.title) + '</b>' + badge('virtual', '가상 역할') + '</span>' +
          '<span class="org-role__s">' + esc(registration(r.id,a.id) + ' · ' + (rs.assignable ? '자동 배정 가능' : '자동 배정 차단')) + '</span>' +
        '</button></li>');
      });
      host.push('</ul>');
      host.push('<p class="org-acct__cap">' + (a.capabilities || []).map(function (c) { return '<span>' + esc(c) + '</span>'; }).join('') + '</p>');
      host.push('</article>');
    });
    host.push('</div>');

    if (roster.pending) {
      host.push('<p class="org-note"><b>' + esc(roster.pending.label) + '</b> · ' + esc(roster.pending.status) + ' — ' +
        esc(roster.pending.detail) + '</p>');
    }
    host.push('<p class="org-note org-note--src">편제 출처: ' + esc(roster.source) + '. 운영 연결 상태는 서버의 실제 역할키 활동 기준입니다. 접속 확인과 모델 실행 가능 여부는 별개이며, 동시 실행 수는 가안값입니다.</p>');

    D.chart.innerHTML = host.join('');
    bindAvatarFallback(D.chart);
    renderDetail();
  }

  function paintStats() {
    var c = counts();
    var set = function (id, v) { var n = document.getElementById(id); if (n) n.textContent = String(v); };
    set('orgReal', c.accounts ? c.accounts + ' + 대표' : '–');
    set('orgVirtual', S.loading ? '–' : c.roles);
    set('orgAssign', S.loading ? '–' : c.assignable);
    set('orgBlocked', S.loading ? '–' : c.blocked);
  }

  function renderDetail() {
    if (!D.detail) return;
    var sel = S.sel;
    if (!sel) {
      D.detail.innerHTML = '<p class="org-detail__empty">계정이나 가상 역할을 선택하면 상세가 여기에 표시됩니다. ' +
        '가상 역할을 눌러 어떤 계정에 종속돼 있는지 확인해 보세요.</p>';
      return;
    }
    if (sel.type === 'role') return renderRoleDetail(sel);
    renderAccountDetail(sel.id);
  }

  function renderAccountDetail(id) {
    var a = allAccounts().filter(function (x) { return x.id === id; })[0];
    if (!a) { D.detail.innerHTML = ''; return; }
    var st = accountState(a);
    var roles = a.roles || [];
    var roleHtml = roles.length ? '<ul class="org-detail__roles">' + roles.map(function (r) {
      var rs = roleState(a, r);
      return '<li><b>' + esc(r.title) + '</b>' + badge('virtual', '가상 역할') +
        '<i>' + esc(rs.assignable ? '자동 배정 가능' : '자동 배정 차단') + '</i><span>' + esc(r.scope) + '</span></li>';
    }).join('') + '</ul>' : '<p class="org-detail__p">대표는 최종 결재자이며, 하위 가상 역할을 두지 않습니다.</p>';

    D.detail.innerHTML =
      '<div class="org-detail__head">' +
        '<span class="org-detail__ava">' + avatar(a.id, a.name) + '</span>' +
        '<div><b>' + esc(a.name) + '</b><i>' + esc(a.title) + '</i></div>' +
        '<div class="org-detail__badges">' + badge('real', '실제 계정') + (st.connected ? '' : badge('pending', '연결대기')) + '</div>' +
      '</div>' +
      '<dl class="org-detail__rows">' +
        '<div><dt>연결 상태</dt><dd><span class="org-dot" data-status="' + esc(st.status) + '"></span>' + esc(st.label) +
          (st.member ? ' · ' + esc(relTime(st.member.updatedAt)) + ' 갱신' : ' · 화면에 계정 데이터 없음') + '</dd></div>' +
        '<div><dt>소속 · 자리</dt><dd>' + esc(a.dept) + '</dd></div>' +
        '<div><dt>핸들</dt><dd>' + esc(a.handle || '—') + '</dd></div>' +
        '<div><dt>동시 실행</dt><dd>' + esc(a.concurrency) + ' <em>가안값 · 서버 미수신</em></dd></div>' +
        '<div><dt>현재 업무</dt><dd>' + esc((st.member && st.member.task) || '진행 중인 업무 없음') + '</dd></div>' +
        '<div><dt>자동 배정</dt><dd>' + (st.connected ? '가능 · 하위 ' + roles.length + '역할 배정 열림' : '차단 · 상위 계정이 연결대기라 하위 역할에 배정하지 않습니다') + '</dd></div>' +
      '</dl>' +
      '<div class="org-detail__caps">' + (a.capabilities || []).map(function (c) { return '<span>' + esc(c) + '</span>'; }).join('') + '</div>' +
      '<h4 class="org-detail__h">하위 가상 역할 ' + roles.length + '</h4>' + roleHtml +
      '<p class="org-detail__p org-detail__p--warn">가상 역할은 이 계정의 전문 역할입니다. 별도 계정·토큰·병렬 실행을 뜻하지 않습니다.</p>' +
      '<div class="org-detail__acts">' +
        (st.member ? '<button type="button" class="btn btn--sm" data-org-mention="' + esc(a.id) + '">채팅에서 부르기</button>' +
          '<button type="button" class="btn btn--sm btn--ghost" data-org-edit="' + esc(a.id) + '">상태·업무 편집</button>' : '') +
        '<button type="button" class="btn btn--sm btn--ghost" data-org-close>닫기</button>' +
      '</div>';
    bindAvatarFallback(D.detail);
  }

  function renderRoleDetail(sel) {
    var a = allAccounts().filter(function (x) { return x.id === sel.acct; })[0];
    var r = a && (a.roles || []).filter(function (x) { return x.id === sel.id; })[0];
    if (!a || !r) { D.detail.innerHTML = ''; return; }
    var rs = roleState(a, r);
    var st = accountState(a);
    D.detail.innerHTML =
      '<div class="org-detail__head org-detail__head--role">' +
        '<span class="org-detail__glyph" aria-hidden="true">◇</span>' +
        '<div><b>' + esc(r.title) + '</b><i>' + esc(a.name) + ' 소속 가상 역할</i></div>' +
        '<div class="org-detail__badges">' + badge('virtual', '가상 역할') + (rs.assignable ? '' : badge('pending', '연결대기')) + '</div>' +
      '</div>' +
      '<dl class="org-detail__rows">' +
        '<div><dt>상위 계정</dt><dd>' + esc(a.name) + ' · ' + esc(a.title) + ' (' + esc(st.label) + ')</dd></div>' +
        '<div><dt>서버 등록</dt><dd>' + esc(registration(r.id,a.id)) + '</dd></div>' +
        '<div><dt>하는 일</dt><dd>' + esc(r.scope) + '</dd></div>' +
        '<div><dt>자동 배정</dt><dd>' + esc(rs.reason) + '</dd></div>' +
        '<div><dt>실행 능력</dt><dd>상위 계정의 실행 슬롯을 함께 씁니다. 독립 토큰·병렬 계정 없음</dd></div>' +
      '</dl>' +
      '<div class="org-detail__caps">' + (r.capabilities || []).map(function (c) { return '<span>' + esc(c) + '</span>'; }).join('') + '</div>' +
      '<p class="org-detail__p">이 역할로 일을 맡기려면 상위 계정이 연결되어 있어야 합니다. ' +
        (rs.assignable ? '지금은 배정할 수 있습니다.' : esc(rs.reason)) + '</p>' +
      '<div class="org-detail__acts">' +
        '<button type="button" class="btn btn--sm btn--primary hq-order-role" data-org-order="' + esc(r.id) + '">이 역할로 지시</button>' +
        '<button type="button" class="btn btn--sm" data-org-account="' + esc(a.id) + '">상위 계정 보기</button>' +
        (st.member ? '<button type="button" class="btn btn--sm btn--ghost" data-org-mention="' + esc(a.id) + '">채팅에서 부르기</button>' : '') +
        '<button type="button" class="btn btn--sm btn--ghost" data-org-close>닫기</button>' +
      '</div>';
  }

  /* ── 상호작용 ─────────────────────────────────────────── */
  function selectAccount(id) { S.sel = { type: 'account', id: id }; paintSelected(); renderDetail(); scrollDetail(); }
  function selectRole(id, acct) { S.sel = { type: 'role', id: id, acct: acct }; paintSelected(); renderDetail(); scrollDetail(); }
  function paintSelected() {
    if (!D.chart) return;
    D.chart.querySelectorAll('[data-org-account]').forEach(function (b) {
      b.classList.toggle('is-selected', !!S.sel && S.sel.type === 'account' && b.dataset.orgAccount === S.sel.id);
    });
    D.chart.querySelectorAll('[data-org-role]').forEach(function (b) {
      b.classList.toggle('is-selected', !!S.sel && S.sel.type === 'role' && b.dataset.orgRole === S.sel.id);
    });
  }
  function scrollDetail() {
    if (!D.detail) return;
    if (window.matchMedia('(max-width:1080px)').matches) {
      try { D.detail.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {}
    }
  }

  function bind() {
    D.chart.addEventListener('click', function (e) {
      var role = e.target.closest('[data-org-role]');
      if (role) { selectRole(role.dataset.orgRole, role.dataset.orgAcct); return; }
      var acc = e.target.closest('[data-org-account]');
      if (acc) { selectAccount(acc.dataset.orgAccount); return; }
    });
    D.detail.addEventListener('click', function (e) {
      var close = e.target.closest('[data-org-close]');
      if (close) { S.sel = null; paintSelected(); renderDetail(); return; }
      var acc = e.target.closest('[data-org-account]');
      if (acc) { selectAccount(acc.dataset.orgAccount); return; }
      var men = e.target.closest('[data-org-mention]');
      if (men) { if (D.opts.onMention) D.opts.onMention(men.dataset.orgMention); return; }
      var order = e.target.closest('[data-org-order]');
      if (order) { if (D.opts.onOrder) D.opts.onOrder(order.dataset.orgOrder, order.dataset.orgAcct); return; }
      var edit = e.target.closest('[data-org-edit]');
      if (edit) { if (D.opts.onEdit) D.opts.onEdit(edit.dataset.orgEdit); return; }
    });
    /* 키보드: 카드 사이 이동은 Tab, Enter/Space 는 button 기본 동작 */
    D.chart.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      var list = Array.prototype.slice.call(D.chart.querySelectorAll('[data-org-account], [data-org-role]'));
      var i = list.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault();
      var d = (e.key === 'ArrowRight' || e.key === 'ArrowDown') ? 1 : -1;
      list[(i + d + list.length) % list.length].focus();
    });
  }

  function init(opts) {
    D.opts = opts || {};
    D.chart = $(opts.chart || '#orgChart');
    D.detail = $(opts.detail || '#orgDetail');
    if (D.chart) bind();
    return fetch(ROSTER_URL, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('roster ' + r.status);
      return r.json();
    }).then(function (doc) {
      S.roster = doc;
      S.loading = false;
      render();
      return doc;
    }).catch(function (err) {
      S.loading = false;
      S.error = err && err.message ? err.message : String(err);
      render();
      return null;
    });
  }

  window.HQOrg = {
    init: init,
    render: render,
    counts: counts,
    select: function (type, id, acct) { if (type === 'role') selectRole(id, acct); else selectAccount(id); },
    isLoaded: function () { return !!S.roster; },
    roleVerified: function (id, parent) { return !officeMode() || (verifiedRole(id,parent) && !!(live.v3 && live.v3[parent])); }
  };
})();
