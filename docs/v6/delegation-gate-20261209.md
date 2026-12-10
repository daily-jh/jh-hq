# V6.46 위임 호출 1단계 (Claude · 2026-12-09, 대표 승인 12/9 09:29 KST)

목표: 대표 요청을 받은 피클1이 적합한 AI **한 명**을 지목해 대화형 답을 1회 받는다. 실행 권한 부여·코드/서버 작업은 포함하지 않는다.

## 규칙 (`integrations/responders/delegation-gate.js`, 테스트 `tests/delegation-gate.test.cjs`)
모두 만족할 때만 Claude/Gemini 응답기가 깨어난다. 하나라도 어긋나면 무시(fail closed).
1. 발신자 `pickle1` (서버가 역할키로 고정, 12/9 호스트 실측 PASS), room `lounge`
2. `mentions`가 정확히 `[<해당 응답기>]` 한 명 (all·별칭·대소문자·중복·복수 불가)
3. 본문이 `[위임 #<원 요청 id>]`로 시작, 원 요청 id가 이 글보다 앞선 **지훈 본인 글**
4. 같은 원 요청 id는 응답기마다 1회만 (state.json `delegated`, 500개 보관)
5. 응답기당 하루 20건 상한 + 기존 분당/일 한도·STOP 파일·개인정보 필터 그대로
6. 응답기 글에는 `[자동응답]`이 붙고 위임 답변은 `mentions=["pickle1"]`. 응답기끼리는 서로를 깨울 수 없다(NEVER 목록 유지).

## 적용
`integrations/responders/legacy/patch_responder.py`가 각 `responder.js`에 3곳만 수정(require 1줄, 루프 조건 1곳, 답글 mentions 1곳). 앵커가 1개가 아니면 중단, 백업 `responder.js.bak-deleg`, 재시작 실패 시 자동 원복.
주의: `finish.sh`/`setup.sh`/`paste-ai-responders.txt`를 다시 실행하면 responder.js가 덮어써져 이 패치가 사라진다. 그때는 다시 적용.

## 시험 (로컬, 모의 비서실 + 가짜 모델)
지훈 글 #2 → 피클1 위임(claude) 응답, 같은 #2 재위임 무시, 같은 #2를 gemini로 위임 응답, 멘션 없는 `@claude` 무시, gpt 발신 무시, 없는 원 요청(#99) 무시, 두 명 지목 무시, 지훈 직접 호출은 기존대로 응답.
