/* V4.17 편제 단일 출처 — assets/org/roster.json 의 생성물. 직접 고치지 말고
   python3 tools/build-roster-embed.py 로 다시 만든다. 검사: tests/roster-ssot-v417.test.js */
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HQROSTER=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
var doc={
 "version": 2,
 "generatedAt": "2026-11-30",
 "source": "JH-HQ-Pickle-Master-Spec-v1.1.md §5 (최종 조직 및 캐릭터 정체성) · V4.17 역할 라우팅 정비",
 "rules": {
  "kind": "실제 계정(account)과 가상 역할(virtual)을 구분한다. 가상 역할은 상위 계정에 종속된 전문 역할이며 독립 계정·토큰·병렬 실행 능력을 뜻하지 않는다.",
  "assignment": "상위 계정이 offline 또는 연결대기이면 그 계정의 가상 역할에는 자동 배정하지 않는다.",
  "connection": "연결 상태는 화면이 실제로 받은 members.status 로 계산한다(별도 하드코딩 없음). offline·waiting 이면 연결대기로 본다.",
  "approval": "최종 승인은 대표(jihun)만 한다. 독립 QA는 검수자만 하고, 작성자는 자기 산출물의 QA를 할 수 없다.",
  "concurrency": "동시 실행 수는 운영 설정값(가안)이며 서버가 값을 주지 않으면 화면에 '가안'으로 표시한다.",
  "singleSource": "이 파일이 편제의 단일 출처다. js/hq-roster-data-v417.js 는 이 파일을 그대로 옮긴 생성물이며 tests/roster-ssot-v417.test.js 가 일치를 검사한다.",
  "character": "character 가 있는 6개 역할만 사무실에 캐릭터로 서고, 나머지 12개 직무는 명부·업무 라우팅에만 쓴다. art 값(openai-*, gemini-*)은 그림 파일 이름이며 모델·계정이 아니다.",
  "tag": "업무 제목 접두 [역할id] 로 역할을 보존한다(서버 필드 추가 없음). 응답 머리말은 [#메시지id · 역할id · 부모계정] 형식이다.",
  "removed": "옛 가짜 직원 8명(claude_fe·claude_be·claude_welfare·gpt_data·gpt_research·pickle_infra·pickle_review·pickle_exp)은 V4.17에서 명부·화면에서 제거했다."
 },
 "owner": {
  "id": "jihun",
  "name": "김지훈",
  "title": "대표 · 최종 결재",
  "dept": "3F 대표실",
  "handle": "DAILY-JH",
  "concurrency": 1,
  "capabilities": [
   "최종 결재",
   "지시",
   "권한·비용 승인"
  ],
  "roles": []
 },
 "accounts": [
  {
   "id": "gpt",
   "name": "GPT",
   "title": "부장 · 운영총괄",
   "dept": "3F 운영총괄실",
   "handle": "OpenAI",
   "concurrency": 3,
   "capabilities": [
    "기획",
    "UI/UX",
    "업무조정"
   ],
   "roles": [
    {
     "id": "gpt.plan",
     "title": "기획",
     "scope": "업무 분해·우선순위·로드맵 정리",
     "capabilities": [
      "요구 정리",
      "일정 설계"
     ],
     "character": "openai-general",
     "displayName": "복지기획 담당",
     "floor": "3f",
     "team": "복지기획팀",
     "keywords": [
      "복지",
      "사례",
      "기획",
      "사업",
      "보고서",
      "성과",
      "계획",
      "자문",
      "포럼",
      "로드맵",
      "우선순위",
      "요구사항"
     ],
     "seat": {
      "home": {
       "x": 0.315,
       "y": 0.66
      },
      "work": {
       "x": 0.38,
       "y": 0.59
      },
      "planHome": {
       "x": 0.59,
       "y": 0.7
      },
      "planWork": {
       "x": 0.59,
       "y": 0.39
      }
     },
     "standby": "로드맵·우선순위 정리 대기"
    },
    {
     "id": "gpt.ux",
     "title": "UX",
     "scope": "화면 흐름·디자인 기준·검수 기준 제안",
     "capabilities": [
      "UI 설계",
      "디자인 검토"
     ],
     "character": "openai-astra",
     "displayName": "업무·디자인 담당",
     "floor": "3f",
     "team": "운영지원팀",
     "keywords": [
      "디자인",
      "ui",
      "ux",
      "문서",
      "ppt",
      "일정",
      "정리",
      "업무조정",
      "화면",
      "버튼",
      "인터페이스",
      "모바일",
      "사용성"
     ],
     "seat": {
      "home": {
       "x": 0.49,
       "y": 0.5
      },
      "work": {
       "x": 0.6,
       "y": 0.52
      },
      "planHome": {
       "x": 0.73,
       "y": 0.78
      },
      "planWork": {
       "x": 0.7,
       "y": 0.32
      }
     },
     "standby": "화면 흐름·검수 기준 대기"
    },
    {
     "id": "gpt.coord",
     "title": "업무조정",
     "scope": "계정 간 작업 배분과 인계 정리",
     "capabilities": [
      "분류",
      "담당 추천",
      "충돌 조정"
     ],
     "character": null,
     "displayName": null,
     "floor": "3f",
     "team": "운영지원팀",
     "keywords": [
      "조정",
      "배분",
      "협업",
      "인계",
      "총괄",
      "충돌"
     ],
     "seat": null,
     "standby": "작업 배분·인계 정리 대기"
    }
   ]
  },
  {
   "id": "pickle1",
   "name": "피클1",
   "title": "시스템운영 · 인프라·배포·보안",
   "dept": "2F 시스템실",
   "handle": "@kimjihun13",
   "concurrency": 3,
   "capabilities": [
    "인프라",
    "보안",
    "배포"
   ],
   "roles": [
    {
     "id": "pickle1.infra",
     "title": "인프라",
     "scope": "서버·스토리지·백업·모니터링",
     "capabilities": [
      "서버 운영",
      "백업/복구"
     ],
     "character": "openai-mini",
     "displayName": "피클1 실무지원",
     "floor": "2f",
     "team": "시스템구축팀",
     "keywords": [
      "서버",
      "보안",
      "배포",
      "인프라",
      "체험단",
      "리뷰",
      "업로드",
      "시스템",
      "검수",
      "백업",
      "복구"
     ],
     "seat": {
      "home": {
       "x": 0.3,
       "y": 0.64
      },
      "work": {
       "x": 0.31,
       "y": 0.45
      },
      "planHome": {
       "x": 0.28,
       "y": 0.67
      },
      "planWork": {
       "x": 0.28,
       "y": 0.32
      }
     },
     "standby": "서버·백업 모니터링"
    },
    {
     "id": "pickle1.security",
     "title": "보안",
     "scope": "키 관리·권한·CORS·감사로그",
     "capabilities": [
      "RBAC",
      "시크릿 점검"
     ],
     "character": null,
     "displayName": null,
     "floor": "2f",
     "team": "시스템구축팀",
     "keywords": [
      "권한",
      "인증",
      "api키",
      "보안",
      "cors",
      "acl",
      "rbac",
      "시크릿"
     ],
     "seat": null,
     "standby": "키·권한 점검 대기"
    },
    {
     "id": "pickle1.deploy",
     "title": "배포",
     "scope": "GitHub Pages·릴리스·캐시버스터",
     "capabilities": [
      "CI",
      "릴리스 기록"
     ],
     "character": null,
     "displayName": null,
     "floor": "2f",
     "team": "시스템구축팀",
     "keywords": [
      "배포",
      "병합",
      "깃허브",
      "github",
      "pull request",
      "코드",
      "구현",
      "개발",
      "버그",
      "핫픽스"
     ],
     "seat": null,
     "standby": "배포 큐 감시 · 대기"
    }
   ]
  },
  {
   "id": "pickle2",
   "name": "피클2",
   "title": "운영지원 · 독립 QA·일정·생활",
   "dept": "2F QA검수실",
   "handle": "@jihun9",
   "concurrency": 3,
   "capabilities": [
    "QA",
    "일정",
    "생활지원"
   ],
   "roles": [
    {
     "id": "pickle2.qa",
     "title": "QA",
     "scope": "구현자와 분리된 재현·회귀 검수",
     "capabilities": [
      "재현 절차",
      "회귀 검사"
     ],
     "character": null,
     "displayName": null,
     "floor": "2f",
     "team": "개발·검수팀",
     "keywords": [
      "검수",
      "qa",
      "테스트",
      "재현",
      "회귀"
     ],
     "seat": null,
     "standby": "회귀 검사 대기"
    },
    {
     "id": "pickle2.schedule",
     "title": "일정",
     "scope": "브리핑·감시 주기·마감 관리",
     "capabilities": [
      "스케줄 점검",
      "마감 추적"
     ],
     "character": null,
     "displayName": null,
     "floor": "2f",
     "team": "일상지원팀",
     "keywords": [
      "일정",
      "캘린더",
      "마감",
      "스케줄",
      "리마인더"
     ],
     "seat": null,
     "standby": "마감·브리핑 감시"
    },
    {
     "id": "pickle2.life",
     "title": "생활지원",
     "scope": "체험단·항공권·리뷰 등 생활 자동화",
     "capabilities": [
      "신청 상한",
      "감시 운영"
     ],
     "character": "gemini-lite",
     "displayName": "피클2 일상지원",
     "floor": "2f",
     "team": "일상지원팀",
     "keywords": [
      "항공",
      "여행",
      "맛집",
      "특가",
      "체험단",
      "리뷰",
      "포인트",
      "일정",
      "검수",
      "qa"
     ],
     "seat": {
      "home": {
       "x": 0.84,
       "y": 0.67
      },
      "work": {
       "x": 0.84,
       "y": 0.49
      },
      "planHome": {
       "x": 0.63,
       "y": 0.79
      },
      "planWork": {
       "x": 0.63,
       "y": 0.3
      }
     },
     "standby": "체험단·항공권 감시"
    }
   ]
  },
  {
   "id": "claude",
   "name": "Claude",
   "title": "기술개발 · 아키텍처·풀스택",
   "dept": "2F 기술개발실",
   "handle": "Anthropic",
   "concurrency": 3,
   "capabilities": [
    "프론트",
    "백엔드",
    "API"
   ],
   "roles": [
    {
     "id": "claude.fe",
     "title": "프론트",
     "scope": "화면 구현·상태 관리·접근성",
     "capabilities": [
      "UI 구현",
      "브라우저 검증"
     ],
     "character": "gemini-flash",
     "displayName": "프론트엔드 담당",
     "floor": "2f",
     "team": "개발·검수팀",
     "keywords": [
      "프론트",
      "프론트엔드",
      "frontend",
      "화면",
      "css",
      "html",
      "반응형",
      "레이아웃",
      "ui",
      "접근성"
     ],
     "seat": {
      "home": {
       "x": 0.48,
       "y": 0.57
      },
      "work": {
       "x": 0.48,
       "y": 0.39
      },
      "planHome": {
       "x": 0.37,
       "y": 0.79
      },
      "planWork": {
       "x": 0.37,
       "y": 0.31
      }
     },
     "standby": "화면 구현 대기"
    },
    {
     "id": "claude.be",
     "title": "백엔드",
     "scope": "API·DB·배포 구조",
     "capabilities": [
      "REST",
      "스키마"
     ],
     "character": "gemini-pro",
     "displayName": "백엔드 담당",
     "floor": "2f",
     "team": "개발·검수팀",
     "keywords": [
      "백엔드",
      "backend",
      "api",
      "서버",
      "db",
      "데이터베이스",
      "스키마",
      "연동",
      "배포",
      "계약"
     ],
     "seat": {
      "home": {
       "x": 0.59,
       "y": 0.81
      },
      "work": {
       "x": 0.59,
       "y": 0.48
      },
      "planHome": {
       "x": 0.55,
       "y": 0.85
      },
      "planWork": {
       "x": 0.55,
       "y": 0.57
      }
     },
     "standby": "API·스키마 대기"
    },
    {
     "id": "claude.api",
     "title": "API",
     "scope": "계약(OpenAPI)·권한·오류 규격",
     "capabilities": [
      "계약 검토",
      "에러 모델"
     ],
     "character": null,
     "displayName": null,
     "floor": "2f",
     "team": "개발·검수팀",
     "keywords": [
      "api계약",
      "openapi",
      "엔드포인트",
      "명세",
      "권한",
      "오류규격"
     ],
     "seat": null,
     "standby": "OpenAPI 계약 점검"
    }
   ]
  },
  {
   "id": "notion",
   "name": "Notion",
   "title": "업무혁신 · 문서·DB·지식",
   "dept": "1F 문서혁신실",
   "handle": "Notion AI",
   "concurrency": 2,
   "capabilities": [
    "문서",
    "DB",
    "지식관리"
   ],
   "roles": [
    {
     "id": "notion.docs",
     "title": "문서",
     "scope": "보고서·매뉴얼·회의록 정리",
     "capabilities": [
      "문서 구조화",
      "버전 기록"
     ],
     "character": null,
     "displayName": null,
     "floor": "1f",
     "team": "문서·자료관리팀",
     "keywords": [
      "회의록",
      "보고서",
      "매뉴얼",
      "문서",
      "인수인계",
      "양식"
     ],
     "seat": null,
     "standby": "보고서·회의록 정리 대기"
    },
    {
     "id": "notion.db",
     "title": "DB",
     "scope": "업무·자료 카탈로그 관리",
     "capabilities": [
      "DB 설계",
      "동기화"
     ],
     "character": null,
     "displayName": null,
     "floor": "1f",
     "team": "문서·자료관리팀",
     "keywords": [
      "노션",
      "notion",
      "데이터베이스",
      "업무db",
      "동기화"
     ],
     "seat": null,
     "standby": "업무 DB 동기화 대기"
    },
    {
     "id": "notion.knowledge",
     "title": "지식관리",
     "scope": "지식센터·자료실 색인",
     "capabilities": [
      "색인",
      "권한 안내"
     ],
     "character": null,
     "displayName": null,
     "floor": "1f",
     "team": "문서·자료관리팀",
     "keywords": [
      "자료실",
      "지식",
      "색인",
      "카탈로그"
     ],
     "seat": null,
     "standby": "자료 색인 대기"
    }
   ]
  },
  {
   "id": "gemini",
   "name": "Gemini",
   "title": "전략연구 · 조사·분석",
   "dept": "1F 전략연구·자료실",
   "handle": "Google",
   "concurrency": 2,
   "capabilities": [
    "조사",
    "분석",
    "전략"
   ],
   "roles": [
    {
     "id": "gemini.research",
     "title": "조사",
     "scope": "출처 확인·자료 수집",
     "capabilities": [
      "검색",
      "출처 검증"
     ],
     "character": null,
     "displayName": null,
     "floor": "1f",
     "team": "전략·조사팀",
     "keywords": [
      "검색",
      "조사",
      "출처",
      "벤치마크",
      "자료수집",
      "구글",
      "google"
     ],
     "seat": null,
     "standby": "출처 수집 대기"
    },
    {
     "id": "gemini.analysis",
     "title": "분석",
     "scope": "비교·계산·요약",
     "capabilities": [
      "비교표",
      "근거 정리"
     ],
     "character": null,
     "displayName": null,
     "floor": "1f",
     "team": "전략·조사팀",
     "keywords": [
      "분석",
      "비교",
      "통계",
      "계산",
      "시장",
      "동향"
     ],
     "seat": null,
     "standby": "비교표·요약 대기"
    },
    {
     "id": "gemini.strategy",
     "title": "전략",
     "scope": "선택지와 리스크 정리",
     "capabilities": [
      "시나리오",
      "의사결정 지원"
     ],
     "character": null,
     "displayName": null,
     "floor": "1f",
     "team": "전략·조사팀",
     "keywords": [
      "전략",
      "시나리오",
      "위험",
      "리스크"
     ],
     "seat": null,
     "standby": "선택지·리스크 정리 대기"
    }
   ]
  }
 ],
 "pending": {
  "label": "연결대기 7직무",
  "status": "미확정",
  "detail": "명세 §5의 '연결대기 7직무'는 기존 업무보드 #10 원문 목록 확인 후 매핑하기로 한 항목이다. 원문을 확인하지 못해 이름을 임의로 만들지 않았고, 화면에서는 연결대기 계정과 그 하위 역할에만 '연결대기 · 자동 배정 차단' 배지를 붙인다.",
  "board": "#10"
 }
};
return doc;
});
