# V6.3 디자인 고도화 기준

기존 Apple/Linear형 UI·녹색 포인트·실바니안 오피스맵 유지. 실제 UI 디자인 스킬은 현재 환경에 설치되지 않아 기존 토큰/컴포넌트 기반 개선. 외부 이미지나 UI 생성 도구 없이 코드로 적용.

- 전역 zoom 대신 명시적인 제목/본문/메타 글자 크기. 지도와 가구·좌석·캐릭터 로직 불변.
- 색은 상태·선택 의미에 집중, 저채도 표면·얇은 경계·정돈된 카드. 다크모드 대응.
- 전체 메뉴는 기능명/설명/그룹명 실시간 로컬 검색, 미일치 숨김, 빈 상태 안내. 별도 AI 호출 없음. 여행/주식 메뉴 보존.
- AI 업무성과: 실제 왼쪽 작업창 너비 기반 container query, KPI 자동 재배치, 좁은 화면 목록 전환, 성과 비교표 가로 스크롤 기존 유지.
- 스크롤 PR139 보존(본문 단일 스크롤, 지도 pan/zoom, 채팅/드로어 독립). 개인 정보/키/업무원장/API 변경 없음.

QA: node --test tests/design-v63.test.cjs tests/shell-v56.test.cjs tests/workspace-scroll-v6.test.cjs tests/ai-perf-v6.test.cjs tests/personal-platforms.test.cjs. 실제 PC 1440/1920, 태블릿 768/1024, 폰 390/430, Safari light/dark, 메뉴 검색/빈 결과/복구, 업무성과 3개 탭 및 마지막 행 접근, 지도/채팅 회귀, 포커스 및 44px 터치 영역. 136 실행 관리자 기능 작업과 충돌 여부 확인 후 대표 승인 병합.
