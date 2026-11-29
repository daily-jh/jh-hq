# JH-HQ V3.0 플뤄시(Plush) 통합 — 스테이징 구현 기록

> 브랜치 `v3/plush-integration` (기준 `origin/main` `1f194dd`) · 2026-11-30
> 이 문서는 **스테이징 구현 결과와 검수 근거**입니다. 운영 `main`·AWS 서버·기존 데이터는 변경하지 않았습니다.

## 0. 한 줄 요약

노션에서 받은 V3.0 봉제인형풍 아트 ZIP 2종을 해시 단위로 검수해 **977개 후보 중 런타임에 실제로 쓰는 534개**를 WebP(14.69MB)로 선별 반영하고, `docs/v3-layered-office.md`의 **L0~L4 레이어 합성 규칙**(빈 건축 배경 → 가구/캐릭터 깊이 정렬 → 좌석 가림 → UI)을 기존 장면 엔진에 연결했습니다. 3개 층 레이아웃(가구 83개 인스턴스·좌석 36개)을 새 빈 셸 배경에 맞춰 새로 작성했고, `pytest` **317건 통과 · 1건 환경 skip**, PC(1536×900)·모바일(390×844) 실화면 캡처에서 **콘솔 에러 0 · HTTP 404 0**을 확인했습니다.

## 1. 입력 ZIP 검수

| 항목 | Production-02 | Production-03 |
|---|---|---:|
| ZIP 크기 | 171,972,364 B | 512,307,226 B |
| ZIP 엔트리 | 603 | 1,590 |
| 압축 해제 크기 | 167 MB | 506 MB |
| `SHA256SUMS.txt` 검증 | 602/602 일치 | 1,589/1,589 일치 |
| 런타임 후보 | 339 | 977 |
| 운영 승인(`production_approved`) | 0 | 0 |

- 두 패키지 **공통 595개 파일은 바이트 단위로 동일**, 다른 6개는 `README.md`·`qa.json`·`layout_contract.json`·`occlusion_contract.json`·`production_inventory.csv`·`SHA256SUMS.txt` 같은 메타데이터뿐입니다.
- 02에만 있는 파일은 미리보기 JPG 2장(`preview/isolated_layer_composition_test.jpg`, `preview/floors_day_night.jpg`)뿐이라 **02에서 보완할 런타임 아트는 없습니다.** → 최신본 03 단독 취합.
- 03 manifest 1,030행 = 후보 977 + 미제작 53. **픽셀 해시 977개가 모두 고유**(복제 0), manifest와 디스크 파일 1:1 일치(누락·잉여 0).

### 미제작 53개 (ZIP 자체에 없음)

| 구분 | 수량 | 내용 |
|---|---:|---|
| 캐릭터 | 52 | gemini `rest/talk` 4 · notion `rest/sofa` 4 · openai-astra `rest/sofa`+`rest/talk` 8 · openai-general 8 · openai-mini 8 · gemini-pro `rest/sofa` 4 · gemini-flash 8 · gemini-lite 8 |
| 가구 | 1 | `round_table` 090도(000도 파일을 공유하도록 설계된 항목) |

### 1.5 기존 V3 브랜치와 `main` 대조 (통합 전 확인)

`origin/main` = `1f194dd`(2026-11-29) 기준, shallow clone 을 `--depth 60` 으로 넓혀 실제 병합 기반을 확인했습니다.

| 브랜치 | main 대비 | 병합 기반 | 내용 | 이번 통합에서 |
|---|---|---|---|---|
| `v3/office-motion` | ahead 2 / behind 28 | `98ae44d` | `js/motion-v3.js` 1,502줄(상태 머신·좌석 예약·경로·산책), `hq-engine.js` +258줄, 테스트 903줄 | **규칙만 이식**(isWork 분류·상태 이름). 엔진은 main 기반 유지 — motion-v3 는 `98ae44d` 시점 좌석·방 표를 전제로 하고 main 은 이후 28커밋으로 달라졌습니다. 좌석 id(`3f.ceo`·`2f.sys`…)를 같게 유지해 두어 추후 병합 가능 |
| `v3/gpt-workforce-foundation` | ahead 58 / behind 32 | `dbf127e7` | `docs/v3-layered-office.md`(L0~L4 계약), `js/layered-office-v3.js`(합성 검증기), 생산 인벤토리 | 설계 문서를 이식하고 **검증 규칙을 테스트로 고정**(instanceId 중복 0·whole/split 배타·좌석 1인·빈 배경 조건) |
| `v3/review-room-acl` | ahead 1 / behind 24 | `ddf621c5` | `server/v3/http_api.py` ACL | 범위 밖(서버) — 건드리지 않음 |
| `v3/daily-report-room`·`v3/server-worker` | ahead 0 | 병합 완료 | 보고창·워커 | main 에 이미 포함 |

