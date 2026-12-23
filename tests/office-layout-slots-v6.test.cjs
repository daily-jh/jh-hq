'use strict';
// V6 오피스맵 바닥 슬롯(layout-slots.json) 계약 검증.
// 스펙: 비서실 rnd #666 — 총 59석(58석 + #694 사내카페 고정 NPC '바리스타' 1석),
// 업무존은 바닥 자리, 회의실·카페·라운지는 그림 속 의자 자리, 같은 줄 간격 1440px 기준 90px 이상,
// 필수 필드 id/zone/x/y/facing/capacity/kind.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FILE = path.join(__dirname, '..', 'assets', 'office', 'layout-slots.json');
const doc = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const W = doc.coordinateSpace.width;      // 1448
const H = doc.coordinateSpace.height;     // 1086
const REF = 1440;                         // 간격 기준 폭
const ROW_TOL_PX = 30;                    // 이 정도 높이 차면 같은 줄로 본다
const ROW_MIN_REF = 90;                   // 1440 기준 같은 줄 최소 간격
const MIN_GAP_PX = 60;                    // 서로 다른 줄 포함 최소 이격(스프라이트 겹침 방지)

const EXPECT_COUNTS = {
  entry: 2, ceo: 2, ops: 2, work: 16, main_conf: 8,
  small_a: 4, small_b: 4, cafe: 7, lounge: 6, archive: 2, corridor: 6,
};
const FACINGS = ['front', 'back', 'left', 'right'];
const KINDS = ['work', 'meeting', 'cafe', 'rest', 'talk', 'entry', 'npc'];
const ZONE_KIND = {
  entry: ['entry'], main_conf: ['meeting'], small_a: ['meeting'], small_b: ['meeting'],
  cafe: ['cafe', 'npc'], lounge: ['rest'], archive: ['work'],
};
/* 카페 카운터는 bbox가 주문 손님 자리(cafe.order.*)와 직원 자리(npc.barista)를 함께 덮는다.
   손님은 카운터 앞, 바리스타는 카운터 뒤에 서는 의도된 배치라 이 bbox만 예외로 둔다(NPC 슬롯 테스트에서 따로 확인). */
/* 대회의실 테이블 bbox는 기울어진 타원을 감싼 직사각형이라 모서리에 의자 두 개가 들어온다 — 앉는 자리만 예외. */
const OBSTACLE_EXCEPT = { 'cafe_counter': ['cafe.order.1', 'cafe.order.2', 'npc.barista'], 'main_conf_table': ['conf.lead.6', 'conf.lead.2', 'conf.lead.5'] };

const slots = doc.slots;
const px = (s) => [s.x * W, s.y * H];

test('슬롯은 정확히 59개이고 존별 수량이 스펙과 같다', () => {
  assert.equal(slots.length, 59);
  assert.equal(doc.slotCount, 59);
  const counts = {};
  for (const s of slots) counts[s.zone] = (counts[s.zone] || 0) + 1;
  assert.deepEqual(counts, EXPECT_COUNTS);
  assert.deepEqual(doc.zoneCounts, EXPECT_COUNTS);
  assert.equal(Object.values(EXPECT_COUNTS).reduce((a, b) => a + b, 0), 59);
});

test('모든 슬롯이 필수 필드를 갖고 값이 유효하다', () => {
  const ids = new Set();
  for (const s of slots) {
    for (const k of ['id', 'zone', 'x', 'y', 'facing', 'capacity', 'kind']) {
      assert.ok(k in s, `${s.id || '?'}: 필수 필드 ${k} 없음`);
    }
    assert.ok(typeof s.id === 'string' && /^[a-z][a-zA-Z0-9._-]*$/.test(s.id), `id 형식: ${s.id}`);
    assert.ok(!ids.has(s.id), `id 중복: ${s.id}`);
    ids.add(s.id);
    assert.ok(s.zone in EXPECT_COUNTS, `${s.id}: 알 수 없는 zone ${s.zone}`);
    assert.ok(s.x > 0 && s.x < 1, `${s.id}: x 범위`);
    assert.ok(s.y > 0 && s.y < 1, `${s.id}: y 범위`);
    assert.ok(FACINGS.includes(s.facing), `${s.id}: facing ${s.facing}`);
    assert.equal(s.capacity, 1, `${s.id}: capacity`);
    assert.ok(KINDS.includes(s.kind), `${s.id}: kind ${s.kind}`);
    assert.ok(ZONE_KIND[s.zone] ? ZONE_KIND[s.zone].includes(s.kind)
      : ['work', 'talk'].includes(s.kind), `${s.id}: zone/kind 불일치 ${s.zone}/${s.kind}`);
  }
  assert.equal(ids.size, 59);
});

test('같은 줄(|dy|<=30px) 슬롯은 1440 기준 90px 이상 떨어져 있다', () => {
  const rows = [];
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i], b = slots[j];
      const [ax, ay] = px(a), [bx, by] = px(b);
      const dy = Math.abs(ay - by);
      const dxRef = (Math.abs(ax - bx) / W) * REF;
      /* 회의실 의자는 그림 속 간격을 따른다: 얼굴이 가려지지 않을 만큼(40px)만 떨어지면 된다. */
      if (a.zone === b.zone && ['main_conf', 'small_a', 'small_b'].includes(a.zone)) {
        assert.ok(Math.hypot(ax - bx, ay - by) >= 40, `회의실 의자 겹침: ${a.id} ~ ${b.id}`);
        continue;
      }
      if (dy <= ROW_TOL_PX) {
        rows.push({ a: a.id, b: b.id, dxRef: +dxRef.toFixed(1) });
        assert.ok(dxRef >= ROW_MIN_REF,
          `같은 줄 간격 부족: ${a.id} ~ ${b.id} = ${dxRef.toFixed(1)}px(1440 기준)`);
      }
      const gap = Math.hypot(ax - bx, ay - by);
      assert.ok(gap >= MIN_GAP_PX, `슬롯 겹침: ${a.id} ~ ${b.id} = ${gap.toFixed(1)}px`);
    }
  }
  assert.ok(rows.length >= 20, '같은 줄 쌍이 너무 적다 — 좌표 배치를 확인');
});

