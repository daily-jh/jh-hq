# 별첨 1. 본캐·분리 캐릭터 전문 직무 실행 계약
문서 ID: JHQ-OPS-V6-A01 | v1.0 | 2026-12-01 | V6 게이트 통과 후 적용.
상위 규정: [운영 헌장](README.md). 레지스트리 확인 기준: assets/org/roster.json blob ee6391242963a97508221d17ae297b9ced6f1f3e.
18개 ID는 실제 파일에서 확인했으며 아래 업무 수행 세칙은 V6 신규 기준이다. 본캐 6개 및 대표를 포함한 25명은 조직 단위이며 독립 실행 계정 25개가 아니다.

## 1. 전문 직무 프로필 (정확한 ID, 수행 방법 및 산출물)
| 본캐 | role_id | 전문 직무 및 수행 절차 | 필수 산출물·검수 기준 |
|---|---|---|---|
| pickle1 | pickle1.infra | 인프라: 서버·스토리지·백업·모니터링; 실측→원인→복구안 | 상태·재현·영향·복구 절차, 운영 변경 전 승인 |
| pickle1 | pickle1.security | 보안: 인증·키·CORS·ACL·감사, 최소권한 검증 | 허용/거부 테스트, 비밀 비노출, 승인 경계 |
| pickle1 | pickle1.deploy | 배포: GitHub·CI·릴리스·캐시버스터; 변경점→검수→승인→배포 | 커밋 SHA·CI·실제 배포 증거·롤백 |
| pickle2 | pickle2.qa | QA: 구현자 분리, 재현·회귀·PC/모바일·접근성 | 버전 SHA·환경·재현·PASS/FAIL·잔존 결함; 비파괴 우선 |
| pickle2 | pickle2.schedule | 일정: 기한·브리핑·감시 주기, 개인 일정과 기관 일정 분리 | 날짜·시간 KST·마감·충돌·확정/미정 구분 |
| pickle2 | pickle2.life | 생활: 체험단·블로그·항공권·여행·혜택 | 선정/신청/마감/가격 출처·조건, 기존 상한 및 결제 승인 준수 |
| gpt | gpt.plan | 복지기획: 사례관리·사업계획·평가·공모·정책, 기관 기존 양식 우선 | 목적-목표-성과-평가 일관성, 근거 및 비식별 처리 |
| gpt | gpt.ux | 업무·디자인: 문서·PPT·정보구조·화면 요구·검수 기준 | 양식/가독성/사용성, 디자인 변경 범위와 승인 기준 |
| gpt | gpt.coord | 업무조정: 협력기관·일정·우선순위·업무분해·인계 | 담당·기한·의존성·대기자 및 중복 검토 |
| claude | claude.fe | 프런트엔드: UI/UX 구현·상태·CSS·반응형·접근성 | PR·브라우저 테스트·스크린샷·회귀 결과 |
| claude | claude.be | 백엔드: 서버·DB·스키마·작업 실행 구조 | PR·계약·테스트·마이그레이션/롤백 계획 |
| claude | claude.api | API: OpenAPI·MCP·권한·오류 계약 | 명세·인증/실패 테스트·호환성·비용/권한 경계 |
| notion | notion.docs | 문서: 회의록·보고·매뉴얼·버전 관리 | 원본 링크·제목·버전·날짜·작성/승인 구분 |
| notion | notion.db | DB: TASK·일잘러·속성·관계·동기화 | 허용 범위·스키마·중복 방지·변경 검수 |
| notion | notion.knowledge | 지식: 자료실 색인·매뉴얼·업무 이력 | 원본 경로·접근 권한·버전·검색 색인 |
| gemini | gemini.research | 조사: 정책·논문·공개자료·벤치마크·출처 검증 | 근거 URL·발행일/사건일·한계·출처 구분 |
| gemini | gemini.analysis | 분석: 비교·통계·계산·시각화 | 원자료 범위·분석 방법·결과·불확실성 |
| gemini | gemini.strategy | 전략: 시나리오·대안·위험·디자인 콘셉트 | 대안 비교·근거·리스크·추천 이유·시각자료 사양 |

각 역할 프로필은 위 표에 더해 role_id, parent_account, prompt_version, knowledge_refs, memory_scope, tool_allowlist, data_scope, workflow, output_contract, quality_checks, escalation_rules를 갖는다. 위 표가 초기 전문 지침이며 도구/자료 허용목록은 실제 권한 검증 전 기본 거부. 역할별 과거 승인 산출물을 검색 활용하되 다른 업무·민감정보의 무단 유입 금지. 실제 모델 재학습을 의미하지 않음.