## 2. 적용 자산 (534개 · 14.69MB)

원본 PNG(89.42MB) → WebP q86(14.69MB, **16.4%**). 파일별 원본 SHA-256과 변환 결과는 `assets/plush-v3/APPLIED-FILES.json`, 카탈로그는 `assets/plush-v3/catalogue.json`에 있습니다.

| 분류 | ZIP 후보 | 적용 | 미적용과 이유 |
|---|---:|---:|---|
| 캐릭터 | 884 | **460** | 6계정(지훈·GPT·피클1·피클2·제미니·노션)의 22개 동작 시퀀스 전부. 신규 후보 6종 424장은 **엔진 편제 미등록(미검증 후보)** 이라 제외 — `layout_contract.json`의 `candidate_models_enabled=false`와 일치 |
| 층 배경 | 6 | **6** | 1F/2F/3F × 낮/밤 |
| 가구 | 47 | **47** | 회전 대칭 공유 항목 포함, 전량 |
| 가림 파츠 | 12 | **12** | office_chair·lounge_chair·sofa_three × 000/090 × back/front |
| UI | 28 | **9** | `ui/state` 9종만 사용(상태 칩). `ui/rank` 7 + `ui/task` 12는 현 화면이 텍스트·이모지 라벨이라 미적용 |
| 원본 시트·미리보기·참고용 | 605 | **0** | `originals/`·`preview/`·`reference_only/`는 제작 근거이지 런타임 자산이 아님 |

- **거부된 저품질 1,030/1,027개 3D 렌더는 어떤 경로로도 참조하지 않습니다**(테스트 `test_no_rejected_low_quality_render_is_referenced`).
- Claude는 이번 ZIP에 없어 **기존 main 원화(`assets/characters/claude/*.webp`)를 그대로** 씁니다. 플뤄시 포즈 키 → 기존 포즈 키 역매핑을 `js/plush-office-v3.js`의 `legacyPose()`가 담당합니다.

## 3. 엔진 통합 구조

```
L0  assets/plush-v3/floors/{1f,2f,3f}_{day,night}.webp   (가구·사람 없는 빈 셸, 1672×941)
L1  가구 그림자 — CSS drop-shadow (객체 소유 1개)
L2  js/plush-office-v3.js buildStream() → 가구(whole 또는 back/front) + 캐릭터를 groundY 로 정렬
L3  손 소품 — 이번 후보는 몸체에 포함(handProps=included_in_body_only_if_visible)
L4  명찰·상태 칩·퀵 핀 — 기존 DOM UI 그대로
```

- **깊이 규칙**: `zFor(groundY) = round(groundY×10000)×10`, 한 가구 안에서 `back(+0) → 착석 캐릭터(+1) → front(+2)`. 가구와 캐릭터는 같은 컨테이너(`#hqActors`)의 자식이라 z-index가 실제로 교차합니다.
- **가구 인스턴스 중복 0**: `buildStream()`은 instanceId당 whole 1장 또는 back/front 2장만 만듭니다(테스트로 고정).
- **whole vs split 배타**: 가림 파츠가 없는 가구(2인 소파 등)는 자동으로 whole 모드로 내려갑니다(허위 split 금지).
- **리셉션 카운터**처럼 뒤에 서야 하는 좌석은 `behind:true` → z = 가구−1.
- **포즈 어댑터**: 기존 엔진 포즈 키(`idle/stand-front-01` 등)를 새 시퀀스로 매핑하고, ZIP에 없는 프레임은 **같은 캐릭터 안에서** 폴백합니다(예: notion `rest/sofa`→`rest/chair`, gemini `rest/talk`→`rest/drink`). 폴백 사실은 `resolve().fallback`으로 남습니다.
- **프레임 재생**: 걷기 9fps·업무 4fps·휴식 2fps·대기 1.6fps, 전환 7fps. `prefers-reduced-motion`·`저모션`·`모션 끔`에서 1프레임 고정.
- **모션 토글**: 장면 상단 `🎞 모션 자동 → 🐢 저모션 → ⏸ 모션 끔` 3단(로컬 저장). 끔에서는 CSS 미세 동작까지 정지.
- **포털 진입점**: 층 이동 시 각 레이아웃의 `entry`(2F·3F 엘리베이터/계단 앞, 1F 현관)에서 걸어 나옵니다.

### 층별 레이아웃 (새로 작성 — 빈 셸에 맞춤)

