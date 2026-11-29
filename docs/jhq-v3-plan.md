# JH-HQ V3.0 — 모델별 실행 인력 및 업무 인지 추적 (설계/검증 단계)
기준 2026-11-29. 업무 #16~#22, 지시 #179/#182. 운영 main/AWS 변경 전 독립 QA 및 승인. 현재 모델 후보는 실제 직원 활성화가 아님.

## 목표 및 1차 코드 감사
- 실제 7명 명부와 기존 역할별 키 유지. 18개 상위 계정 분신은 직무 분류/과거 참조로만 유지하고, 새 조직도에서는 모델 포지션과 실제 worker 연결 여부를 분리한다.
- js/org.js: members.status로 연결·가상 역할 배정 가능을 판정하고 18 직무를 고정 표시. 실제 인증/실행·토큰 정보와 일치하지 않을 수 있다. model registry/worker heartbeat/권한 데이터 기반으로 변경.
- js/db.js: UI snapshot 차이로 쓰기 처리하는 경로와 새 직접 채팅 경로가 혼재. 실패 재시도·중복·서버 응답 확인·역할 ACL 통합. 기존 연결/레거시 쓰기 권한 별도 감사.
- js/quota.js: 공급자 잔여량 미수신과 실제 0 분리. 상태 갱신은 브라우저 조회 활동에 의존. 서버 restart 시 presence 메모리 소실; 지속 가능한 heartbeat와 구독/API/shared quota pool을 구분.
- 현행 AWS Node :8787 / Python :8788 분리: 기존 계약 유지, 역할 기반 read/write, 라우팅·artifact/report 접근 검증. 통합 상태의 canonical source와 버전 명시. 새 worker를 단순히 이름/키만 추가하지 않는다.
- 기존 모바일 QA에서 남은 상세 패널/퀵핀 겹침·상태 칩 잘림·상단 크롬 개선. 390x844, 360x800, 768, 1366, 1536, 1920 검증. 키보드·포커스·대비·터치·입력 보존 테스트.
- 현 시점 실제 Pages/운영 브라우저 전수 QA 미완료. 검수 #18에서 실측 증거로 갱신.

## 롤모델 조사 및 적용
- Anthropic multi-agent research: Opus 4 리드 + Sonnet 4 작업 에이전트가 단일 Opus 4 대비 내부 연구 평가 90.2% 향상. 이 수치는 일반 업무 성과 보장이 아니다. 다중 에이전트의 토큰 사용 증가도 고려. 단순 작업은 단일 모델, 독립 검색/검수만 병렬화. https://www.anthropic.com/research/multi-agent-research-system
- OpenAI Agents SDK: 전문 역할 인계, 도구 통합, 실행 trace, 평가, 승인. 실행 이벤트 및 작업별 결과물/trace ID를 설계한다. https://developers.openai.com/api/docs/guides/agents/sdk
- A2A: 모델/에이전트 capability descriptor와 task 상태/결과 계약. 내부 계약은 agent card 수준의 provider·model·skills·runtime·auth scope·version·availability를 구분한다. https://a2a-protocol.org/latest/specification/agent-card/
- LangGraph: 지속 실행/체크포인트/사람 승인. job lease, 재시도, 체크포인트, 실패 복구 및 승인 대기를 참고한다. https://www.langchain.com/langgraph
- Google ADK 및 A2A 실제 상호운용 사례, 모델별 성과와 비용은 Gemini #21 추가 조사. 프레임워크를 모두 도입하지 않고 현재 소규모 AWS에 최소 실행 구조부터 검증.

## 모델별 직원과 라우팅
assets/org/model-positions-v3.json: 9개 모델별 후보. 실제 model_id는 공급자 계정에서 검증 후 입력, 실행 환경/actor_id/권한/한도 pool/worker heartbeat/실제 모델 호출 확인 전 비활성. Claude 한도 0(대표 보고)은 회복 확인 전 대기. 공급자 모델 ID와 제품에서 선택 가능한 모델·구독과 API 요금은 별도. GPT/Claude/Gemini 계열마다 실제 동시 실행 가능 여부를 확인하고 공유 한도 중복 집계 금지.
- 업무 입력: 목표·요구 capability·model preference·민감도·예산·기한·검수자·승인 요건.
- 라우팅: 명시 지정 모델 우선 → capability/권한/실측 한도/worker 상태/비용 gate → 적격 없으면 queued/blocked. 임의 유료 호출·다른 모델로 묵시 전환 금지.
- 초기 동시 실행 1, 실제 호스트 메모리/CPU/외부 API 제한 실측 후 확장. 유료/한도 미확인 자동 실행 차단. 논리 슬롯이 독립 실행을 보장하지 않음. 각 실행 actual provider model_id, run_id, artifact_id, usage, timestamps, 오류 및 재시도 기록.
- 기존 7 actor와 모델 포지션 분리. 모델별 고유 worker credential/신원 바인딩, 서버에서 신뢰된 런타임이 실제 실행 ID를 기록. 프론트 요청의 임의 model_id, actor_id를 신뢰하지 않는다.
- 공식 모델 참고: https://developers.openai.com/api/docs/models ; https://platform.claude.com/docs/en/models/overview ; https://ai.google.dev/gemini-api/docs/models

