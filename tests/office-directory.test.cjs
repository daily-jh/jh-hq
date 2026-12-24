const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname,'..',file),'utf8').replace(/\r\n/g,'\n');

test('Directory and camera source match the deployed office bundle',()=>{
  const core = read('js/hq-office-core-v6.js');
  for (const [file,start,end] of [
    ['hq-office-v6-live.js','  function locate(id)', '  function openPicker('],
    ['hq-single-office-v5.js'," stage.addEventListener('hq:locate'",' function add(key,label,fn)'],
    ['hq-office-v6.js','      var blink = pose', '      self.setSprite(s, url)']
  ]) {
    const src = read('js/'+file);
    const first = src.indexOf(start), last = src.indexOf(end,first);
    assert.ok(first>=0 && last>first && core.includes(src.slice(first,last)),file);
  }
  const css = read('css/hq-office-v6.css').split('/* Character directory and map emphasis */')[1];
  assert.ok(css && read('css/hq-office-core-v6.css').includes(css.trim()));
});

test('Every directory desk has a named prop with an existing local image',()=>{
  const source = read('js/hq-office-v6-live.js');
  const kit = source.match(/var kit = \{([^}]+)\}/)[1];
  const props = new Map(Array.from(kit.matchAll(/'?([\w.]+)'?:'([\w-]+)'/g),m=>[m[1],m[2]]));
  const desks = JSON.parse(read('assets/office/layout-slots.json')).slots.filter(s=>s.member && s.kind==='work');
  assert.ok(desks.length>=14);
  for(const desk of desks) {
    assert.ok(props.has(desk.member),desk.member);
    assert.ok(fs.existsSync(path.join(__dirname,'../assets/plush-v3/props',props.get(desk.member)+'.webp')));
  }
});
