/* V5.4.7 UI layer — camera (zoom/pan/reset), safe-area glass dock, compact labels.
   Pure camera math plus static contract checks on the shipped files. */
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const v5 = require('../js/hq-single-office-v5.js');
const nav = require('../js/hq-single-nav-v5.js');
const layout = require('../assets/office/backgrounds/single/layout.json');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const css = read('css/hq-single-office-v5.css');
const html = read('index.html');
const js = read('js/hq-single-office-v5.js');

test('V5.4.7 camera: clamped scale and a cover mode that never changes the 4:3 source', () => {
  assert.equal(v5.clampScale(0.2), 1);
  assert.equal(v5.clampScale(9), 3.2);
  assert.equal(v5.clampScale(NaN), 1);
  const s = v5.coverScale(1280, 800, 1002, 752);
  assert.ok(s > 1.27 && s < 1.29, String(s));
  const portrait = v5.coverScale(390, 844, 358, 268.5);
  assert.ok(Math.abs(portrait - 844 / 268.5) < 0.01, String(portrait));
  assert.equal(v5.coverScale(390, 4000, 358, 268.5), 3.2, 'portrait is clamped, never unbounded');
  assert.equal(v5.coverScale(0, 0, 100, 75), 1, 'unknown viewport keeps the fit view');
});

test('V5.4.7 camera: zoom keeps the point under the cursor fixed', () => {
  const cam = { scale: 1, x: 0, y: 0 };
  const next = v5.zoomAt(cam, 2, 100, -40);
  assert.equal(next.scale, 2);
  assert.equal(next.x, -100);
  assert.equal(next.y, 40);
  const at = (c, fx, fy) => ({ x: c.x + fx * c.scale, y: c.y + fy * c.scale });
  assert.deepEqual(at(next, 100, -40), at(cam, 100, -40));
  const floor = v5.zoomAt({ scale: 2, x: -50, y: 10 }, 0.1, 30, 30);
  assert.equal(floor.scale, 1);
  assert.ok(Number.isFinite(floor.x) && Number.isFinite(floor.y));
});

test('V5.4.7 camera: pan is limited to the zoomed picture', () => {
  assert.deepEqual(v5.panLimits(1280, 800, 1002, 752, 1), { x: 0, y: 0 });
  assert.deepEqual(v5.panLimits(1280, 800, 1002, 752, 2), { x: 362, y: 352 });
  assert.deepEqual(v5.clampPan({ x: 9999, y: -9999 }, 1280, 800, 1002, 752, 2), { x: 362, y: -352 });
  assert.deepEqual(v5.clampPan({}, 1280, 800, 1002, 752, 2), { x: 0, y: 0 });
  const l = v5.panLimits(390, 844, 358, 268.5, 3.2);
  assert.ok(l.x > 0 && l.y > 0);
});

test('V5.4.7 shell keeps one 4:3 frame, a camera layer and a safe-area glass dock', () => {
  assert.match(css, /#v5Stage\{[^}]*aspect-ratio:4\/3/);
  assert.ok(!/aspect-ratio:(?!4\/3)/.test(css), 'no other aspect ratio is forced');
  assert.ok(!/transform:scale\(1\.\d+,\s*1\.\d+\)/.test(css), 'no non-uniform scale');
  assert.match(css, /#v5Camera\{[^}]*transform-origin:50% 50%/);
  assert.match(css, /#v5Camera\{[^}]*will-change:transform/);
  for (const id of ['#v5DockTop', '#v5DockBottom']) {
    const rule = css.match(new RegExp(id.replace('#', '\\#') + '\\{[^}]*\\}'))[0];
    const px = [...rule.matchAll(/\+ (\d+)px/g)].map((m) => Number(m[1]));
    assert.ok(px.length >= 2, id + ' declares top/bottom or right insets');
    for (const n of px) assert.ok(n >= 16 && n <= 24, id + ' inset ' + n);
    assert.match(rule, /env\(safe-area-inset-/);
  }
  assert.match(css, /#v5MapViewport\{[^}]*touch-action:none/);
  assert.match(css, /backdrop-filter:blur\(/);
  // The released scrollable camera bar is gone: one camera owns zoom (dead CSS remnants are allowed).
  assert.ok(!/v54-camera/.test(js), 'no duplicate camera bar code');
  assert.match(css, /#v5DockTop\{[^}]*env\(safe-area-inset-/);
  for (const id of ['v5Camera', 'v5MapViewport', 'v5Frame', 'v5Stage', 'v5DockTop', 'v5DockBottom', 'v5Chat', 'v5MenuBtn', 'v5DailyBtn', 'v5ZoomIn', 'v5ZoomOut', 'v5ModeToggle', 'v5Reset', 'v5Living', 'v5Level']) {
    assert.ok(html.includes('id="' + id + '"'), 'missing #' + id);
  }
  for (const id of ['v5ZoomIn', 'v5ZoomOut', 'v5ModeToggle', 'v5Reset', 'v5MenuBtn', 'v5DailyBtn', 'v5Chat']) {
    const tag = html.match(new RegExp('<button[^>]*id="' + id + '"[^>]*>'))[0];
    assert.match(tag, /aria-label="[^"]+"/, id + ' needs a label');
  }
  assert.match(html, /id="v5ModeToggle"[^>]*aria-pressed="false"/);
});

test('V5.4.7 keeps the released store wiring and workspace panels', () => {
  assert.match(js, /HQWorkspace\.open\('personalChat','all'\)/);
  assert.match(js, /HQWorkspace\.open\('personal','all'\)/);
  assert.match(js, /HQWorkspace\.open\('daily','personal'\)/);
  assert.match(js, /function openDetail/);
  assert.match(js, /HQPlushOffice/);
  assert.match(js, /onWheel/);
  assert.match(js, /pointerdown/);
  assert.equal(typeof v5.zoneView, 'function');
  assert.equal(typeof v5.arrivalSlot, 'function');
});

test('V5.4.7 released layout: 13 actors, measured waypoints, no crossing edges', () => {
  assert.match(String(layout.version), /^5\./);
  assert.equal(layout.approved, true);
  assert.equal(layout.actors.length, 13);
  assert.equal(new Set(layout.actors.map((a) => a.image)).size, 13);
  assert.ok(layout.waypoints.length >= 14);
  assert.ok(layout.edges.length >= 16);
  assert.deepEqual(nav.build(layout).blocked, []);
  assert.ok(layout.actors.every((a) => a.h <= 0.104), 'characters stay inside the measured 20% reduction');
  assert.ok(layout.zones.length >= 6);
  for (const z of layout.zones) assert.ok(v5.zoneView(z.action) || z.action === 'rest', z.action);
});
