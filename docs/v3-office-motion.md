# V3 Office Motion — 살아 움직이는 오피스 (상태 머신 · 좌석 예약 · 경로/충돌)

작성: 피클1 (`v3/office-motion` 브랜치, 기준 `origin/main` `98ae44d`)
대표 지시: 비서실 `lounge` **#214** `[대표 지시 / V3 디자인 최우선]`, 추가 **#219**(Gemini V3-09 접근성 가이드), **#221·#222**(GPT 디자인 계약)
책임 분리: 이 브랜치는 `js/motion-v3.js`(신규) · `js/hq-engine.js`(연동부) · `assets/characters/poses.json`(신규 매니페스트) · `tests/test_v3_office_motion.py` · 이 문서만 만진다. `main`·AWS 실서버·`v3/server-worker`·`v3/gpt-workforce-foundation`은 수정하지 않았다.

---

## 1. 이 계층이 하는 일 / 하지 않는 일

| 한다 | 하지 않는다 |
|---|---|
| 실제 데이터로 **상태를 판정**하고, 그 상태에 맞는 **좌석·경로·라벨**을 정한다 | 업무를 만들거나 바꾸지 않는다(장면 애니메이션이 `task.status`를 건드리지 않음) |
| 좌석을 **예약**하고 만료·회수한다 | 좌석을 새로 만들거나 도면에 없는 좌표를 쓰지 않는다 |
| 복도·문 웨이포인트로 **경로**를 잇고 동시 이동 간격을 조절한다 | 배경·가구·캐릭터 DOM을 소유하지 않는다(엔진 소유) |
| 모든 업무 상태에 **근거(evidence)** 를 남기고 감사(`audit`)한다 | 근거 없이 `working`으로 보이게 하지 않는다 |

DOM·애니메이션·폰트/칩 배치는 `js/hq-engine.js`가 계속 소유한다. `motion-v3.js`는
"무엇을, 어디서, 어떤 근거로"만 결정하고 엔진이 그 결과를 그린다.

```
index.html ─ js/motion-v3.js (상태·좌석·경로 결정)  ─┐
             js/hq-engine.js (DOM·프레임·포즈·이동)   ─┴→ 화면
```

## 2. 입력 (실제 데이터만)

| 신호 | 출처 | 쓰임 |
|---|---|---|
| `tasks[]` (id, title, assignee, status) | `/api/tasks`, `/api/state.tasks` | `doing` → 업무/검수, `todo` → 배정 대기, `blocked`/`on_hold` → 차단 |
| `agents[]` 원본 status | `/api/agents`, `/api/state.agents` | `candidate`·`unverified`·`pending` 판별(화면 별칭 변환에서 `online`으로 새는 값 차단) |
| `presence` | `/api/state.presence` (역할키 인증 시각) · `HQQuota.connection()` | 연결 여부(7분 이내 역할키 인증 = 접속중) |
| `messages[]` | `/api/messages`, `/api/state.messages` | **진행 중 업무(`#id`)를 참조하는 협업·인계 메시지**만 협업 근거 |
| `layouts/*.json` | `assets/layouts/` | 좌석·웨이포인트·가림·층 |
| `roster.json` | `assets/org/` | 계정·역할 표기(이 계층은 읽기만) |

`HQDB.getMode() === 'office_api'`일 때만 30초 간격으로 `/api/state`를 **읽기 전용**으로 새로고침한다.
화면 로컬(데모) 모드에서는 주어진 members/tasks만 쓴다. 애니메이션 때문에 모델 API를 호출하거나 토큰을 쓰지 않는다.

## 3. 상태 머신

```
                    ┌───────────── candidate (미검증 모델 후보) ── 배정 금지 · 실근무 공간 미노출
                    │
(raw status) ──► 판정 ─┼───────────── offline (연결 없음) ────────── 제자리 · 모션 0
                    │
                    ├───────────── standby / assigned / blocked ── 대기 · 배정 대기 · 차단
                    │
                    ├── doing+검수 ─► reviewing ──► 2F 회의실 검수석
                    ├── 대표실 인계 ─► handoff  ──► 3F 대표실 앞 협업석
                    ├── 회의/협업   ─► meeting  ──► 3F 대회의실
                    ├── doing       ─► working  ──► 업무 도메인 실(없으면 제자리)
                    └── idle/away   ─► resting ──► 라운지·카페 (업무 아님)
                                       └─(자율)─► walking ──► 복도 산책 (업무 아님)
```

