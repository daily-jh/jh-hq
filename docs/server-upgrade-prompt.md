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

[저장소] https://github.com/daily-jh/jh-hq  브랜치 feat/jh-hq-v2-rebuild
[파일]   server/jhq-upgrade-service.py
[가이드] docs/aws-server-upgrade-guide.md   ← 먼저 끝까지 읽는다
[계약]   openapi.json (version 0.3.0, /api/reports·artifacts·agents·events·whoami)
[서버]   [AWS 서버 SSH 주소·계정]
[기존 서버] [기존 /api/state 가 도는 포트, 예: 8080]
[도메인] [https://…]
[대표 키] [여기에 대표 키 — 채팅에 남기지 말고 서버 파일에만]
[피클1 키] [   ]
[피클2 키] [   ]

반드시 지킬 것
1. 운영 서버를 고치기 전에 /var/lib/jhq 와 기존 서버 설정을 백업한다(파일 경로·날짜 기록).
2. 기존 /api/state · /api/messages · /api/tasks · PATCH /api/agents/{id} 동작은 바꾸지 않는다.
   새 서비스는 /api/reports · /api/artifacts · /api/agents(GET/POST) · /api/events · /api/whoami 만 맡는다.
3. 키를 저장소·로그·화면에 남기지 않는다. /etc/jhq/upgrade.env 는 600, 소유자 실행 계정.
4. role=owner 는 대표 한 명만. 승인·반려 권한은 서버가 검사한다.
5. 적용 후 아래 검증을 실제로 실행하고, 각 명령의 상태코드와 응답을 그대로 보고한다.

작업 순서
① 저장소에서 server/jhq-upgrade-service.py 를 /opt/jhq/ 로 복사 (python3 표준 라이브러리만 사용)
② /etc/jhq/upgrade.env 작성 (JHQ_PORT=8787, JHQ_DATA=/var/lib/jhq/jhq.json,
   JHQ_STORAGE=/var/lib/jhq/artifacts, JHQ_KEYS=대표·피클1·피클2 JSON, JHQ_CORS_ORIGINS=https://daily-jh.github.io)
③ jhq-upgrade.service 등록·시작, curl http://127.0.0.1:8787/api/health 가 200 인지 확인
④ nginx 에 /api/(reports|artifacts|events|whoami) 와 정확 경로 /api/agents 를 8787 로 보내는 location 추가,
   /api/agents/{id}(PATCH)는 기존 서버로 남긴다. nginx -t 후 reload.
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
⑥ 화면 확인: https://daily-jh.github.io/jh-hq/ → 우측 상단 로컬 데모 모드 → AWS 서버 API →
   Base URL·대표 키 입력 → 결재함 탭 → ↻ 새로고침 → "서버 /api/reports 응답 수신" 확인

보고 형식
- 실제 수행한 명령과 결과(상태코드 포함)
- 실패한 항목은 재현 절차·원인·시도한 수정
- 남은 위험: 키 보관 위치, 백업 경로, 롤백 방법(systemctl disable --now jhq-upgrade + nginx location 제거)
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
