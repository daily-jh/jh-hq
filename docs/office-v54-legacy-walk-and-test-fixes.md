# V5.4 후속 — legacy 걷기 자산 404 매핑 수정과 기존 테스트 5건 정리 (#547)

기준: `main` a986657 (PR #65, V5 단층 오피스 머지 후) · 후속 브랜치 `pickle1/v54-tests-and-walk-assets`
운영본·백업·AWS/키는 건드리지 않았다.

## 1. legacy(`?office=legacy`) 걷기 자산 404

### 원인
- 계정 7종의 기존 원화는 `assets/characters/<계정>/` 아래 **13컷**뿐이다
  (`idle/stand-front-01·02`, `idle/stand-tablet-01`, `working/desk-01`, `working/present-01`,
  `rest/sofa-01·sofa-mug-01·sofa-stretch-01·stretch-01·cheer-01·clap-01`,
  `walk/walk-side-01`, `walk/walk-back-01`).
- 그런데 엔진은 걷기 4방향 포즈 키(`walk/walk-front-01`, `walk/walk-left-01`, `walk/walk-right-01`)를
  그대로 URL로 만들어 요청했다(`js/hq-engine.js` `spriteUrl()` 마지막 줄).
  Claude만 `legacyClaudePose()` 로 매핑돼 있어 안전했고, 나머지 6계정
  (jihun·gpt·pickle1·pickle2·notion·gemini)이 404를 냈다.
- 산술적으로 6계정 × 없는 프레임 3종 = **18개 URL 조합**이 실물과 어긋난다.
  브라우저는 실제로 걸은 방향만 요청하므로 세션마다 관측 수가 달라진다(V5.4 QA 관측 12건).

### 수정
- `js/hq-engine.js` 에 legacy 실물 프레임 표(`LEGACY_FRAME`, 13컷)와 별칭 표(`LEGACY_ALIAS`)를 두고
  `legacyPose(pose)` 로 해석한다. **파일이 있는 포즈는 그대로** 쓰고, 없는 포즈만 옮긴다.
  - `walk/walk-front-01·left-01·right-01` → `walk/walk-side-01`
  - `walk/walk-back-01` → 그대로
  - `working/review-01·handoff-01` → `idle/stand-tablet-01`
  - `rest/chair-01` → `rest/sofa-01`, `rest/drink` → `rest/sofa-mug-01`, `rest/talk` → `rest/sofa-stretch-01`
  - `transition/*` → `working/desk-01` / `idle/stand-front-01`
  - 표에 없는 키 → `idle/stand-front-01`(기존 Claude 폴백과 같은 규칙)
- `index.html` 의 엔진 캐시버스터를 `js/hq-engine.js?v=421-compact` → `?v=54-legacy-walk` 로 올렸다.
- plush(기본) 모드 경로와 Claude 전용 매핑은 바꾸지 않았다.

### 회귀 방지
`tests/office-legacy-assets-v54.test.js` 추가(5건)
1. 프레임 표의 13컷이 7계정 모두에 실물로 있는지
2. 엔진·로밍·레이아웃이 넘기는 **모든 포즈 키**가 실물 프레임으로 해석되는지(별칭이 표 밖을 가리키면 실패)
3. 4방향 걷기 키가 실제로 배포되는 2컷으로 해석되는지 + 실물이 있는 포즈는 덮지 않는지
4. 7계정 × 전 포즈의 `spriteUrl()` 결과가 **실재하는 파일**인지(404 URL 0건)
5. Claude 매핑과 index.html 번들 버전 확인

## 2. 기존 실패 테스트 5건 — 원인별 정리

| # | 테스트 | 원인 | 조치 |
|---|--------|------|------|
| 1 | `tests/office-qa-v420.test.js` › full body office art and existing installation remain enabled | 캐시버스터 기대값이 V4.20(`v=420-qa`)에 멈춤. 현행 index.html은 `js/app.js?v=5.2-single`(V5 단층 오피스) | 기대값을 현행 번들로 교체(2번째 단언 `hq-fullbody-v418` 은 그대로) |
| 2 | `tests/office-fullbody-v418.test.js` › the map has a shared full-body scale in all art views | V4.21(9db4c8d, PR #63) 'Compact responsive office overview' 에서 전신 높이를 계단식으로 키움(plan .080→.108, section .10→.12, 층별 .21→.24). 테스트가 V4.18 값에 멈춤 | 현행 엔진 값으로 기대값 교체(근거 주석 포함) |
| 3 | `tests/office-fullbody-v418.test.js` › settled overview actor refreshes the state pose… | `v=418-fullbody` 캐시버스터 기대값이 V4.21·V5를 거치며 사라짐 | 현행 엔진 버전(`v=54-legacy-walk`)으로 교체 |
| 4 | `tests/hq-integration-v31.test.cjs` › viewport and legacy focus cannot stack | V4.5(45-follow)에서 `HQViewport.mount()` 에 4번째 인자 `onManual`(= stopFollow)이 붙었는데 문자열 단언은 3인자에 멈춤 | 현행 호출 `HQViewport.mount(D.stage,D.frame,D.tools,stopFollow)` 로 교체 |
| 5 | `tests/hq-overview-tour-v34.test.cjs` › explicit preview makes a complete elevator round trip… | 하네스가 V3.4 시절 함수 단위(`syncOverviewActor`)에 멈춤. V4.0 이후 방문 연출은 엔진 한 틱(`reconcileLift` → `syncOverviewActor` → `stepOverview` → `tickSharedVisit`)이 소유하고, 하네스에 `HQOfficeRuntime`·`liftQueue`·`Game`·`visitEligible` 입력이 없어 `HQOfficeRuntime is not defined` 로 중단 | 하네스를 현행 틱 구조로 재구성(실제 `HQOfficeGame`·`HQOfficeRuntime`·레이아웃 사용). **단언 강화**: 엘리베이터 왕복 완주·목적 층 실제 통과·복귀 층·업무 상태 불변 + 모션 끔 시 미시작, 그리고 V4.1 규칙(업무 중·회의 중 등 7개 상태는 방문 대상 아님)을 실제 규칙으로 확인하는 테스트를 추가 |

어느 것도 실패를 통과로 덮는 변경이 아니다 — 4건은 현행 스펙·번들 기준으로 기대값을 맞췄고,
1건(방문 연출)은 하네스를 현행 구조로 옮기며 계약을 오히려 넓혔다.

## 3. 검증

- 실행 환경에 `node` 가 PATH에 없어 워크스페이스 캐시의 **node v22.11.0**(`tmp/node/node-v22.11.0-linux-x64/bin`)을 PATH에 추가해 실제 러너로 돌렸다.
  - `node --test tests/*.test.js` → **3127 / 3127 pass**
  - `node --test tests/*.test.cjs` → **90 / 90 pass**
  - 수정 전 같은 명령: `.test.js` 3 fail, `.test.cjs` 2 fail (= 인용된 5건)
- python 정적 대조(파일 실재 여부)로 legacy 자산 404 조합 18건과 수정 후 0건을 교차 확인.
- 기존 V3.1 시대 pytest(`test_v31_diversity`·`test_v31_character_matching`·`test_v31_living_office`)는
  main과 이 브랜치에서 **동일하게 6 failed / 18 errors / 44 passed** — 이번 변경과 무관한 선행 드리프트다.
- 실제 브라우저 확인은 병합·Pages 배포 후에 가능(브랜치는 Pages 미배포).