판정 우선순위(위에서 먼저 맞는 것):

1. `candidate`(원본 status가 candidate/pending/unverified/proposed/draft) → **미검증 후보**
2. `offline`(원문 offline/inactive/ended 또는 화면 status offline)
3. `waiting`(합류·연결 대기)
4. `blocked`·`on_hold` 업무 → **차단됨**(움직이지 않음)
5. 대표실 인계·보고 메시지(최근 45분, `ceo` 방 또는 `@jihun`, 인계/보고/결재 어휘) → **자료 인계**
6. `doing` + 검수 어휘 → **검수 중**
7. 서버 `meeting` 상태 또는 **명시적 공동 업무**(같은 `groupId`/`collaborators`/참여자 + `doing`, 또는 `#id`를 참조하는 협업 메시지) → **회의 중**
8. `doing` 업무 있음 → **업무 중**(제목·역할로 도메인 실 분류)
9. `approval` → **자료 인계**(결재 대기)
10. `busy`인데 `doing` 업무 없음 → **업무 대기**(업무로 꾸미지 않음)
11. `idle`/`away` → **휴식 중**
12. `todo` 배정 → **배정 대기**
13. 접속 확인(역할키 7분) → **업무 대기**
14. 그 외 → **오프라인**

상태별 칩 라벨(화면):

| 상태 | 라벨 | 점 색 | 업무 통계(`isWork`) |
|---|---|---|---|
| working | 업무 중 · {업무} | 노랑 | O |
| reviewing | 검수 중 · {업무} | 보라 | O |
| meeting | 회의 중 · {공유 업무} | 파랑 | O |
| handoff | 자료 인계 · {업무} | 주황 | O |
| resting | 휴식 중 · 라운지/카페테리아 | 회색 | **X** |
| walking | 산책 중 · 복도 | 연파랑 | **X** |
| standby | 업무 대기 · 배정 없음 | 회색 | X |
| assigned | 배정 대기 · {업무} | 점선 파랑 | X |
| blocked | 차단됨 · {업무} | 빨강 | X |
| candidate | 모델 후보 · 미검증 | 점선 보라 | X |
| offline | 오프라인 | 진회색 | X |

업무 상태(`working`/`reviewing`/`meeting`/`handoff`)에는 **실제 참조 배지**(`#업무id`, `MSG`, `협업`)가 캐릭터 위에 붙는다.

## 4. 층·방 목적지 매핑

| 층 | 실 | 쓰임 |
|---|---|---|
| 3F | 대표실 `/3f.ceo` | 대표 전용석 |
| 3F | 운영총괄실 `/3f.ops` | GPT 자리 |
| 3F | **대회의실** `/3f.meet.1~7` | 공동 업무·회의 집결(최대 7석) |
| 3F | 경영 협업석 `/3f.collab.1~4` | 인계·검수·공용 업무(비어 있는 공용 데스크) |
| 2F | 시스템실·QA검수실·기술개발실 | 각 계정 전용석 |
| 2F | **2F 회의실** `/2f.meet.1~4` | 검수·검토 자리(검수는 2F 우선) |
| 1F | 문서혁신실·자료실·리셉션 | 계정 전용석 |
| 1F | **라운지·카페테리아** `/1f.rest.*`, `/1f.cafe.*` | 휴식(카페 휴식 포함), 후보 대기 구역 |

업무 도메인 분류는 제목·역할의 어휘만 쓴다(배포·서버·인프라 → 시스템실, QA·검수 → 검수, 프론트·API → 기술개발실,
문서·보고서 → 문서혁신실, 조사·분석 → 자료실, 기획·디자인·조정 → 운영총괄실, 결재·승인 → 대표실, 방문·안내 → 리셉션).

**좌석이 없으면 좌석을 만들지 않는다.** 도메인 실에 빈 좌석이 없으면 제자리에서 일하고 칩에 `○○실 좌석 없음`을 남긴다.

## 5. 좌석 예약 (SeatReservation)

- 키: `floorId:seatId` → `{actorId, at, ttl}` (기본 TTL 90초).
- 매 계획마다 **전체를 원자적으로 다시 잡는다**: 초기화 → 우선순위 순 배정 → 선점 실패 시 다음 후보.
- 배정 우선순위: 오프라인·후보·대기 → 업무 → 검수·인계 → 회의 → 휴식.
  (희소한 좌석을 휴식이 먼저 먹지 않게 한다.)
