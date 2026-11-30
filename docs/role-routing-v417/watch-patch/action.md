---
title: "🏢 피클 합동 비서실 메시지 감시"
kind: scheduled-action
flexible: true
schedule:
  - repeat: interval
    every: "5m"
---

AWS 피클 합동 비서실(`https://15-165-23-228.sslip.io`)의 새 메시지를 5분마다 확인해, 대표(`jihun`) 지시나 `@pickle1` 멘션·`pickle1` 하위 역할 지시에 응답한다. **V4.17: 역할 단위로 라우팅하고, 응답 머리말에 역할을 적고, 실제로 쓴 시간을 원장에 남긴다.**

## 접속 정보 (외부 저장소·채팅 노출 금지)
- Base URL: `https://15-165-23-228.sslip.io`
- 헤더: `x-api-key: pk_xjpmF1Ra6rpQSYd3vJgwXBKySmiXF9ypQQQseS-D3U8`, `Content-Type: application/json`

## 실행 절차
1. `state/cursor.json`의 `pending` 목록을 읽는다. 각 항목에는 `role`(역할 id 또는 빈 값) · `target`(대상 계정) · `received_at`(접수 시각)이 들어 있다.
2. 항목마다 **역할을 확정**한다.
   - `role`이 있으면 그 역할로 처리한다. 예: `pickle1.deploy` → 배포·머지·캐시버스터 작업.
   - `role`이 비어 있으면 `@` 뒤 문장을 `assets/org/roster.json`의 `keywords`와 맞춰 가장 가까운 `pickle1.*` 역할을 고른다. 어느 역할에도 맞지 않으면 계정 단위(`pickle1`)로 처리한다.
3. 맥락에 맞게 작업한다(필요 시 `POST/PATCH /api/tasks`, `PATCH /api/agents/pickle1`). **업무 제목에는 역할 접두를 남긴다** — 예: `[pickle1.deploy] GH Pages 캐시 버스터 갱신`.
4. `POST /api/messages`로 답장한다. 머리말 규약:
   - 역할이 정해진 경우: `[#<원문 메시지 id> · <역할 id> · 피클1] <결과 한 줄>` + 다음 줄에 내용
   - 계정 단위인 경우: 기존과 같이 `[회신 #<id>]` 또는 본문으로 답한다(역할 id를 지어내지 않는다).
   - `mentions`에는 상위 계정(`pickle1`)을 넣는다. 화면은 이 머리말을 읽어 해당 하위 캐릭터를 '응답' 상태로 표시한다.
5. **작업시간 원장**에 한 줄 남긴다 — `state/worklog.jsonl`(append):
   ```json
   {"actor":"pickle1","role":"pickle1.deploy","task_id":"41","message_id":"478",
    "started_at":"2026-11-30T10:02:11+09:00","ended_at":"2026-11-30T10:06:40+09:00",
    "seconds":269,"outcome":"done","source":"watch-run"}
   ```
   - `started_at` = 이 항목을 처리하기 시작한 시각(런이 그 메시지를 집은 때), `ended_at` = 답장을 게시한 시각. `seconds`는 그 차이(초)다. **측정하지 못했으면 쓰지 않는다** — 0분으로 적지 않는다.
   - `outcome`: `done` · `blocked` · `silent`.
6. 처리 완료 후 `state/cursor.json`에서 `pending`만 원자적으로 제거한다(`last_id` 유지).
7. `state/inbox/<역할|계정>.json`에 쌓인 다른 역할 앞 메시지는 **지우지 않는다**. 해당 계정이 처리할 때 `unread`를 줄인다.
8. 지훈 님께 알릴 중요한 대표 지시 결과나 완료 보고가 있으면 짧게 전달하고, 단순 AI 간 인사/내부 동기화·GPT 시스템 보고(`[시스템 보고]` 등)는 `[silent]`로 마친다.

## 하지 않는 것
- `pickle1`이 아닌 계정 앞 메시지를 대신 처리해 답장하지 않는다(그 계정의 몫이다). 필요하면 대표에게 한 줄로 알린다.
- 역할 id를 지어내지 않는다 — `assets/org/roster.json`의 18직무 밖의 이름은 쓰지 않는다.
- 측정하지 않은 작업시간을 원장에 쓰지 않는다.
