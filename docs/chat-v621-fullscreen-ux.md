# V6.21 — 전체화면 채팅 접근성·실용 UX

대상: `js/hq-chat-v65.js`, `css/hq-v65.css`, `index.html`(캐시 버스팅), `tests/chat-v621-fullscreen.test.cjs`
배포: PR #166(V6.21) → #167(V6.21.1) → #168(V6.21.2), `main` `4ddde54`, Pages `built`.

## 바뀐 것

1. **목차 탭 순서** — 우측 질문 목차 `aside.v620-chat-side`를 `#homeChatLog` **뒤에서 앞으로** 옮겼다.
   - 시각 위치는 그대로다. `.v620-wide` 그리드가 `#homeChatLog{grid-column:1;grid-row:2}`, `.v620-chat-side{grid-column:2;grid-row:2}`로 명시 배치하기 때문에 DOM 순서와 무관하게 우측에 남는다.
   - 수정 전: 목차 첫 버튼이 전체 탭 정지 401개 중 383번째(=카드 버튼 250여 개 뒤). 수정 후: 1920 화면에서 전체 탭 정지 280개 중 토글 103 → 목차 104~115번째, 카드 버튼은 120번째부터.
2. **닫을 때 포커스 복귀** — ESC·바깥(scrim) 클릭처럼 **사용자가 닫은 경우에만** 포커스를 `#homeChatMax` 토글로 되돌린다(`setFull(false,{focus:true})`). 마운트 시 초기화(`setFull(false,{})`)는 포커스를 건드리지 않는다. 포커스가 채팅 영역 밖으로 이미 옮겨간 경우에는 뺏지 않는다.
3. **읽던 위치 유지** — 닫기 전에 로그 상단에 걸친 카드(또는 일반 메시지)의 id·오프셋을 잡아 두고, 레이아웃 복원 후 같은 카드를 같은 오프셋으로 되돌린다(`captureAnchor`/`applyAnchor`, `clampScroll`). 기존의 `log.scrollTop = log.scrollHeight`(최신으로 튀기)는 제거. 여는 쪽도 같은 방식으로 위치를 지킨다(바닥에서 열면 그대로 바닥).
4. **목차 한 줄 추가** — 각 항목 아래 `응답 대기 N명 · 12-04 13:17` / `답 N명 · 12-04 13:37` 형식 1줄(`threadLine`). 카드 헤더 시각과 답변 시각 중 최신을 쓰고, 오늘 것이면 `HH:MM`, 같은 해 이전 날짜면 `MM-DD HH:MM`. `nowrap + ellipsis`라 300~340px 우측 열에서 줄바꿈·가로 넘침이 없다.

## 그대로 둔 것

- 모바일(<760px)은 전체화면 토글 자체가 없고, 우측 목차는 `min-width:960px`에서만 생성된다. 그래서 이번 변경은 모바일 레이아웃에 닿지 않는다.
- 읽기 모달(`#hqChatReader`), 마크다운 렌더, 카드 클릭 동작은 손대지 않았다.

## 라이브 검증에서 잡은 것 (핫픽스 2건)

목차 항목은 원래 `min-height:44px`만 있고 높이가 내용에 맞게 늘지 않는 상태였다(제목도 2줄에서 잘림). 새 줄을 넣으면서 두 단계로 드러났다.

- **V6.21.1** — 그리드 항목이 stretch되어 버튼이 44px에 갇히고 세 번째 줄이 높이 0으로 잘렸다. → `.v620-thread-index button{align-self:start}` + 제목 `max-height:2.8em`(2줄) 제한.
- **V6.21.2** — 항목은 71~89px로 자랐지만 목록 그리드의 auto 행이 44px로 남아 다음 항목과 40px씩 겹쳤다(`offsetTop` 간격 49px < 버튼 높이 89px). → `.v620-thread-index{grid-auto-rows:max-content}`.

두 번 다 라이브 화면과 `getBoundingClientRect`/`offsetTop` 실측으로 확인했다. 버튼 안에 그리드/플렉스를 두는 경우 이 앱에서는 행 크기를 `max-content`로 못 박아 두는 편이 안전하다.

## 검증 결과 (배포본 `4ddde54`)

- `node --test tests/chat-v621-fullscreen.test.cjs` 9/9 통과.
- 전체 `node --test tests/*.test.cjs tests/*.test.js`: 3317개 중 3289 통과 / 28 실패 — 28건은 모두 sparse 체크아웃에서 `assets/`를 받지 않아 생기는 기존 실패(수정 전과 동일 목록).
- PC 1920x993: DOM 순서 `HEADER → ASIDE → LOG`, 목차 12개 항목 겹침 0(높이 89/71), `응답 대기` 줄 표시, 목차 x=1241(로그 339+884 오른쪽), 문서 가로 넘침 0.
- 닫기: 목차 항목에 포커스 → ESC → 포커스 `#homeChatMax` 복귀, 스크롤 5820→6605(바닥 7282 아님), 보던 카드 901이 계속 맨 위. 열 때도 동일 위치 유지.
- PC 1440x900(iframe 실측): 모달 1280x810, 목차·로그 겹침 0, 가로 넘침 0.
- 모바일 390x844(iframe 실측): 문서/채팅/로그 가로 넘침 0, 전체화면 토글 숨김, 우측 목차 미생성.
- 콘솔 에러 0, 4xx 리소스 0(250개 리소스 기준).