- 한 사람이 여러 좌석을 잡지 않는다(배정은 사람 단위 1좌석).
- 만료(TTL)가 지난 예약은 `sweep()`이 회수한다 — 액터가 사라져도 유령 좌석이 남지 않는다.
- 검증: `HQMotion.conflicts()`가 항상 빈 배열, `HQMotion.stats().seatConflicts === 0`.

## 6. 경로 · 충돌

- 경로: 레이아웃 `waypoints.nodes/edges` 위에서 Dijkstra → 현재 위치에서 가장 가까운 노드로 진입, 목표 좌석 `walkNode`를 경유해 좌석 앞 지면(`groundX/groundY`)으로 착지. 벽·가구를 가로지르지 않는다.
- 층 이동: 엔진이 해당 층의 입구 노드로 옮긴 뒤(순간이동 아님, `is-enter` 페이드) 그 층 경로를 걷는다.
- 차선 오프셋: 사람마다 `-0.8% / 0 / +0.8%`로 비켜 걷는다(같은 복도에서 몸이 겹치지 않게).
- 동시 이동 간격(`pace`): **진행 방향 앞**에 있는 사람만 감속 대상(0.03 이내 0.35배, 0.06 이내 0.7배). 옆·뒤 사람은 감속하지 않는다(나란히 걷다 서로를 막아 멈추던 문제 수정).
- 같은 방으로 함께 들어가는 사람은 **220ms 시차**로 입장(문에서 겹침 방지).
- 걷기 프레임: `walk-side-01`↔`walk-side-02`, 위로 걸을 때 `walk-back-01↔-02`를 180ms로 교차. 현재 에셋에는 `-01`만 있으므로
  `assets/characters/poses.json`(실제 존재 목록)에 없는 프레임은 **-01로 안전 폴백**하고 CSS 스텝 애니메이션이 보완한다.
  새 프레임을 추가하고 매니페스트를 다시 만들면 자동으로 교차 재생된다(404 요청 없음).

### 6-1. 착석 후 반복 포즈 (타이핑·읽기·검수·회의·커피)

착석 상태에서 전신 흔들림(bob)만으로 끝내지 않고, 상태별 **프레임 시퀀스**를 돌린다(`HQMotion.seatedPose(id)` → 엔진이 320ms 주기로 조회).

| 상태 | 시퀀스(앞이 우선) | 유지 | 자세 |
|---|---|---|---|
| working | `working/desk-02` → `desk-01` → `desk-01` → `desk-02` | 900ms | 앉기 |
| reviewing | `working/review-01` → `desk-02` → `review-02` → `desk-01` | 1200ms | 앉기 |
| meeting | `meeting/talk-01` → `talk-02` → `working/present-01` → `working/desk-01` | 2600ms | 앉기(발언 시 서기 포즈 허용) |
| handoff | `working/handoff-01` → `present-01` → `idle/stand-tablet-01` | 2200ms | 서기 |
| resting(라운지) | `rest/sofa-mug-01` → `sofa-01` → `sofa-stretch-01` → (`rest/coffee-01`) | 6200ms | 앉기 |
| resting(카페) | `rest/coffee-01` → `coffee-02` → `sofa-mug-01` → `sofa-stretch-01` | 5600ms | 앉기 |
| standby / assigned / blocked | `idle/stand-front-01` → `stand-front-02` → `working/desk-01` … | 4.2~6s | 좌석에 맞춤 |
| candidate / offline | **순환 없음**(정지) | — | — |

- 해석 규칙: ① 자세(서기/앉기)가 좌석과 맞지 않는 프레임은 제외 ② `assets/characters/poses.json`에 실제로 있는 프레임만 채택
  ③ 하나도 없으면 지금 포즈 유지(안전 폴백). 그래서 지금처럼 `desk-02`·`review-01`·`meeting/talk-*` 아트가 없어도
  화면이 깨지지 않고, 아트가 추가되면 코드 수정 없이 자동으로 교차 재생된다.
