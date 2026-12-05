# V6.23 — 라운지 검색·모바일 맞춤·키 복구

V6.22 번들 구조(`config/v6-bundles.json` → `scripts/build-v6-bundles.mjs`) 그대로 위에서 두 가지를 얹었다. 서버·AWS·PR #171은 건드리지 않았고, 새로 생긴 외부 호출도 없다.

## 1. 라운지·보고함 빠른 검색/필터 + 최신 글
- `js/hq-lounge-search-v623.js` (신규, 독립 로드)
  - 이미 렌더된 `#chatScroll` 메시지(`[data-message-id]`)만 걸러 보여 준다. 재조회·전송 없음.
  - 검색어 여러 단어는 모두 포함해야 일치(공백 무시, 대소문자 무시). 날짜 머리글은 그 날 보이는 메시지가 없을 때만 숨긴다.
  - 발신자 칩: `전체 / 대표 지시(jihun) / 시스템 / AI별`. 각 칩에 건수 표시.
  - 일치 수 `검색 N건 / 전체 M건`, 0건이면 "일치하는 메시지가 없습니다 · “검색어”" 안내.
  - 한국어 IME: `compositionstart`~`compositionend` 사이에는 거르지 않고, 끝난 뒤 한 번만 적용.
  - `Ctrl/⌘+K` 검색 포커스, `Esc` 검색어 지우기(비어 있으면 포커스만 해제 → 대화상자 Esc 동작 보존).
  - `최신 글`: 필터·검색을 지우고 마지막 메시지로 이동(잠깐 강조 표시).
  - 접근성: `role="search"`, 라벨, `aria-controls="chatScroll"`, `aria-live="polite"` 일치 수, 칩 `aria-pressed`.
- `js/ledger.js` — 보고함(자료실)에 작성자 필터(`reportSenders`), 일치 수(`reportMatch`), `최신 글`(`reportLatest`), IME 가드, `Ctrl/⌘+K`, 0건 안내의 `검색·필터 지우기` 추가. 기존 분류 칩·읽음 처리·버전 비교는 그대로.

## 2. 390px 오피스 맞춤 + 키/오류 복구(B1~B3)
- `js/hq-single-office-v5.js` (번들 소스)
  - `bottomReserve()`: 좁은 화면에서 하단에 떠 있는 카메라·이동 카드·플로팅 탭바 높이를 재서 지도가 그 아래로 내려가지 않게 한다.
  - 세로 폰 기본 모드는 `fill`(지도가 화면 높이를 채우고 가로는 지도 안에서만 이동), `전체`는 한눈에 보기(`fit`). `fill`/`fit` 모두 가로 중앙 정렬되고 페이지 가로 스크롤은 생기지 않는다.
- `css/hq-single-office-v5.css`
  - ≤600px: 카메라·채팅 버튼을 플로팅 탭바 위로 올리고, 지도 최대 폭을 화면 폭으로 제한.
  - 워크스페이스 패널이 열려 있으면(`html.hq-workspace-open`) 하단 독을 내려 패널·전송 버튼을 덮지 않게 한다.
- `js/db.js`
  - B1: x-api-key가 비면 서버를 두드리지 않고 `missing_api_key`로 즉시 실패. AWS 모드인데 Base URL이 비어 로컬로 떨어지는 경우도 오류 상태로 남긴다.
  - B3: 401/403/404/5xx/네트워크를 한국어 문구로 구분(`healthDetail`), `action`(`rekey`/`retry`)·`httpStatus`를 상태에 실어 화면이 판단하게 한다.
  - `test()`도 401/403/5xx/빈 키를 구분해 안내한다.
- `js/app.js`
  - `window.HQConnect = {openSettings, openKeyEditor, retry, disconnect}`.
  - 연결 실패가 키 문제면 상태줄에 `키 다시 입력` 버튼(입력칸 비우고 포커스).
  - 헤더 라벨: `키 확인 필요` / `서버 오류 5xx`.
- `js/hq-key-recovery-v623.js` (신규)
  - `HQDB.onStatus`를 구독해 키/서버 오류를 독 아래 안내 바로 띄운다. `키 다시 입력`·`다시 시도`·닫기.
  - 안내 높이만큼 `#v5MapViewport` top을 내려 지도와 겹치지 않게 한다.
  - `issue(status)`는 순수 함수로 테스트에서 직접 호출한다.

## 검증
- `node scripts/build-v6-bundles.mjs --check` → PASS 4개.
- `node --test tests/` → 3337개 중 3307 통과 / 30 실패. 실패 30개는 이번 변경 전 `main`(4e515b9)에서도 동일하게 실패하는 기존 항목(스프라이트 자산 미포함 환경 등)이며 새 실패는 없다.
- `tests/v623-lounge-mobile.test.cjs` 11개 신규 통과.
- 로컬(127.0.0.1 정적 서버) 브라우저 1280·390: 콘솔 오류 0, 라운지 검색/칩/최신글/IME/Esc/Ctrl+K, 보고함 작성자 필터·일치 수·최신글, 390 지도 맞춤/확대, 패널 열림 시 독 숨김(패널·전송 버튼과 겹침 0), 빈 키 안내→설정창 재입력까지 확인.

## 남긴 것
- 서버 재조회가 필요한 값(실제 메시지 수신, 권한)은 이번 변경 대상이 아니다.
- `hq-workspace-search-v66.js`의 메뉴 검색, `hq-final-ui-v6.js`의 도구 팔레트(Ctrl+K)는 그대로 두었다. 라운지/보고함이 보일 때만 새 단축키가 동작한다.
