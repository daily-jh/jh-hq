# V6.21 — 전체화면 채팅 접근성·실용 UX

대상: `js/hq-chat-v65.js`, `css/hq-v65.css`, `index.html`(캐시 버스팅), `tests/chat-v621-fullscreen.test.cjs`

## 바뀐 것

1. **목차 탭 순서** — 우측 질문 목차 `aside.v620-chat-side`를 `#homeChatLog` **뒤에서 앞으로** 옮겼다.
   - 시각 위치는 그대로다. `.v620-wide` 그리드가 `#homeChatLog{grid-column:1;grid-row:2}`, `.v620-chat-side{grid-column:2;grid-row:2}`로 명시 배치하기 때문에 DOM 순서와 무관하게 우측에 남는다.
   - 수정 전: 목차 첫 버튼이 전체 탭 정지 401개 중 383번째(=카드 버튼 250여 개 뒤). 수정 후: 헤더의 전체화면 토글 바로 다음.
2. **닫을 때 포커스 복귀** — ESC·바깥(scrim) 클릭처럼 **사용자가 닫은 경우에만** 포커스를 `#homeChatMax` 토글로 되돌린다(`setFull(false,{focus:true})`). 마운트 시 초기화(`setFull(false,{})`)는 포커스를 건드리지 않는다. 포커스가 채팅 영역 밖으로 이미 옮겨간 경우에는 뺏지 않는다.
3. **읽던 위치 유지** — 닫기 전에 로그 상단에 걸친 카드(또는 일반 메시지)의 id·오프셋을 잡아 두고, 레이아웃 복원 후 같은 카드를 같은 오프셋으로 되돌린다(`captureAnchor`/`applyAnchor`, `clampScroll`). 기존의 `log.scrollTop = log.scrollHeight`(최신으로 튀기)는 제거. 여는 쪽도 같은 방식으로 위치를 지킨다(바닥에서 열면 그대로 바닥).
4. **목차 한 줄 추가** — 각 항목 아래 `응답 대기 N명 · 03:12` / `답 N명 · 03:12` / `완료 · 12-04 22:40` 형식 1줄(`threadLine`). 카드 헤더 시각과 답변 시각 중 최신을 쓰고, 오늘 것이면 `HH:MM`, 같은 해 이전 날짜면 `MM-DD HH:MM`. `nowrap + ellipsis`라 300~340px 우측 열에서 줄바꿈·가로 넘침이 없다.

## 그대로 둔 것

- 모바일(<760px)은 전체화면 토글 자체가 없고, 우측 목차는 `min-width:960px`에서만 생성된다. 그래서 이번 변경은 모바일 레이아웃에 닿지 않는다.
- 읽기 모달(`#hqChatReader`), 마크다운 렌더, 카드 클릭 동작은 손대지 않았다.

## 검증

- `node --test tests/chat-v621-fullscreen.test.cjs` 8/8 통과.
- 전체 `node --test tests/*.test.cjs tests/*.test.js`: 3317개 중 3289 통과 / 28 실패 — 28건은 모두 sparse 체크아웃에서 `assets/`를 받지 않아 생기는 기존 실패(수정 전과 동일 목록)다.
- 라이브(GitHub Pages) 실화면: PC 1920/1440에서 탭 순서·포커스 복귀·스크롤 유지·목차 한 줄 확인, 390x844 모바일에서 가로 오버플로 0, 콘솔 에러 0.
