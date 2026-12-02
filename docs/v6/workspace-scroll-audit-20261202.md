# V6 공통 스크롤 검수 및 후속 QA

## 원인
기존 css/styles.css .stage는 overflow:hidden, css/hq-workspace-v32.css #hqWorkspaceBody>.stage는 height:100%. 회의실은 콘텐츠가 자연 높이로 늘어도 부모에서 잘릴 수 있고, 조직도/결재/자료는 좁은 화면에서 내부 패널이 overflow:visible로 바뀌는데 부모 높이 고정. AI 업무성과와 모바일 자료실/업무보드만 예외 패치된 구조. 실브라우저 재현은 아직 미완료.

## 변경
공통 본문 스크롤 owner #hqWorkspaceBody; 보이는 비지도 stage 자연 높이, 목록 확장, 조직/결재/자료 좁은 폭 1열, 업무보드 모바일 1열, 메뉴 스크롤 유지 및 안전 여백, 키보드 접근. 지도 드래그, 고정 채팅, 팝업/드로어 자체 스크롤 변경 없음. 기존 PR136/137 기능 보존.

## 독립 QA 체크
PC 1440x900, 1920x1080, 태블릿 768x1024/1024x768, 폰 390x844/430x932 및 iOS Safari. 상황판, AI 업무성과(3개 탭), 자료실(전체 탭), 결재함, 회의실, AI 작업보드, 조직·역할, 비서현황, AI 한도, 메모, 전체 메뉴, standalone board.html 및 personal-platforms.html. 각 긴 페이지에서 휠/터치/키보드 End로 마지막 항목 표시 및 클릭, top 복귀; 데이터가 짧을 때 스크롤 불필요; 실제 scrollHeight/clientHeight/scrollTop 측정. 폰 하단 탭바에 마지막 항목 가려지지 않는지, 채팅 입력 고정·독립 스크롤 및 지도 pan/zoom, 드로어 X/ESC, 모달, 회의 로그 유지. 실제 인증 없이 운영 내용 조회 불가하면 명시. 키/개인자료 저장·공개 금지. 테스트용 더미 긴 목록으로 재현은 허용, 실제 화면에 가짜 데이터 표시 금지.

정적 테스트: node --test tests/workspace-scroll-v6.test.cjs 및 기존 shell/AI 업무성과/office 테스트. 실브라우저 QA 후 병합 승인.
