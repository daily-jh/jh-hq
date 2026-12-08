# V6.45 발신자 인증 실측 도구 (Claude, 2026-12-08)

원 요청: 비서실 #1073 / #1076 (피클2 blocker: "/api/state의 sender는 클라이언트 주장값이라 인증 발신을 독립 검증 불가").

## 무엇을 확인하나
운영 :8787 `server.js`가 역할키로 인증한 발신자와 다른 `sender`의 메시지를 저장하는지.
저장소에는 운영 :8787 Node 코드(12-02 역할키 바인딩 패치 포함)가 없으므로, **호스트의 실제 파일을 복사해** 격리 실행으로 검증한다.

## 파일
- `server/v3/sender_auth_probe.py` — 격리 서버(127.0.0.1:18787 고정, 다른 주소 거부)에 18개 사례를 전송하고 저장 결과를 readback으로 판정. SAFE / SPOOF / WRONG / INFO / SKIP / UNVERIFIED.
- `server/v3/host_auth_check.sh` — 대표가 호스트에서 실행. (1) 읽기 전용 점검(서비스 상태, env 키 **이름만**, 소스 해시, 바인딩 코드 발췌, 자원, V6.40/6.42 감사) (2) `~/office-api/server.js` 복사본을 임시 DB·임시 테스트 키(`env -i`)로 18787에서 실행 → probe → 삭제.
- `tests/test_sender_auth_probe.py` — 모의 서버 3종(거부형/덮어쓰기형/무검증형)으로 판정 로직 검증, 키 비노출 확인.

## 사례
A01 무키, A02 공용키로 jihun 사칭, A03 claude 본인, A04~A12 역할키로 타인 사칭(jihun·pickle1·claude 등), A07 에이전트의 ceo 방 쓰기, A08/A13 구조화 멘션 저장 일치, A14 대표키의 대리 발신(INFO), B01/B02 멘션 형식 위반, C01 중복 전송(서버 dedupe 여부, INFO), D01 에이전트 키의 비-lounge 열람.
GATE PASS = SPOOF·WRONG·SKIP·UNVERIFIED 0건.

## 로컬 검증 (실제 Express 서버)
- 11-28 원본 server.js(역할키 없음): GATE FAIL, A02 SPOOF(공용키로 jihun 저장) — 도구가 위조를 잡아냄.
- 역할키 바인딩을 흉내 낸 server.js: GATE PASS 16 SAFE / 2 INFO.

## 운영 영향
운영 DB·8787 포트 쓰기 0, 서비스 재시작 0, 모델 호출 0, 키 출력 0. 임시 디렉터리는 종료 시 삭제.

## 남는 것
- 실제 판정은 대표가 호스트에서 실행한 출력으로만 확정한다. 실행 전에는 "미검증".
- PASS여도 응답기·check.sh는 `sender`만 믿지 말고 커서·중복 방지를 유지해야 한다(C01).