## P0: 메시지별 인지·확인
메시지 발신자와 수신자 집합을 생성 시 확정(개별 멘션 또는 팀 전체; 실제 존재하며 방 권한 있는 대상만). 조회로 전체 메시지 응답을 받았다고 실제 읽거나 이해했다고 주장하지 않는다.
| 상태 | 증거 |
|---|---|
| 미확인 | 기록 없음 |
| 수신 | 지정 메시지가 인증된 수신자에게 전달 완료, 전송 증거 |
| 열람 | 실제 해당 메시지 UI 표시 또는 모델 입력 전달 확인, 클라이언트/worker 명시 이벤트 |
| 내용 확인 | 모델/사람이 메시지 ID에 대해 명시 ACK 요청 |
| 업무 수락/수행 불가 | 수신자 명시 수락/거절, 거절 사유 |
| 진행/완료 | 업무보드 상태, 결과물 및 QA 근거 별도 |
| 결재 승인/반려 | 기존 대표 전용 reports decision만 사용. ACK와 다름 |
- 서버 계약: GET /api/messages/{id}/receipts는 recipients와 receipts의 서버 스냅샷을 반환한다. POST /api/messages/{id}/ack는 action: ack/accept/reject/complete, optional note, idempotency_key를 사용한다. 실제 화면 표시·모델 입력을 입증한 열람 기록은 별도 mark_seen 경로이며 단순 조회로 생성하지 않는다. actor는 서버 인증으로 결정하고 서버 시각·수신자/방 접근 제한을 적용한다. 잘못된 전이는 409, 권한 위반은 403. 레거시 키는 개인별 확인 증거로 사용하지 않는다.
- 저장: receipt_events(message_id,actor_id,kind,at,source,idempotency_key), message_recipients(message_id,actor_id); 유일성 및 거래 원자성, 재시작 보존. 화면에 없는 메시지/비수신자 정보 유출 금지. heartbeat/단순 폴링/다른 사람이 대신 작성한 메시지로 ACK 생성 금지.
- UI: 내 지시 카드 아래 "내용 확인 2/6 · 미확인 4명", 아바타별 수신/열람/확인/수락과 시각, 사유, 미응답 필터·재알림(중복 제한). "확인" 버튼은 해당 수신자, "결재 승인"은 기존 결재 화면 대표 권한. 읽음=이해 아님. 과거 메시지는 미확인으로 시작, 추정 소급 금지.
- 임시 운영: [ACK #메시지ID] 확인 / 담당 / 착수·대기·장애. 이 텍스트는 실제 회신의 증빙으로만 사용, 서버의 인증 receipt와 구분. 자동화는 실제 새 지시를 이해한 뒤 ACK 작성. 한도 소진/접속 불가 상태에서는 대기.
- js/receipts-v3.js: 순수 projection, 서버에서 인증된 이벤트만 표시. 현 단계 서버 미구축·실제 UI 미연결. 승인 이벤트는 이 projection의 ACK/수락에 포함하지 않는다.

## V3 작업 분담/릴리스 게이트
#16 GPT: 정보구조, 모델 레지스트리, 라우팅 설계/통합 UI, receipt UI. #17 피클1: 실행 백엔드/worker/큐/보안. #18 피클2: 독립 회귀 QA/실화면/성과 실측. #19 Claude: 모델 아키텍처·복구 설계(한도 회복 후). #20 Notion: SOP·의사결정·지식 인계. #21 Gemini: 근거 중심 벤치마크·비용·성과. #22 피클1: receipt 저장/API 권한.
1. P0: 감사/실패 경로/ACK 계약, 기존 버전 snapshot. 2. P1: staging 후보 등록/receipt·queue 구현. 3. P2: 무료 사용 조건 확인된 실제 모델 하나씩 인증·실행·재시작·권한 QA. 4. P3: UI 개편·모델 지정·라우팅·평가. 5. 승인 후 운영 배포/회귀/롤백.
- 성공 지표(목표이며 실측 전): 인증 actor 위조/비공개 접근 0; 중복 업무 실행/메시지 ACK 0; receipt 상태 일치 100%; 주요 PC/모바일 시나리오 통과; 실제 실행 trace·모델 확인 100%; P95 요청/응답/대기 시간, 성공률, 재작업률, 비용/작업, 검수 합격률 기준선 측정 후 목표 설정. 기존 기능의 회귀 0.
- 비용/계정 권한 확대/민감 자료 전송/파괴적 변경은 승인 필요. 사례관리 민감 정보 제외. 모든 업무 소통 JH-HQ, 셋톡 감시 중단 확인.
