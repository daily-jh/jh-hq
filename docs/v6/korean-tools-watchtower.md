# V6.27 한국형 도구·관제 벤치마킹 검토 (2026-12-07)
## 확인한 외부 자료
- https://github.com/chrisryugj/kordoc : 문서 파싱, 비교, HWPX 양식 초안. KORDOC_OFFLINE=1, KORDOC_ROOT 및 별도 격리 환경 검증 필요. OCR 표 구조까지 완전 일치한다고 가정하지 않는다.
- https://github.com/chrisryugj/korean-law-mcp : 법제처 법령·판례·조례·인용 검증. 직접 운영 시 LAW_OC 환경변수; 키를 URL/공개 repo/로그에 두지 않는다. 현재 시행일 및 공식 원문 확인 필수.
- https://github.com/NomaDamas/k-skill : 개별 railway-timetable, korean-transit-route, korean-spell-check 후보. 전체 설치·자동 업데이트·계정 로그인·구매·예매·댓글·발행 제외. 각 스킬의 실제 데이터 경로와 라이선스, 고정 버전 검토 필요.
- 사용자 첨부 Threads 사례(2026-11-03/11-22): 피클 분업, 웹 회의실, Slack 브리지와 시간별 관제, 알림, 블로그/영상/일정 파이프라인. 개인 게시물의 자기보고이며 실제 저장소/가동률 미확인. 코드 복제하지 않음.
## 비서실 적용
기존 #187–190 지휘/인계/예약/초안 UI 유지. 피클1 총괄, 피클2 독립 QA 및 생활 업무, GPT 통합/복지기획, Claude 문서·개발, Gemini 공개자료, Notion 기록. 새 가상 직원·중복 회의실·자동화 중복 생성 없음.
- tool_watch_policy.py: 8개 세부 작업만 allowlist. 역할, 데이터 등급, 권위 원글/프로젝트 승인, 승인된 설치 아티팩트 SHA-256, 실행기·쿼터·네트워크 정책 증거 모두 확인. kordoc은 외부통신 차단 검증 + 작업 폴더 격리 필수. 실 사례/개인정보/통장 등급은 차단. 공개 조회만 외부 허용; 텍스트 입력 자체에 개인식별정보 없는지 별도 검증. 문서 양식 초안만 생성, 원본 덮어쓰기 금지.
- 도구별 runtime adapter는 후속이며 순수 판정이 실행 권한을 부여하지 않는다. 설치 전 릴리스/lockfile/의존성·라이선스·취약점·공급망 검토, 합성 자료로 검증. 설치 코드 자동 실행, latest npx, 전체 스킬 설치 금지. 정확한 release/hash는 실제 환경 검증 후 등록.
- watch_decision: 검증된 관측과 heartbeat, task version, intent 상태를 기반으로 NO_ALERT / OBSERVATION_UNKNOWN / HEARTBEAT_REVIEW / RECONCILE / REVIEW_REQUIRED 분리. 안정적인 알림 키 제공, 재실행은 항상 false. 실제 관제 프로세스/알림 발송은 미연결. 알림 키를 권위 원장에 unique로 저장하고 동일 사건 중복 발송 방지. 심야 전화·문자·Slack 발송은 별도 승인 및 채널 연결 필요.
- 24시간 무과금 감지는 기존 poll_due 및 inbox 기반, 실제 예약 정책 승인 후 daemon/timer가 실행한다. LLM 호출 없이 로컬 상태만 확인; 실행기의 실측 토큰/비용 및 작업 claim 재검증. 불명확한 실행 결과는 정산/증거 조회만, 자동 재호출 금지.
- 웹 회의실 기존 기능 재사용, 실제 AI 송수신은 인증된 연결/수신증거 기반만 허용. Slack/Notion 보조 브리지는 같은 canonical source/item 사용; 자동 댓글·발행·구매·계약·기관 계정 연결 제외. 개인 캘린더 기존 자동화 유지.
## 남은 일
SSH로 기존 운영 서버 소스/DB 연결, 실제 타이머·클라이언트·ACL, provider/도구 adapter 검증 및 승인. 독립 QA #1004 P2 4건 별도 보완. 이 PR은 신규 정책/테스트/명세 병합이며 외부 도구 설치, 자동 발송, AI 실행, 실제 24h 관제 가동이 아니다.