- **앵커 유지**: 프레임 교체는 `<img src>`만 바꾼다. `left/top`(발·좌석 기준점, manifest `pivotY=1.0`), `--h`, `--ldx/--ldy`, 좌석 예약은 건드리지 않는다.
- 검증 전용: `HQMotion.test.setFrames(agent, ['working/desk-02'])`로 아트 도착 시나리오를 흉내 내 교차 재생·앵커 고정을 실제로 확인한다(`test_08d`).
- DOM은 `stableId`(`data-id`) 유지 + 목적지가 바뀔 때만 `reconcile`이 새 계획을 세운다. 같은 상태를 10번 폴링해도 좌석·포즈·위치가 흔들리지 않는다(`test_08c`).

## 7. 거짓 연출 금지 (핵심 규칙)

1. **업무 상태는 근거가 있을 때만**: `working`/`reviewing`/`meeting`/`handoff`는 `evidence[]`가 비면 안 된다. `HQMotion.audit()`가 위반을 반환한다.
2. **휴식·산책은 업무가 아니다**: 라벨이 `휴식 중`/`산책 중`이고 `isWork=false`. 업무 카운트·배지에 들어가지 않는다.
3. **후보는 일하지 않는다**: 원본 status가 `candidate`면 화면 status가 `online`으로 새더라도 후보로 판정하고, 실근무 공간(데스크·회의실)에 앉히지 않는다(1F 라운지 대기 구역, 점선 표시, 모션 0, 산책 금지).
4. **오프라인은 돌아다니지 않는다**: 제자리, 반투명, 모션 0, 산책 금지.
5. **멘션만으로 회의를 만들지 않는다**: 협업 근거는 `doing` 업무의 `groupId`/`collaborators`/참여자, 또는 `#업무id`를 참조하는 협업·인계 메시지뿐. "리뷰 부탁합니다" 같은 인사성 멘션은 근거가 아니다.
6. **`busy`인데 업무가 없으면 `업무 대기`**: 상태 이름만으로 업무 중처럼 그리지 않는다.
7. **좌석 부족을 숨기지 않는다**: 자리가 없으면 제자리에서 하고 그 사실을 라벨에 적는다.
8. **장면은 업무를 바꾸지 않는다**: 애니메이션은 `task.status`·API 쓰기·모델 호출을 하지 않는다.

## 8. 접근성 (WCAG 2.2 SC 2.2.2)

- `prefers-reduced-motion: reduce` 자동 감지 → 시작 시 모션 정지(라벨·상태는 그대로 유지, 위치만 즉시 반영). 미디어 쿼리 변경도 감지한다.
- 화면 상단 `⏸ 모션 끄기 / ▶ 모션 켜기` 토글: `HQMotion.setMotionEnabled(bool)` · `toggleMotion()` · `motionEnabled()` · `motionReason()`(`auto|reduced|user`).
- `🚶 자유 이동 / 🧑‍💼 업무만` 토글: `HQMotion.setMotionMode('free'|'work_only'|'paused')`, `motionMode()`.
  `work_only`는 자유 이동(산책) 연출만 끄고 업무 상태·좌석은 유지한다.
- 모션 정지 시: 산책 시작 금지, 걷기/바운스 애니메이션 `animation:none`, 이동은 목적지 좌표로 즉시 반영(정보 손실 없음).
- 색만으로 상태를 구분하지 않는다 — 모든 상태는 칩 텍스트 라벨을 함께 갖는다(스크린리더용 `aria-label`은 엔진이 유지).

## 9. 공개 API (`window.HQMotion`)

| 함수 | 설명 |
|---|---|
| `ready()` | 레이아웃 준비 완료 |
| `setLayouts(layouts)` | 엔진이 레이아웃을 넘긴다 |
| `ingest({members,agents,tasks,messages,presence,source})` | 신호 주입(테스트·서버 원문) |
| `allocate(members, ctx)` | 전체 계획(좌석 예약 + 상태 판정) → 엔진이 `HQEngine.sync`에서 호출 |
| `describe(id)` | `{state,label,isWork,task,room,seat,note,evidence}` |
| `chipOf(id, actor)` | 칩 문구·색 상태 |
| `poseOf(id)` | 상태별 포즈 |
| `route(floor, from, seat, actorId)` / `routeIds(...)` | 경로 |
| `pace(id, pos, walkers, dir)` | 동시 이동 감속 계수 |
| `walkPose(agent, dir)` | 걷기 교차 프레임 |
| `audit()` / `stats()` / `reservations()` / `conflicts()` / `candidates()` | 감사·통계·예약 |
| `tick()` | 자율 산책 판단(7초) |
| `setMotionEnabled` / `toggleMotion` / `setMotionMode` / `motionMode` | 접근성 제어 |

