# V5 단층 오피스 통합 인계
- 기준 브랜치: gpt/single-office-home-v5. 기존 main과 PR #64 유지.
- `?office=v5` 개발 프리뷰, `?office=legacy` 기존 화면. 승인된 4:3 이미지 파일 로드 및 실제 해상도 일치 전에는 기본 홈을 전환하지 않는다.
- `assets/office/backgrounds/single/layout.json`: approved, width, height, image, actors[{id,name,image,x,y,h}], labels[{text,x,y}]. x/y는 원본 이미지의 정규화 좌표, actor y는 발 위치, h는 이미지 높이 비율. 원본 해상도 4:3, 좌석/통로/가림 실측 후 approved=true. 각 캐릭터 고유 이미지 경로 사용.
- 기존 HQWorkspace의 실제 개인/합동채팅·업무·보고·설정 DOM 한 벌을 재사용한다. 서버 인증/폴링/쓰기 코드는 유지한다.
- KST 06~11 오전, 11~18 낮, 18~06 저녁. 동일 마스터 위 조명 레이어만 변경. 카메라·좌표 불변. 화면 비율이 다르면 contain으로 전체 구도를 보존한다.
- 미완: 승인 원본 연결, 실측 좌석/통로·가림/업무 연동 모션, 캐릭터 인계, 브라우저 검수. 추정 위치·실행 상태를 실제처럼 표시하지 않는다.
- QA: PC 1280/1440/1920, 모바일 390/430, 태블릿 768, 가로 스크롤 0, 4:3 원본 비율 유지, 모달 ESC/닫기/설정/읽기전용/초안/업무/전체채팅, 구형 복귀, 오전/낮/저녁 동일 픽셀 좌표. 테스트: node --test tests/single-office-v5.test.js.
