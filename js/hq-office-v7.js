/* V7 office map: one coordinate system for floor, furniture, seats and characters.
 * Seats are computed from the furniture they belong to, so a character can never
 * drift off its chair. Daily routine (출근·업무·커피·점심·회의·잡담·퇴근·야간 당직)
 * is decorative ("연출") and never overrides or writes real work status. */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HQOfficeV7 = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var W = 1600, H = 1000, CELL = 20, SPR = 118; // SPR: rendered size of a 512px character canvas
  var BASE = 'assets/plush-v3/';

  /* ---------- cast ---------- */
  var CAST = [
    { id: 'jihun', name: '지훈', art: 'jihun', lead: true, team: 'ceo', human: true },
    { id: 'gpt', name: 'GPT', art: 'gpt', lead: true, team: 'gpt' },
    { id: 'pickle1', name: '피클1', art: 'pickle1', lead: true, team: 'p1', duty: true },
    { id: 'pickle2', name: '피클2', art: 'pickle2', lead: true, team: 'p2', duty: true },
    { id: 'claude', name: 'Claude', art: 'claude', lead: true, team: 'claude' },
    { id: 'notion', name: 'Notion', art: 'notion', lead: true, team: 'research' },
    { id: 'gemini', name: 'Gemini', art: 'gemini', lead: true, team: 'research' },
    { id: 'gpt.plan', name: '복지기획', art: 'openai-general', parent: 'gpt', team: 'gpt' },
    { id: 'gpt.ux', name: '업무·디자인', art: 'openai-astra', parent: 'gpt', team: 'gpt' },
    { id: 'pickle1.infra', name: '실무지원', art: 'openai-mini', parent: 'pickle1', team: 'p1' },
    { id: 'claude.fe', name: '프론트엔드', art: 'gemini-flash', parent: 'claude', team: 'claude' },
    { id: 'claude.be', name: '백엔드', art: 'gemini-pro', parent: 'claude', team: 'claude' },
    { id: 'pickle2.life', name: '일상지원', art: 'gemini-lite', parent: 'pickle2', team: 'p2' }
  ];

  /* ---------- furniture sprite metrics (from assets/plush-v3/catalogue.json) ---------- */
  var SEAT_ANCHOR = { office_chair: [278, 304], meeting_chair: [256, 337], lounge_chair: [276, 319], bar_stool: [256, 240], sofa_two: [256, 336] };
  var SOFA3 = [[127, 355], [255, 355], [384, 355]];

  /* ---------- world ---------- */
  var ROOMS = [
    { id: 'ceo', name: '대표실', x: 30, y: 84, w: 330, h: 250, floor: 'wood', walls: true, door: { side: 'b', at: 240, w: 70 } },
    { id: 'ops', name: '운영총괄실', x: 380, y: 84, w: 300, h: 250, floor: 'wood', walls: true, door: { side: 'b', at: 200, w: 70 } },
    { id: 'small', name: '소회의실', x: 700, y: 84, w: 310, h: 250, floor: 'carpet', walls: true, door: { side: 'b', at: 236, w: 66 } },
    { id: 'big', name: '대회의실', x: 1030, y: 84, w: 540, h: 330, floor: 'carpet', walls: true, door: { side: 'b', at: 30, w: 80 } },
    { id: 'work', name: '업무 공간', x: 30, y: 354, w: 980, h: 370, floor: 'tile' },
    { id: 'lounge', name: '휴게 라운지', x: 1030, y: 434, w: 540, h: 290, floor: 'rug' },
    { id: 'cafe', name: '사내 카페', x: 30, y: 744, w: 520, h: 226, floor: 'wood2' },
    { id: 'lobby', name: '출입구', x: 570, y: 744, w: 260, h: 226, floor: 'stone' },
    { id: 'archive', name: '자료·인쇄실', x: 850, y: 744, w: 300, h: 226, floor: 'tile2', walls: true, door: { side: 't', at: 20, w: 70 } },
    { id: 'garden', name: '창가 쉼터', x: 1170, y: 744, w: 400, h: 226, floor: 'rug2' }
  ];
  var ENTRANCE = { x: 700, y: 962 };

  var DESKS = [
    // owner, x (desk centre), y (desk front edge)
    ['pickle1', 110, 520], ['pickle1.infra', 228, 520],
    ['gpt.plan', 410, 520], ['gpt.ux', 528, 520],
    ['pickle2', 710, 520], ['pickle2.life', 828, 520],
    ['claude', 110, 690], ['claude.fe', 228, 690], ['claude.be', 346, 690],
    ['notion', 560, 690], ['gemini', 678, 690]
  ];
  var TEAMS = [
    { id: 'p1', name: '피클1팀', x: 76, y: 392 }, { id: 'gpt', name: 'GPT 기획팀', x: 376, y: 392 },
    { id: 'p2', name: '피클2팀', x: 676, y: 392 }, { id: 'claude', name: 'Claude 개발팀', x: 76, y: 562 },
    { id: 'research', name: '리서치팀', x: 526, y: 562 }
  ];

  function item(type, x, y, r, opt) {
    var o = { type: type, x: x, y: y, r: r, dir: (opt && opt.dir) || '000' };
    if (opt) Object.keys(opt).forEach(function (k) { if (k !== 'dir') o[k] = opt[k]; });
    return o;
  }

  function buildWorld() {
    var f = [], seats = [], spots = [];
    function seatFromChair(chair, id, pose, extra) {
      var a = SEAT_ANCHOR[chair.type] || [256, 320];
      var flip = chair.flip ? -1 : 1;
      var s = { id: id, x: chair.x + flip * (a[0] - 256) / 512 * chair.r, y: chair.y - (480 - a[1]) / 512 * chair.r, pose: pose, z: chair.z + 1 };
      if (extra) Object.keys(extra).forEach(function (k) { s[k] = extra[k]; });
      return s;
    }
    // desks: desk in front, chair behind, character between them. All derived from (x, y).
    DESKS.forEach(function (d) {
      var x = d[1], y = d[2], z = y * 10;
      var desk = item('work_desk', x, y, 132, { z: z, block: [x - 54, y - 44, x + 54, y - 2], owner: d[0] });
      var chair = item('office_chair', x - 4, y - 40, 86, { z: z - 30 });
      var mon = item('monitor', x + 36, y - 36, 66, { dir: '090', z: z + 5 });
      f.push(chair, desk, mon);
      var seat = seatFromChair(chair, 'desk:' + d[0], 'work/type', { owner: d[0], kind: 'desk', approach: { x: x - 4, y: y - 62 } });
      seat.y += 6; seat.z = z - 10; seat.tagY = y + 6; // desk hides the legs; nameplate on the desk front
      seats.push(seat);
      spots.push({ id: 'visit:' + d[0], x: x + 48, y: y - 66, pose: 'rest/talk', face: 'left', kind: 'visit', owner: d[0], z: z - 12, approach: { x: x + 48, y: y - 80 } });
    });
    // CEO office
    f.push(item('bookshelf', 80, 170, 130, { z: 1700, block: [44, 120, 116, 172] }));
    f.push(item('bookshelf', 150, 170, 130, { z: 1700, block: [114, 120, 186, 172] }));
    f.push(item('plant', 330, 190, 74, { z: 1900, block: [312, 172, 348, 192] }));
    var ceoChair = item('office_chair', 238, 214, 92, { z: 2140 });
    f.push(ceoChair, item('executive_desk', 240, 262, 168, { z: 2620, block: [170, 212, 310, 262] }));
    var ceoSeat = seatFromChair(ceoChair, 'desk:jihun', 'work/type', { owner: 'jihun', kind: 'desk', approach: { x: 238, y: 196 } });
    ceoSeat.y += 6; ceoSeat.z = 2610; ceoSeat.tagY = 268; seats.push(ceoSeat);
    f.push(item('sofa_two', 90, 318, 120, { z: 3180, block: [44, 290, 140, 318] }));
    // Ops office (GPT)
    f.push(item('whiteboard', 440, 190, 120, { z: 1900, block: [404, 176, 478, 192] }));
    f.push(item('server_rack', 640, 176, 104, { z: 1760, block: [622, 140, 660, 178] }));
    var gptChair = item('office_chair', 540, 214, 92, { z: 2140 });
    f.push(gptChair, item('executive_desk', 542, 262, 168, { z: 2620, block: [472, 212, 612, 262] }));
    f.push(item('monitor', 584, 236, 72, { dir: '090', z: 2640 }));
    var gptSeat = seatFromChair(gptChair, 'desk:gpt', 'work/type', { owner: 'gpt', kind: 'desk', approach: { x: 540, y: 196 } });
    gptSeat.y += 6; gptSeat.z = 2610; gptSeat.tagY = 268; seats.push(gptSeat);
    f.push(item('plant', 410, 318, 70, { z: 3180, block: [394, 300, 426, 318] }));
    // Small meeting room: front-facing table, seats behind it, presenter at the board
    f.push(item('whiteboard', 966, 186, 104, { z: 1860, block: [938, 170, 994, 186] }));
    var st = item('meeting_table', 840, 306, 250, { dir: '090', z: 3060, block: [752, 262, 928, 300] });
    [780, 840, 900].forEach(function (x, i) {
      var c = item('meeting_chair', x, 244, 74, { z: 2440 });
      f.push(c); seats.push(seatFromChair(c, 'small:' + i, 'work/sit', { kind: 'small', approach: { x: x, y: 226 }, room: 'small', z: 3050 }));
    });
    f.push(st);
    spots.push({ id: 'small:present', x: 962, y: 236, pose: 'work/present', kind: 'small-present', room: 'small' });
    // Big meeting room
    f.push(item('whiteboard', 1512, 214, 126, { z: 2140, block: [1476, 196, 1548, 216] }));
    [1100, 1170, 1240, 1310, 1380].forEach(function (x, i) {
      var c = item('meeting_chair', x, 250, 74, { z: 2500 });
      f.push(c); seats.push(seatFromChair(c, 'big:' + i, 'work/sit', { kind: 'big', approach: { x: x, y: 232 }, room: 'big', z: 3130 }));
    });
    f.push(item('meeting_table', 1140, 314, 250, { dir: '090', z: 3140, block: [1040, 270, 1240, 314] }));
    f.push(item('meeting_table', 1340, 314, 250, { dir: '090', z: 3140, block: [1240, 270, 1440, 314] }));
    [1110, 1210, 1310, 1410].forEach(function (x, i) {
      spots.push({ id: 'big:stand' + i, x: x, y: 362, pose: 'idle/back', kind: 'big-stand', room: 'big' });
    });
    spots.push({ id: 'big:present', x: 1480, y: 262, pose: 'work/present', kind: 'big-present', room: 'big' });
    f.push(item('plant', 1060, 400, 74, { z: 4000 }), item('plant', 1540, 400, 74, { z: 4000 }));
    // Lounge
    var sofa = item('sofa_three', 1210, 560, 200, { z: 5600, block: [1118, 520, 1302, 560] });
    f.push(sofa);
    SOFA3.forEach(function (a, i) {
      seats.push({ id: 'sofa:' + i, x: sofa.x + (a[0] - 256) / 512 * sofa.r, y: sofa.y - (480 - a[1]) / 512 * sofa.r + 2, pose: 'rest/sofa', z: 5610, kind: 'sofa', approach: { x: sofa.x + (a[0] - 256) / 512 * sofa.r, y: 590 } });
    });
    f.push(item('coffee_table', 1215, 640, 130, { z: 6400, block: [1160, 610, 1270, 640] }));
    [[1400, 560], [1480, 600]].forEach(function (p, i) {
      var c = item('lounge_chair', p[0], p[1], 104, { z: p[1] * 10 });
      f.push(c); seats.push(seatFromChair(c, 'lchair:' + i, 'rest/chair', { kind: 'lounge', approach: { x: p[0], y: p[1] + 22 } }));
    });
    f.push(item('floor_lamp', 1080, 560, 120, { z: 5600 }), item('floor_lamp', 1545, 520, 120, { z: 5200 }));
    f.push(item('bookshelf', 1350, 486, 118, { z: 4860, block: [1316, 450, 1384, 488] }));
    f.push(item('plant', 1540, 700, 80, { z: 7000 }), item('plant', 1060, 700, 80, { z: 7000 }));
    // Cafe
    f.push(item('coffee_counter', 200, 830, 190, { z: 8300, block: [120, 790, 280, 830] }));
    f.push(item('espresso_machine', 162, 798, 62, { z: 8310 }), item('espresso_machine', 232, 798, 62, { z: 8310 }));
    f.push(item('bookshelf', 70, 830, 110, { z: 8200, block: [44, 796, 96, 832] }));
    spots.push({ id: 'cafe:order0', x: 170, y: 862, pose: 'idle/back', kind: 'order' });
    spots.push({ id: 'cafe:order1', x: 240, y: 862, pose: 'idle/back', kind: 'order' });
    [[340, 900], [430, 900], [520, 900]].forEach(function (p, i) {
      var c = item('meeting_chair', p[0], p[1] - 30, 80, { z: (p[1] - 30) * 10 });
      f.push(c, item('round_table', p[0], p[1] + 14, 124, { z: (p[1] + 14) * 10, block: [p[0] - 30, p[1] - 14, p[0] + 30, p[1] + 14] }));
      seats.push(seatFromChair(c, 'cafe:' + i, 'rest/drink', { kind: 'cafe', approach: { x: p[0], y: p[1] - 48 } }));
    });
    f.push(item('plant', 520, 790, 70, { z: 7900 }), item('plant', 330, 790, 64, { z: 7900 }));
    // Lobby
    f.push(item('plant', 600, 790, 76, { z: 7900 }), item('plant', 800, 790, 76, { z: 7900 }));
    // Archive
    f.push(item('bookshelf', 890, 830, 120, { z: 8300, block: [860, 794, 920, 832] }));
    f.push(item('file_cabinet', 960, 822, 96, { z: 8220, block: [940, 794, 980, 822] }));
    f.push(item('printer', 1070, 880, 100, { z: 8800, block: [1036, 850, 1104, 880] }));
    f.push(item('bookshelf', 1110, 830, 120, { z: 8300, block: [1080, 794, 1140, 832] }));
    spots.push({ id: 'archive:print', x: 1070, y: 912, pose: 'work/read', kind: 'print' });
    spots.push({ id: 'archive:shelf', x: 900, y: 872, pose: 'work/read', kind: 'print' });
    // Window garden (right bottom): stand and look out, lounge chair, plants
    [[1240, 790], [1330, 790], [1420, 790]].forEach(function (p, i) {
      spots.push({ id: 'window:' + i, x: p[0], y: p[1], pose: 'idle/back', kind: 'window' });
    });
    var gc = item('lounge_chair', 1500, 900, 100, { z: 9000 });
    f.push(gc); seats.push(seatFromChair(gc, 'gchair', 'rest/chair', { kind: 'lounge', approach: { x: 1500, y: 924 } }));
    f.push(item('plant', 1200, 940, 84, { z: 9400 }), item('floor_lamp', 1560, 860, 110, { z: 8600 }));
    // Hallway chat corners
    spots.push({ id: 'hall:a', x: 960, y: 610, pose: 'rest/talk', face: 'left', kind: 'hall' });
    spots.push({ id: 'hall:b', x: 1000, y: 640, pose: 'rest/talk', face: 'left', kind: 'hall' });
    f.push(item('plant', 990, 470, 76, { z: 4700, block: [974, 452, 1006, 470] }));
    f.push(item('printer', 920, 690, 86, { z: 6900, block: [892, 664, 948, 690] }));
    return { furniture: f, seats: seats, spots: spots };
  }

  /* ---------- navigation grid ---------- */
  function buildGrid(world) {
    var cols = W / CELL, rows = H / CELL, g = new Uint8Array(cols * rows);
    function block(x0, y0, x1, y1) {
      for (var cy = Math.max(0, Math.floor(y0 / CELL)); cy <= Math.min(rows - 1, Math.floor((y1 - 1) / CELL)); cy++)
        for (var cx = Math.max(0, Math.floor(x0 / CELL)); cx <= Math.min(cols - 1, Math.floor((x1 - 1) / CELL)); cx++) g[cy * cols + cx] = 1;
    }
    block(0, 0, W, 84); // back wall
    block(0, 0, 24, H); block(W - 24, 0, W, H); block(0, H - 24, W, H);
    ROOMS.forEach(function (r) {
      if (!r.walls) return;
      var t = 8, d = r.door;
      function seg(side, x0, y0, x1, y1) {
        if (d && d.side === side) {
          if (side === 'b' || side === 't') { block(x0, y0, r.x + d.at, y1); block(r.x + d.at + d.w, y0, x1, y1); }
          else { block(x0, y0, x1, r.y + d.at); block(x0, r.y + d.at + d.w, x1, y1); }
        } else block(x0, y0, x1, y1);
      }
      seg('t', r.x, r.y - t, r.x + r.w, r.y + t);
      seg('b', r.x, r.y + r.h - t, r.x + r.w, r.y + r.h + t);
      seg('l', r.x - t, r.y, r.x + t, r.y + r.h);
      seg('r', r.x + r.w - t, r.y, r.x + r.w + t, r.y + r.h);
    });
    world.furniture.forEach(function (o) { if (o.block) block(o.block[0], o.block[1], o.block[2], o.block[3]); });
    return { cols: cols, rows: rows, g: g };
  }
  function cellOf(p) { return { cx: Math.max(0, Math.min(W / CELL - 1, Math.floor(p.x / CELL))), cy: Math.max(0, Math.min(H / CELL - 1, Math.floor(p.y / CELL))) }; }
  function free(grid, cx, cy) { return cx >= 0 && cy >= 0 && cx < grid.cols && cy < grid.rows && !grid.g[cy * grid.cols + cx]; }
  function nearestFree(grid, p) {
    var c = cellOf(p);
    if (free(grid, c.cx, c.cy)) return c;
    for (var r = 1; r < 8; r++) for (var dy = -r; dy <= r; dy++) for (var dx = -r; dx <= r; dx++) if (free(grid, c.cx + dx, c.cy + dy)) return { cx: c.cx + dx, cy: c.cy + dy };
    return null;
  }
  function lineFree(grid, a, b) {
    var n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (CELL / 3));
    for (var i = 0; i <= n; i++) { var t = n ? i / n : 0, c = cellOf({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); if (!free(grid, c.cx, c.cy)) return false; }
    return true;
  }
  function findPath(grid, from, to) {
    var s = nearestFree(grid, from), e = nearestFree(grid, to);
    if (!s || !e) return null;
    var cols = grid.cols, N = cols * grid.rows, start = s.cy * cols + s.cx, goal = e.cy * cols + e.cx;
    var gS = new Float32Array(N).fill(Infinity), came = new Int32Array(N).fill(-1), open = [start], inOpen = new Uint8Array(N), closed = new Uint8Array(N);
    gS[start] = 0; inOpen[start] = 1;
    function h(i) { var x = i % cols, y = (i / cols) | 0; return Math.hypot(x - e.cx, y - e.cy); }
    var guard = 0;
    while (open.length && guard++ < 20000) {
      var bi = 0, bf = Infinity;
      for (var k = 0; k < open.length; k++) { var f = gS[open[k]] + h(open[k]); if (f < bf) { bf = f; bi = k; } }
      var cur = open.splice(bi, 1)[0]; inOpen[cur] = 0;
      if (cur === goal) break;
      closed[cur] = 1;
      var x = cur % cols, y = (cur / cols) | 0;
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        var nx = x + dx, ny = y + dy;
        if (!free(grid, nx, ny)) continue;
        if (dx && dy && (!free(grid, x + dx, y) || !free(grid, x, y + dy))) continue;
        var ni = ny * cols + nx; if (closed[ni]) continue;
        var cost = gS[cur] + (dx && dy ? 1.414 : 1);
        if (cost < gS[ni]) { gS[ni] = cost; came[ni] = cur; if (!inOpen[ni]) { open.push(ni); inOpen[ni] = 1; } }
      }
    }
    if (came[goal] < 0 && goal !== start) return null;
    var cells = [], c2 = goal;
    while (c2 >= 0) { cells.unshift({ x: (c2 % cols) * CELL + CELL / 2, y: ((c2 / cols) | 0) * CELL + CELL / 2 }); if (c2 === start) break; c2 = came[c2]; }
    cells[0] = { x: from.x, y: from.y };
    cells.push({ x: to.x, y: to.y });
    // string-pull smoothing
    var out = [cells[0]], i = 0;
    while (i < cells.length - 1) {
      var j = cells.length - 1;
      while (j > i + 1 && !lineFree(grid, cells[i], cells[j])) j--;
      out.push(cells[j]); i = j;
    }
    return out;
  }

  /* ---------- daily routine (pure; deterministic per Seoul date) ---------- */
  function hash(str) { var h = 2166136261; for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0); }
  function seoulParts(date) {
    var p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date);
    var o = {}; p.forEach(function (x) { o[x.type] = x.value; });
    return { day: o.year + '-' + o.month + '-' + o.day, minute: Number(o.hour) * 60 + Number(o.minute) + Number(o.second) / 60 };
  }
  var NIGHT_ROTATION = ['claude', 'gpt', 'notion', 'gemini'];
  function dayIndex(day) { return Math.floor(Date.parse(day + 'T00:00:00Z') / 86400000); }
  function shift(id, day) {
    var who = CAST.find(function (c) { return c.id === id; }) || {};
    var hsh = hash(id + day);
    var arrive = 520 + (hsh % 40);           // 08:40 ~ 09:19
    var leave = 1080 + ((hsh >> 8) % 70);    // 18:00 ~ 19:09
    if (who.human) { arrive = 535 + (hsh % 20); leave = 1110 + ((hsh >> 8) % 40); }
    var k = dayIndex(day) % NIGHT_ROTATION.length, n = NIGHT_ROTATION.length;
    var duty = !!who.duty || NIGHT_ROTATION[k] === id || NIGHT_ROTATION[(k + 1) % n] === id; // 피클1·2 + 2 rotating AIs
    return { arrive: arrive, leave: leave, duty: duty };
  }
  /** Routine block for one character at a Seoul minute. Returns {phase, label, place}. */
  function routine(id, day, minute) {
    var s = shift(id, day), who = CAST.find(function (c) { return c.id === id; }) || {};
    var present = s.duty ? true : minute >= s.arrive && minute < s.leave;
    if (!present) {
      if (minute >= s.arrive - 12 && minute < s.arrive) return { phase: 'commute', label: '출근 중' };
      return { phase: 'home', label: minute < s.arrive ? '출근 전' : '퇴근' };
    }
    var night = minute < 480 || minute >= 1320;
    if (night) return { phase: 'night', label: s.duty ? '야간 당직' : '근무' };
    if (minute >= 600 && minute < 615 && (who.lead || who.human)) return { phase: 'standup', label: '아침 회의', place: 'big' };
    var lunchStart = 720 + (hash(id + day + 'l') % 10);
    if (minute >= lunchStart && minute < 775) return { phase: 'lunch', label: '점심시간', place: 'cafe' };
    var teams = ['p1', 'gpt', 'p2', 'claude', 'research'], huddleTeam = teams[dayIndex(day) % teams.length];
    if (minute >= 900 && minute < 920 && who.team === huddleTeam) return { phase: 'huddle', label: '팀 회의', place: 'small' };
    if (minute >= s.leave - 8 && !s.duty) return { phase: 'leaving', label: '퇴근 준비' };
    if (minute < s.arrive + 6 && !s.duty) return { phase: 'arrive', label: '출근' };
    return { phase: 'work', label: '근무' };
  }
  /* what to do on a free moment, weighted; rand in [0,1) */
  function pickBreak(rand, phase) {
    var table = phase === 'night'
      ? [['work', 38], ['coffee', 18], ['lounge', 16], ['window', 10], ['chat', 18]]
      : [['work', 34], ['chat', 22], ['coffee', 16], ['lounge', 10], ['print', 8], ['window', 6], ['visit-room', 4]];
    var total = table.reduce(function (s, x) { return s + x[1]; }, 0), r = rand * total;
    for (var i = 0; i < table.length; i++) { r -= table[i][1]; if (r < 0) return table[i][0]; }
    return 'work';
  }

  /* ---------- real status (verified server data only) ---------- */
  function realStatus(cast, members, tasks, verified) {
    var office = root.HQSingleOffice;
    if (!verified) return { status: 'unknown', label: '서버 미확인' };
    var map = { busy: '작업 중', meeting: '회의 중', approval: '결재 대기', review: '검토 중', reporting: '보고 중', idle: '대기', away: '자리 비움', offline: '오프라인', waiting: '대기', online: '온라인' };
    var m = (members || []).find(function (x) { return x.id === (cast.parent || cast.id); }), st = 'unknown';
    try {
      if (office && office.actorActivity) st = office.actorActivity({ id: cast.id, parent: cast.parent }, m, tasks || [], root.HQTeamRoles, true).status;
      else if (m && !cast.parent && !m.scenePlaceholder) st = m.status || 'unknown';
    } catch (e) { st = 'unknown'; }
    return { status: st, label: map[st] || '확인된 업무 없음' };
  }

  /* ---------- bubbles ---------- */
  var LINES = {
    arrive: ['좋은 아침이에요!', '출근 완료 ☀️', '오늘도 화이팅'],
    coffee: ['커피 한 잔 ☕', '라떼 주세요', '잠깐 충전 중'],
    lounge: ['5분만 쉴게요', '스트레칭~', '잠깐 휴식'],
    chat: ['이거 같이 봐줄래요?', '방금 그 건 어때요?', '좋은 생각이에요!', '아하, 그렇구나', '점심 뭐 먹어요?'],
    reply: ['네, 볼게요!', '좋아요 👍', '오 괜찮네요', '잠깐만요~'],
    print: ['자료 뽑으러 가요', '문서 확인 중'],
    window: ['날씨 좋다', '눈 좀 쉬어요'],
    lunch: ['점심 먹으러 가요 🍱', '오늘 메뉴 뭐예요?', '맛있다!'],
    standup: ['아침 회의 시작해요', '오늘 할 일 공유할게요'],
    huddle: ['팀 회의 갈게요', '진행 상황 맞춰봐요'],
    leaving: ['오늘 수고했어요!', '퇴근합니다 👋', '내일 봐요'],
    night: ['야간 당직 중 🌙', '서버 지켜보는 중'],
    work: ['집중 모드', '타닥타닥…', '거의 다 됐어요']
  };
  function line(kind, rand) { var l = LINES[kind] || LINES.work; return l[Math.floor(rand * l.length) % l.length]; }

  /* ================= DOM runtime ================= */
  var d = root.document, overlay = null, world = null, grid = null, stage = null, viewport = null, host = null, actors = new Map(), clockEl = null, speedBtn = null;
  var catalogue = null, frames = {}, reserved = new Map(), started = false, last = 0, members = [], tasks = [], verified = false;
  var simSpeed = 1, simBase = { real: Date.now(), sim: Date.now() }, rng = Math.random, cam = { scale: 1, x: 0, y: 0, mode: 'fit' };
  var reduced = root.matchMedia ? root.matchMedia('(prefers-reduced-motion: reduce)').matches : false;
  var opts = { base: '', mount: null, onSelect: null };

  function simNow() { return new Date(simBase.sim + (Date.now() - simBase.real) * simSpeed); }
  function setTime(minute) { var p = seoulParts(simNow()), now = simNow().getTime(); simBase = { real: Date.now(), sim: now + (minute - p.minute) * 60000 }; actors.forEach(function (a) { a.until = Math.min(a.until, Date.now() + 300 + rng() * 1500); }); updateClock(); }
  function setSpeed(x) { simBase = { real: Date.now(), sim: simNow().getTime() }; simSpeed = x; if (speedBtn) { speedBtn.textContent = x > 1 ? '⏩ 하루 빨리보기 중' : '하루 빨리보기'; speedBtn.setAttribute('aria-pressed', String(x > 1)); } }

  function asset(p) { var inl = root.V7_INLINE_ASSETS; return inl && inl[p] ? inl[p] : opts.base + p; }
  function spritePath(art, pose, i) {
    if (art === 'claude') {
      var map = { 'work/type': 'working/desk-01', 'work/sit': 'working/desk-01', 'work/read': 'idle/stand-tablet-01', 'work/present': 'working/present-01', 'rest/sofa': 'rest/sofa-mug-01', 'rest/chair': 'rest/sofa-01', 'rest/drink': 'rest/sofa-mug-01', 'rest/talk': 'idle/stand-front-02', 'idle/back': 'walk/walk-back-01', 'walk/left': 'walk/walk-side-01', 'walk/right': 'walk/walk-side-01', 'walk/back': 'walk/walk-back-01', 'walk/front': i % 2 ? 'idle/stand-front-02' : 'idle/stand-front-01' };
      return asset('assets/characters/claude/' + (map[pose] || 'idle/stand-front-01') + '.webp');
    }
    var seq = frames[art] && frames[art][pose];
    if (!seq || !seq.length) {
      var fb = { 'rest/sofa': 'rest/chair', 'rest/talk': 'idle/front', 'rest/drink': 'rest/chair' }[pose];
      seq = frames[art] && (frames[art][fb] || frames[art]['idle/front']);
    }
    if (!seq || !seq.length) return asset(BASE + 'characters/' + art + '/idle/front/01.webp');
    return asset(BASE + seq[i % seq.length]);
  }

  function el(tag, cls, parent) { var e = d.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; }
  function svgEl(tag, attrs, parent) { var e = d.createElementNS('http://www.w3.org/2000/svg', tag); Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); }); if (parent) parent.appendChild(e); return e; }

  function drawFloor() {
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'v7-floor', 'aria-hidden': 'true' }, stage);
    var defs = svgEl('defs', {}, svg);
    function pattern(id, w, h, body) { var p = svgEl('pattern', { id: id, width: w, height: h, patternUnits: 'userSpaceOnUse' }, defs); body(p); }
    pattern('v7wood', 120, 24, function (p) { svgEl('rect', { width: 120, height: 24, class: 'f-wood' }, p); svgEl('path', { d: 'M0 23.5H120M60 0V24', class: 'f-wood-line' }, p); });
    pattern('v7wood2', 90, 18, function (p) { svgEl('rect', { width: 90, height: 18, class: 'f-wood2' }, p); svgEl('path', { d: 'M0 17.5H90M30 0V18', class: 'f-wood-line' }, p); });
    pattern('v7tile', 40, 40, function (p) { svgEl('rect', { width: 40, height: 40, class: 'f-tile' }, p); svgEl('path', { d: 'M0 39.5H40M39.5 0V40', class: 'f-tile-line' }, p); });
    pattern('v7tile2', 30, 30, function (p) { svgEl('rect', { width: 30, height: 30, class: 'f-tile2' }, p); svgEl('path', { d: 'M0 29.5H30M29.5 0V30', class: 'f-tile-line' }, p); });
    pattern('v7stone', 60, 60, function (p) { svgEl('rect', { width: 60, height: 60, class: 'f-stone' }, p); svgEl('path', { d: 'M0 59.5H60M59.5 0V60', class: 'f-tile-line' }, p); });
    pattern('v7carpet', 16, 16, function (p) { svgEl('rect', { width: 16, height: 16, class: 'f-carpet' }, p); svgEl('circle', { cx: 8, cy: 8, r: 1.2, class: 'f-carpet-dot' }, p); });
    svgEl('rect', { x: 0, y: 0, width: W, height: H, class: 'f-base' }, svg);
    // back wall with windows (sky follows Seoul time)
    svgEl('rect', { x: 0, y: 0, width: W, height: 84, class: 'f-wall' }, svg);
    for (var wx = 40; wx < W - 40; wx += 130) {
      svgEl('rect', { x: wx, y: 12, width: 110, height: 56, rx: 4, class: 'f-window' }, svg);
      svgEl('path', { d: 'M' + (wx + 55) + ' 12V68', class: 'f-window-bar' }, svg);
    }
    svgEl('rect', { x: 0, y: 78, width: W, height: 6, class: 'f-skirting' }, svg);
    var fills = { wood: 'url(#v7wood)', wood2: 'url(#v7wood2)', tile: 'url(#v7tile)', tile2: 'url(#v7tile2)', stone: 'url(#v7stone)', carpet: 'url(#v7carpet)', rug: 'url(#v7tile)', rug2: 'url(#v7wood2)' };
    ROOMS.forEach(function (r) {
      svgEl('rect', { x: r.x, y: r.y, width: r.w, height: r.h, fill: fills[r.floor], class: 'f-room f-room-' + r.id, rx: r.walls ? 2 : 10 }, svg);
    });
    // rugs
    svgEl('rect', { x: 1100, y: 590, width: 230, height: 90, rx: 40, class: 'f-rug' }, svg);
    svgEl('rect', { x: 600, y: 800, width: 200, height: 120, rx: 14, class: 'f-mat' }, svg);
    svgEl('rect', { x: 1110, y: 236, width: 360, height: 76, rx: 14, class: 'f-rug2' }, svg);
    // team pods: soft floor zones
    TEAMS.forEach(function (t) {
      var ds = DESKS.filter(function (x) { var c = CAST.find(function (k) { return k.id === x[0]; }); return c && c.team === t.id; });
      if (!ds.length) return;
      var x0 = Math.min.apply(null, ds.map(function (x) { return x[1]; })) - 76, x1 = Math.max.apply(null, ds.map(function (x) { return x[1]; })) + 76, y = ds[0][2];
      svgEl('rect', { x: x0, y: y - 140, width: x1 - x0, height: 166, rx: 18, class: 'f-pod f-pod-' + t.id }, svg);
    });
    // walls: glass partitions with door gaps
    ROOMS.forEach(function (r) {
      if (!r.walls) return;
      var dd = r.door, x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h, segs = [];
      function side(s, ax, ay, bx, by) {
        if (dd && dd.side === s) {
          if (s === 'b' || s === 't') { segs.push([ax, ay, r.x + dd.at, by], [r.x + dd.at + dd.w, ay, bx, by]); }
          else segs.push([ax, ay, ax, r.y + dd.at], [ax, r.y + dd.at + dd.w, bx, by]);
        } else segs.push([ax, ay, bx, by]);
      }
      side('t', x0, y0, x1, y0); side('b', x0, y1, x1, y1); side('l', x0, y0, x0, y1); side('r', x1, y0, x1, y1);
      segs.forEach(function (s) {
        if (s[1] === y0 && s[3] === y0 && y0 <= 84) return; // back wall already drawn
        svgEl('line', { x1: s[0], y1: s[1], x2: s[2], y2: s[3], class: 'f-glass' }, svg);
        svgEl('line', { x1: s[0], y1: s[1], x2: s[2], y2: s[3], class: 'f-glass-edge' }, svg);
      });
    });
    // front wall + lobby door
    svgEl('rect', { x: 0, y: H - 24, width: W, height: 24, class: 'f-wall-front' }, svg);
    svgEl('rect', { x: 650, y: H - 30, width: 100, height: 30, rx: 4, class: 'f-door' }, svg);
    return svg;
  }

  function drawLabels() {
    ROOMS.forEach(function (r) {
      if (r.id === 'work') return;
      var b = el('div', 'v7-room', stage); b.textContent = r.name;
      b.style.left = (r.x + 14) / W * 100 + '%'; b.style.top = (r.y + 12) / H * 100 + '%';
    });
    TEAMS.forEach(function (t) {
      var b = el('div', 'v7-team', stage); b.textContent = t.name;
      b.style.left = t.x / W * 100 + '%'; b.style.top = t.y / H * 100 + '%';
    });
    var e = el('div', 'v7-room v7-room-entry', stage); e.textContent = '🚪 출입구';
    e.style.left = 700 / W * 100 + '%'; e.style.top = 944 / H * 100 + '%';
  }

  function placeSprite(node, x, y, z) { node.style.left = x / W * 100 + '%'; node.style.top = y / H * 100 + '%'; node.style.zIndex = String(Math.round(z)); }

  function drawFurniture() {
    world.furniture.forEach(function (o) {
      var img = el('img', 'v7-furn', stage);
      img.alt = ''; img.draggable = false; img.decoding = 'async';
      img.src = asset(BASE + 'furniture/' + o.type + '/direction_' + o.dir + '.webp');
      img.style.width = o.r / W * 100 + '%';
      if (o.flip) img.style.transform = 'translate(-50%,-93.75%) scaleX(-1)';
      placeSprite(img, o.x, o.y, o.z || o.y * 10);
    });
  }

  /* ---------- actors ---------- */
  function makeActor(c) {
    var node = el('div', 'v7-actor', stage);
    node.dataset.actor = c.id; if (c.parent) node.dataset.helper = 'true';
    node.tabIndex = 0; node.setAttribute('role', 'button'); node.setAttribute('aria-label', c.name);
    var img = el('img', 'v7-sprite', node); img.alt = ''; img.draggable = false;
    if (c.art === 'claude') node.dataset.legacyArt = 'claude';
    var bubble = el('div', 'v7-bubble', overlay); bubble.hidden = true;
    var tag = el('button', 'v7-tag', overlay); tag.type = 'button'; tag.setAttribute('aria-label', c.name + ' 상세'); if (c.parent) tag.dataset.helper = 'true';
    tag.addEventListener('click', function () { select(); });
    var dot = el('i', 'v7-dot', tag); dot.setAttribute('aria-hidden', 'true');
    var name = el('b', '', tag); name.textContent = c.name;
    var real = el('span', 'v7-real', tag);
    function select() { if (opts.onSelect) opts.onSelect(c, describe(c.id)); else openSheet(c); }
    node.addEventListener('click', select);
    node.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); } });
    var a = { c: c, node: node, img: img, bubble: bubble, tag: tag, real: real, x: ENTRANCE.x, y: ENTRANCE.y, z: 0, path: null, pose: 'idle/front', mode: 'away', task: null, until: 0, bubbleUntil: 0, frame: 0, phase: null, activity: '', seat: null, face: null, rs: { status: 'unknown', label: '서버 미확인' } };
    node.hidden = true;
    actors.set(c.id, a);
    return a;
  }

  function seatById(id) { return world.seats.find(function (s) { return s.id === id; }) || world.spots.find(function (s) { return s.id === id; }); }
  function homeSeat(id) { return seatById('desk:' + id); }
  function release(a) { reserved.forEach(function (who, k) { if (who === a.c.id) reserved.delete(k); }); }
  function reserve(a, list) {
    var open = list.filter(function (s) { return !reserved.has(s.id); });
    if (!open.length) return null;
    var s = open[Math.floor(rng() * open.length)]; release(a); reserved.set(s.id, a.c.id); return s;
  }
  function placesOf(kind) { return world.seats.concat(world.spots).filter(function (s) { return s.kind === kind; }); }

  function say(a, text, ms) { a.bubble.textContent = text; a.bubble.hidden = false; a.bubbleUntil = Date.now() + (ms || 3200); }

  /* go to a target {x,y,pose,z?,approach?}, then hold it for `hold` ms, then call next */
  function go(a, target, hold, label, next) {
    var dest = target.approach || target;
    var path = findPath(grid, { x: a.x, y: a.y }, dest);
    if (!path) { path = [{ x: a.x, y: a.y }, dest]; }
    if (target.approach) path.push({ x: target.x, y: target.y });
    a.path = path; a.pi = 1; a.mode = 'walk'; a.target = target; a.hold = hold; a.next = next || null; a.activity = label || a.activity;
    a.seat = null;
  }
  function arrive(a) {
    var t = a.target; a.path = null; a.mode = 'still'; a.x = t.x; a.y = t.y; a.pose = t.pose || 'idle/front'; a.seat = t; a.face = t.face || null;
    a.until = Date.now() + (a.hold || 0);
  }

  function describe(id) {
    var a = actors.get(id); if (!a) return null;
    return { id: id, name: a.c.name, real: a.rs, activity: a.activity, routine: a.phase && a.phase.label, staged: true };
  }

  function realLocked(a) { return a.rs.status === 'busy' || a.rs.status === 'meeting'; }

  /* decide the next thing to do when idle */
  function decide(a, now) {
    var sim = seoulParts(simNow()), r = routine(a.c.id, sim.day, sim.minute);
    a.phase = r;
    var home = homeSeat(a.c.id);
    // real status first
    if (a.rs.status === 'meeting') {
      var m = reserve(a, placesOf('big'));
      if (m) return go(a, m, 20000, '회의 중 (실제)', null);
    }
    if (a.rs.status === 'busy') return go(a, home, 25000, '작업 중 (실제)', null);
    if (r.phase === 'home') {
      if (a.mode !== 'away') { if (dist(a, ENTRANCE) > 30) return go(a, ENTRANCE, 0, '퇴근', function () { a.mode = 'away'; a.node.hidden = true; }); a.mode = 'away'; a.node.hidden = true; }
      a.until = now + 5000; return;
    }
    if (a.mode === 'away') { a.node.hidden = false; a.x = ENTRANCE.x; a.y = ENTRANCE.y; say(a, line('arrive', rng())); return go(a, home, 9000 + rng() * 8000, '출근', null); }
    if (r.phase === 'commute') { a.until = now + 3000; return; }
    if (r.phase === 'leaving') { say(a, line('leaving', rng())); return go(a, ENTRANCE, 0, '퇴근', function () { a.mode = 'away'; a.node.hidden = true; }); }
    if (r.phase === 'standup' || r.phase === 'huddle') {
      if (a.seat && a.seat.room === r.place) { a.until = now + 6000; return; }
      var seat = reserve(a, placesOf(r.place)) || reserve(a, placesOf(r.place + '-stand'));
      if (seat) { say(a, line(r.phase, rng())); return go(a, seat, 30000, r.label, null); }
    }
    if (r.phase === 'lunch') {
      if (a.seat && (a.seat.kind === 'cafe' || a.seat.kind === 'sofa' || a.seat.kind === 'lounge')) { if (rng() < .3) say(a, line('lunch', rng())); a.until = now + 8000; return; }
      var lunch = reserve(a, placesOf('cafe')) || reserve(a, placesOf('sofa')) || reserve(a, placesOf('lounge')) || reserve(a, placesOf('window'));
      if (lunch) { say(a, line('lunch', rng())); return go(a, lunch, 20000, '점심시간', null); }
    }
    var choice = pickBreak(rng(), r.phase);
    if (a.c.human && choice === 'print') choice = 'work';
    if (a.seat && a.seat.kind !== 'desk' && choice !== 'work' && rng() < .7) choice = 'work'; // come back between breaks
    switch (choice) {
      case 'coffee': {
        var order = reserve(a, placesOf('order'));
        if (!order) break;
        say(a, line('coffee', rng()));
        return go(a, order, 3500, '커피 타임', function () {
          var sit = reserve(a, placesOf('cafe'));
          if (sit) go(a, sit, 9000 + rng() * 9000, '커피 타임', null);
        });
      }
      case 'lounge': {
        var s = reserve(a, placesOf('sofa').concat(placesOf('lounge')));
        if (!s) break; say(a, line('lounge', rng())); return go(a, s, 10000 + rng() * 10000, '휴식', null);
      }
      case 'window': {
        var w = reserve(a, placesOf('window')); if (!w) break; say(a, line('window', rng())); return go(a, w, 7000 + rng() * 5000, '창밖 구경', null);
      }
      case 'print': {
        var p = reserve(a, placesOf('print')); if (!p) break; say(a, line('print', rng())); return go(a, p, 5000 + rng() * 3000, '자료 확인', null);
      }
      case 'chat': {
        var mates = Array.from(actors.values()).filter(function (b) { return b !== a && !b.node.hidden && b.mode === 'still' && b.seat && b.seat.kind === 'desk' && !realLocked(b) && !b.c.human; });
        if (a.c.parent) mates.sort(function (x, y) { return (y.c.team === a.c.team) - (x.c.team === a.c.team); });
        var mate = mates[Math.floor(rng() * Math.min(3, mates.length))];
        if (!mate) break;
        var v = seatById('visit:' + mate.c.id);
        if (!v || reserved.has(v.id)) break;
        release(a); reserved.set(v.id, a.c.id);
        return go(a, v, 7000, mate.c.name + '와(과) 대화', function () {
          say(a, line('chat', rng()), 3000);
          mate.chatWith = a.c.id; mate.chatUntil = Date.now() + 7000;
          root.setTimeout(function () { if (!mate.node.hidden) say(mate, line('reply', rng()), 2600); }, 1400);
        });
      }
      case 'visit-room': {
        if (a.c.human) break;
        var boss = rng() < .5 ? 'jihun' : 'gpt', ba = actors.get(boss);
        if (!ba || ba.node.hidden || ba.mode !== 'still') break;
        var bs = homeSeat(boss), spot = { id: 'report:' + boss, x: bs.x + 70, y: bs.y + 64, pose: 'work/handoff', face: 'left', kind: 'report' };
        if (reserved.has(spot.id)) break; release(a); reserved.set(spot.id, a.c.id);
        say(a, boss === 'jihun' ? '대표님, 보고드릴게요' : 'GPT, 잠깐 공유할게요');
        return go(a, spot, 6000, '보고하러 감', function () { root.setTimeout(function () { say(ba, '좋아요, 진행해요', 2600); }, 1200); });
      }
    }
    // default: work at own desk
    if (a.seat === home && a.mode === 'still') { a.until = now + 9000 + rng() * 14000; if (rng() < .25) say(a, line(r.phase === 'night' ? 'night' : 'work', rng()), 2400); return; }
    release(a);
    return go(a, home, 15000 + rng() * 20000, r.phase === 'night' ? '야간 근무' : '근무', null);
  }

  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

  function walkPose(dx, dy) { return Math.abs(dx) > Math.abs(dy) * 1.1 ? (dx < 0 ? 'walk/left' : 'walk/right') : (dy < 0 ? 'walk/back' : 'walk/front'); }

  function step(dt, now) {
    var speed = (reduced ? 9999 : 92) * (simSpeed > 1 ? 1.6 : 1);
    actors.forEach(function (a) {
      if (a.mode === 'walk' && a.path) {
        var budget = speed * dt;
        while (budget > 0 && a.path) {
          var to = a.path[a.pi];
          if (!to) { arrive(a); if (a.next) { var n = a.next; a.next = null; n(); } break; }
          var dx = to.x - a.x, dy = to.y - a.y, len = Math.hypot(dx, dy);
          if (len <= budget) { a.x = to.x; a.y = to.y; a.pi++; budget -= len; }
          else { a.x += dx / len * budget; a.y += dy / len * budget; budget = 0; a.pose = walkPose(dx, dy); }
        }
        a.z = a.y * 10 + 5;
      } else if (a.mode === 'still') {
        if (now - (a.phaseCheck || 0) > 2000) {
          a.phaseCheck = now; var sp = seoulParts(simNow()), ph = routine(a.c.id, sp.day, sp.minute).phase;
          if (a.phase && ph !== a.phase.phase && !a.next) a.until = Math.min(a.until, now + 400 + rng() * 3500);
        }
        a.z = a.seat && a.seat.z ? a.seat.z : a.y * 10 + 5;
        if (a.chatUntil > now && a.seat && a.seat.kind === 'desk') a.pose = 'rest/talk'; else if (a.seat) a.pose = a.seat.pose || 'idle/front';
        if (now >= a.until && !a.next) decide(a, now);
      } else if (a.mode === 'away') {
        if (now >= a.until) decide(a, now);
      }
      if (a.bubbleUntil && now > a.bubbleUntil) { a.bubble.hidden = true; a.bubbleUntil = 0; }
    });
  }

  function render(now) {
    actors.forEach(function (a) {
      a.tag.hidden = a.node.hidden; if (a.node.hidden) { a.bubble.hidden = true; return; }
      var fps = a.mode === 'walk' ? 9 : 2.2, frame = Math.floor(now / 1000 * fps + (hash(a.c.id) % 7));
      var src = spritePath(a.c.art, a.pose, frame);
      if (a.img.getAttribute('src') !== src) a.img.setAttribute('src', src);
      a.node.style.left = a.x / W * 100 + '%'; a.node.style.top = a.y / H * 100 + '%'; a.node.style.zIndex = String(Math.round(a.z));
      a.node.dataset.pose = a.pose; a.node.dataset.mode = a.mode;
      var flip = (a.c.art === 'claude' && a.pose === 'walk/left') || (a.face === 'left' && a.c.art === 'claude');
      a.img.classList.toggle('v7-flip', !!flip);
      var sitting = a.mode === 'still' && a.seat && /sit|type|sofa|chair|drink/.test(a.seat.pose || '');
      var headY = a.y - (sitting ? 82 : 100) * (a.c.parent ? .9 : 1);
      var tagY = sitting ? (a.seat.tagY || headY - 2) : a.y + 4;
      a.tag.dataset.above = String(sitting && !a.seat.tagY);
      a.tag.style.left = a.x / W * 100 + '%'; a.tag.style.top = tagY / H * 100 + '%';
      if (sitting && !a.seat.tagY) headY -= 22;
      a.bubble.style.left = a.x / W * 100 + '%'; a.bubble.style.top = headY / H * 100 + '%';
      a.node.dataset.seated = String(a.mode === 'still' && !!a.seat && /sit|type|sofa|chair|drink/.test(a.seat.pose || '') && !(a.seat.kind === 'cafe' && a.pose === 'idle/back'));
    });
  }

  function loop(t) {
    var now = Date.now(), dt = last ? Math.min(.1, (t - last) / 1000) : 0; last = t;
    if (!d.hidden) { step(dt, now); render(now); }
    root.requestAnimationFrame(loop);
  }

  function updateClock() {
    if (!clockEl) return;
    var sim = seoulParts(simNow()), h = Math.floor(sim.minute / 60), m = Math.floor(sim.minute % 60);
    var pr = routine('claude.fe', sim.day, sim.minute), label;
    if (sim.minute < 480 || sim.minute >= 1320) label = '야간 당직';
    else if (sim.minute < 560) label = '출근 시간';
    else if (sim.minute >= 600 && sim.minute < 615) label = '아침 회의';
    else if (sim.minute >= 720 && sim.minute < 775) label = '점심시간';
    else if (sim.minute >= 1080) label = '퇴근 시간';
    else label = '근무 시간';
    clockEl.querySelector('b').textContent = (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
    clockEl.querySelector('span').textContent = label;
    var mood = sim.minute < 360 || sim.minute >= 1140 ? 'night' : sim.minute < 600 ? 'morning' : sim.minute >= 1020 ? 'evening' : 'day';
    host.dataset.sky = mood;
    void pr;
  }

  function refreshReal() {
    actors.forEach(function (a) {
      var rs = realStatus(a.c, members, tasks, verified), changed = rs.status !== a.rs.status;
      a.rs = rs;
      a.tag.dataset.real = rs.status;
      a.real.textContent = verified && rs.status !== 'unknown' ? rs.label : '';
      a.real.hidden = !a.real.textContent;
      a.node.setAttribute('aria-label', a.c.name + ' · 실제 상태 ' + rs.label + (a.activity ? ' · 연출 ' + a.activity : ''));
      if (changed && a.mode === 'still') a.until = 0; // re-decide promptly
    });
  }

  /* ---------- detail sheet ---------- */
  var sheet = null;
  function openSheet(c) {
    var a = actors.get(c.id); if (!a) return;
    if (!sheet) {
      sheet = el('dialog', 'v7-sheet', host);
      sheet.innerHTML = '<h2></h2><dl><dt>실제 업무 상태</dt><dd data-k="real"></dd><dt>지금 맵에서 (연출)</dt><dd data-k="act"></dd></dl><p class="v7-note">맵의 걷기·커피·잡담은 분위기 연출이에요. 실제 업무 상태는 서버에서 확인된 것만 위에 보여요.</p><div class="v7-sheet-actions"><button type="button" data-a="cmd">업무 지시</button><button type="button" data-a="board">업무 보드</button><button type="button" data-a="close">닫기</button></div>';
      sheet.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) { if (e.target === sheet) sheet.close(); return; }
        var id = sheet.dataset.actor, cc = CAST.find(function (k) { return k.id === id; });
        if (b.dataset.a === 'close') sheet.close();
        if (b.dataset.a === 'board') { sheet.close(); if (root.HQWorkspace) root.HQWorkspace.open('work', 'personal'); }
        if (b.dataset.a === 'cmd') {
          sheet.close();
          var office = root.HQSingleOffice, w = root.HQWorkspace, t = office && office.commandTarget ? office.commandTarget({ id: cc.id, parent: cc.parent }, root.HQTeamRoles, w && w.personalAccounts) : null;
          if (t) d.dispatchEvent(new root.CustomEvent('hq:actor-command', { detail: t }));
          else if (w) w.open('personalChat', 'personal');
        }
      });
    }
    sheet.dataset.actor = c.id;
    sheet.querySelector('h2').textContent = c.name + (c.parent ? ' · ' + ((CAST.find(function (k) { return k.id === c.parent; }) || {}).name || '') + ' 보조' : '');
    sheet.querySelector('[data-k=real]').textContent = a.rs.label;
    sheet.querySelector('[data-k=act]').textContent = (a.activity || '대기') + (a.phase ? ' · ' + a.phase.label : '');
    if (!sheet.open) sheet.showModal();
  }

  /* ---------- camera ---------- */
  function setupCamera() {
    var pointers = new Map(), drag = null, pinch = null;
    function clamp() {
      var vw = viewport.clientWidth, vh = viewport.clientHeight, sw = W * cam.scale, sh = H * cam.scale;
      cam.x = sw <= vw ? (vw - sw) / 2 : Math.min(0, Math.max(vw - sw, cam.x));
      cam.y = sh <= vh ? (vh - sh) / 2 : Math.min(0, Math.max(vh - sh, cam.y));
      stage.style.width = W + 'px'; stage.style.height = H + 'px';
      stage.style.transform = 'translate(' + cam.x + 'px,' + cam.y + 'px) scale(' + cam.scale + ')';
      if (zoomLabel) zoomLabel.textContent = Math.round(cam.scale / (cam.base || fitScale()) * 100) + '%';
    }
    function fitScale() { return Math.min(viewport.clientWidth / W, viewport.clientHeight / H); }
    function fillScale() { return Math.max(viewport.clientWidth / W, viewport.clientHeight / H); }
    function zoomAt(s, px, py) {
      s = Math.max(fitScale() * .9, Math.min(fillScale() * 3, s));
      var wx = (px - cam.x) / cam.scale, wy = (py - cam.y) / cam.scale;
      cam.scale = s; cam.x = px - wx * s; cam.y = py - wy * s; clamp();
    }
    function preset(mode) {
      cam.mode = mode; cam.scale = cam.base = mode === 'fill' ? fillScale() : fitScale();
      // focus the work floor on phones
      cam.x = viewport.clientWidth / 2 - 560 * cam.scale; cam.y = viewport.clientHeight / 2 - 560 * cam.scale; clamp();
    }
    var bar = el('div', 'v7-camera', host), zoomLabel;
    function btn(label, fn, aria) { var b = el('button', '', bar); b.type = 'button'; b.textContent = label; if (aria) b.setAttribute('aria-label', aria); b.addEventListener('click', fn); return b; }
    btn('전체', function () { preset('fit'); });
    btn('채우기', function () { preset('fill'); });
    btn('−', function () { zoomAt(cam.scale / 1.25, viewport.clientWidth / 2, viewport.clientHeight / 2); }, '축소');
    zoomLabel = el('span', '', bar);
    btn('+', function () { zoomAt(cam.scale * 1.25, viewport.clientWidth / 2, viewport.clientHeight / 2); }, '확대');
    viewport.addEventListener('wheel', function (e) { e.preventDefault(); var r = viewport.getBoundingClientRect(); zoomAt(cam.scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    viewport.addEventListener('pointerdown', function (e) {
      if (e.target.closest('.v7-actor,button')) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y };
      if (pointers.size === 2) { var p = Array.from(pointers.values()); pinch = { d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y), s: cam.scale }; drag = null; }
    });
    viewport.addEventListener('pointermove', function (e) {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) { var p = Array.from(pointers.values()), r = viewport.getBoundingClientRect(); zoomAt(pinch.s * Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) / pinch.d, (p[0].x + p[1].x) / 2 - r.left, (p[0].y + p[1].y) / 2 - r.top); }
      else if (drag) { cam.x = drag.cx + e.clientX - drag.x; cam.y = drag.cy + e.clientY - drag.y; clamp(); }
    });
    function end(e) { pointers.delete(e.pointerId); pinch = null; drag = null; }
    viewport.addEventListener('pointerup', end); viewport.addEventListener('pointercancel', end);
    var first = true;
    function resize() { if (!viewport.clientWidth) return; if (first) { first = false; preset(viewport.clientWidth < viewport.clientHeight ? 'fill' : 'fit'); } else clamp(); }
    if (root.ResizeObserver) new root.ResizeObserver(resize).observe(viewport); else root.addEventListener('resize', resize);
    resize();
  }

  /* ---------- public ---------- */
  function mount(target, o) {
    if (started || !d) return;
    opts = Object.assign(opts, o || {});
    host = target; host.classList.add('v7-office');
    viewport = el('div', 'v7-viewport', host);
    stage = el('div', 'v7-stage', viewport);
    world = buildWorld(); grid = buildGrid(world);
    drawFloor(); drawLabels(); drawFurniture();
    overlay = el('div', 'v7-overlay', stage);
    CAST.forEach(makeActor);
    var top = el('div', 'v7-hud', host);
    clockEl = el('div', 'v7-clock', top); el('b', '', clockEl); el('span', '', clockEl);
    speedBtn = el('button', 'v7-speed', top); speedBtn.type = 'button';
    speedBtn.addEventListener('click', function () { setSpeed(simSpeed > 1 ? 1 : 60); actors.forEach(function (a) { a.until = Math.min(a.until, Date.now() + 500); }); });
    var legend = el('div', 'v7-legend', top); legend.innerHTML = '<i></i> 이름 옆 초록 점 = 서버로 확인된 실제 작업 · 나머지 움직임은 연출';
    setSpeed(1);
    setupCamera();
    started = true;
    var startNow = Date.now();
    // Initial placement: whoever should be in the office starts at their place (no 13-person parade on load)
    var sim = seoulParts(simNow());
    actors.forEach(function (a, id) {
      var r = routine(id, sim.day, sim.minute);
      a.phase = r;
      if (r.phase === 'home' || r.phase === 'commute') { a.mode = 'away'; a.node.hidden = true; a.until = startNow + 2000; return; }
      var s = homeSeat(id); a.node.hidden = false; a.x = s.x; a.y = s.y; a.seat = s; a.mode = 'still'; a.pose = s.pose; a.z = s.z; a.activity = '근무';
      a.until = startNow + 800 + rng() * 6000; reserved.set(s.id, id);
    });
    updateClock(); root.setInterval(updateClock, 1000);
    root.requestAnimationFrame(loop);
    fetchCatalogue();
  }
  function fetchCatalogue() {
    if (root.V7_INLINE_CATALOGUE) { Object.keys(root.V7_INLINE_CATALOGUE.characters).forEach(function (k) { frames[k] = root.V7_INLINE_CATALOGUE.characters[k].poses; }); return; }
    if (!root.fetch) return;
    root.fetch(asset(BASE + 'catalogue.json')).then(function (r) { return r.json(); }).then(function (c) {
      catalogue = c; Object.keys(c.characters || {}).forEach(function (k) { frames[k] = c.characters[k].poses; });
    }).catch(function () {});
  }
  /* Site integration: replace the V5 painted stage inside its viewport, keep the shell around it. */
  function autoMount(shell) {
    var vp = d && d.getElementById('v5MapViewport'), old = d && d.getElementById('v5Stage');
    if (!vp || started) return started;
    if (old) old.hidden = true;
    var box = el('div', '', vp); box.id = 'v7Office';
    mount(box, {});
    return true;
  }
  function sync(list, serverKnown, taskList) {
    members = Array.isArray(list) ? list : []; verified = serverKnown === true; tasks = Array.isArray(taskList) ? taskList : [];
    if (started) refreshReal();
  }

  return Object.freeze({
    W: W, H: H, CAST: CAST, ROOMS: ROOMS, DESKS: DESKS, ENTRANCE: ENTRANCE,
    buildWorld: buildWorld, buildGrid: buildGrid, findPath: findPath, routine: routine, shift: shift, pickBreak: pickBreak,
    seoulParts: seoulParts, setTime: setTime, realStatus: realStatus, mount: mount, autoMount: autoMount, sync: sync, setSpeed: setSpeed, describe: describe,
    _actors: function () { return actors; }
  });
});