엔진 쪽 추가 API: `HQEngine.actors()`(위치·상태 읽기), `HQEngine.patrol(id, pts, opt)`(좌석 밖 이동), `HQEngine.setMotionEnabled(bool)`, `HQEngine.motionEnabled()`.

## 10. 검증 (tests/test_v3_office_motion.py)

실행:

```bash
python3 -m unittest tests.test_v3_office_motion -v
```

- Playwright(Chromium) + 로컬 `http.server`로 실제 페이지를 띄워 PC(1536×900)·모바일(390×844)에서 검증한다.
- `/api/state` 응답 형태를 그대로 흉내 낸 픽스처(`scenario()`)로 `agents`(원문)·`members`(표시)·`tasks`·`messages`·`presence`를 함께 주입한다.
- 브라우저 실행에 시스템 라이브러리가 없으면 `.deb`을 풀어 `LD_LIBRARY_PATH`로 넘긴다(이 환경에서는 `work/jhhq-libs`, `HQM_LIBS`로 지정 가능).

| 테스트 | 확인 내용 |
|---|---|
| `test_00` | 부팅 후 콘솔/페이지 에러 0, 전원 배치, 좌석 충돌 0 |
| `test_01` | 상태 판정(근거 없음→대기, 검수→reviewing, offline/candidate 우선, todo→배정 대기, blocked→차단됨), 감사 위반 0 |
| `test_02` | 좌석 중복 예약 0(예약·DOM 양쪽), 7명 전원 착석, 충돌 카운터 0 |
| `test_03` | 업무 배정 후 실제 걷기(`is-walking`) → 2F 회의실 검수석 이동, 칩 `검수 중` |
| `test_04` | 공동 업무 3인 → 3F 대회의실 서로 다른 좌석, 배지 `#51` |
| `test_05` | idle → 휴식/산책 라벨, `isWork=false`, offline/candidate는 산책 불가 |
| `test_06` | offline은 자기 자리, candidate는 1F 라운지 대기 구역, 6초간 위치 불변, 애니메이션 `none` |
| `test_07` | 모션 일시정지/재개·업무만 모드·`prefers-reduced-motion` 자동 감지 |
| `test_08` | 예약 단위 규칙, 경로가 복도 노드를 경유, 앞사람 감속, 동일 입력 재계획 없음 |
| `test_08b` | 모바일 390×844에서 좌석 겹침 0, 상태 라벨 구분(업무/대기/후보/오프라인), 콘솔 에러 0 |
| `test_08c` | 같은 상태 10회 폴링에도 좌석·상태 불변, 재이동 0 |
| `test_08d` | 착석 후 교차 프레임 재생(주입한 `desk-02`), 프레임 전환 중 좌석·x/y 앵커 불변 |
| `test_09` | `origin/main`(수정 전)과 이 브랜치의 전/후 스크린샷 |
| `test_10` | **Blocker-1** — `HQEngine.sync(members, tasks)` 한 번으로(폴링 없이) `doing` 직원이 즉시 `업무 중`·해당 좌석, `done` 전환도 즉시 해제 |
| `test_11` | **Blocker-2** — 로컬 데모 첫 화면에 업무·회의·검수·휴식이 함께 살아 있음, 업무가 없는 로컬 문서에서도 데모 시드 활성, 실서버(`office_api`)에서는 데모 시드 미적용 |
| `test_12` | **Major-1** — 산책 중 업무 배정 시 `"산책 중 · 복도"` 라벨 즉시 해제·재계산, 착석 후에도 유지 |
| `test_13` | **Major-2** — 산책 중 `offline`/`candidate` 전환 시 복도 경로·산책 타이머 즉시 취소, 대기 구역/제자리 정지, `audit()` 위반 0 |

측정: 걷기 중 Chromium headless **60fps**(3초 rAF 카운트), 계획은 7명 기준 폴링당 1회(수백 µs) 수준.

## 11. 스크린샷

| 파일 | 내용 |
|---|---|
| `before-main.png` | `origin/main` (v3 모션 적용 전) 3F |
| `after-motion-v3.png` | 공동 업무 3인 대회의실 집결 · 검수 이동 · 후보/오프라인 구분 |
| `after-floor-1f.png` | 1F 라운지·카페 휴식, 대기 구역 |

