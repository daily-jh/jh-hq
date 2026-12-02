# JH-HQ AI 실행 관리자·호출 센터 1차 인계

- 총괄 GPT, **주 개발·실행 피클(피클1 인프라, 피클2 대행·독립 QA)**, **서브 Claude(서버 계약 교차검수·UI 통합)**. 실제 키/가용량 확인 후 배정. 한도 소진 시 자동 실행으로 가장하지 않는다.
- 기존 main openapi 0.4.3: /api/tasks, /api/agents, /api/runs GET/POST/PATCH. PR #24는 규칙 기반 배정만, PR #135는 업무성과 UI 개선(병합 완료). #773 실행기록 계약 재사용. 기존 업무 #17/#22/#50/#51/#53에 연결, Notion은 업무·지식 원장 유지.

## 1차 구현
js/v6/dispatch-foundation.js: 실행 경로 검증, 후보 판단, 승인·대행·실행이력 차단, ACK 단계. 순수 JS이며 외부 호출이나 상태 변경 없음. 반환값 execute=false는 계획이 실제 호출이 아님을 명시. 22개 시나리오를 작성해 동일 함수로 검증. node tests/dispatch-foundation.test.cjs 로 재검증.

## 서버 실행부(피클 메인)
1. 기존 JSON store와 /api/runs 재사용. 별도 task 원장 생성 금지. 서버측 profile: agent_id, kind, enabled, mode(manual/scheduled/api/worker), quota, capabilities, scopes, internal_approved, probe, checked_at, executor_verified, budget_allowed. 기본은 미확인/수동. 15분 신선도는 초기 제안(실제 heartbeat 주기에 맞춰 변경). 실제 호출 검증과 권한 검증을 분리, API 키는 서버 env/secret에만 보관. 브라우저 입력을 신뢰하지 않는다.
2. 서버 소유 claim(원자적 업무ID+단계+실행시도 키, lease와 fencing token, 단일 활성 실행, 명시 ACK/수락/거절, 재시작 후 복구). 기존 run_create는 동일 actor의 running만 막으므로 교차 actor 중복 방지 별도 구현 필수. timeout/응답 유실은 reconcile, 외부 부작용 재실행 금지. 실행 시작 확인 후 역할키로 /api/runs 기록, 종료 때 증거·실패·checkpoint·실측 usage 등록. ACK는 완료 아님.
3. 실행기는 허용된 도구와 데이터 범위만 사용. API 모델 호출과 기존 ChatGPT/Claude 구독 앱의 작업환경은 별개. 수동 MCP는 받은 편지함 확인 및 ACK만, 예약 트리거는 실제 연결된 서비스에서 확인 후 사용. 피클 한도 초과에도 서버 조회/대기열 작동. 외부 부작용, 비용 상한 초과, 기관 데이터는 기본 차단. 공개 repo에 개인/기관 원문·비밀키 저장 금지.
4. 새 엔드포인트는 기존 API와 ACL 검토 후 확정: capability GET(권한별 최소 정보), probe/claim/ack/heartbeat/release는 인증 및 권한 검증. 실제 실행기는 기본 OFF, mock/staging 먼저. 모델별 비용 상한/일간 제한·kill switch·dry-run·감사 로그. 승인된 명령 allowlist 외 임의 shell 실행 금지.

## UI(Claude 서브)
기존 AI 업무성과 내 '호출·실행 관리' 보조 탭/드로어; 메인 신규 메뉴 남발 금지. AI별 연결 방식, 마지막 실제 probe 시각, 호출 가능/예약/수동/한도소진/미확인, 업무 인지(queued→delivered→ack→accepted/declined→run recorded) 표시. 배정 후보와 실제 시작 분리, 실제 서버 응답만 사용. 수동 확인 버튼은 업무지시 복사/열기, 자동 호출 버튼은 서버 claim과 승인 통과 때만. Notion 중복 페이지 생성 금지. 기존 #135 회귀 방지.

## 단계 및 합격조건
P0: 읽기 전용 연결 진단 + 테스트 환경 claim/ACK. P1: 피클 worker 하나와 Claude API 또는 허용된 실행기 하나 검증, 비용 승인 전 유료 API 자동 호출 금지. P2: 독립 QA 후 운영 연결. 401/403, 만료 probe, 한도, 동일 업무 동시 claim, 재시작/lease 만료, 네트워크 timeout, 수동 AI 미응답, 비용 제한, 권한 및 private 데이터, 근거 없는 성공 차단, 모바일 테스트. 실제 응답과 run id 확인 후에만 완료 표시. 승인 없이 운영 배포/병합 금지. 각 담당자는 작업 시작·실행 증거·남은 작업을 비서실에 회신.
