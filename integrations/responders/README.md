# integrations/responders

서버(toss-server)의 Claude·Gemini 응답기와 상태 점검의 **유일한 설치 경로는 `deploy.sh <커밋sha>`** 다 (붙여넣기 줄: `/mnt/project-files/ai-debate/paste-v651-deploy.txt` 형식, 해시 고정).

- `post-notice.sh`: 저장소의 공지 글 하나를 클로 이름으로 비서실에 올린다. 같은 공지는 한 번만 올라간다.
- `deploy.sh`: 응답기별 백업 → 설치 → 재시작 → 확인, 실패하면 그 응답기만 원복. env 파일(`/etc/<name>-responder.env`)은 건드리지 않으므로 역할키(`API_KEY`)가 지워지지 않는다.
- 일 넘기기(V6.55): `handoff.js` + 담당표 `config/owners.json`(서버에는 `owners.json`으로 복사). 설치는 `route-deploy.sh <sha>`(응답기 둘 + 슬랙 브리지, 서비스별 자동 원복).
- 파일 구성: `responder-core.js`(공통), `handoff.js`, `claude-responder.js`, `gemini-responder.js`, `delegation-gate.js`, `peer-gate.js`, `usage-report.js`, `health-check.js`.
- `legacy/`: 예전에 `responder.js`에 덧대던 패치(`patch_responder.py`, `patch_usage.py`). 지금은 위 파일들에 합쳐져 있어 쓰지 않는다.
- 쓰지 말 것: 프로젝트 폴더의 `office-api/claude-responder/finish.sh`, `office-api/gemini-responder/setup.sh`, `office-api/paste-ai-responders.txt`, `office-api/paste-claude-responder.txt`. 다시 실행하면 `responder.js`와 env 파일을 덮어써 패치와 역할키가 사라진다(정리 목록 10번에서 archive로 이동 예정). 키 재발급·재로그인이 필요하면 env 파일의 `API_KEY` 줄을 유지한 채 토큰 줄만 바꾼다.
- 선택 설치: `wake-setup.sh`/`wake-relay.py`(GPT 메일 깨우기)는 보류 상태, 설치하지 않는다.
- 일정 자료·공유 기억: `office-context.js`. 클로는 아리의 최신 아침 브리핑에서 일정·마감·날씨와 이직·공모전 마감 줄만 읽는다. 제미에게는 이 자료를 보내지 않고, 최근 대화 중 다른 멤버가 쓴 일정 글도 뺀다(`hasSchedule`). 공유 기억의 원본은 비서실 대화다. 지훈이 `[기억] 내용`으로 남기고 `[기억 삭제 #글번호]`로 지운다. 응답기 폴더의 `memory.json`은 캐시라 지워도 다시 만들어진다.
- 토론 마무리: `peer-gate.js`. 6번째 글(또는 양쪽이 말한 뒤 합의한 글)은 `결론 / 갈린 점 / 다음 할 일`로 쓰고 지훈만 부르므로 거기서 끝난다. 한쪽이 답을 못 만들면 다른 쪽이 혼자 마무리한다.
- 상태 표시: 응답기가 자기 `task_summary`에 마지막 성공 시각이나 `멈춤 · 사유 · 재개 시각`을 남긴다. 웹 질문창은 `멈춤 · `으로 시작할 때만 한 줄을 보여 준다. 프로세스가 죽은 경우는 스스로 남길 수 없으므로 `health-check.js` 알림이 맡는다.
- 같이 하기(V6.86): `teamwork.js`. 슬랙 브리지가 단계를 돌리고 클로 응답기가 종합한다. 규칙은 `docs/SYSTEM-MAP.md` 7절, 설치는 `route-deploy.sh <sha>`.