| 층 | 가구 인스턴스 | 좌석 | 구성 |
|---|---:|---:|---|
| 1F 업무지원 | 25 | 11 | 문서·자료실(책장·파일 캐비닛·데스크 2·분신 6) · 리셉션 카운터(좌측 로비) · 카페(카운터·에스프레소·바 의자 2·원형 테이블 의자 2) · 라운지(3인 소파·암체어·스탠드) |
| 2F 기술혁신 | 30 | 12 | 시스템실(서버랙 3·스탠딩 데스크·분신 3) · 협업 회의(6인 테이블·의자 5·화이트보드) · QA검수실(데스크·프린터·분신 3) · 기술개발 데스크 3 · 라운지 |
| 3F 경영전략 | 28 | 13 | 대표실(집무 데스크·2인 소파·커피 테이블·책장·스탠드) · 운영총괄 데스크 3석(분신 3) · 대회의실(테이블+의자 6) · 임원 라운지(3인 소파·암체어) |

- 좌석 id는 기존 체계를 유지했습니다(`3f.ceo`·`2f.sys`·`1f.docs` 등). 기존 할당·경로·역할분신 로직이 그대로 동작합니다.
- 좌석 좌표는 가림 계약의 `seatAnchorsCandidate`(쿠션 위치)에서 **x만** 가져오고, 캐릭터 앵커 y는 가구 앞발끝으로 잡았습니다(발이 바닥에 닿는 위치). 후보가 없는 의자는 가구 폭 안에서 좌우로 나눠 앉힙니다.
- 대회의실 자동 확대(`meetFocus`)는 새 3F에서 방이 충분히 크게 그려지므로 **플뤄시 레이아웃에서 끕니다**(`meetFocus:false`).

### V3.0.1 — 가구·좌석·동선 논리 재배치 (2026-11-30)

실화면 캡처를 보며 층별 배치를 다시 잡았습니다. 좌석 id·역할분신 매핑·경유점 이름 체계는 그대로 두고 좌표와 가구 인스턴스만 고쳤습니다.

| 층 | 전 | 후 |
|---|---|---|
| 3F | 대표 의자가 책상 뒤(+0.012)에 끼어 대표가 책상에 가려짐, 분신 3명이 책상 없이 홀에 흩어짐, 라운지가 중앙 홀 통로에 놓이고 화이트보드가 홀 한가운데를 막음 | 대표 데스크를 방 안쪽에 두고 의자를 책상 앞(+0.027)으로, 응접 소파(090)+커피 테이블+책장+스탠드를 벽면에 정리 · 운영총괄 데스크 3석을 중앙 홀 한 줄로 세우고 분신 3명을 각 책상 바로 뒤에 배치 · 대회의실 6석을 테이블 실루엣(대각 긴 변)에 맞춰 3+3 정렬 · 라운지를 우하단 방으로 옮기고 3인 소파+테이블+암체어+화분 배치 |
| 2F | 서버랙이 방 가운데에 떠 있고 데스크가 랙을 가림, 회의 의자가 테이블과 무관하게 흩어짐, QA·개발 좌석이 한 구석에 몰림 | 서버랙 3대를 뒤 벽면에 나란히(0.038 간격) 붙이고 데스크는 앞쪽 작업 공간으로 · 회의 5석을 테이블 긴 변에 정렬(원격 화이트보드는 테이블 우측) · QA 데스크·프린터·분신 3명을 방 안에 정리 · 개발 데스크 3석을 우측에 같은 간격(0.094)으로 줄맞춤 |
| 1F | 자료실 책상 2개가 벽에 파묻히고 분신 6명이 겹침, 리셉션 카운터가 현관 정면 통로를 막음, 카페 카운터·머신·스툴이 따로 놀고 소파 라운지가 홀 가운데에 떠 있음 | 자료실: 책장·캐비닛을 우측 벽면에 세우고 데스크 2석을 앞쪽에, 분신 6명을 2줄로 정렬 · 리셉션 카운터를 출입 동선(x 0.40~0.58) 밖 좌측 로비로 옮겨 정면 배치 · 카페: 카운터+에스프레소 머신+바 의자 2+원형 테이블·의자 2를 방 안에 · 라운지: 3인 소파+커피 테이블+암체어+스탠드+화분을 카페 아래 우측 로비에 |

- 손대지 않은 것: 층 배경·카탈로그·좌석 id·`roleSeats`의 role/parent 키·경유점 이름(`door`·`meetFar` 등)·핀·`meetFocus:false`.
- 역할분신은 엔진에서 항상 가구보다 뒤 레이어(z-index 1)라 가구 그림과 겹치면 통째로 가려집니다. 그래서 분신은 **책상 바로 뒤(가구 bbox 위쪽)** 또는 빈 바닥에만 두었고, 배치 계산은 `work/build_layouts.py`의 `check()`가 가구 bbox와 분신 bbox의 겹침을 검사합니다.
- 검증: `pytest` 317 passed · 1 skipped, PC(1536×900)·모바일(390×844) 재캡처 콘솔 에러 0 · HTTP 4xx/5xx 0.