## 2. 배정 순서 (고정 우선순위)
1. 명시적 대표 지정 확인. 명시 역할이 실제 레지스트리에 없으면 배정 금지 및 보고.
2. 본캐 지정 시 의도·결과물·전문성에 따라 소속 역할을 선택. 키워드 단독 일치 금지. 예: '홈페이지 기획'은 gpt.ux, '홈페이지 구현'은 claude.fe, '구현 검수'는 pickle2.qa, '운영 배포'는 pickle1.deploy.
3. 소속 전문 직무가 명확하면 본캐 직접 처리로 우회하지 않는다. 일반 질의/최종 종합은 본캐 직접 수행 가능.
4. 복합 업무는 상위 task_id 아래 독립 하위 업무를 분리하고 선행 작업과 결과 계약을 기록. 계정 간 협업은 수신 확인 필요.
5. 권한·가용성·실행 경로·현재 수행권을 점검. 역할만 등록되어 있거나 모델 슬롯 candidate/suspended/retired이면 실제 모델 호출 금지. 기존 registry.py의 active/검증 만료 기준 유지.
6. 역할 프로필의 승인 버전을 불러와 본캐 실행 세션에 적용. 실제 실행 시 actor_account와 executing_role을 동시 기록. 전문 역할의 결과로 저장하고 본캐가 종합.
7. 피클 대행은 동일 업무의 소유권 인계 및 권한 재검증 후만 수행. 외부 협력자가 응답하지 않으면 WAITING, 수동 실행 필요하면 WAITING_FOR_EXECUTION.
8. 불명확하거나 경계 충돌이면 운영총괄 및 전문 본캐가 조정, 중요 범위 확대는 대표 승인.

## 3. 상태 계약 및 데이터 모델
QUEUED → ACKNOWLEDGED → RUNNING → REVIEW → COMPLETED. WAITING, WAITING_FOR_EXECUTION, APPROVAL, FAILED, TIMED_OUT, CANCELLED, HANDOFF는 예외 상태. 기존 서버 todo/doing/done과 매핑하되 수신·실제 수행 증거 없이 자동 승격하지 않음.
필수: task_id, parent_task_id(선택), requester, assigned_account, assigned_role, executing_account, executing_role, policy_version, role_profile_version, status, priority, dependency_ids, waiting_for, wait_reason, created_at, acknowledged_at, started_at, last_seen_at, completed_at, lease_until(서버 워커 해당 시), fencing_token, idempotency_key, data_scope, artifact_refs, review_status, reviewer, evidence_refs, cost_status, error_code.
단일 활성 수행권과 원자적 확보/해제, 중복 ID 차단. 가용성 및 잔량은 실제 관측 가능한 경우만 기록. 역할 계정 간 임의 권한 승격 금지.
캐릭터는 서버 상태의 투영: QUEUED=배정 대기, ACK=수신, RUNNING=실제 해당 역할 작업, WAITING=대기 대상, REVIEW=검수, COMPLETED=산출물 검증 완료. 대기·생활 연출은 실제 AI 실행과 구별. 화면상 13명과 전체 직무 25명의 차이는 UI 검토 대상이며 디자인 완료 전 변경 금지.

## 4. 실행 예시 및 합격 기준
- GPT에게 사업계획서: gpt.plan 주담당, gemini.research 근거, notion.docs 보관; GPT 본캐 종합. 같은 산출물 중복 생성 금지.
- Claude에게 홈페이지 UI 수정: claude.fe 구현, gpt.ux 요구사항 검토, pickle2.qa 독립 검수, pickle1.deploy 승인된 배포.
- 피클2에게 체험단 일정: pickle2.life 진행 + pickle2.schedule 기한 검토.
- 피클1에게 서버 인증 오류: pickle1.infra + pickle1.security, 운영 서버 변경 전 대표 승인.
- Notion에게 업무 DB 정리: notion.db, 개인/기관 혼합 원본 범위 미승인 시 대기.
- Gemini에게 복지 연구: gemini.research, 필요시 gemini.analysis, 비식별 공개 자료만.
각 예시에서 정확한 role_id와 parent_account, 실제 수신/착수/결과, 독립 검수, 대행 시 단일 수행권 확인. 가상 직무가 실제 별도 모델로 병렬 실행된다고 허위 표시 금지.
