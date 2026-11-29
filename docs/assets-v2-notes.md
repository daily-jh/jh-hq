---
title: v2 에셋 제작·검수 노트 (P1~P2)
date: 2026-11-29
branch: feat/jh-hq-v2-rebuild
---

# v2 에셋 제작·검수 노트

원본: 대표 첨부 `JH-HQ-assets-v2.zip` (52,096,137 bytes,
SHA-256 `5dfa13a2de611a118cbaeabaeff81f23a68c3f4749974fb25f51bd466ef3ead6`, 273 엔트리, CRC 정상).
원본 ZIP과 추출 원본은 **공개 저장소에 커밋하지 않는다.**

## 1. 빈 배경 (`assets/office/backgrounds/`)

| 파일 | 원본(source-images) | 해상도 | 용량 |
|---|---|---|---|
| `building/day.webp` · `night.webp` | `a_detailed_cutaway_3d_office_illustration_of_jh_h.png` | 1672×941 | 205KB / 94KB |
| `3f/day.webp` · `night.webp` | `a_detailed_clean_isometric_3d_rendered_office_fl.png` | 1752×898 | 182KB / 75KB |
| `2f/day.webp` · `night.webp` | `a_detailed_3d_isometric_angled_interior_office_sce.png` | 1672×941 | 175KB / 74KB |
| `1f/day.webp` · `night.webp` | `a_detailed_clean_photorealistic_3d_illustrated_o.png` | 1672×941 | 172KB / 85KB |

### 1.1 낮 배경 — 고정 캐릭터 제거

`images --edit`로 원본에서 **동물 캐릭터와 그 위에 떠 있는 흰 이름 카드**를 제거하고,
가려져 있던 책상·의자·소파·바닥·벽·창을 복원했다. 프롬프트는 네 장 모두 같은 골격으로 썼다.

- 유지: 아이소메트릭 카메라 각도, 층 구조와 방 구획, 가구 위치, 좌측 층 표지판
  (`3F 경영전략본부` / `2F 기술혁신본부` / `1F 업무지원본부`), 상단 `JH-HQ 합동 비서실`,
  흰색·원목·유리 재질, 실내 조명
- 제거: 캐릭터 전부, 캐릭터 이름 카드, 방 이름 플라크(2F/1F)
- 문서화된 판단: **이름 카드·방 플라크도 함께 제거**했다. 앱이 자체 라벨을 그리고,
  빈 좌석 위에 생성 시점 텍스트가 남으면 이중 표기·잔여물로 보이기 때문이다.
  층 표지판은 디자인 요소라 유지했다.

검수(눈으로 확인): 4장 모두 캐릭터·꼬리·그림자 잔여물 없음, 의자 변형 없음,
좌석이 파티션 위에 뜬 곳 없음, 표지판 텍스트 정상.

### 1.2 야경 배경 — 좌표를 지키는 파생

야경은 **낮 배경을 릴라이트해 파생**했다(`work/jh-hq-assets-v2/_tools/relight.py`).

- 광원 맵(밝은 등기구 마스크를 크게 블러)으로 조도 낙차를 만들고, 등·조명 아래는 따뜻한
  풀, 먼 벽·모서리는 어둡고 푸르게, 화면은 그대로 발광. 평평한 어둡게 덮기(오버레이)가 아니다.
- **기하·카메라·가구 좌표가 낮과 100% 동일**하다. P3 좌석 좌표를 한 벌만 쓰기 위한 선택이다.
- 독립 AI 야경 렌더도 1장 만들었으나(가구 배치가 달라짐 — 특히 1F 라운지) 좌표 일치가
  깨져 채택하지 않았다. 보관 위치: `work/jh-hq-assets-v2/_edit/building-night-raw.png`.
  P3 좌표 확정 후 "보기용"으로만 쓸 수 있다.

## 2. 캐릭터 스프라이트 (`assets/characters/{agent}/{pose}/`)

### 2.1 원본 시트 판정

