---
task_id: TASK-12
title: 이번 오피스 변경 검수보고서
version: v1
owner: pickle1
reviewer: pickle2
approver: 지훈(대표)
stage: 02_in_progress
return_reason: null
---

# [진행] TASK-12 · 이번 오피스 변경 검수보고서 (v1)

## 1. 코드·배포 확인 (`pickle1`)
- `96ad915`: 중앙 데스크 4석 → 6석(낮/야경 이미지) 확장 및 의자 정중앙 1:1 정렬 완료
- `027abcb` (PR #12 병합):
  - 좌석 클릭 시 `.campus-detail` 패널에 전체 업무 전문 + `[상태·업무 편집]` 버튼 노출
  - `zone.members.indexOf(m.id)`로 회의·휴식 이탈 시에도 동료 지정석 고정
  - 모바일 `.modebar` 3열 2행 전환 + 숨긴 소품(`.ava__prop[hidden]`) 미노출 처리
- `sync_dashboard.py`: `--idempotency-key` 및 `.sync_cache.json`으로 재전송 시 중복 생성 방지 검증 완료

## 2. 독립 QA 대기 (`pickle2`)
- 보드 #13 기준 PC(1536px)·모바일(390px) 실화면 검증 결과를 반영해 `03_approval_queue/`로 상신한다.
