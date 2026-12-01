# V6 목업 추가 반영 — 수달·바리스타·칩 정리·QA P1 (2026-12-02)

기준: `pickle1/v6-office-mockup` (`c8e47e7`) · 지시: `rnd` #690(P1) · #693(수달·칩) · #694(바리스타) · #695(행동 자동화 병합)
범위: 목업 페이지만. `main` 병합·라이브 배포 없음. 서버 상태·기존 라이브 `index.html` 무접촉.

## 1. 피클2 일상지원 아트 교체 — gemini-lite → 수달(otter) (#693)

| 항목 | 내용 |
| --- | --- |
| 원본 | `#687` alpha v4 `characters/npc-otter` (idle/front 1 + idle/breathe 4, 알파 정리본) / `#675` 20staff walk `characters/otter/walk/right` 4컷 |
| 배치 | `assets/plush-v3/characters/otter/` — 512×512, 발 기준 (256,480) 유지 |
| 포즈 | `idle/front`, `idle/breathe`(4), `walk/right`(4), `profile/portrait`(256×256 파생). 없는 포즈(back·left·front/back walk·work 계열)는 `idle/front`·`breathe/03`으로 카탈로그에서 대체 |
| 알파 판 | walk 4컷은 α<8 픽셀을 0으로 정리(잔여 판 6.35%→4.75%, 5.05→3.49, 5.71→4.13, 4.52→3.11%). idle·breathe는 #687 정리본 그대로(0.38%). 어두운 배경·밝은 배경·초록 배경에서 회색 사각 판 없음 확인 |
| 등재 | `catalogue.json` `characters.otter` (applied=true, candidate=false, missing 8개 명시, content_top 15키) |
| 색 구분 | 불투명 픽셀 평균 RGB 수달 (132,116,101) — R>G>B, R−B=31 / Gemini (153,134,133) — R−B=19로 갈색 아님. 캡처 `v6-otter-next-gemini-closeup-{1440x900,390x844}.png` |
| 연결 | `assets/office/backgrounds/single/layout.json` `pickle2.life.image` → otter |

## 2. 사내카페 고정 NPC '바리스타' (#694)

| 항목 | 내용 |
| --- | --- |
| 원본 | `#686` legacy_cafe_alpha_cleaned 16포즈(불투명 보존 100%, 잔여 판 ≤2.5%) |
| 배치 | `assets/plush-v3/characters/barista/` 16포즈 그대로 + `catalogue.npcs.barista` (kind=npc, ai=false, hours 08:30~19:00) |
| 서빙 | `cafe/serve-tray` → `cafe/serve-latte` → `cafe/hold-mug` 3프레임 300ms 간격, 2.4초 재생 후 idle 복귀 |
| 제외 | `alternate_barista_serve_v1` 8컷은 주황 손·앞치마 명찰 차림이 달라 쓰지 않음(#686 검수 의견과 동일) |
| 슬롯 | `layout-slots.json` `npc.barista` (zone cafe, x 0.166, y 0.748, facing front) — 58석. 카운터 뒤(직원 자리) · 주문1 110.3px · 주문2 156.0px |
| 로직 | `js/hq-office-v6.js` `BARISTA`·`baristaOnDuty`·`Scene.updateNpc/renderNpc`. `state`·`actors`·상태 칩·%·업무/결재 집계·패널 표에서 제외, 이름표 `.v6-npc-tag`만 |
| 동작 확인 | 09:20 카운터 뒤 표시 / 12:20 주문2 점유 시 serve 프레임 2.4초 후 idle / 20:00 요소·이름표 숨김(폭 0) — `v6-barista-serving-1440x900.png`, `v6-barista-off-1440x900.png` |

## 3. 목업 칩 정리 (#693)

- 일상지원(`pickle2.life`) 칩 숨김(`CHIP_HIDDEN`) → 칩 13→12개.
- 칩 글자는 상태 한 단어(`statusWord`): 업무·회의·결재·보고·검토·대기·외출·점심·당직·커피·잡담·자료·환기·휴식·퇴근. `연출·` 접두와 `%`는 칩 글자에서 제거하고 `title` 툴팁으로 이동.
- 충돌 회피: 아래쪽 칩부터 고정(y 내림차순), 최소 간격 2px(`near`), 반경 0~72px 탐색. 09:20 복지기획·업무·디자인·백엔드 포함 12칩 **0겹침, 최소 간격 2.58px**(1440) / 2.41px(390 세로팬).

## 4. QA P1 수정 (#690)

1. `BubbleQueue` 타이밍: 말풍선 종료 후 1200ms 간격(구현)에 맞춰 테스트를 `tick(3400)`·`tick(4500)`으로 수정 — 18/18.
2. 슬롯 겹침:
   - `work.talk.2` (0.6664,0.3941) → (0.7100,0.4970): `desk_island_4` 밖(남쪽 29px), 문서존 책상과 102.6px.
   - `archive.1/2` → (0.1036,0.5625)·(0.1727,0.5599): 서가 앞 바닥. `archive_room` 장애물 bbox를 서가·복사기 실루엣으로 축소([0.012,0.367,0.188,0.548]) — 기존 bbox가 방 바닥까지 덮어 정상 슬롯을 '서가 위'로 오판하던 것.
   - 테스트 추가: 사람이 쓰는 슬롯은 책상·서가·테이블 bbox 밖(카운터 예외는 주문·NPC 자리만).

## 5. 검증

| 항목 | 결과 |
| --- | --- |
| `node --test tests/office-layout-slots-v6.test.cjs tests/office-v6-mockup.test.cjs` | 8/8 · 16/16 **통과** |
| 전체 node 테스트 | 3319 중 3312 통과 / 7 실패 — 전부 기존 실패(기준 `c8e47e7` 8실패, 말풍선 1건 해소) |
| `tests/test_office_v6_browser.py` (Chromium headless) | 10 시나리오 0겹침·페이지 오류 0, 58슬롯, 수달·바리스타·칩 검증 전항 통과 |
| `pytest tests/test_v3_plush_office.py tests/test_v31_diversity.py tests/test_v31_character_matching.py` | 68 통과, 실패 4·오류 5는 기준과 동일(기존) |

## 6. 남은 관찰 (P2, 이번 범위 아님)

- 12:20처럼 카페에 사람이 몰리면 칩이 카운터·테이블 위에 몰려 보인다(겹침 0이지만 밀도 높음).
- `meetA.4/B.4` 유리벽 부착, 카페 테이블 허공 착석, 라운지 반벽 — 자산/좌표 후속.
- 칩 버튼 무동작·무대 `role="img"` 접근성 — 후속.
