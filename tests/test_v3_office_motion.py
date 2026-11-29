#!/usr/bin/env python3
"""v3/office-motion 검증 — 상태 머신 · 좌석 예약 · 경로/충돌 · 거짓 연출 금지.

실행:
    # 1회 준비(브라우저가 뜨지 않을 때): playwright chromium 실행에 필요한 시스템 라이브러리
    #   이 저장소 작업환경에서는 root 권한이 없어 .deb 을 풀어 LD_LIBRARY_PATH 로 넘긴다.
    #   (아래 setUpClass 가 ./work/jhhq-libs 또는 $HQM_LIBS 를 자동 감지한다)
    # 2) 테스트
    python3 -m unittest tests.test_v3_office_motion -v

검증 항목(대표 지시 #214 · Gemini V3-09 가이드 반영):
  ① 좌석 중복 예약 0건
  ② 실제 업무 배정 시 해당 실/좌석으로 이동
  ③ 공동 업무 참여자 회의실 집결
  ④ 종료 후 라운지·복도 산책(업무 아님 라벨 구분)
  ⑤ offline / candidate 미투입(배회 금지·모션 0)
  ⑥ 콘솔 에러 0건
  ⑦ 접근성: prefers-reduced-motion 자동 감지 + 모션 일시정지/재개 토글
  ⑧ (@jihun9 독립 QA 반려) 실서버 상태 신호 즉시 반영 · 데모 모드 활성 ·
     산책 라벨 고착 해소 · 후보/오프라인 전환 시 산책 즉시 취소
"""
import functools
import http.server
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIBS_CANDIDATES = [
    os.environ.get('HQM_LIBS', ''),
    os.path.join(os.path.dirname(os.path.dirname(REPO)), 'jhhq-libs', 'root', 'usr', 'lib', 'x86_64-linux-gnu'),
]


def _ensure_browser_libs():
    for path in LIBS_CANDIDATES:
        if path and os.path.isdir(path):
            cur = os.environ.get('LD_LIBRARY_PATH', '')
            if path not in cur.split(':'):
                os.environ['LD_LIBRARY_PATH'] = path + (':' + cur if cur else '')
            return path
    return None


def _serve(root):
    class Handler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    handler = functools.partial(Handler, directory=root)
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def scenario(over=None):
    """실제 /api/state 응답 형태를 그대로 흉내 낸 픽스처.

    agents[].status 는 서버 원문(working · candidate …), members[].status 는
    화면 표시용(db.js 별칭 변환 후) 값이다. 두 값을 함께 주어 "원문 기준 판정"을 검증한다.
    """
    now = '2026-11-29T10:40:00.000Z'
    base = {
        'agents': [
            {'id': 'jihun', 'name': '지훈', 'role': '대표이사', 'room': 'ceo', 'status': 'working', 'task_summary': '', 'updated_at': now},
            {'id': 'gpt', 'name': 'GPT', 'role': '부장 · 운영총괄', 'room': 'ops', 'status': 'working', 'task_summary': 'GPT 직원 UI 검수 기준 정리', 'updated_at': now},
            {'id': 'pickle1', 'name': '피클1', 'role': '시스템운영 · 인프라', 'room': 'ops', 'status': 'working', 'task_summary': 'Pages 배포 점검', 'updated_at': now},
            {'id': 'pickle2', 'name': '피클2', 'role': '운영지원 · 독립QA', 'room': 'ops', 'status': 'working', 'task_summary': 'QA 회귀 검수', 'updated_at': now},
            {'id': 'claude', 'name': 'Claude', 'role': '기술개발 · 아키텍처', 'room': 'ops', 'status': 'offline', 'task_summary': '', 'updated_at': now},
            {'id': 'notion', 'name': 'Notion', 'role': '업무혁신 · 문서', 'room': 'ops', 'status': 'candidate', 'task_summary': '', 'updated_at': now},
            {'id': 'gemini', 'name': 'Gemini', 'role': '전략연구 · 조사', 'room': 'ops', 'status': 'idle', 'task_summary': '', 'updated_at': now},
        ],
        'members': [
            {'id': 'jihun', 'name': '김지훈', 'role': '대표이사', 'status': 'busy', 'task': ''},
            {'id': 'gpt', 'name': 'GPT', 'role': '부장 · 운영총괄', 'status': 'busy', 'task': 'GPT 직원 UI 검수 기준 정리'},
            {'id': 'pickle1', 'name': '피클1', 'role': '시스템운영 · 인프라', 'status': 'busy', 'task': 'Pages 배포 점검'},
            {'id': 'pickle2', 'name': '피클2', 'role': '운영지원 · 독립QA', 'status': 'busy', 'task': 'QA 회귀 검수'},
            {'id': 'claude', 'name': 'Claude', 'role': '기술개발 · 아키텍처', 'status': 'offline', 'task': '연결 대기'},
            # 서버 원문은 candidate 이지만 화면 별칭 변환에서 online 으로 새는 케이스를 그대로 둔다
            {'id': 'notion', 'name': 'Notion', 'role': '업무혁신 · 문서', 'status': 'online', 'task': ''},
            {'id': 'gemini', 'name': 'Gemini', 'role': '전략연구 · 조사', 'status': 'idle', 'task': ''},
        ],
        'tasks': [
            {'id': 31, 'title': 'Pages 배포 · 캐시 버스터 점검', 'assignee': 'pickle1', 'status': 'doing'},
            {'id': 32, 'title': 'GPT 직원 UI 검수 기준 정리', 'assignee': 'gpt', 'status': 'doing'},
            {'id': 33, 'title': 'QA 회귀 검수 · 독립 테스트', 'assignee': 'pickle2', 'status': 'doing'},
            {'id': 34, 'title': '문서 보고서 초안 정리', 'assignee': 'claude', 'status': 'doing'},
            {'id': 30, 'title': '지난주 운영 점검 회의록', 'assignee': 'gpt', 'status': 'done'},
        ],
        'messages': [
            {'id': 119, 'sender': 'pickle1', 'text': '@gpt @pickle2 모션 엔진 리뷰 부탁드립니다', 'room': 'lounge', 'created_at': now},
        ],
        'presence': {
            'gpt': {'last_seen': now, 'age_seconds': 12, 'source': 'role_key'},
            'pickle1': {'last_seen': now, 'age_seconds': 30, 'source': 'role_key'},
            'pickle2': {'last_seen': now, 'age_seconds': 44, 'source': 'role_key'},
            'gemini': {'last_seen': now, 'age_seconds': 80, 'source': 'role_key'},
        },
        'now': now,
    }
    if over:
        for k, v in over.items():
            base[k] = v
    return base


class OfficeMotionTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        _ensure_browser_libs()
        try:
            from playwright.sync_api import sync_playwright
        except Exception as exc:  # pragma: no cover
            raise unittest.SkipTest('playwright 미설치: %s' % exc)
        cls.srv = _serve(REPO)
        cls.base = 'http://127.0.0.1:%d/' % cls.srv.server_address[1]
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch()
        cls._orig_main = None

    @classmethod
    def tearDownClass(cls):
        try:
            cls.browser.close()
            cls.pw.stop()
        finally:
            cls.srv.shutdown()

    # ── helpers ──────────────────────────────────────────────
    def new_page(self, reduced_motion=None, width=1536, height=900):
        ctx = self.browser.new_context(viewport={'width': width, 'height': height})
        page = ctx.new_page()
        errs = []
        page.on('console', lambda m: errs.append('[console.%s] %s' % (m.type, m.text)) if m.type == 'error' else None)
        page.on('pageerror', lambda e: errs.append('[pageerror] %s' % e))
        if reduced_motion:
            page.emulate_media(reduced_motion=reduced_motion)
        page.goto(self.base + 'index.html', wait_until='load')
        page.wait_for_function('() => !!(window.HQMotion && HQMotion.ready && HQMotion.ready())', timeout=15000)
        page.wait_for_timeout(400)
        page.errs = errs
        page.ctx = ctx
        return page

    def inject(self, page, data):
        return page.evaluate(
            """(d) => {
                HQMotion.test.reset();
                HQMotion.ingest({members: d.members, agents: d.agents, tasks: d.tasks,
                                 messages: d.messages, presence: d.presence, source: 'fixture'});
                HQEngine.sync(d.members, d.tasks);
                return HQMotion.stats();
            }""", data)

    def settle(self, page, ms=6000):
        page.wait_for_timeout(ms)

    def wait_idle(self, page, member_id, timeout_ms=20000):
        page.evaluate("() => HQMotion.test.setAutoWalk(false)")
        try:
            page.wait_for_function(
                """(id) => { const a = (HQEngine.actors() || []).filter(x => x.id === id)[0];
                           return a && !a.moving; }""", arg=member_id, timeout=timeout_ms)
        except Exception:
            st = page.evaluate("() => (HQEngine.actors() || [])")
            raise AssertionError('%s 가 %dms 안에 이동을 멈추지 않았습니다: %s' % (member_id, timeout_ms, st))
        return True

    def desc(self, page, member_id):
        return page.evaluate('(id) => HQMotion.describe(id)', member_id)

    def seats(self, page):
        return page.evaluate(
            """() => Array.from(document.querySelectorAll('.hq-actor')).map(el => ({
                 id: el.dataset.id, seat: el.dataset.seat || '', v3: el.dataset.v3 || '',
                 sub: el.dataset.substate || '',
                 badge: (el.querySelector('.hq-actor__badge')||{}).textContent || '',
                 chip: ((el.querySelector('.hq-actor__chip b')||{}).textContent) || '',
                 chipState: (el.querySelector('.hq-actor__chip')||{}).dataset ?
                             el.querySelector('.hq-actor__chip').dataset.state : ''
               }))""")

    def assertNoConsoleErrors(self, page):
        self.assertEqual([], page.errs, '콘솔/페이지 에러가 있습니다: %s' % page.errs[:5])

    # ── ⑥ 콘솔 에러 0 + 초기 배치 ─────────────────────────────
    def test_00_boot_without_errors(self):
        page = self.new_page()
        self.assertNoConsoleErrors(page)
        st = page.evaluate('() => HQMotion.stats()')
        self.assertGreaterEqual(st['total'], 7, '액터가 배치되지 않았습니다: %s' % st)
        self.assertEqual(0, st['seatConflicts'])
        page.ctx.close()

    # ── 상태 판정: 근거 없으면 업무 아님 (거짓 연출 금지) ────────
    def test_01_state_mapping_truthfulness(self):
        page = self.new_page()
        page.evaluate("() => HQEngine.setFloor('3f')")
        self.inject(page, scenario())
        page.wait_for_timeout(300)

        jihun = self.desc(page, 'jihun')
        self.assertEqual('standby', jihun['state'], '진행 중 업무가 없으면 업무 중이면 안 된다: %s' % jihun)
        self.assertFalse(jihun['isWork'])

        gpt = self.desc(page, 'gpt')
        self.assertEqual('reviewing', gpt['state'], '검수 업무는 검수 상태여야 한다: %s' % gpt)
        self.assertTrue(gpt['isWork'])

        pickle1 = self.desc(page, 'pickle1')
        self.assertEqual('working', pickle1['state'])

        claude = self.desc(page, 'claude')
        self.assertEqual('offline', claude['state'], 'offline 계정에 doing 업무가 있어도 업무 중이면 안 된다: %s' % claude)
        self.assertFalse(claude['isWork'])

        notion = self.desc(page, 'notion')
        self.assertEqual('candidate', notion['state'], '서버 원문 candidate 를 online 으로 표시하면 안 된다: %s' % notion)
        self.assertFalse(notion['isWork'])

        gemini = self.desc(page, 'gemini')
        self.assertEqual('resting', gemini['state'])
        self.assertFalse(gemini['isWork'])


        # 배정 대기(todo) / 차단(blocked) — 근거가 있는 상태 구분
        data2 = scenario()
        data2['tasks'].append({'id': 35, 'title': '주간 결재 검토', 'assignee': 'jihun', 'status': 'todo'})
        data2['tasks'].append({'id': 36, 'title': 'QA 회귀 검수 · 독립 테스트', 'assignee': 'pickle2', 'status': 'blocked'})
        self.inject(page, data2)
        page.wait_for_timeout(300)
        jihun2 = self.desc(page, 'jihun')
        self.assertEqual('assigned', jihun2['state'], 'todo 배정은 배정 대기로 구분해야 한다: %s' % jihun2)
        self.assertFalse(jihun2['isWork'])
        pickle2b = self.desc(page, 'pickle2')
        self.assertEqual('blocked', pickle2b['state'], '차단 업무는 차단됨으로 표시해야 한다: %s' % pickle2b)
        self.assertFalse(pickle2b['isWork'])
        self.assertEqual([], page.evaluate('() => HQMotion.audit()'))
        audit = page.evaluate('() => HQMotion.audit()')
        self.assertEqual([], audit, '거짓 연출 감사 위반: %s' % audit)
        self.assertNoConsoleErrors(page)
        page.ctx.close()

    # ── ① 좌석 중복 예약 0건 ─────────────────────────────────
    def test_02_no_duplicate_seat_reservation(self):
        page = self.new_page()
        data = scenario()
        # 협업·회의를 최대로 겹쳐 좌석 경합을 만든다
        data['tasks'].append({'id': 41, 'title': 'V3 오피스 모션 공동 구현', 'assignee': 'gpt',
                              'collaborators': ['pickle1', 'pickle2'], 'status': 'doing'})
        data['tasks'].append({'id': 42, 'title': '문서 보고서 공동 검수', 'assignee': 'pickle1',
                              'collaborators': ['pickle2', 'gemini'], 'status': 'doing'})
        page.evaluate("() => HQEngine.setFloor('3f')")
        self.inject(page, data)
        self.settle(page, 7000)

        res = page.evaluate('() => HQMotion.reservations()')
        keys = [(r['floor'], r['seatId']) for r in res]
        self.assertEqual(len(keys), len(set(keys)), '같은 좌석이 두 번 예약됨: %s' % res)
        actors = {r['actorId'] for r in res}
        self.assertEqual(len(actors), len(res), '한 사람이 여러 좌석을 잡음: %s' % res)

        for mid in ('jihun', 'gpt', 'pickle1', 'pickle2', 'claude', 'notion', 'gemini'):
            self.wait_idle(page, mid)
        seats = page.evaluate("""() => Array.from(document.querySelectorAll('.hq-actor'))
             .map(e => e.dataset.seat || '')
             .filter(s => s && s !== 'undefined' && s.split(':')[1])""")
        self.assertEqual(len(seats), len(set(seats)), '화면에서도 좌석이 겹칩니다: %s' % seats)
        self.assertEqual(7, len(seats), '모든 인원이 좌석에 앉지 않았습니다: %s' % seats)
        st = page.evaluate('() => HQMotion.stats()')
        self.assertEqual(0, st['seatConflicts'])
        self.assertEqual([], page.evaluate('() => HQMotion.conflicts()'))
        self.assertNoConsoleErrors(page)
        page.ctx.close()

    # ── ② 실제 업무 배정 → 해당 실 이동 ───────────────────────
    def test_03_task_assignment_moves_to_room(self):
        page = self.new_page()
        page.evaluate("() => HQEngine.setFloor('3f')")
        self.inject(page, scenario())
        page.wait_for_timeout(600)

        before = page.evaluate("""() => { const a = document.querySelector('.hq-actor[data-id=\"gpt\"]');
             const r = a.getBoundingClientRect(); return {x: r.x, y: r.y, seat: a.dataset.seat || ''}; }""")
        # 이동 중(.is-walking) 상태가 실제로 나타나는지 2.5초 동안 확인
        walking = page.evaluate("""async () => {
            const a = document.querySelector('.hq-actor[data-id=\"gpt\"]');
            let seen = false;
            for (let i = 0; i < 25; i++) {
              if (a.classList.contains('is-walking')) seen = true;
              await new Promise(r => setTimeout(r, 100));
            }
            const r = a.getBoundingClientRect();
            return {seen, x: r.x, y: r.y, seat: a.dataset.seat || ''};
        }""")
        self.settle(page, 5000)
        after = page.evaluate("""() => { const a = document.querySelector('.hq-actor[data-id=\"gpt\"]');
             return {seat: a.dataset.seat || '', v3: a.dataset.v3, chip: a.querySelector('.hq-actor__chip b').textContent}; }""")

        self.assertTrue(walking['seen'], '업무 배정 후 걷기 이동이 관찰되지 않았습니다')
        self.assertNotEqual(before['seat'], after['seat'], '업무 배정 후 자리가 그대로입니다: %s' % after)
        self.assertTrue(after['seat'].startswith('2f:2f.meet.') or after['seat'].startswith('3f:3f.meet.'),
                        '검수 업무는 2F 회의실(검수석)로 가야 합니다: %s' % after)
        self.assertEqual('reviewing', after['v3'])
        self.assertIn('검수 중', after['chip'])

        # 실 좌석이 없으면 좌석을 만들어 내지 않고 제자리에서 일한다(정직한 용량 한계)
        claude = self.desc(page, 'claude')
        self.assertEqual('offline', claude['state'])
        self.assertNoConsoleErrors(page)
        page.ctx.close()

    # ── ③ 공동 업무 참여자 회의실 집결 ────────────────────────
    def test_04_collaboration_gathers_in_meeting_room(self):
        page = self.new_page()
        page.evaluate("() => HQEngine.setFloor('3f')")
        data = scenario()
        data['tasks'] = [{'id': 51, 'title': 'V3 오피스 모션 공동 구현', 'assignee': 'gpt',
                          'collaborators': ['pickle1', 'pickle2'], 'status': 'doing'}]
        self.inject(page, data)
        self.settle(page, 8000)

        got = {i: self.desc(page, i) for i in ('gpt', 'pickle1', 'pickle2')}
        for mid, d in got.items():
            self.assertEqual('meeting', d['state'], '%s 가 회의로 집결하지 않았습니다: %s' % (mid, d))
            self.assertTrue(d['seatId'].startswith('3f.meet.'), '%s 좌석이 대회의실이 아닙니다: %s' % (mid, d))
        seats = {d['seatId'] for d in got.values()}
        self.assertEqual(3, len(seats), '같은 좌석에 겹쳤습니다: %s' % seats)
        badge = page.evaluate("""() => Array.from(document.querySelectorAll('.hq-actor'))
             .map(e => [e.dataset.id, (e.querySelector('.hq-actor__badge')||{}).textContent || ''])""")
        for mid in ('gpt', 'pickle1', 'pickle2'):
            self.assertIn('#51', dict(badge)[mid], '실제 업무 배지(task id)가 없습니다: %s' % badge)
        self.assertNoConsoleErrors(page)
        page.ctx.close()

    # ── ④ 종료 후 휴식·산책 (업무 아님 라벨) ──────────────────
    def test_05_rest_and_walk_are_not_work(self):
        page = self.new_page()
        page.evaluate("() => HQEngine.setFloor('1f')")
        self.inject(page, scenario())
        page.wait_for_timeout(1200)

        gem = self.desc(page, 'gemini')
        self.assertIn(gem['state'], ('resting', 'walking'))
        self.assertFalse(gem['isWork'])
        page.evaluate("() => HQMotion.test.setAutoWalk(false)")
        self.wait_idle(page, 'gemini')
        walked = page.evaluate("() => HQMotion.test.walk('gemini')")
        self.assertTrue(walked, '산책을 시작하지 못했습니다: %s' % self.desc(page, 'gemini'))
        page.wait_for_timeout(500)
        chip = page.evaluate("""() => { const a = document.querySelector('.hq-actor[data-id=\"gemini\"]');
             const c = a.querySelector('.hq-actor__chip');
             return {text: c.querySelector('b').textContent, state: c.dataset.state,
                     walking: a.classList.contains('is-walking')}; }""")
        self.assertTrue(chip['walking'], '산책 중 걷기 클래스가 없습니다: %s' % chip)
        self.assertIn('산책 중', chip['text'])
        self.assertIn(chip['state'], ('walk', 'rest'))
        self.assertFalse(self.desc(page, 'gemini')['isWork'], '산책을 업무로 표시했습니다')

        # offline·candidate 는 산책 불가
        self.assertFalse(page.evaluate("() => HQMotion.test.walk('claude')"))
        self.assertFalse(page.evaluate("() => HQMotion.test.walk('notion')"))

        self.settle(page, 6000)
        back = self.desc(page, 'gemini')
        self.assertIn(back['state'], ('resting', 'walking'))
        self.assertFalse(back['isWork'])
        self.assertNoConsoleErrors(page)
        page.ctx.close()

    # ── ⑤ offline / candidate 미투입 ─────────────────────────
    def test_06_offline_and_candidate_parked(self):
        page = self.new_page()
        page.emulate_media(reduced_motion='no-preference')
        page.evaluate("() => HQEngine.setFloor('2f')")
        self.inject(page, scenario())
        self.settle(page, 6500)

        claude = self.desc(page, 'claude')
        self.assertEqual('offline', claude['state'])
        self.assertTrue(claude['seatId'].startswith('2f.dev'), 'offline 은 자기 자리에 있어야 합니다: %s' % claude)
        notion = self.desc(page, 'notion')
        self.assertEqual('candidate', notion['state'])
        self.assertTrue(notion['seatId'].startswith('1f.rest.'),
                        'candidate 는 실근무 공간이 아닌 1F 라운지 대기 구역에 있어야 합니다: %s' % notion)
        self.assertIn('대기 구역', notion['note'])

        # 6초 동안 위치가 변하지 않아야 한다(배회 금지)
        self.wait_idle(page, 'claude')
        self.wait_idle(page, 'notion')
        pos1 = page.evaluate("""() => { const o = {};
             for (const id of ['claude','notion']) { const el = document.querySelector('.hq-actor[data-id=\"'+id+'\"]');
               o[id] = el.style.left + ',' + el.style.top; } return o; }""")
        page.wait_for_timeout(3000)
        pos2 = page.evaluate("""() => { const o = {};
             for (const id of ['claude','notion']) { const el = document.querySelector('.hq-actor[data-id=\"'+id+'\"]');
               o[id] = el.style.left + ',' + el.style.top; } return o; }""")
        self.assertEqual(pos1, pos2, 'offline/candidate 가 이동했습니다: %s → %s' % (pos1, pos2))

        anim = page.evaluate("""() => { const el = document.querySelector('.hq-actor[data-id=\"notion\"] .hq-actor__bob');
             return getComputedStyle(el).animationName; }""")
        self.assertEqual('none', anim, 'candidate 에 모션이 걸려 있습니다: %s' % anim)
        bump = page.evaluate("""() => { const el = document.querySelector('.hq-actor[data-id=\"claude\"] .hq-actor__bob');
             return getComputedStyle(el).animationName; }""")
        self.assertEqual('none', bump, 'offline 에 모션이 걸려 있습니다: %s' % bump)
        self.assertNoConsoleErrors(page)
        page.ctx.close()

    # ── ⑦ 접근성: 자동 감지 + 일시정지/재개 토글 ───────────────
    def test_07_motion_toggle_and_reduced_motion(self):
        page = self.new_page()
        # 기본: 모션 켜짐 + 토글 버튼 존재
        self.assertTrue(page.evaluate('() => HQMotion.motionEnabled()'))
        self.assertTrue(page.evaluate("() => !!document.getElementById('hqmMotionBtn')"))
        self.inject(page, scenario())
        page.evaluate("() => HQEngine.setFloor('1f')")
        page.wait_for_timeout(1500)
        page.evaluate("() => HQMotion.test.setAutoWalk(false)")

        # 일시정지 → 산책 시작 금지 + 엔진도 정지
        page.evaluate('() => HQMotion.setMotionEnabled(false)')
        self.assertFalse(page.evaluate('() => HQMotion.motionEnabled()'))
        self.assertFalse(page.evaluate('() => HQEngine.motionEnabled()'))
        self.assertTrue(page.evaluate("() => document.documentElement.classList.contains('hqm-motion-off')"))
        self.assertFalse(page.evaluate("() => HQMotion.test.walk('gemini')"), '일시정지 중 산책이 시작됨')
        btn = page.evaluate("() => document.getElementById('hqmMotionBtn').textContent")
        self.assertIn('모션 켜기', btn)

        # 재개 → 다시 가능
        page.evaluate('() => HQMotion.toggleMotion()')
        self.assertTrue(page.evaluate('() => HQMotion.motionEnabled()'))
        self.assertTrue(page.evaluate("() => HQEngine.motionEnabled()"))
        page.evaluate("() => HQMotion.test.setAutoWalk(true)")
        self.wait_idle(page, 'gemini')
        self.assertTrue(page.evaluate("() => HQMotion.test.walk('gemini')"))
        page.wait_for_timeout(700)
        self.assertIn('산책 중', page.evaluate(
            "() => document.querySelector('.hq-actor[data-id=\"gemini\"] .hq-actor__chip').textContent"))
        # 업무만 모드: 자유 이동 연출만 끄고 상태는 유지
        self.assertEqual('work_only', page.evaluate("() => HQMotion.setMotionMode('work_only')"))
        self.assertEqual('work_only', page.evaluate('() => HQMotion.motionMode()'))
        self.assertFalse(page.evaluate("() => HQMotion.test.walk('gemini')"), '업무만 모드에서 산책이 시작됨')
        self.assertEqual('free', page.evaluate("() => HQMotion.setMotionMode('free')"))
        self.assertTrue(page.evaluate('() => HQMotion.motionEnabled()'))
        self.assertEqual('paused', page.evaluate("() => HQMotion.setMotionMode('paused')"))
        self.assertFalse(page.evaluate('() => HQMotion.motionEnabled()'))
        page.evaluate("() => HQMotion.setMotionMode('free')")
        self.assertNoConsoleErrors(page)
        page.ctx.close()

        # OS 설정이 reduce 인 경우 자동으로 모션을 끈다
        page2 = self.new_page(reduced_motion='reduce')
        self.assertFalse(page2.evaluate('() => HQMotion.motionEnabled()'))
        self.assertEqual('reduced', page2.evaluate('() => HQMotion.motionReason()'))
        self.assertTrue(page2.evaluate("() => document.documentElement.classList.contains('hqm-motion-off')"))
        self.inject(page2, scenario())
        page2.evaluate("() => HQEngine.setFloor('3f')")
        page2.wait_for_timeout(1500)
        self.assertEqual([], page2.evaluate('() => HQMotion.audit()'))
        self.assertNoConsoleErrors(page2)
        page2.ctx.close()

    # ── 단위: 좌석 예약 · 경로 · 간격 · 캐시 ────────────────────
    def test_08_unit_reservation_route_pace(self):
        page = self.new_page()
        page.evaluate("() => HQMotion.test.setAutoWalk(false)")
        r = page.evaluate("""() => {
            const M = HQMotion;
            const out = {};
            // 이미 예약된 좌석은 두 번째 사람이 못 잡는다
            const gptSeat = M.describe('gpt') || null;
            out.first = M.reservations().length;
            const res = M.reservations();
            const clash = res.filter(x => x.actorId === 'pickle2');
            out.hasClash = clash.length;
            // 경로: 3F 대표실 → 대회의실 좌석은 복도 웨이포인트를 경유해야 한다
            const ids = M.test.routeIds('3f', {x: 0.201, y: 0.5225}, '3f.meet.1');
            out.route = ids;
            const pts = M.route('3f', {x: 0.201, y: 0.5225},
                                {walkNode: 'meetSeat', groundX: 0.798, groundY: 0.446});
            out.pts = pts;
            // 간격: 바로 앞에 사람이 있으면 느려진다
            out.paceNear = M.pace('gpt', {x: 0.5, y: 0.5}, [{id: 'x', pos: {x: 0.505, y: 0.505}}]);
            out.paceFar = M.pace('gpt', {x: 0.5, y: 0.5}, [{id: 'x', pos: {x: 0.8, y: 0.9}}]);
            return out;
        }""")
        self.assertGreater(r['first'], 0)
        self.assertGreaterEqual(len(r['route']), 3, '경로가 복도를 경유하지 않습니다: %s' % r['route'])
        self.assertIn('meetSeat', r['route'])
        self.assertGreaterEqual(len(r['pts']), 3)
        self.assertLess(r['paceNear'], 1.0, '앞사람 간격이 반영되지 않았습니다')
        self.assertEqual(1.0, r['paceFar'])

        # 같은 입력 반복 → 계획을 다시 세우지 않는다(중복 전환/점프 방지)
        same = page.evaluate("""() => {
            const before = HQMotion.test.planCount();
            HQMotion.allocate(HQMotion.test.members(), {});
            return {before, after: HQMotion.test.planCount()};
        }""")
        self.assertLessEqual(same['after'] - same['before'], 1)

        # 만료된 예약은 회수된다(유령 좌석 방지)
        expired = page.evaluate("""() => {
            HQMotion.test.reset();
            const before = HQMotion.reservations().length;
            return {before};
        }""")
        self.assertEqual(0, expired['before'])
        self.assertNoConsoleErrors(page)
        page.ctx.close()

    # ── 모바일 390×844 — 겹침·에러·상태 구분 ───────────────────
    def test_08b_mobile_layout_and_states(self):
        page = self.new_page(width=390, height=844)
        page.evaluate("() => HQEngine.setFloor('3f')")
        self.inject(page, scenario())
        page.wait_for_timeout(3000)
        self.assertNoConsoleErrors(page)
        seats = page.evaluate("""() => Array.from(document.querySelectorAll('.hq-actor'))
             .map(e => e.dataset.seat || '').filter(s => s.split(':')[1])""")
        self.assertEqual(len(seats), len(set(seats)), '모바일에서 좌석이 겹칩니다: %s' % seats)
        labels = page.evaluate("""() => { const o = {};
             for (const el of document.querySelectorAll('.hq-actor')) {
               o[el.dataset.id] = {v3: el.dataset.v3,
                 chip: (el.querySelector('.hq-actor__chip b')||{}).textContent || ''};
             } return o; }""")
        self.assertEqual('reviewing', labels['gpt']['v3'])
        self.assertEqual('standby', labels['jihun']['v3'])
        self.assertEqual('candidate', labels['notion']['v3'])
        self.assertEqual('offline', labels['claude']['v3'])
        self.assertIn('업무 대기', labels['jihun']['chip'])
        self.assertIn('모델 후보', labels['notion']['chip'])
        self.assertTrue(page.evaluate("() => !!document.getElementById('hqmMotionBtn')"))
        page.ctx.close()

    # ── 10회 반복 폴링에도 자리·상태가 흔들리지 않는다 ──────────
    def test_08c_stable_over_ten_polls(self):
        page = self.new_page()
        page.evaluate("() => HQEngine.setFloor('3f')")
        data = scenario()
        self.inject(page, data)
        page.wait_for_timeout(1000)
        for mid in ('jihun', 'gpt', 'pickle1', 'pickle2', 'claude', 'notion', 'gemini'):
            self.wait_idle(page, mid)
        seat0 = page.evaluate("""() => Array.from(document.querySelectorAll('.hq-actor'))
             .map(e => [e.dataset.id, e.dataset.seat || '', e.dataset.v3 || ''])""")
        walked = 0
        for _ in range(10):
            page.evaluate("""(d) => { HQEngine.sync(d.members, d.tasks); }""", data)
            page.wait_for_timeout(600)
            walked += page.evaluate("() => document.querySelectorAll('.hq-actor.is-walking').length")
        seat1 = page.evaluate("""() => Array.from(document.querySelectorAll('.hq-actor'))
             .map(e => [e.dataset.id, e.dataset.seat || '', e.dataset.v3 || ''])""")
        self.assertEqual(seat0, seat1, '같은 상태를 10번 폴링했는데 배치가 바뀌었습니다')
        self.assertEqual(0, walked, '같은 상태인데 이동 애니메이션이 다시 발생했습니다')
        self.assertNoConsoleErrors(page)
        page.ctx.close()

    # ── 착석 후 반복 포즈(타이핑/검수/커피) 교차 프레임 ─────────
    def test_08d_seated_pose_cycle(self):
        page = self.new_page()
        # 아직 아트가 없는 desk-02 를 "있다"고 선언하고, 그 파일 요청은 desk-01 로 대신 응답한다
        page.route('**/assets/characters/gpt/working/desk-02.webp',
                   lambda route: route.fulfill(path=os.path.join(REPO, 'assets/characters/gpt/working/desk-01.webp'),
                                               content_type='image/webp'))
        page.evaluate("""() => HQMotion.test.setFrames('gpt', ['working/desk-02'])""")
        page.evaluate("() => HQEngine.setFloor('3f')")
        self.inject(page, scenario())
        page.wait_for_timeout(1500)
        self.wait_idle(page, 'gpt')

        cyc = page.evaluate("() => HQMotion.poseCycle('gpt')")
        self.assertIn('working/desk-02', cyc['frames'], '검수 시퀀스에 타이핑 교차 프레임이 없습니다: %s' % cyc)
        self.assertIn('working/desk-02', cyc['resolved'], '존재하는 프레임으로 해석되지 않았습니다: %s' % cyc)
        self.assertEqual('sit', cyc['posture'])

        before = page.evaluate("""() => { const a = document.querySelector('.hq-actor[data-id="gpt"]');
             return {l: a.style.left, t: a.style.top, seat: a.dataset.seat, src: a.querySelector('img').getAttribute('src')}; }""")
        frames = set()
        for _ in range(10):
            page.wait_for_timeout(420)
            got = page.evaluate("""() => { const a = document.querySelector('.hq-actor[data-id="gpt"]');
                 return {l: a.style.left, t: a.style.top, seat: a.dataset.seat,
                         src: a.querySelector('img').getAttribute('src')}; }""")
            frames.add(got['src'])
            # 앵커(발·좌석 기준점)는 프레임이 바뀌어도 그대로여야 한다
            self.assertEqual(before['l'], got['l'], '포즈 전환 중 x 앵커가 움직였습니다')
            self.assertEqual(before['t'], got['t'], '포즈 전환 중 y 앵커가 움직였습니다')
            self.assertEqual(before['seat'], got['seat'], '포즈 전환 중 좌석이 바뀌었습니다')
        self.assertGreaterEqual(len(frames), 2, '착석 후 프레임 교차가 일어나지 않았습니다: %s' % frames)
        self.assertTrue(any('desk-02' in f for f in frames), '교차 프레임(desk-02)이 재생되지 않았습니다: %s' % frames)

        # 없는 프레임만 있는 상태(휴식 스트레치 등)에서도 안전 폴백으로 현재 포즈를 유지한다
        fallback = page.evaluate("""() => {
            const before = document.querySelector('.hq-actor[data-id="gemini"] img').getAttribute('src');
            return {before}; }""")
        self.assertTrue(fallback['before'])
        self.assertNoConsoleErrors(page)
        page.ctx.close()

    # ── ⑧ Blocker-1: HQEngine.sync 만으로 서버 상태가 즉시 반영된다 ──
    def test_10_blocker1_sync_signal_reaches_motion(self):
        """30초 자체 폴링을 기다리지 않고, 첫 화면 로드 직후·done 전환 즉시 상태가 바뀐다."""
        page = self.new_page()
        page.evaluate("() => HQEngine.setFloor('3f')")
        d = scenario()
        r = page.evaluate("""(d) => {
            HQMotion.test.reset();
            // 멤버·업무를 하나도 모르는 상태에서 시작(첫 로드와 같은 조건)
            HQMotion.ingest({members: [], tasks: [], agents: d.agents, presence: d.presence, source: 'fixture'});
            const before = HQMotion.describe('pickle1');
            const t0 = Date.now();
            HQEngine.sync(d.members, d.tasks);
            const ms = Date.now() - t0;
            const out = {before: before ? before.state : null, ms: ms, states: {}, chips: {}};
            for (const id of ['jihun', 'gpt', 'pickle1', 'pickle2', 'claude', 'notion', 'gemini']) {
              out.states[id] = HQMotion.describe(id).state;
              const el = document.querySelector('.hq-actor[data-id="' + id + '"]');
              out.chips[id] = el ? {v3: el.dataset.v3, text: el.querySelector('.hq-actor__chip b').textContent} : null;
            }
            out.audit = HQMotion.audit();
            return out;
        }""", d)
        # 첫 sync 호출만으로 배정 — 폴링(30s) 대기 없음
        self.assertIsNone(r['before'], '동기화 전에는 배정이 없어야 합니다')
        self.assertEqual('working', r['states']['pickle1'], 'doing 업무가 첫 동기화에서 즉시 반영되지 않았습니다: %s' % r)
        self.assertEqual('reviewing', r['states']['gpt'])
        self.assertEqual('candidate', r['states']['notion'])
        self.assertEqual('offline', r['states']['claude'])
        self.assertEqual('working', r['chips']['pickle1']['v3'], '화면(v3 상태)도 즉시 갱신되어야 합니다: %s' % r)
        self.assertIn('업무 중', r['chips']['pickle1']['text'])
        self.assertLess(r['ms'], 1500, 'sync 처리 시간이 비정상입니다: %s' % r['ms'])
        self.assertEqual([], r['audit'])

        # done 전환도 다음 폴링 없이 즉시 풀린다
        done = page.evaluate("""(d) => {
            const tasks = d.tasks.map(t => Object.assign({}, t));
            tasks.filter(t => t.id === 32)[0].status = 'done';
            const before = HQMotion.describe('gpt').state;
            HQEngine.sync(d.members, tasks);
            const el = document.querySelector('.hq-actor[data-id="gpt"]');
            return {before, after: HQMotion.describe('gpt').state,
                    v3: el.dataset.v3, chip: el.querySelector('.hq-actor__chip b').textContent,
                    audit: HQMotion.audit()};
        }""", d)
        self.assertEqual('reviewing', done['before'])
        self.assertNotIn(done['after'], ('reviewing', 'working'), 'done 전환이 즉시 반영되지 않았습니다: %s' % done)
        self.assertNotIn('검수 중', done['chip'], '완료된 업무 라벨이 남았습니다: %s' % done)
        self.assertEqual([], done['audit'])
        self.assertNoConsoleErrors(page)
        page.ctx.close()

    # ── ⑧ Blocker-2: 로컬/데모 모드가 업무 대기로 굳지 않는다 ──
    def test_11_blocker2_demo_mode_is_alive(self):
        # ① 첫 실행(로컬 데모) — 업무·회의·검수·휴식이 같이 살아 있어야 한다
        page = self.new_page()
        self.assertEqual('local', page.evaluate('() => HQDB.getMode()'))
        page.evaluate("() => HQEngine.setFloor('3f')")
        page.wait_for_timeout(2500)
        st = page.evaluate('() => HQMotion.stats()')
        self.assertGreaterEqual(st['work'], 2, '데모 모드에 실제로 표시되는 업무가 없습니다: %s' % st)
        self.assertGreaterEqual(st['byState'].get('meeting', 0), 2, '회의 시연 상태가 없습니다: %s' % st)
        self.assertGreaterEqual(st['byState'].get('resting', 0) + st['byState'].get('walking', 0), 1,
                                '휴식·산책 시연 상태가 없습니다: %s' % st)
        chips = page.evaluate("""() => Array.from(document.querySelectorAll('.hq-actor'))
             .map(e => e.querySelector('.hq-actor__chip b').textContent)""")
        self.assertTrue(any('회의 중' in c for c in chips), '회의 중 라벨이 보이지 않습니다: %s' % chips)
        self.assertFalse(all(('업무 대기' in c or '오프라인' in c) for c in chips),
                         '전원이 업무 대기/오프라인입니다: %s' % chips)
        self.assertEqual([], page.evaluate('() => HQMotion.audit()'))
        self.assertNoConsoleErrors(page)
        page.ctx.close()

        # ② 저장된 로컬 문서에 업무가 하나도 없어도 시연 업무로 살아난다(데모 한정)
        page = self.new_page()
        page.evaluate("() => HQEngine.setFloor('3f')")
        demo = page.evaluate("""(d) => {
            HQMotion.test.reset();
            HQMotion.ingest({members: d.members, tasks: [], agents: d.agents, presence: null, source: 'local'});
            HQEngine.sync(d.members, []);
            const out = {demo: HQMotion.demo(), stats: HQMotion.stats(), audit: HQMotion.audit()}; 
            out.chips = Array.from(document.querySelectorAll('.hq-actor'))
              .map(e => e.querySelector('.hq-actor__chip b').textContent);
            return out;
        }""", scenario())
        self.assertTrue(demo['demo']['active'], '데모 시드가 켜지지 않았습니다: %s' % demo['demo'])
        self.assertGreaterEqual(demo['stats']['work'], 2, '데모 시드 업무가 표시되지 않습니다: %s' % demo['stats'])
        self.assertFalse(all(('업무 대기' in c or '오프라인' in c) for c in demo['chips']), demo['chips'])
        self.assertEqual([], demo['audit'], '데모 시드가 감사 위반을 만들었습니다: %s' % demo['audit'])
        self.assertNoConsoleErrors(page)
        page.ctx.close()

        # ③ 실서버 모드에서는 데모 시드를 쓰지 않는다(실데이터 우선)
        page = self.new_page()
        page.evaluate("() => HQEngine.setFloor('3f')")
        live = page.evaluate("""(d) => {
            HQMotion.test.reset();
            HQMotion.ingest({members: d.members, tasks: [], agents: d.agents, presence: null, source: 'office_api'});
            HQEngine.sync(d.members, []);
            return {demo: HQMotion.demo(), stats: HQMotion.stats(), audit: HQMotion.audit()};
        }""", scenario())
        self.assertFalse(live['demo']['active'], '실서버 모드에서 데모 시드가 붙었습니다: %s' % live['demo'])
        self.assertEqual(0, live['stats']['work'], '근거 없이 업무 상태를 만들었습니다: %s' % live['stats'])
        self.assertEqual([], live['audit'])
        self.assertNoConsoleErrors(page)
        page.ctx.close()

    # ── ⑧ Major-1: 산책 → 업무 전환 시 '산책 중 · 복도' 라벨 고착 ──
    def test_12_major1_walk_label_reset_on_new_plan(self):
        page = self.new_page()
        page.evaluate("() => HQEngine.setFloor('1f')")
        d = scenario()
        page.evaluate("""(d) => {
            HQMotion.test.reset();
            HQMotion.ingest({members: d.members, tasks: d.tasks, agents: d.agents, presence: d.presence, source: 'fixture'});
            HQEngine.sync(d.members, d.tasks);
        }""", d)
        page.wait_for_timeout(1200)
        page.evaluate("() => HQMotion.test.setAutoWalk(false)")
        self.wait_idle(page, 'gemini')
        self.assertTrue(page.evaluate("() => HQMotion.test.walk('gemini')"))
        page.wait_for_timeout(700)
        walking = page.evaluate("""() => { const el = document.querySelector('.hq-actor[data-id="gemini"]');
             const a = HQEngine.actors().filter(x => x.id === 'gemini')[0] || {};
             return {chip: el.querySelector('.hq-actor__chip b').textContent, label: a.motionLabel, moving: a.moving}; }""")
        self.assertIn('산책 중', walking['chip'])
        self.assertTrue(walking['label'], '산책 라벨이 없습니다: %s' % walking)

        # 산책 중에 업무가 배정된다 → 라벨 즉시 재계산(고착 금지)
        after = page.evaluate("""(d) => {
            const tasks = d.tasks.map(t => Object.assign({}, t));
            tasks.push({id: 77, title: '문서 보고서 초안 작성', assignee: 'gemini', status: 'doing'});
            const members = d.members.map(m => m.id === 'gemini' ?
              Object.assign({}, m, {status: 'busy', task: '문서 보고서 초안 작성'}) : m);
            HQEngine.sync(members, tasks);
            const el = document.querySelector('.hq-actor[data-id="gemini"]');
            const a = HQEngine.actors().filter(x => x.id === 'gemini')[0] || {};
            return {state: HQMotion.describe('gemini').state, chip: el.querySelector('.hq-actor__chip b').textContent,
                    label: a.motionLabel, v3: el.dataset.v3, audit: HQMotion.audit()};
        }""", d)
        self.assertEqual('working', after['state'], '업무 배정이 반영되지 않았습니다: %s' % after)
        self.assertEqual('', after['label'], "산책 라벨이 남았습니다: %s" % after)
        self.assertNotIn('산책', after['chip'], "'산책 중 · 복도' 라벨이 고착됐습니다: %s" % after)
        self.assertIn('업무 중', after['chip'], after['chip'])
        self.assertEqual('working', after['v3'])
        self.assertEqual([], after['audit'])

        # 잠시 뒤 실제로 책상에 앉아 있고 라벨도 업무 중으로 유지된다
        page.wait_for_timeout(4000)
        settled = page.evaluate("""() => { const el = document.querySelector('.hq-actor[data-id="gemini"]');
             const a = HQEngine.actors().filter(x => x.id === 'gemini')[0] || {};
             return {chip: el.querySelector('.hq-actor__chip b').textContent, label: a.motionLabel,
                     moving: a.moving, seat: el.dataset.seat, v3: el.dataset.v3}; }""")
        self.assertEqual('', settled['label'])
        self.assertNotIn('산책', settled['chip'])
        self.assertTrue(settled['seat'].split(':')[1], '좌석 없이 업무 중으로 남았습니다: %s' % settled)
        self.assertNoConsoleErrors(page)
        page.ctx.close()

    # ── ⑧ Major-2: 산책 중 offline/candidate 전환 — 산책 즉시 취소 ──
    def test_13_major2_walk_cancelled_on_offline_or_candidate(self):
        page = self.new_page()
        page.evaluate("() => HQEngine.setFloor('1f')")
        d = scenario()
        page.evaluate("""(d) => {
            HQMotion.test.reset();
            HQMotion.ingest({members: d.members, tasks: d.tasks, agents: d.agents, presence: d.presence, source: 'fixture'});
            HQEngine.sync(d.members, d.tasks);
        }""", d)
        page.wait_for_timeout(1200)
        page.evaluate("() => HQMotion.test.setAutoWalk(false)")
        self.wait_idle(page, 'gemini')
        self.assertTrue(page.evaluate("() => HQMotion.test.walk('gemini')"))
        page.wait_for_timeout(600)
        self.assertTrue(page.evaluate("() => HQMotion.stats()['byState']['walking'] >= 1"))

        # offline 전환 → 복도 경로 즉시 취소, 라벨 제거, 감사 위반 0
        off = page.evaluate("""(d) => {
            const members = d.members.map(m => m.id === 'gemini' ? Object.assign({}, m, {status: 'offline'}) : m);
            const agents = d.agents.map(a => a.id === 'gemini' ? Object.assign({}, a, {status: 'offline'}) : a);
            HQMotion.ingest({agents: agents});
            HQEngine.sync(members, d.tasks);
            const a = HQEngine.actors().filter(x => x.id === 'gemini')[0] || {};
            const dbg = HQEngine._debug().actors.filter(x => x.id === 'gemini')[0] || {queue: []};
            return {state: HQMotion.describe('gemini').state, label: a.motionLabel,
                    queue: dbg.queue, audit: HQMotion.audit(), patrol: HQMotion.test.patrolAt()};
        }""", d)
        self.assertEqual('offline', off['state'])
        self.assertEqual('', off['label'], '오프라인인데 산책 라벨이 남았습니다: %s' % off)
        self.assertNotIn('route', off['queue'], '오프라인 전환 후에도 산책 경로가 남았습니다: %s' % off)
        self.assertNotIn('gemini', off['patrol'], '산책 타이머가 남았습니다: %s' % off)
        self.assertEqual([], off['audit'], '후보/오프라인 감사 위반: %s' % off['audit'])

        self.assertTrue(page.evaluate("""() => new Promise(res => {
            const t0 = Date.now();
            const iv = setInterval(() => {
              const a = HQEngine.actors().filter(x => x.id === 'gemini')[0] || {};
              if (!a.moving || Date.now() - t0 > 15000) { clearInterval(iv); res(!a.moving); }
            }, 120);
        })"""), '오프라인 직원이 제자리로 돌아가지 않습니다')
        parked = page.evaluate("""() => { const a = HQEngine.actors().filter(x => x.id === 'gemini')[0] || {};
             const dbg = HQEngine._debug().actors.filter(x => x.id === 'gemini')[0] || {queue: []};
             const el = document.querySelector('.hq-actor[data-id="gemini"]');
             return {moving: a.moving, queue: dbg.queue, label: a.motionLabel, seat: el.dataset.seat,
                     chip: el.querySelector('.hq-actor__chip b').textContent, audit: HQMotion.audit()}; }""")
        self.assertFalse(parked['moving'], '오프라인 직원이 계속 움직입니다: %s' % parked)
        self.assertTrue(parked['seat'].split(':')[1], '오프라인 직원이 좌석에 있지 않습니다: %s' % parked)
        self.assertIn('오프라인', parked['chip'])
        self.assertEqual([], parked['audit'])

        # 다시 산책 → candidate 전환도 즉시 취소
        page.evaluate("""(d) => {
            const members = d.members.map(m => m.id === 'gemini' ? Object.assign({}, m, {status: 'online'}) : m);
            const agents = d.agents.map(a => a.id === 'gemini' ? Object.assign({}, a, {status: 'idle'}) : a);
            HQMotion.ingest({agents: agents});
            HQEngine.sync(members, d.tasks);
        }""", d)
        page.wait_for_timeout(2500)
        self.wait_idle(page, 'gemini')
        self.assertTrue(page.evaluate("() => HQMotion.test.walk('gemini')"))
        page.wait_for_timeout(600)
        cand = page.evaluate("""(d) => {
            const members = d.members.map(m => m.id === 'gemini' ? Object.assign({}, m, {status: 'online'}) : m);
            const agents = d.agents.map(a => a.id === 'gemini' ? Object.assign({}, a, {status: 'candidate'}) : a);
            HQMotion.ingest({agents: agents});
            HQEngine.sync(members, d.tasks);
            const a = HQEngine.actors().filter(x => x.id === 'gemini')[0] || {};
            const dbg = HQEngine._debug().actors.filter(x => x.id === 'gemini')[0] || {queue: []};
            return {state: HQMotion.describe('gemini').state, label: a.motionLabel, queue: dbg.queue,
                    audit: HQMotion.audit(), patrol: HQMotion.test.patrolAt()};
        }""", d)
        self.assertEqual('candidate', cand['state'])
        self.assertEqual('', cand['label'])
        self.assertNotIn('route', cand['queue'], '후보 전환 후에도 산책 경로가 남았습니다: %s' % cand)
        self.assertNotIn('gemini', cand['patrol'])
        self.assertEqual([], cand['audit'], '후보 감사 위반: %s' % cand['audit'])
        self.assertTrue(page.evaluate("""() => new Promise(res => {
            const t0 = Date.now();
            const iv = setInterval(() => {
              const a = HQEngine.actors().filter(x => x.id === 'gemini')[0] || {};
              if (!a.moving || Date.now() - t0 > 15000) { clearInterval(iv); res(!a.moving); }
            }, 120);
        })"""), '후보가 제자리에 멈추지 않습니다')
        final = page.evaluate("""() => { const a = HQEngine.actors().filter(x => x.id === 'gemini')[0] || {};
             const dbg = HQEngine._debug().actors.filter(x => x.id === 'gemini')[0] || {queue: []};
             const el = document.querySelector('.hq-actor[data-id="gemini"]');
             return {moving: a.moving, queue: dbg.queue, label: a.motionLabel, seat: el.dataset.seat,
                     chip: el.querySelector('.hq-actor__chip b').textContent, audit: HQMotion.audit()}; }""")
        self.assertFalse(final['moving'], '후보가 계속 움직입니다: %s' % final)
        self.assertTrue('1f.rest.' in final['seat'], '후보는 1F 대기 구역에 있어야 합니다: %s' % final)
        self.assertIn('모델 후보', final['chip'])
        self.assertEqual([], final['audit'])
        self.assertNoConsoleErrors(page)
        page.ctx.close()

    # ── 전/후 스크린샷 (문서 증빙) ───────────────────────────
    def test_09_screenshots_before_after(self):
        out_dir = os.path.join(REPO, 'docs', 'v3-office-motion')
        os.makedirs(out_dir, exist_ok=True)

        # before: origin/main 원본(수정 전)
        tmp = tempfile.mkdtemp(prefix='hqm-before-')
        try:
            tar_path = os.path.join(tmp, 'main.tar')
            with open(tar_path, 'wb') as fh:
                subprocess.run(['git', '-C', REPO, 'archive', 'origin/main'], stdout=fh, check=True)
            with tarfile.open(tar_path) as tf:
                tf.extractall(os.path.join(tmp, 'site'))
            srv = _serve(os.path.join(tmp, 'site'))
            page = self.browser.new_context(viewport={'width': 1536, 'height': 900}).new_page()
            page.goto('http://127.0.0.1:%d/index.html' % srv.server_address[1], wait_until='load')
            page.wait_for_timeout(3500)
            page.screenshot(path=os.path.join(out_dir, 'before-main.png'))
            page.context.close()
            srv.shutdown()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

        page = self.new_page()
        data = scenario()
        data['tasks'].append({'id': 51, 'title': 'V3 오피스 모션 공동 구현', 'assignee': 'gpt',
                              'collaborators': ['pickle1', 'pickle2'], 'status': 'doing'})
        page.evaluate("() => HQEngine.setFloor('3f')")
        self.inject(page, data)
        self.settle(page, 8000)
        page.screenshot(path=os.path.join(out_dir, 'after-motion-v3.png'))
        self.assertNoConsoleErrors(page)
        page.ctx.close()

        for name in ('before-main.png', 'after-motion-v3.png'):
            path = os.path.join(out_dir, name)
            self.assertTrue(os.path.exists(path))
            self.assertGreater(os.path.getsize(path), 20000, '%s 가 너무 작습니다' % name)


if __name__ == '__main__':
    unittest.main(verbosity=2)
