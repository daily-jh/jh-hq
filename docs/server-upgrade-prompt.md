---
title: 서버 업그레이드 실행 프롬프트 (복사용)
date: 2026-11-29
target: AWS 비서실 서버 (기존 /api/state·messages·tasks 유지)
guide: docs/aws-server-upgrade-guide.md
service: server/jhq-upgrade-service.py
---

# 서버 업그레이드 프롬프트 — 복사해서 Claude/ChatGPT에 붙여넣기

지훈 님이 서버 접속 권한을 가진 Claude(또는 ChatGPT)에게 그대로 주면 된다.
아래 `[ ]` 안만 실제 값으로 바꾼다.

---

```text
당신은 지금부터 JH-HQ(합동 AI 비서실) AWS 서버 업그레이드를 실행한다.
코드를 새로 설계하지 말고, 아래 저장소의 파일을 그대로 복사해 적용·검증만 한다.

[저장소] https://github.com/daily-jh/jh-hq  브랜치 main
[파일]   server/jhq-upgrade-service.py
[설치]   server/install-or-update.sh   ← 검증·실패 시 자동 롤백 포함(이걸 쓰는 게 안전하다)
[라우팅] server/caddy-jhq.snippet      ← Caddy 2.11 경로별 라우팅
[가이드] docs/aws-server-upgrade-guide.md   ← 먼저 끝까지 읽는다
[체크리스트] docs/aws-integration-checklist.md (구현/추가개발/SSH적용/승인 필요 구분)
[진단]   docs/server-connection-troubleshooting.md (401 원인·키 교체)
[계약]   openapi.json (version 0.4.x, /api/reports·artifacts·agents·events·whoami)
[서버]   [AWS 서버 SSH 주소·계정]
[기존 서버] [기존 /api/state 가 도는 포트, 예: 8080]
[도메인] [https://…]
[대표 키] [여기에 대표 키 — 채팅에 남기지 말고 서버 파일에만]
[피클1 키] [   ]
[피클2 키] [   ]
[기존 공용키] [   ]  ← LEGACY_API_KEY 로 넣으면 기존 MCP/브라우저가 끊기지 않는다(읽기 전용)
[서버 포트] [8788 — loopback]  ·  :8765(토스)와 Tailscale 은 절대 건드리지 않는다

반드시 지킬 것
1. 운영 서버를 고치기 전에 /var/lib/jhq 와 기존 서버 설정을 백업한다(파일 경로·날짜 기록).
2. 기존 /api/state · /api/messages · /api/tasks · PATCH /api/agents/{id} 동작은 바꾸지 않는다.
   새 서비스는 /api/reports · /api/artifacts · /api/agents(GET/POST) · /api/events · /api/whoami 만 맡는다.
3. 키를 저장소·로그·화면에 남기지 않는다. /etc/jhq/upgrade.env 는 600, 소유자 실행 계정.
4. role=owner 는 대표 한 명만. 승인·반려 권한은 서버가 검사한다.
5. 적용 후 아래 검증을 실제로 실행하고, 각 명령의 상태코드와 응답을 그대로 보고한다.

작업 순서
① 저장소의 server/install-or-update.sh 를 --dry-run 으로 먼저 돌려 무엇을 바꿀지 확인
② /etc/jhq/upgrade.env 에 역할별 키 + LEGACY_API_KEY(선택) 를 넣는다(600, 실행 계정 소유)
③ sudo server/install-or-update.sh --no-pull  → 문법·임시기동·13건 계약 점검 → 설치 → 재시작 → health
   (실패하면 스크립트가 이전 파일로 자동 롤백한다 — 직접 손으로 고치지 말고 로그를 보고 보고한다)
④ Caddyfile 사이트 블록 안에  import /etc/caddy/jhq-routes.caddy  한 줄 추가
   sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
⑤ 검증:
   - GET /api/health → 200
   - GET /api/whoami (대표 키) → role=owner
   - POST /api/reports (대표 키) → 201, 같은 Idempotency-Key 재전송 → 200 같은 id
   - PATCH /api/reports/{id}/qa (피클2 키) → 200 approval_pending
   - POST /api/reports/{id}/decision (대표 키) → 200 approved
   - POST decision (피클2 키) → 403
   - QA 전 승인 → 422, 오래된 version → 409
   - POST /api/artifacts (raw bytes, x-file-name) → 201 sha256, download 바이트 일치
   - GET /api/events?since=0 → report.created·report.qa·report.approved·artifact.created
   - 이벤트 ACL: 직원 키로 ceo_only 보고의 이벤트·제목이 안 보이는지
   - LEGACY 공용키: whoami role=legacy, 쓰기(상신·결재) 403
⑥ 화면 확인: https://daily-jh.github.io/jh-hq/ → 우측 상단 로컬 데모 모드 → AWS 서버 API →
   Base URL·키 입력 → 결재함 탭 → ↻ 새로고침 → "서버 /api/reports 응답 수신" 확인
   (401 이면 docs/server-connection-troubleshooting.md 의 원인 구분표를 먼저 본다)

보고 형식
- 실제 수행한 명령과 결과(상태코드 포함)
- 실패한 항목은 재현 절차·원인·시도한 수정
- 남은 위험: 키 보관 위치, 백업 경로, 롤백 방법(sudo server/install-or-update.sh --rollback)
- 건드리지 않은 것: 기존 /api/state·messages·tasks, 공개 GitHub, Notion, 기관 계정

금지
- 기관 계정(3daily89@osgwc.or.kr) 접근·업로드·공유
- 공개 GitHub 에 비공개 원본 업로드
- 운영 데이터 삭제, 마이그레이션 없는 스키마 교체
- 키를 채팅·커밋·스크린샷에 남기기
```

---

## 적용 후 지훈 님이 확인할 것

1. 결재함 상단 문구가 `서버 /api/reports 응답 수신` 인지
2. 상신 → (피클2 QA) → 승인 순서로 한 건이 실제 서버에 남았는지 (`GET /api/reports` 로 확인)
3. 비대표 키로 승인을 시도하면 403 이 오는지
4. 자료실 업로드·다운로드 바이트가 같은지 (sha256)
5. 기존 오피스·채팅·업무보드가 그대로인지
