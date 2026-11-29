"""JH-HQ V3.0 서버·실행 계층 (스테이징 프로토타입).

구성
    db.py            SQLite 연결·스키마·경로 가드·감사 이벤트
    registry.py      모델 슬롯/워커 레지스트리, 후보→검증→활성 상태기계, 18직무 편제
    router.py        직무 → 검증된 활성 슬롯 라우팅, 가용성 fallback, 한도 강등 금지
    lease.py         job lease(획득·heartbeat·만료 회수) + idempotency key
    budget.py        pool별 토큰·비용 상한의 원자적 예약/정산/차단
    worker_runner.py 독립 worker 실행 루프 + 스테이징 mock 어댑터
    receipts.py      V3-07 메시지 수신·열람·ACK 영속 기록(폴링은 열람이 아님)
    review_room.py   보고·검수 전용방(review) ACL·영속 저장·직급/검수 계약(#223·#226·#230)

이 패키지는 `main`/운영 서버(:8787, :8788)에 연결되지 않는다. 운영 데이터 경로
(`/var/lib/jhq/` 직하)는 `db.guard_db_path()`가 거부하며, 스테이징 DB는
`/var/lib/jhq/staging/` 또는 임시 경로만 쓴다.
"""

__version__ = "0.1.0-staging"
__all__ = [
    "db", "registry", "router", "lease", "budget", "worker_runner", "receipts", "review_room",
]