| 시트 | 구성 | 사용 |
|---|---|---|
| `a_clean_transparent_background_sprite_sheet_in_a_s.png` | 7행×12열, 투명 배경, 걷기·소파 휴식·서기 | 사용 |
| `a_clean_transparent_white_asset_sheet_in_cute_3d_p.png` | 7행×13열, 투명 배경, 서기·태블릿·발표·기지개·박수·만세 | 사용 |
| `a_clean_png_sprite_sheet_with_transparent_checkerb.png` | 7행×10열, 책상 앞 착석(체커보드) | **미사용**(아래 2.4) |
| 그 외 16장 | 장면 일러스트·참고 이미지 | 배경 원본으로만 사용 |

행 순서는 세 시트 모두 `jihun · gpt · pickle1 · pickle2 · claude · notion · gemini`로 일치했다.

### 2.2 추출 파이프라인 (기존 `draft-sprites` 245컷은 폐기)

기존 초안은 고정 격자로 잘라 이웃 캐릭터·가구가 섞이고 체커보드가 남아 있었다.
이번에는 **객체 단위로 다시 뽑았다**(`work/jh-hq-assets-v2/_tools/extract.py`).

1. 두 시트는 PNG 알파 채널이 실제 매트였다(배경 알파≈0) → 알파를 그대로 사용.
   RGB 플러드필 폴백도 구현해 두었다(체커보드 시트용).
2. 실루엣 테두리의 밝은 프린지를 1px 깎고 0.75px 페더, 반투명 테두리는 주변 불투명
   색으로 디컨태미네이션(흰 halo 제거).
3. 연결요소로 분리해 캐릭터 단위 객체 255개를 얻고, 셀 좌표·면적·bbox와 함께 인덱스화.
4. **흰 토끼(pickle1) 보호 확인**: 알파 매트 방식이라 흰 털이 배경으로 오인되지 않았다.
   3배 확대 검수에서 귀·얼굴 흰 털 윤곽과 헤드셋이 깨끗하게 유지됨을 확인.
5. **원본 아트의 1px 밝은 세로 이음선 제거**: `stand-front-01`(s1 c11) 프레임의 다리 사이에
   원본 생성 아트에 밝은 1px 세로선이 박혀 있었다. 어두운 배경 합성 시 눈에 띄어,
   하단부에서 좌우 3px보다 40 이상 밝은 얇은 열을 찾아 양옆 색으로 치환했다.
   7명 전원을 2배 확대해 재검수했고, 다른 포즈는 오탐 위험이 있어 손대지 않았다.

### 2.3 선택표 (에이전트당 13컷 = 91컷)

| pose | frame | 원본 셀 | 상태 | 비고 |
|---|---|---|---|---|
| idle | `stand-front-01` | s1 c11 | approved | 서기, 두 손 모음 |
| idle | `stand-front-02` | s3 c1 | approved | 서기 정면 |
| idle | `stand-tablet-01` | s3 c4 | approved | 태블릿 들고 서기 |
| walk | `walk-side-01` | s1 c2 | approved | 걷기 측면 |
| walk | `walk-back-01` | s1 c3 | approved | 걷기 뒷면 |
| working | `present-01` | s3 c8 | approved | 발표 보드 앞 |
| working | `desk-01` | s3 c2 | approved | 책상 앞 착석 — P3에서 배경 책상 앞 모서리에 겹쳐 쓰는 방식으로 검수 후 승격 |
| rest | `sofa-01` | s1 c4 | approved | 소파 착석 |
| rest | `sofa-mug-01` | s1 c5 | approved | 소파 + 머그 |
| rest | `sofa-stretch-01` | s1 c7 | approved | 소파에서 기지개 |
| rest | `stretch-01` | s3 c10 | approved | 서서 기지개 |
| rest | `cheer-01` | s3 c12 | approved | 만세 |
| rest | `clap-01` | s3 c11 | approved | 박수 |

- 정규화: 에이전트별 **서기 기준 높이 176px**로 스케일을 맞춰 캐릭터 간 키 차이를 없앴다.
  (예: jihun 1.32배, pickle1 1.21배 업스케일 — 2배 확대 검수에서 윤곽 유지 확인)
- 좌표 규약: `pivotX=0.5`, `pivotY=1.0` = **정규화 하단 중앙**. 서기는 발바닥, 소파는 소파
  다리, `desk-01`은 책상 절단선이 기준점이다. `trimBox`는 원본 시트 픽셀 좌표.
