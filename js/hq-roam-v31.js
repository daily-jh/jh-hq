/*!
 * HQ Auto Roam v3.1 — "살아 있는 오피스" 자율 행동 결정 (순수 함수)
 *
 *  이 파일은 무엇을 할지'만' 정한다. DOM·좌표 이동·포즈 재생은 js/hq-engine.js 가 한다.
 *  브라우저 없이도 계산할 수 있게 순수 함수로 두어, 자율 이동 회귀 테스트가 같은 규칙을 검사한다.
 *
 *  규칙
 *   · 실제 업무 상태(meeting·approval·reporting·검수)와 검증된 이벤트가 걸린 캐릭터는 산책시키지 않는다.
 *   · 오프라인·연결대기 캐릭터는 움직이지 않는다(자리에 앉은 채 흐리게).
 *   · 좌석은 한 번에 한 명만 — 이미 누가 앉았거나 이동 중인 좌석, 예약된 좌석은 고르지 않는다.
 *   · 한 번에 한 명씩(같은 층), 5~12초 간격으로 출발하고 8~18초 머문 뒤 데스크로 돌아간다.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HQAutoRoam = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MIN_GAP_MS = 5000;
  var MAX_GAP_MS = 12000;
  var MIN_DWELL_MS = 8000;
  var MAX_DWELL_MS = 18000;
  var MAX_ROAMERS = 2;          // 같은 층에서 동시에 돌아다니는 수

  /* 산책 자격 — 실제 업무·회의·승인·검증 이벤트가 걸린 캐릭터는 제외한다. */
  function eligible(a) {
    if (!a) return false;
    var st = String(a.status || '');
    if (['online','idle','away'].indexOf(st) < 0) return false;
    if (st === 'meeting' || st === 'approval' || st === 'reporting' || st === 'review') return false;
    if (a.evidence === 'verified') return false;
    if (a.seatKind === 'meeting') return false;
    if (!a.seated) return false;
    if (a.roam) return false;
    if (Number(a.queue) > 0 || a.trans) return false;
    return true;
  }

  /* 산책 목적지 후보 — 라운지·카페·리셉션처럼 앉아서 쉴 수 있는 좌석만 쓴다. */
  function freeSeats(ctx) {
    var out = [];
    var taken = ctx.occupied || {};
    var reserved = ctx.reserved || {};
    (ctx.seats || []).forEach(function (s) {
      if (!s || !s.id) return;
      var kind = String(s.kind || '');
      if (kind !== 'rest' && kind !== 'reception') return;
      if (taken[s.id] || reserved[s.id]) return;
      out.push(s);
    });
    return out;
  }

  /**
   * 다음에 산책시킬 캐릭터와 목적지 하나를 고른다.
   * ctx: { agents:[{id,status,seated,queue,trans,roam,seatKind,evidence,seatId}],
   *        seats:[{id,kind,label}], occupied:{seatId:actorId}, reserved:{seatId:actorId},
   *        roaming:Number, rand:Number }
   */
  function pick(ctx) {
    if (!ctx) return null;
    if (Number(ctx.roaming) >= MAX_ROAMERS) return null;
    var cands = (ctx.agents || []).filter(eligible);
    if (!cands.length) return null;
    var seats = freeSeats(ctx);
    if (!seats.length) return null;
    var r = typeof ctx.rand === 'function' ? ctx.rand() : Number(ctx.rand) || 0;
    var r2 = typeof ctx.rand === 'function' ? ctx.rand() : (r * 7.13) % 1;
    /* 자기 자리로 돌아가는 산책은 의미가 없다 — 자기 좌석은 목적지에서 뺀다. */
    var pool = seats.filter(function (s) { return true; });
    for (var i = 0; i < cands.length; i++) {
      var a = cands[(Math.floor(r * cands.length) + i) % cands.length];
      var mine = pool.filter(function (s) { return s.id !== a.seatId; });
      var use = mine.length ? mine : pool;
      if (!use.length) continue;
      var s = use[Math.floor(r2 * use.length) % use.length];
      return { agentId: a.id, seatId: s.id, label: s.label || s.id, kind: s.kind || 'rest' };
    }
    return null;
  }

  function nextDelay(r) {
    var v = typeof r === 'function' ? r() : Number(r) || 0;
    v = v < 0 ? 0 : (v > 0.999 ? 0.999 : v);
    return Math.round(MIN_GAP_MS + v * (MAX_GAP_MS - MIN_GAP_MS));
  }

  function dwell(r) {
    var v = typeof r === 'function' ? r() : Number(r) || 0;
    v = v < 0 ? 0 : (v > 0.999 ? 0.999 : v);
    return Math.round(MIN_DWELL_MS + v * (MAX_DWELL_MS - MIN_DWELL_MS));
  }

  /* 이동 벡터 → 걷기 프레임. 화면 y 는 아래로 증가하므로 vy>0 이 '정면', vy<0 이 '뒷면'. */
  function walkPose(dx, dy, ar) {
    var ratio = Number(ar) > 0 ? Number(ar) : 1;
    var vx = Number(dx || 0) * ratio;
    var vy = Number(dy || 0);
    if (Math.abs(vy) > Math.abs(vx) * 0.85) return vy > 0 ? 'walk/walk-front-01' : 'walk/walk-back-01';
    return vx < 0 ? 'walk/walk-left-01' : 'walk/walk-right-01';
  }

  return Object.freeze({
    VERSION: '3.1.0',
    MIN_GAP_MS: MIN_GAP_MS,
    MAX_GAP_MS: MAX_GAP_MS,
    MIN_DWELL_MS: MIN_DWELL_MS,
    MAX_DWELL_MS: MAX_DWELL_MS,
    MAX_ROAMERS: MAX_ROAMERS,
    eligible: eligible,
    freeSeats: freeSeats,
    pick: pick,
    nextDelay: nextDelay,
    dwell: dwell,
    walkPose: walkPose
  });
});