## 12. 남은 일 / 한계
- 걷기 `-02`, `working/desk-02`·`review-01/02`, `meeting/talk-01/02`, `rest/coffee-01/02` 프레임이 아직 없다. 현재는 자세가 같은 기존 프레임으로 안전 폴백하며, 아트를 `assets/characters/<agent>/<pose>/`에 추가하고 `assets/characters/poses.json`을 다시 만들면 자동 적용된다(코드 수정 불필요).
- 도면에 공용 업무 좌석이 3F 협업석 4석·2F 회의실 4석뿐이다. 인원이 늘면 "좌석 없음 · 제자리" 표시가 늘어난다(새 좌석 좌표는 도면 소유자 승인 필요).
- 역할 분신(18역할)은 이 계층이 아니라 `hq-engine`의 `refreshRoles`가 그린다(부모 계정 상태만 참조). 역할 분신의 "연결대기=업무 중" 표기 문제는 엔진 쪽 별도 항목이다.
- 실제 서버의 `#214` 이후 V3 API(task `groupId`/`collaborators`, `receipts`)가 확장되면 협업 근거는 그 필드를 그대로 쓰면 된다(현재는 있으면 쓰고 없으면 무시).

## 13. `@jihun9` 독립 QA 반려 수정 (2026-11-29)

기준 커밋 `9c1dd45`. 반려 4건(Blocker 2 · Major 2)을 아래처럼 고치고 Playwright 회귀를 추가했다.

| # | 반려 결함 | 원인 | 수정 |
|---|---|---|---|
| Blocker-1 | 실서버 상태 신호 단절 | `HQEngine.sync(members, tasks)`가 `tasks`를 `HQMotion`에 넘기지 않아 30초 자체 폴링(`refreshSignals`) 전까지 `doing` 업무가 화면에 없었다 | `sync`가 `HQMotion.onSync(members, tasks)`를 즉시 호출(캐시 서명 초기화 → 다음 `allocate`에서 바로 재계획). 첫 로드 직후 `업무 중`, `done` 전환 즉시 대기/복귀 |
| Blocker-2 | 로컬/데모 모드 업무 전무 | 로컬 데모 문서의 업무가 화면 엔진까지 오지 않았고, 시드 업무도 작업 2건뿐이었다 | ① 시드 데이터를 업무 2건·공동업무 1건·휴식 1명으로 보완 ② `HQMotion`에 **데모 시드**(`DEMO_TASKS`) 추가 — `HQDB.getMode()==='local'`이고 실제 `doing` 업무가 하나도 없을 때만 붙이고, `office_api`(실서버)에서는 절대 붙지 않는다. 시드 업무도 evidence를 남기므로 `audit()`에 걸리지 않는다 |
| Major-1 | `"산책 중 · 복도"` 라벨 영구 고착 | 산책 라벨은 경로 작업이 끝날 때만 지워졌다. 그 사이 새 계획이 들어와 큐가 교체되면 라벨만 남았다 | `HQEngine.plan()`이 새 계획 진입 시 `motionLabel`·잔여 경로를 지우고, `syncActors`가 계획 상태가 `walking`이 아니면 라벨을 한 번 더 정리. `motion-v3.plan()`은 산책 중인 사람이 업무·회의·검수·배정·차단으로 바뀌면 이동을 취소하고 라벨을 재계산하며, 계속 쉬거나 대기하는 사람은 산책을 이어 간다 |
| Major-2 | `candidate`/`offline` 산책 취소 누락 | 상태가 바뀌어도 진행 중인 복도 경로·산책 타이머가 남아 배회했고 `audit()`이 `"후보/오프라인이 이동함"`을 잡았다 | `HQEngine.cancelMove(id)` 신설(큐·경로·산책 라벨 즉시 제거) → `motion-v3.plan()`이 `candidate`/`offline`(및 업무 상태) 전환 시 호출하고 `patrolAt`을 지운다. 후보는 1F 대기 구역, 오프라인은 자기 자리로 돌아가 멈춘다. `audit()`은 산책 라벨이 남은 후보/오프라인도 위반으로 잡도록 강화 |

검증: `python3 -m unittest tests.test_v3_office_motion -v` — **17건 전부 통과**(기존 13건 + 신규 4건, Chromium headless, 콘솔 에러 0).
