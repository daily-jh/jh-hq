# P7 — 브리핑 스냅샷 · PWA · 역할 분신 · 실시간 상태 칩

2026-11-29 17:03 지훈 대표님 지시(스레드 레퍼런스 2장 + `ceo` `#124`, GPT 부장 `#125`)를 반영한 고도화입니다.
앞선 P0~P6(장면 엔진·조직도·결재함·서버 ACL)은 그대로 두고, 화면 위에 네 겹을 더했습니다.

## 1. 아침 브리핑 스냅샷 카드

- 데이터: `assets/briefing.json` (헤드라인·배지 5개·실시간 배지 1개·탭 이동 버튼).
- 렌더: `js/brief.js` → 오피스 맵 상단 `#briefBar`.
- 배지 클릭은 기존 탭 버튼(`.modebar__btn[data-view]`)을 그대로 눌러 이동합니다(중복 라우팅 없음).
- `briefing.json` 이 없거나 깨져도 배너만 숨고 나머지 화면은 정상 동작합니다.
- `live` 배지는 고정 숫자가 아니라 `HQLedger.counts()` 값으로 채웁니다.

```json
{ "headline": "지훈 대표님, 오늘 챙길 5건이 준비돼 있어요",
  "items": [{ "id": "review-sodamgol", "icon": "⏳", "label": "소담골 본점 후기",
              "value": "D-2 · 12/01", "tone": "urgent", "tab": "work", "note": "..." }],
  "live": { "id": "approval", "label": "결재 대기", "metric": "approval", "tab": "approval" } }
```

## 2. 모바일 PWA(홈 화면에 추가)

| 파일 | 내용 |
|---|---|
| `manifest.webmanifest` | `display: standalone`, `start_url: ./index.html`, 아이콘 3종(any·any·maskable) |
| `assets/icons/icon-192.png` · `icon-512.png` · `icon-maskable-512.png` | `tools/make-icons.py` 로 생성(ㅍ 마크) |
| `assets/apple-touch-icon.png` | 180×180 (iOS) |
| `index.html` | `apple-mobile-web-app-capable`, `apple-mobile-web-app-title`, `theme-color`, `apple-touch-icon`, `manifest` |

서비스 워커는 넣지 않았습니다. 화면이 5초 폴링으로 서버 상태를 그리는 구조라 캐시된 셸이 오히려 최신 상태를 가릴 수 있어서입니다.

## 3. 사옥/층 퀵 핀

- 정의: `assets/layouts/*.json` 의 `pins[]` — `{ id, icon, label, metric, x, y, target }`.
- `target`: `{ "view": "approval" }` 탭 이동 / `{ "floor": "2f" }` 층 이동 / `{ "focus": "pickle1" }` 상세 열기.
- 카운트는 정적 숫자가 아니라 `metric` 키로 화면이 실제 데이터를 넣습니다(`HQEngine.setPinCounts`).

| metric | 값 |
|---|---|
| `approval` | 결재함 대기(검수+결재) 건수 |
| `reports` | 안 읽은 보고 건수 |
| `meeting` | 회의 중 인원 |
| `doing:<account>` | 그 계정의 진행 중 업무 수 |
| `doing:2f` / `doing:1f` | 층별 진행 중 업무 합계 |

카운트가 1 이상이면 빨간 점 + 숫자 배지가 뜨고, 0이면 조용합니다.

## 4. 역할 분신(18역할) 사무실 배치

- 정의: `assets/org/roster.json` 의 계정 6 × 전문 역할 3 = 18역할(단일 출처).
- 좌석: `assets/layouts/*.json` 의 `roleSeats[]` — `{ id, role, parent, x, y, height }`.
  기존 `seats` 와 분리했기 때문에 좌석 배정·회의실·라운지 로직과 P5~P6 검증은 영향을 받지 않습니다.
- 배치: 3F GPT 3(기획·UX·업무조정) · 2F 피클1 3 + 피클2 3 + Claude 3 · 1F Notion 3 + Gemini 3.
- 표시: 역할 인형 위에 **역할 이름표**(상태 점 포함), 마우스를 올리거나 상위 계정을 고르면 **1줄 활동 칩**.
- 활동 문장은 실제 데이터에서 만듭니다 — 업무보드 진행 중 업무 + 서버 `task_summary` 에서 역할 낱말이 걸리는
  업무를 최대 2개까지 집어 `「업무」` 로 보여 주고, 걸리는 업무가 없으면 역할별 대기·모니터링 문구를 씁니다.
- 상위 계정이 `offline`/`waiting` 이면 역할도 `연결대기 · 일준비`(점선 이름표, 흐린 인형).
- "가상 역할은 상위 계정에 종속된 전문 역할이며 독립 토큰·병렬 능력이 아니다" 규칙은 툴팁과 툴팁 상세(`roster.rules`)에 유지됩니다.

## 5. 실시간 상태 칩 · 변화 감지

- 각 캐릭터 위 **1줄 미니 상태 칩**(상태 색 점 + 업무 요약). 이름표와 겹치면 칩이 숨고, 선택·진행 중 우선으로 남습니다.
- 이름표끼리 겹치면 낮은 쪽을 한 계단씩 올려 계단식으로 정리합니다(작은 화면 대응).
- 폴링(5초)에서 `status`·`task_summary`·메시지 변화를 감지하면 그 자리에서
  포즈(`working`/`meeting`/`rest`/`idle`), 좌석 이동(rAF 다익스트라), 칩 문구·강조, 말풍선이 바뀝니다. 새로고침 없음.
- 모바일: 칩은 선택자 + 현재 층 상위 작업자 1명만, 이름표는 숨기고, 무대 아래 **실시간 활동 스트립**이 최근 활동을 흘립니다.

## 6. 발화자별 채팅 색상

| 발화자 | 색 | 포인트 |
|---|---|---|
| 김지훈 | Gold/Amber | `#d8a12f` |
| 피클1 | Blue | `#3f82e6` |
| 피클2 | Purple | `#8b6ce6` |
| GPT | Green | `#2f9e63` |
| Claude | Orange | `#d97a3c` |
| Notion | Indigo | `#707ede` |
| Gemini | Teal/Cyan | `#1f9aa6` |

- `css/hq-chat.css` — `[data-sender]` 별 CSS 변수로 배경 틴트·왼쪽 포인트 보더·이름 배지를 한 번에 바꿉니다.
- 색만으로 구분하지 않도록 **이름 배지(점 포함) + 아바타 + 역할 표기**를 함께 둡니다.
- 라이트·다크·모바일 모두 확인(검증 스크립트가 양 테마에서 색 적용을 확인).

## 7. 검증

```bash
LD_LIBRARY_PATH=/workspace/.cache/libs/usr/lib/x86_64-linux-gnu python3 tools/verify-p7.py
LD_LIBRARY_PATH=/workspace/.cache/libs/usr/lib/x86_64-linux-gnu python3 tools/verify-p5p6.py
```

- `verify-p7.py` 48항목 — 브리핑·핀·역할·칩 겹침 0·실시간(로컬/서버 폴링)·PWA·발화자 색·모바일.
- `verify-p5p6.py` 57항목 — 기존 P5~P6 회귀(57/57 유지).
- 스크린샷: `docs/p7/` (PC 사옥·3F·2F·1F·채팅 라이트/다크·API 실시간 / 모바일 브리핑·2F·선택·채팅)
