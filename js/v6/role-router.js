/* JH-HQ V6 S1-2 (claude.be) — 정책 버전·역할 프로필 로더와 V6 전문 직무 분류기.
 * 상태: draft_not_active. index.html·app.js 에서 불러오지 않는다(합성 테스트 전용).
 * 정책 JHQ-OPS-V6 v1.0 01-role-routing A2 배정 순서를 따른다.
 *   1) 명시 역할 우선, 레지스트리에 없으면 배정 금지(rejected)
 *   2) 본캐 지정 시 그 계정의 역할 안에서 선택. 키워드 단독 일치 금지 → 행위(action)와 대상(domain) 신호가 둘 다 있어야 확정
 *   3) 소속 직무가 명확하면 본캐 직접 처리로 우회하지 않음. 일반 질의만 본캐 직접(account_direct)
 *   4) 서로 다른 행위의 직무가 함께 확정되면 복합 업무로 하위 업무 분리(split)
 *   5) 상위 계정 offline·연결대기·상태 미확인이면 자동 배정하지 않음(WAITING)
 *   8) 모호하면 WAITING(ambiguous_role), 조정자는 pickle1(운영총괄)
 * 정책·레지스트리 버전이 맞지 않으면 모든 신규 배정을 WAITING(policy_mismatch)으로 둔다(A02, fail closed).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HQV6RoleRouter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var COORDINATOR = 'pickle1';
  var READY_STATUS = ['online', 'busy', 'idle', 'meeting', 'approval', 'reporting', 'review'];

  function norm(text) {
    return String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function hits(body, words) {
    return (words || []).filter(function (w) { return body.indexOf(norm(w)) >= 0; });
  }

  /* 프로필 파일과 실제 편제·활성 정책을 대조한다. 하나라도 어긋나면 ok=false. */
  function loadProfiles(profileDoc, roster, activePolicy) {
    var errors = [];
    var doc = profileDoc || {};
    var policy = doc.policy || {};
    var active = activePolicy || {};
    if (!active.version || !active.commit) errors.push('active_policy_missing');
    else {
      if (policy.version !== active.version) errors.push('policy_version_mismatch');
      if (policy.commit !== active.commit) errors.push('policy_commit_mismatch');
    }
    var expected = {};
    var accounts = (roster && roster.accounts) || [];
    if (!accounts.length) errors.push('registry_empty');
    accounts.forEach(function (a) {
      (a.roles || []).forEach(function (r) { expected[r.id] = a.id; });
    });
    var byRole = {};
    (doc.profiles || []).forEach(function (p) {
      if (!p || !p.role_id) { errors.push('profile_without_role_id'); return; }
      if (byRole[p.role_id]) errors.push('duplicate_profile:' + p.role_id);
      if (!(p.role_id in expected)) errors.push('profile_not_in_registry:' + p.role_id);
      else if (expected[p.role_id] !== p.parent_account) errors.push('parent_mismatch:' + p.role_id);
      if (!p.signals || !(p.signals.actions || []).length || !(p.signals.domains || []).length) errors.push('signals_missing:' + p.role_id);
      byRole[p.role_id] = p;
    });
    Object.keys(expected).forEach(function (id) { if (!byRole[id]) errors.push('profile_missing:' + id); });
    return {
      ok: errors.length === 0,
      errors: errors,
      policyVersion: policy.version || null,
      profilesVersion: doc.profiles_version || null,
      owner: roster && roster.owner ? roster.owner.id : null,
      accounts: accounts.map(function (a) { return a.id; }),
      byRole: byRole,
      list: (doc.profiles || []).slice(),
    };
  }

  function score(profile, body) {
    var a = hits(body, profile.signals.actions);
    var d = hits(body, profile.signals.domains);
    return { role_id: profile.role_id, account: profile.parent_account, actions: a, domains: d,
      confident: a.length > 0 && d.length > 0, score: a.length + d.length };
  }

  function base(loaded) {
    return { policy_version: loaded && loaded.policyVersion, role_profile_version: loaded && loaded.profilesVersion };
  }

  function waiting(loaded, reason, waitingFor, extra) {
    var out = base(loaded);
    out.decision = 'waiting';
    out.status = 'WAITING';
    out.wait_reason = reason;
    out.waiting_for = waitingFor;
    out.assigned_account = null;
    out.assigned_role = null;
    for (var k in extra || {}) out[k] = extra[k];
    return out;
  }

  function assigned(loaded, roleId, account, why, extra) {
    var out = base(loaded);
    out.decision = 'assigned';
    out.status = 'QUEUED'; // 배정만. 수신(ACKNOWLEDGED)·착수(RUNNING)는 실제 증거가 와야 전이된다.
    out.assigned_account = account;
    out.assigned_role = roleId;
    out.executing_account = null;
    out.executing_role = null;
    out.reason = why;
    for (var k in extra || {}) out[k] = extra[k];
    return out;
  }

  function ready(status) {
    return READY_STATUS.indexOf(String(status || '')) >= 0;
  }

  /*
   * request: { text, explicitRole?, account? }  — account 는 본캐 지정(예: 'claude')
   * context: { accountStatus: { gpt:'online', ... } } — 화면/서버가 실제로 받은 상태. 없으면 미확인으로 본다.
   */
  function route(loaded, request, context) {
    request = request || {};
    context = context || {};
    if (!loaded || !loaded.ok) {
      return waiting(loaded, 'policy_mismatch', COORDINATOR, { errors: loaded ? loaded.errors : ['not_loaded'] });
    }
    var status = context.accountStatus || {};
    var account = request.account ? String(request.account).replace(/^@/, '').toLowerCase() : null;
    if (account && account === loaded.owner) {
      return { decision: 'rejected', reason: 'owner_not_assignable', policy_version: loaded.policyVersion };
    }
    if (account && loaded.accounts.indexOf(account) < 0) {
      return { decision: 'rejected', reason: 'unknown_account', account: account, policy_version: loaded.policyVersion };
    }
    function gate(roleId, acct, why, extra) {
      if (!ready(status[acct])) {
        return waiting(loaded, status[acct] ? 'account_unavailable' : 'account_status_unknown', acct,
          { candidate_role: roleId, account_status: status[acct] || 'unknown' });
      }
      return assigned(loaded, roleId, acct, why, extra);
    }

    // 1) 명시 역할: 요청 필드 또는 제목 접두 [role_id]
    var tag = /^\s*\[([a-z0-9._-]{2,40})\]/.exec(String(request.text || ''));
    var explicit = request.explicitRole || (tag && tag[1].indexOf('.') > 0 ? tag[1] : null);
    if (explicit) {
      var p = loaded.byRole[explicit];
      if (!p) return { decision: 'rejected', reason: 'unknown_role', role_id: explicit, policy_version: loaded.policyVersion };
      if (account && p.parent_account !== account) {
        return waiting(loaded, 'account_role_conflict', COORDINATOR, { candidate_role: explicit, requested_account: account });
      }
      return gate(explicit, p.parent_account, 'explicit_role');
    }

    var body = norm(request.text);
    if (!body) return { decision: 'rejected', reason: 'empty_request', policy_version: loaded.policyVersion };
    var pool = loaded.list.filter(function (pr) { return !account || pr.parent_account === account; });
    var scored = pool.map(function (pr) { return score(pr, body); })
      .sort(function (a, b) { return b.score - a.score || a.role_id.localeCompare(b.role_id); });
    var confident = scored.filter(function (s) { return s.confident; });
    var candidates = scored.filter(function (s) { return s.score > 0; }).slice(0, 5);

    if (!confident.length) {
      // 3) 본캐 지정된 일반 질의는 본캐가 직접 처리 가능. 지정 없으면 조정 대기.
      if (account) {
        var direct = gate(null, account, 'account_direct_general', { candidates: candidates });
        if (direct.decision === 'assigned') direct.decision = 'account_direct';
        return direct;
      }
      return waiting(loaded, 'ambiguous_role', COORDINATOR, { candidates: candidates });
    }
    if (confident.length === 1) return gate(confident[0].role_id, confident[0].account, 'action_and_domain', { evidence: confident[0] });

    // 여러 직무가 확정 신호를 가짐. 같은 행위를 같은 대상에 하려는 직무끼리(행위·대상 모두 겹침)는 경쟁 관계라
    // 점수가 같으면 모호(WAITING), 아니면 높은 쪽만 남긴다. 경쟁하지 않는 직무는 복합 업무의 하위 업무로 나눈다.
    function shares(x, y, key) { return x[key].some(function (w) { return y[key].indexOf(w) >= 0; }); }
    function rival(x, y) { return shares(x, y, 'actions') && shares(x, y, 'domains'); }
    var top = confident[0];
    if (confident.slice(1).some(function (s) { return rival(top, s) && s.score === top.score; })) {
      return waiting(loaded, 'ambiguous_role', account || COORDINATOR, { candidates: candidates });
    }
    var distinct = [];
    confident.forEach(function (s) {
      if (!distinct.some(function (d) { return rival(d, s); })) distinct.push(s);
    });
    if (distinct.length === 1) return gate(top.role_id, top.account, 'action_and_domain', { evidence: top });

    // 4) 복합 업무: 상위 업무 아래 하위 업무로 분리. 각 하위 업무도 계정 상태 게이트를 따로 거친다.
    var parentAccount = account || top.account;
    var subtasks = distinct.map(function (s) {
      var r = gate(s.role_id, s.account, 'action_and_domain', { evidence: s });
      return r;
    });
    var out = base(loaded);
    out.decision = 'split';
    out.status = 'QUEUED';
    out.assigned_account = parentAccount;
    out.assigned_role = null;
    out.synthesizer = parentAccount; // 본캐가 결과 종합
    out.subtasks = subtasks;
    return out;
  }

  return Object.freeze({ loadProfiles: loadProfiles, route: route, norm: norm, READY_STATUS: READY_STATUS.slice() });
});
