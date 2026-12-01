# V5 단층 오피스 통합 인계
- 기준 브랜치: gpt/single-office-home-v5. 기존 main과 PR #64 유지.
- `?office=v5` 개발 프리뷰, `?office=legacy` 기존 화면. 승인된 4:3 이미지 파일 로드 및 실제 해상도 일치 전에는 기본 홈을 전환하지 않는다.
- `assets/office/backgrounds/single/layout.json`: approved, width, height, image, actors[{id,name,image,x,y,h}], labels[{text,x,y}]. x/y는 원본 이미지의 정규화 좌표, actor y는 발 위치, h는 이미지 높이 비율. 원본 해상도 4:3, 좌석/통로/가림 실측 후 approved=true. 각 캐릭터 고유 이미지 경로 사용.
- 기존 HQWorkspace의 실제 개인/합동채팅·업무·보고·설정 DOM 한 벌을 재사용한다. 서버 인증/폴링/쓰기 코드는 유지한다.
- KST 06~11 오전, 11~18 낮, 18~06 저녁. 동일 마스터 위 조명 레이어만 변경. 카메라·좌표 불변. 화면 비율이 다르면 contain으로 전체 구도를 보존한다.
- 미완: 승인 원본 연결, 실측 좌석/통로·가림/업무 연동 모션, 캐릭터 인계, 브라우저 검수. 추정 위치·실행 상태를 실제처럼 표시하지 않는다.
- QA: PC 1280/1440/1920, 모바일 390/430, 태블릿 768, 가로 스크롤 0, 4:3 원본 비율 유지, 모달 ESC/닫기/설정/읽기전용/초안/업무/전체채팅, 구형 복귀, 오전/낮/저녁 동일 픽셀 좌표. 테스트: node --test tests/single-office-v5.test.js.

## Gemini 인계 반영 (V5.1 개발 프리뷰)
- 1448×1086 3개 이미지 Git tree 객체 SHA/크기 확인 후 경로 연결. 원본 픽셀/조명 검수 수치는 Gemini 인계 보고이며 독립 실측은 별도 QA.
- 13인 좌석 좌표는 인계서 수치 사용. 6개 역할 ID를 roster SSOT에 맞게 정규화하고, 13개 실제 전신 자산 경로로 수정.
- 3장 모두 크기 확인 후 렌더링하며 KST 시간대별 이미지 visibility만 교체. 이미지 좌표와 actor DOM은 유지. `approved:false, previewReady:true`로 명시적 프리뷰만 허용. 운영 홈 전환은 독립 QA 후.
- MD만 수신되었고 별첨 layout.json/PNG 파일 자체는 미첨부. PNG는 기존 Git 객체로 연결, 라벨 좌표/장애물/완전한 waypoint/edge 정보는 아직 미수신이므로 임의 생성하지 않음. 특히 우측 .938/.972 좌석, 겹침, 발 anchor를 QA해야 함.

## Gemini 전체 JSON 인계 (V5.2)
- 13 labels / 9 obstacles / 14 waypoints / 16 edges 수신, 원 좌표 보존. 기존 roster ID와 실제 sprite 경로 유지. 운영 게이트 approved=false 유지.
- 점-선분/AABB 교차 검토로 4개 원본 경로 차단: north_mid2→mid_center, ops_door→mid_east, mid_west→conf_door, conf_door→conf_seat. 회의실 내부 고립은 새 경로 실측 필요. 이동 엔진은 유효한 그래프와 가장 가까운 가시 경유점을 사용하고, 막힌 목표로 이동하지 않음. moveActor(id, waypoint) 명시적 호출만 지원(실제 활동 자동 연동은 미구현).
- 모바일 세로는 동일 4:3 전체 높이 맵을 좌우 스크롤(고정 FAB), 가로/PC는 전체 조망 contain 유지. app.js 캐시버스터, pending 복귀 추가. 새 브라우저 QA 필요.

## V5.3 성능 및 표시 보완
- 미승인 자동/legacy 진입에서 layout JSON만 확인하고 PNG와 캐릭터는 요청하지 않음. 명시적 V5 진입 시 현재 시간대 이미지 1장부터 로드, 이후 실제 시간대 변경에만 해당 PNG 요청. 실패 시 기존 정상 이미지를 유지. 운영 승인 시 자동 홈 전환 가능.
- 이름표를 캐릭터 독립 레이어로 이동하고 스테이지 경계 및 라벨 겹침 완화 배치, 팀 라벨 가림 방지. Claude 고정 시각 높이 보정 0.82(원 좌표/h 보존, QA 필요). 초기 로드 완료 시 팝업을 닫거나 포커스 강제 이동하지 않음.
- 이동 경로/좌석 원본 불변. 회의실 재실측, 역할 상태 기반 자동 이동, 캐릭터 충돌 및 legacy 엔진 네트워크 최적화는 아직 별도 작업.

## V5.3 최초 운영 전환 결정 (2026-12-01)
- 피클2 #540 독립 QA P0/P1 0, 4/4 통과(928952f); 사용자 계속 진행 요청과 앞선 화면 우선 배포 방향에 따라 승인 게이트 활성화. 14/16 원본 경로 및 4개 차단 유지. #538 수정 JSON 미수신으로 별도 후속 릴리스. 운영 병합 전 피클1은 manifest SHA-256 실측 등재, 테스트 실행 및 기본 홈/legacy 스모크 검증, 이후 Pages live 확인. AWS/키 및 PR64는 변경하지 않는다.
