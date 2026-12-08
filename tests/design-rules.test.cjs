// DESIGN.md token table must match the CSS that actually wins (hq-design-v63 + hq-common-v618).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

function tokens(css, selector) {
  const out = {};
  const re = new RegExp(selector.replace(/[[\]().=]/g, '\\$&') + '\\s*\\{([^}]*)\\}', 'g');
  let m;
  while ((m = re.exec(css))) for (const d of m[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+)/g)) out[d[1]] = d[2].trim();
  return out;
}

test('DESIGN.md token table matches live CSS values', () => {
  const css = read('css/hq-design-v63.css') + read('css/hq-common-v618.css');
  const light = tokens(css, 'html.hq-shell56');
  const dark = tokens(css, 'html.hq-shell56[data-theme=dark]');
  const rows = [...read('DESIGN.md').matchAll(/^\| `(--[a-z0-9-]+)` \| `([^`]+)` \| `([^`]+)` \|/gm)];
  assert.ok(rows.length >= 12, 'token table present');
  for (const [, name, l, d] of rows) {
    assert.strictEqual(light[name], l, name + ' light');
    assert.strictEqual(dark[name], d, name + ' dark');
  }
});

test('design-v63 loads after the office core bundle so its tokens win', () => {
  const html = read('index.html');
  assert.ok(html.indexOf('css/hq-design-v63.css') > html.indexOf('css/hq-office-core-v6.css'));
});
