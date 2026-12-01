'use strict';
// V6 오피스맵 바닥 슬롯(layout-slots.json) 계약 검증.
// 스펙: 비서실 rnd #666 — 총 57석, 슬롯은 의자가 아닌 '바닥에 서는 자리',
// 같은 줄 간격 1440px 기준 90px 이상, 필수 필드 id/zone/x/y/facing/capacity/kind.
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
  entry: 2, ceo: 2, ops: 2, work: 15, main_conf: 8,
  small_a: 4, small_b: 4, cafe: 6, lounge: 6, archive: 2, corridor: 6,
};
const FACINGS = ['front', 'back', 'left', 'right'];
const KINDS = ['work', 'meeting', 'cafe', 'rest', 'talk', 'entry'];
const ZONE_KIND = {
  entry: ['entry'], main_conf: ['meeting'], small_a: ['meeting'], small_b: ['meeting'],
  cafe: ['cafe'], lounge: ['rest'], archive: ['work'],
};

const slots = doc.slots;
const px = (s) => [s.x * W, s.y * H];

test('슬롯은 정확히 57개이고 존별 수량이 스펙과 같다', () => {
  assert.equal(slots.length, 57);
  assert.equal(doc.slotCount, 57);
  const counts = {};
  for (const s of slots) counts[s.zone] = (counts[s.zone] || 0) + 1;
  assert.deepEqual(counts, EXPECT_COUNTS);
  assert.deepEqual(doc.zoneCounts, EXPECT_COUNTS);
  assert.equal(Object.values(EXPECT_COUNTS).reduce((a, b) => a + b, 0), 57);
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
  assert.equal(ids.size, 57);
});

test('같은 줄(|dy|<=30px) 슬롯은 1440 기준 90px 이상 떨어져 있다', () => {
  const rows = [];
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i], b = slots[j];
      const [ax, ay] = px(a), [bx, by] = px(b);
      const dy = Math.abs(ay - by);
      const dxRef = (Math.abs(ax - bx) / W) * REF;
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

test('업무존 15석 = 책상 옆 11명 + 잡담 4, 대회의실 = 리드 7 + 발표 1', () => {
  const work = slots.filter((s) => s.zone === 'work');
  const desk = work.filter((s) => s.kind === 'work');
  const talk = work.filter((s) => s.kind === 'talk');
  assert.equal(desk.length, 11);
  assert.equal(talk.length, 4);
  const members = desk.map((s) => s.member);
  assert.ok(members.every(Boolean), '책상 슬롯에는 member가 있어야 한다');
  assert.equal(new Set(members).size, 11, '책상 슬롯 담당자 중복');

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

test('배경 3장이 문서에 모두 등록되어 있고 경로가 실재한다', () => {
  for (const key of ['morning', 'day', 'evening']) {
    const rel = doc.backgrounds[key];
    assert.ok(rel, `배경 ${key} 누락`);
    assert.ok(fs.existsSync(path.join(__dirname, '..', rel)), `배경 파일 없음: ${rel}`);
  }
});
