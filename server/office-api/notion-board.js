'use strict';
// GET /api/notion/board : Notion TASK DB grouped by "업무 폴더" for the jh-hq 상황판.
// Read-only. Needs NOTION_TOKEN (internal integration, shared with the TASK page) in .env.
// Mounted after the x-api-key middleware, so it is protected like every other /api route.
const DS = process.env.NOTION_TASK_DS || 'feb2747d-09b8-83d5-9627-87de7861fb27';
const AREAS = ['개인업무', '일상', '대외활동', '팀업무', '기관업무', '회의'];
const TTL = 5 * 60 * 1000, MIN_REFRESH = 30 * 1000;
let cache = null, cachedAt = 0, inflight = null;

const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const plain = p => (p && (p.title || p.rich_text) || []).map(t => t.plain_text).join('').trim();

function toTask(page) {
  const p = page.properties || {};
  const status = (p['진행 상태'] && p['진행 상태'].status && p['진행 상태'].status.name) || '미진행';
  const done = !!(p['완료'] && p['완료'].checkbox) || status === '완료';
  const date = p['날짜'] && p['날짜'].date ? p['날짜'].date.start.slice(0, 10) : null;
  const sub = p['세부업무'] && p['세부업무'].select && p['세부업무'].select.name;
  const rel = k => !!(p[k] && Array.isArray(p[k].relation) && p[k].relation.length);
  // 사례 관련 업무는 제목을 내보내지 않는다 (개인정보 지침). 개수와 상태만 집계.
  const sensitive = sub === '사례관리' || sub === '사례회의' || rel('관련 사례') || rel('관련 상담');
  return {
    id: page.id,
    title: sensitive ? '사례 업무 (노션에서 확인)' : (plain(p['업무']) || '(제목 없음)'),
    masked: sensitive,
    area: (p['업무 폴더'] && p['업무 폴더'].select && p['업무 폴더'].select.name) || '미분류',
    status: done ? '완료' : status,
    done,
    date,
    doneDate: p['완료일'] && p['완료일'].date ? p['완료일'].date.start.slice(0, 10) : null,
    priority: (p['우선순위'] && p['우선순위'].select && p['우선순위'].select.name) || null,
    url: page.url,
  };
}

async function fetchAll(token) {
  const rows = [];
  let cursor;
  for (let i = 0; i < 20; i++) {
    const r = await fetch(`https://api.notion.com/v1/data_sources/${DS}/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Notion-Version': '2025-09-03', 'Content-Type': 'application/json' },
      body: JSON.stringify({ page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) { const e = new Error('notion ' + r.status); e.status = r.status; throw e; }
    const j = await r.json();
    rows.push(...j.results.filter(x => x.object === 'page' && !x.in_trash && !x.archived));
    if (!j.has_more) break;
    cursor = j.next_cursor;
  }
  return rows;
}

function build(pages) {
  const today = kstToday();
  const tasks = pages.map(toTask);
  const names = AREAS.concat([...new Set(tasks.map(t => t.area))].filter(a => !AREAS.includes(a)));
  const areas = names.map(name => {
    const list = tasks.filter(t => t.area === name);
    const open = list.filter(t => !t.done);
    return {
      name, total: list.length, done: list.length - open.length,
      doing: open.filter(t => t.status === '진행중').length,
      waiting: open.filter(t => t.status === '회신 대기').length,
      todo: open.filter(t => t.status !== '진행중' && t.status !== '회신 대기').length,
      overdue: open.filter(t => t.date && t.date < today).length,
    };
  }).filter(a => a.total);
  const byDate = (a, b) => (a.date || '9999') < (b.date || '9999') ? -1 : (a.date || '9999') > (b.date || '9999') ? 1 : 0;
  const open = tasks.filter(t => !t.done).sort(byDate);
  // completed: newest 20 per area keeps the payload small
  const done = tasks.filter(t => t.done).sort((a, b) => ((b.doneDate || b.date || '') > (a.doneDate || a.date || '') ? 1 : -1));
  const doneCapped = names.flatMap(n => done.filter(t => t.area === n).slice(0, 20));
  return { updatedAt: new Date().toISOString(), today, areas, tasks: open.concat(doneCapped) };
}

module.exports = function mount(app) {
  app.get('/api/notion/board', async (req, res) => {
    const token = process.env.NOTION_TOKEN;
    if (!token) return res.status(503).json({ error: 'notion_not_configured' });
    const age = Date.now() - cachedAt;
    const want = req.query.refresh === '1' && age > MIN_REFRESH;
    if (cache && age < TTL && !want) return res.json({ ...cache, cached: true });
    try {
      inflight = inflight || fetchAll(token).then(build).finally(() => { inflight = null; });
      cache = await inflight; cachedAt = Date.now();
      res.json({ ...cache, cached: false });
    } catch (e) {
      if (cache) return res.json({ ...cache, cached: true, stale: true });
      res.status(502).json({ error: e.status === 401 || e.status === 404 ? 'notion_no_access' : 'notion_unavailable' });
    }
  });
};