- 현재 `assets/office/asset-manifest.json` 캐릭터 91항목 전부 `approved` (2026-11-29 P3 검수 후 `desk-01` 승격).
- 포맷: 런타임 WebP(q90) 91컷 1.1MB. PNG 마스터는 저장소 밖(`work/jh-hq-assets-v2/_out/masters`)에 보관.

### 2.4 제외한 컷과 이유 (정직 기록)

| 후보 | 문제 | 처리 |
|---|---|---|
| s3 c5 (서류가방 들고 걷기) | 셀 안에 **다른 에이전트**(곰·부엉이)가 섞여 나옴 | 제외 |
| s3 c13 (노트북 오류) | claude 행이 곰으로 나옴, pickle2는 객체 검출 실패 | 제외 |
| s3 c6·c9 (2인 협업), c7 (3인 회의) | 두세 캐릭터가 한 덩어리 | 제외(개별 분리는 P3 이후) |
| s1 c9·c10 (작은 걷기) | 셀 경계에 걸쳐 파편화 | 제외 |
| 체커보드 시트 전체(70컷) | 책상 앞 착석 컷이 **허리에서 잘림** | 승격하지 않음, 원본만 보관 |

즉 "실제 원본에 없는 동작을 완료했다고 주장"하지 않는다. 책상 앞 타이핑 같은 포즈는
원본 시트가 책상에서 잘려 있어 단독 스프라이트로 쓸 수 없다. P3의 전면 가구(책상) 가림
레이어와 결합하거나, 필요하면 새로 생성해야 한다.

## 3. 아바타 (`assets/avatars/{agent}.png`)

7명 모두 `stand-front-01`(s1 c11) 정면 컷을 기준으로 **얼굴 중심을 같은 비율로 원형 프레이밍**해
216×216 원본을 다시 만들고, 게시 단계(`_tools/publish.py`)에서 192×192 PNG(LANCZOS, optimize)로 줄였다.

- 1차 초안의 문제: `claude` 우하단 쏠림(주둥이 잘림), `notion`·`gpt`·`pickle2` 머리 과대/원판 어긋남,
  `gpt` 상단 흰 쐐기 틈, `claude`·`gemini`·`notion` 좌측 가장자리에 이웃 원판의 베이지 호 잔여.
- 재추출 후: 7종 모두 같은 머리 크기·중앙 정렬, 원판 밖 모서리 알파 0(원형 프레임). 192×192, 총 384KB.
- 앱은 `assets/avatars/{id}.png?v=2` 를 쓴다(`js/app.js` 의 `AVATAR_SRC`, `js/hq-engine.js` 직원 스트립).
  `assets/avatar-*.png`(구 경로)는 삭제하지 않고 호환용으로만 남아 있으며 새 화면은 참조하지 않는다.
- 매니페스트 `avatars[]` 에 `sourceFile`(216×216) · `sourceHash` · `fileHash`(192×192) 를 같이 적었다.

## 4. 매니페스트 (`assets/office/asset-manifest.json`)

배경 8 · 아바타 7 · 캐릭터 91 항목. 각 항목:

- `sourceHash` — 원본 시트/이미지 SHA-256
- `status` — `approved` / `draft`
- `width`, `height` — 런타임 픽셀
- `pivotX`, `pivotY` — 정규화 기준점(하단 중앙 0.5 / 1.0)
- 캐릭터 추가 필드: `sourceSheet`, `sourceObjectId`, `trimBox`, `scale`, `fileHash`

검수 이력: 생성→추출→선택 후 **7×13 컨택트시트를 눈으로 확인**해 캐릭터 동일성·포즈·
잔여물 유무를 확인했고, 최종 확정 컷 3장을 2배 확대해 윤곽 품질을 재확인했다.

## 5. 재생성 방법

작업 스크립트는 저장소 밖 `work/jh-hq-assets-v2/_tools/`에 있다(원본 시트 경로를 참조하므로
공개 저장소에 넣지 않았다).

```
python3 _tools/extract.py s1|s2|s3      # 시트 → 객체 PNG + 인덱스 + 컨택트시트
python3 _tools/review.py <agent>        # 에이전트별 확대 검수 시트
python3 _tools/pick.py                 # 선택표 적용 → assets/characters + sprite-index
python3 _tools/relight.py               # 낮 배경 → 야경 파생
python3 _tools/publish.py               # 배경·아바타 게시 + asset-manifest.json 생성
```
