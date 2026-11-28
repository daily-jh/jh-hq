---
task_id: TASK-12
title: 이번 오피스 변경 검수보고서
version: v1
owner: pickle1
reviewer: pickle2
approver: 지훈(대표)
stage: 03_approval_queue
---

# [결재 요청] TASK-12 · 이번 오피스 변경 검수보고서 (v1)

- **담당 및 검수**: `pickle1` 작성 / `pickle2` 보드 #13 실화면 QA 진행 중
- **핵심 요약**:
  1. `jh-hq` 중앙 6석 확장(`96ad915`)과 PR #12(`027abcb`, 좌석 상세·지정석 고정·모바일 3×2 탭)를 `main`에 병합·배포했습니다.
  2. `office/` 파일 파이프라인(`01_inbox → 02_in_progress → 03_approval_queue → 04_archive`)과 `sync_dashboard.py` 중복 방지 가드를 구축해 파일럿 `TASK-12`를 상신했습니다.
  3. 사례관리 원본은 사용자 전용 공간에 격리 유지하며, 연결대기 계정(`claude`·`notion`·`gemini`)에는 업무를 배정하지 않았습니다.
- **의사결정 필요 사항**:
  - **승인**: `04_archive/TASK-12_이번-오피스-변경-검수보고서_v1.md`로 최종 보관
  - **반려**: 반려 사유를 기재해 `02_in_progress/`로 복귀 후 `v2` 수정