test('업무존 16석 = 자기 자리 12명(뮤즈는 창가) + 잡담 4, 대회의실 = 리드 7 + 발표 1', () => {
  const work = slots.filter((s) => s.zone === 'work');
  const desk = work.filter((s) => s.kind === 'work');
  const talk = work.filter((s) => s.kind === 'talk');
  assert.equal(desk.length, 12);
  assert.equal(talk.length, 4);
  const members = desk.map((s) => s.member);
  assert.ok(members.every(Boolean), '책상 슬롯에는 member가 있어야 한다');
  assert.equal(new Set(members).size, 12, '책상 슬롯 담당자 중복');

  const conf = slots.filter((s) => s.zone === 'main_conf');
  assert.equal(conf.length, 8);
  assert.equal(conf.filter((s) => s.id === 'conf.presenter').length, 1);
  const leads = conf.filter((s) => s.id !== 'conf.presenter').map((s) => s.member).filter(Boolean);
  assert.equal(leads.length, 7);
  assert.equal(new Set(leads).size, 7, '리드 좌석 담당자 중복');
});

test('모든 슬롯이 배경 안쪽(가장자리 2% 여백)에 있다', () => {
  for (const s of slots) {
    assert.ok(s.x > 0.02 && s.x < 0.98, `${s.id}: x 여백`);
    assert.ok(s.y > 0.02 && s.y < 0.98, `${s.id}: y 여백`);
  }
});

test('사람이 쓰는 슬롯은 책상·서가·테이블 bbox 밖에 선다 (QA P1)', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'office', 'backgrounds', 'single', 'layout.json'), 'utf8'));
  const bad = [];
  for (const s of slots) {
    for (const ob of layout.obstacles) {
      const allowed = OBSTACLE_EXCEPT[ob.id] || [];
      if (allowed.includes(s.id)) continue;
      const [x1, y1, x2, y2] = ob.bbox;
      if (s.x > x1 && s.x < x2 && s.y > y1 && s.y < y2) bad.push(`${s.id} ∈ ${ob.id}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('사내카페 고정 NPC(바리스타) 슬롯: 1석·카운터 뒤·주문 슬롯과 90px 이상 (rnd #694)', () => {
  const npc = slots.filter((s) => s.kind === 'npc');
  assert.equal(npc.length, 1, 'NPC 슬롯은 1개');
  const barista = npc[0];
  assert.equal(barista.id, 'npc.barista');
  assert.equal(barista.zone, 'cafe');
  assert.equal(barista.npc, 'barista');
  assert.equal(barista.facing, 'front');
  /* 카운터(직원 쪽) 뒤 — 카운터 bbox 안이고 주문 손님(y≈0.84~0.87)보다 뒤쪽(y 작음) */
  const counter = { x1: 0.02, y1: 0.6, x2: 0.295, y2: 0.85 };
  assert.ok(barista.x > counter.x1 && barista.x < counter.x2 && barista.y > counter.y1 && barista.y < counter.y2, '카운터 뒤가 아님');
  for (const id of ['cafe.order.1', 'cafe.order.2']) {
    const t = slots.find((s) => s.id === id);
    const d = Math.hypot((barista.x - t.x) * W, (barista.y - t.y) * H);
    assert.ok(d >= 90, `${id} 와 ${d.toFixed(1)}px — 90px 이상 필요`);
  }
  /* NPC 자리는 사람 배정(카페 정원 6)에 포함되지 않는다 — core 테스트에서 확인 */
  assert.equal(doc.zoneCounts.cafe, 7);
});

test('배경 3장이 문서에 모두 등록되어 있고 경로가 실재한다', () => {
  for (const key of ['morning', 'day', 'evening']) {
    const rel = doc.backgrounds[key];
    assert.ok(rel, `배경 ${key} 누락`);
    assert.ok(fs.existsSync(path.join(__dirname, '..', rel)), `배경 파일 없음: ${rel}`);
  }
});

test('방 안 슬롯(라운지·카페·대회의실·자료실·대표실)은 그 방 영역 안에 있다', () => {
  const zones = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'office', 'backgrounds', 'single', 'layout.json'), 'utf8')).zones.map((z) => [z.id, z.bbox]));
  const room = { lounge: 'zone_lounge', cafe: 'zone_cafe', main_conf: 'zone_main_conf', archive: 'zone_archive', ceo: 'zone_ceo' };
  const tol = 0.02;
  const bad = doc.slots.filter((s) => room[s.zone]).filter((s) => {
    const b = zones[room[s.zone]];
    return s.x < b[0] - tol || s.x > b[2] + tol || s.y < b[1] - tol || s.y > b[3] + tol;
  }).map((s) => s.id);
  assert.deepEqual(bad, [], '방 밖에 놓인 슬롯: ' + bad.join(', '));
});
