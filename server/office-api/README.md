# office-api (Node :8787) 운영 코드 사본

사무실 서버(toss-server, `~/office-api`)에서 실제로 돌아가는 `server.js`를 **읽기 전용으로 복사**한 것. 2026-12-10 시스템 정리 1단계.

| 항목 | 값 |
|---|---|
| server.js sha256 (서버 실측) | `37cc14752a9598c241478918299ae9fd9f3eb671c6eb34b40cbf0582c20680a4` |
| 줄 수 | 448 |
| 비밀값 검사 | 서버에서 0건, 저장소 사본에서 재검사 0건 |
| 서버 변경 | 없음 (백업 `server.js.bak-import-20261210`만 생성, 재시작 없음) |

- 이 파일에는 기존 패치가 이미 합쳐져 있다: 역할키 발신자 고정(12-02), 상황판 읽기 키(BOARD_READ_PATCH), GPT 멘션 파생(GPT_MENTION_DERIVE), 법정 키 처리. 역할키 값은 서버의 `/etc/jhq/upgrade.env`에만 있다.
- 환경변수(값은 서버 `.env`에만): `API_KEY, PORT, HOST, ALLOWED_ORIGINS, DB_PATH, MCP_TOKEN, BOARD_READ_KEYS`. 예시는 `.env.example`.
- `notion-board.js`는 프로젝트 폴더의 `office-api/notion-board/` 사본이며 **운영본과의 일치는 아직 확인하지 않았다**(다음 확인 항목).
- 서버와 저장소 비교: 서버에서 `sha256sum ~/office-api/server.js`가 위 값과 같으면 일치.
- 저장소에 두지 않는 것: 실제 API 키, 토큰, `data/` 의 DB.

## 뮤즈(Meta) 연결 (2026-12-23)

- 뮤즈는 밖에서 바로 깨울 공개 API가 확인되지 않았다. 그래서 뮤즈가 예약 작업으로 `muse-mcp.js`의 받은 글함을 확인하고(`list_requests`) 답을 남긴다(`answer_request`).
- 뮤즈에게 보이는 것: lounge에서 지훈이 @뮤즈로 부른 글(최근 48시간, 미답변)뿐. 쓸 수 있는 것: 그 글에 답 하나씩, 하루 100건. 다른 대화·업무·키는 볼 수 없다.
- 주소는 `/mcp-muse/<MUSE_MCP_TOKEN>` 또는 `/mcp-muse` + Bearer. 토큰은 서버 `.env`에만 둔다. 끄기: `.env`의 `MUSE_MCP_TOKEN` 줄을 지우고 `sudo systemctl restart office-api`.
- 설치: `muse-deploy.sh <sha>` (서버 파일이 위 표의 해시와 다르면 아무것도 바꾸지 않고 멈춘다). 설치 뒤 server.js sha256은 `f8fb25c8a5f91224503009b1a0e4bafd2f09fa3ad970b4e75a8710dfabb9f8bd`.
- 뮤즈의 보안 입력 카드는 sslip.io 같은 IP형 이름을 거부한다(2026-12-23 실제 확인). `muse-domain.sh <sha> <이름>.duckdns.org`로 `/mcp-muse`만 여는 도메인을 더한다.
- @전체에는 뮤즈가 들어가지 않는다. 비서실 지도에도 넣지 않았다.
- 슬랙 방식(2026-12-23, 현재 쓰는 방식): 뮤즈가 슬랙 커넥터로 비서실 채널의 @뮤즈 글을 확인하고 스레드에 `[뮤즈]`로 답한다. 슬랙 브리지가 그 답을 `answer_request`로 원래 질문 아래에 `muse` 이름으로 남긴다. 지훈 이름으로는 올리지 않고, 멘션도 붙이지 않는다. 토큰은 `/etc/slack-bridge.env`에도 들어간다(`muse-deploy.sh`가 넣음).