## 4. 테스트·시연 증거

- `python3 -m pytest tests/ -q` → **317 passed, 1 skipped** (기존 285 + 신규 32)
  - skip 1건은 `tests/test_install_v3_daily.py::test_shallow_clone_without_pinned_tag_aborts` 로, 이 작업 환경의 `/tmp` 가 128MB tmpfs 라 로컬 얕은 클론(저장소 218MB)을 만들 수 없어 **테스트 스스로 skip** 한 것입니다(코드 회귀 아님, 다른 환경에서는 실행됨).
  - 신규 32건 `tests/test_v3_plush_office.py`: 자산·레이아웃 참조 무결성, JS 모듈 실제 실행(quickjs)으로 포즈 어댑터·폴백·L2 합성·좌석 z·모션 모드 검증, 엔진 배선 검사
- PC 1536×900 / 모바일 390×844 실화면 캡처(`docs/v3-plush-preview/`, `capture-report.json`에 콘솔·HTTP 결과 기록)
  - `pc-1f-day.png` `pc-2f-day.png` `pc-3f-day.png` `pc-3f-night.png`
  - `pc-3f-meeting-walk.png` (회의 소집 → 이동 중) `pc-3f-motion-off.png` (모션 끔)
  - `pc-legacy-3f.png` (`?office=legacy` 기존 화면 — 회귀 비교)
  - `mobile-1f-day.png` `mobile-3f-day.png`
  - 전 캡처 **console errors 0 · http 4xx/5xx 0**
- 회귀: `[📋 일상업무 보고]`·조직도·결재함·보고함·채팅방 코드는 손대지 않았고 기존 테스트 285건이 그대로 통과합니다.
- 진단용 하네스: `docs/v3-plush-preview/harness.html?floor=1f|2f|3f` (층·가구·좌석만 크게 보는 화면)

## 5. 남은 한계 (허위 완료 금지)

1. **아트는 부분 산출물**입니다 — 후보 977/1,030, `production_approved` 0건. 이번 통합은 "후보를 실제 장면에 올려 검수 가능한 상태"까지이며, 최종 외형 승인은 대표·피클2 검수 몫입니다.
2. 미제작 53프레임은 폴백으로 대체했습니다(같은 캐릭터의 다른 동작). 새로 그려 넣지 않았습니다.
3. 신규 모델 후보 6종(openai-astra/general/mini, gemini-pro/flash/lite)은 **미등록·미활성**입니다. 화면에 나오지 않습니다.
4. 가구 축척은 제작 사양에 확정값이 없어(`review_note: 실제 축척·방향 확인 대기`) 장면을 보며 값을 잡았습니다. 대표 검수에서 조정될 수 있습니다.
5. UI 아이콘 19종(rank·task)은 현 화면이 텍스트·이모지라 연결하지 않았습니다.
6. 사옥 조감도(`🏢 전체 사옥`)는 기존 원본 이미지를 유지합니다 — V3.0 빈 셸로 만든 조감도가 아직 없습니다.

## 6. 롤백 계획

| 대상 | 영향 | 되돌리는 방법 |
|---|---|---|
| 운영 `main` | **변경 없음** | 조치 불필요 |
| AWS 실서버(:8789 등) | **변경 없음**(코드·DB·설정 미접촉) | 조치 불필요 |
| 스테이징 브랜치 | 격리 | `git push origin --delete v3/plush-integration` |
| 런타임 화면 | 브랜치 배포 시에만 | 같은 페이지에서 `?office=legacy` → 기존 장면 즉시 복귀(코드 수정 없음) |
| 자산 | `assets/plush-v3/` 한 폴더 | 폴더 삭제 시 카탈로그 로드 실패 → 엔진이 자동으로 기존 원화·기존 레이아웃으로 폴백 |

`js/hq-engine.js`의 플뤄시 경로는 모두 `PLUSH.on`(=카탈로그 로드 성공) 조건 안에 있어, 자산이나 모듈이 없으면 **기존 동작 그대로**입니다.

## 7. 다음 단계

1. 대표·피클2 검수(대표 요청 시 1회) → 지적 사항 반영.
2. 승인되면 `main` 병합 → GitHub Pages 배포. AWS 서버는 이번 작업 범위가 아니며 별도 승인 없이는 건드리지 않습니다.
3. 아트 완성분(53프레임·신규 후보 6종)이 오면 카탈로그만 갱신하면 화면에 자동 반영됩니다(코드 수정 불필요).
