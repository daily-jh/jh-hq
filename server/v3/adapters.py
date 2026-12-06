"""JH-HQ V3.0 — 공급자 어댑터 계약 (HTTP 오류 분류 · 검증 모델 ID).

GPT 보고(#194·#195·#198)와 업무 #23 실측에서 확인된 두 가지를 코드 계약으로 굳힌다.

1) **HTTP 4xx/404 는 재시도 금지**(`retryable=False`)
   모델 ID 오류·권한 오류는 같은 요청을 다시 보내도 결과가 같고, 다시 보내면 유료 호출만
   늘어난다. 그래서 4xx(404 포함, 429 도 보수적으로 포함)는 **즉시 중지**하고
   `dispatch_failed` 로 남긴다 — **완료 처리 금지**, 다른 슬롯/모델로 갈아타기 금지.
   5xx의 `retryable=True`는 오류 분류일 뿐 재호출 승인이 아니다.
   WorkerRunner는 송신 결과 불명확 시 예약을 보존하고 확인 필요로 중지한다.

2) **검증된 모델 ID 만 쓴다**: `gemini-3.1-flash-lite` (2026-11-29 실측 HTTP 200).
   모델 ID 를 검증 없이 다른 모델로 자동 전환하지 않는다(#195). 카탈로그는
   `registry.MODEL_CATALOG` 하나를 단일 출처로 쓴다.

네트워크·유료 호출
    이 모듈은 스스로 네트워크를 열지 않는다. `transport` 를 주입받아야만 호출이 일어나고,
    주입이 없으면 호출 없이 실패한다(스테이징·테스트 기본값). 비밀키는 여기 저장하지 않으며
    실제 키 주입은 배포 시 비밀관리에서 transport 쪽으로 넣는다.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Optional

from .registry import GEMINI_VERIFIED_MODEL, VerifyResult, catalog_entry, is_verified_model

# 4xx 중에서도 '다시 보내면 달라질 수 있는' 상태는 429(요청 과다) 정도인데,
# 자동 재시도가 비용·중복 호출을 만들 수 있어 지금은 보수적으로 함께 중지한다.
NON_RETRYABLE_STATUS_RANGE = (400, 499)


def classify_status(status: int) -> tuple:
    """HTTP 상태 → (retryable, reason). 계약을 한 곳에 모아 테스트한다."""
    try:
        code = int(status)
    except (TypeError, ValueError):
        return True, "unknown_status"
    if NON_RETRYABLE_STATUS_RANGE[0] <= code <= NON_RETRYABLE_STATUS_RANGE[1]:
        reason = "http_404_model_or_path_not_found" if code == 404 else "http_client_error"
        return False, reason
    if 500 <= code <= 599:
        return True, "http_server_error"
    return True, "http_unexpected_status"


class ProviderError(Exception):
    """공급자 계약 위반. `retryable=False` 면 절대 자동 재시도하지 않는다."""

    code = "provider_error"
    retryable = True

    def __init__(self, message: str, retryable: Optional[bool] = None, **detail: Any):
        super().__init__(message)
        if retryable is not None:
            self.retryable = bool(retryable)
        self.detail = detail

    def as_evidence(self) -> Dict[str, Any]:
        return {"code": self.code, "retryable": bool(self.retryable), **self.detail}


class ProviderHttpError(ProviderError):
    """공급자가 HTTP 오류를 돌려줬을 때. 4xx/404 는 `retryable=False`."""

    code = "provider_http_error"

    def __init__(self, status: int, provider: str = "", model: str = "", detail: str = ""):
        self.status = int(status)
        self.provider = str(provider)
        self.model = str(model)
        self.retryable, self.reason = classify_status(self.status)
        super().__init__(
            "provider HTTP %d%s" % (self.status, (" · " + detail) if detail else ""),
            retryable=self.retryable,
            status=self.status,
            provider=self.provider,
            model=self.model,
            reason=self.reason,
        )

    def as_evidence(self) -> Dict[str, Any]:
        return {
            "code": self.code,
            "http_status": self.status,
            "reason": self.reason,
            "retryable": bool(self.retryable),
            "provider": self.provider,
            "model": self.model,
        }


class ProviderModelMismatch(ProviderError):
    """검증된 모델 ID 와 다른 모델로 부르려 할 때 — 자동 전환 금지."""

    code = "provider_model_mismatch"
    retryable = False


class IncompleteProviderResponse(ProviderError):
    """2xx 인데 쓸 수 있는 결과물이 없을 때 — 불명확한 결과는 재시도·완료 처리 금지."""

    code = "provider_incomplete_response"
    retryable = False


@dataclass(frozen=True)
class TransportResponse:
    status: int
    text: Optional[str] = None
    usage: Dict[str, Any] = field(default_factory=dict)
    raw: Dict[str, Any] = field(default_factory=dict)


def usage_tokens(usage: Optional[Dict[str, Any]]) -> int:
    """`totalTokenCount`(Gemini) / `total_tokens` / prompt+completion 순으로 토큰 수를 읽는다."""
    usage = usage or {}
    for key in ("totalTokenCount", "total_tokens", "totalTokens", "total_token_count"):
        value = usage.get(key)
        if isinstance(value, (int, float)) and value >= 0:
            return int(value)
    prompt = usage.get("promptTokenCount") or usage.get("prompt_tokens") or 0
    completion = usage.get("candidatesTokenCount") or usage.get("completion_tokens") or 0
    try:
        return max(0, int(prompt) + int(completion))
    except (TypeError, ValueError):
        return 0


Transport = Callable[[Dict[str, Any]], Any]


class GeminiAdapter:
    """Gemini 파일럿 어댑터 — 검증된 단일 모델만 호출한다.

    `transport` 는 `{"provider","model","prompt","nonce"}` 를 받아
    `TransportResponse`(또는 `{"status","text","usage"}` dict)를 돌려주는 함수다.
    주입하지 않으면 네트워크를 전혀 쓰지 않고 실패한다(스테이징 기본).
    """

    provider = "gemini"

    def __init__(
        self,
        model: str = GEMINI_VERIFIED_MODEL,
        transport: Optional[Transport] = None,
        unit_cost_micros_per_1k_tokens: int = 0,
    ) -> None:
        self.model = str(model)
        self.transport = transport
        self.unit_cost_micros_per_1k_tokens = int(unit_cost_micros_per_1k_tokens)
        self.verify_calls = 0
        self.dispatch_calls = 0
        self.model_in_use = self.model  # 자동 전환 흔적을 남기지 않는다

    # ── 검증 ──────────────────────────────────────────────
    def verify(self, slot: Any, nonce: str) -> VerifyResult:
        self.verify_calls += 1
        if slot.provider != self.provider:
            return VerifyResult(
                ok=False, auth_ok=False, provider_identity=slot.provider,
                error="gemini adapter cannot verify provider %s" % slot.provider,
            )
        if not is_verified_model(self.provider, slot.model_label):
            entry = catalog_entry(self.provider, slot.model_label)
            return VerifyResult(
                ok=False, auth_ok=False, provider_identity=self.provider,
                error="model is not in the verified catalog (%s)"
                      % (entry.status if entry else "unknown"),
                evidence={"model": slot.model_label, "model_switched": False},
            )
        if self.transport is None:
            return VerifyResult(
                ok=False, auth_ok=False, provider_identity=self.provider,
                error="transport not configured — no network call was made",
                evidence={"model": slot.model_label, "network": False},
            )
        response = self._call({"provider": self.provider, "model": slot.model_label,
                               "prompt": "reply with this token only: %s" % nonce,
                               "nonce": nonce})
        status = int(getattr(response, "status", 0) or 0)
        if status >= 400:
            return VerifyResult(
                ok=False, auth_ok=False, provider_identity=self.provider,
                error="HTTP %d during verification" % status,
                evidence={"model": slot.model_label, "http_status": status},
            )
        text = getattr(response, "text", "") or ""
        return VerifyResult(
            ok=True, auth_ok=True,
            probe_echo=nonce if nonce in text else None,
            provider_identity=self.provider,
            evidence={"model": slot.model_label, "http_status": status,
                      "totalTokenCount": usage_tokens(getattr(response, "usage", {})),
                      "model_switched": False},
        )

    # ── 실행 ──────────────────────────────────────────────
    def dispatch(self, target: Any, job: Any, lease_id: str) -> Any:
        from .worker_runner import AdapterResult  # 순환 import 회피(런타임에만)

        self.dispatch_calls += 1
        if target.provider != self.provider:
            raise ProviderModelMismatch(
                "adapter/provider mismatch", provider=target.provider, model=target.model_label
            )
        if str(target.model_label) != self.model:
            # 카탈로그에 있어도 지금 어댑터가 검증한 모델과 다르면 자동 전환하지 않는다.
            raise ProviderModelMismatch(
                "refusing to switch models automatically (%s != %s)"
                % (target.model_label, self.model),
                model=target.model_label, verified_model=self.model,
            )
        if not is_verified_model(self.provider, self.model):
            raise ProviderModelMismatch(
                "model is not verified in the catalog: %s" % self.model, model=self.model
            )
        if self.transport is None:
            raise ProviderError(
                "transport not configured — no provider call was made",
                provider=self.provider, model=self.model, network=False,
            )
        response = self._call({
            "provider": self.provider, "model": self.model,
            "prompt": (job.payload or {}).get("prompt") or "",
            "job_id": job.job_id, "lease_id": lease_id,
        })
        status = int(getattr(response, "status", 0) or 0)
        if status >= 400:
            snippet = (getattr(response, "raw", {}) or {}).get("error", "")
            raise ProviderHttpError(
                status, provider=self.provider, model=self.model, detail=str(snippet)[:120]
            )
        text = (getattr(response, "text", "") or "").strip()
        usage = getattr(response, "usage", {}) or {}
        if not text:
            raise IncompleteProviderResponse(
                "provider returned 2xx without usable text", model=self.model, http_status=status
            )
        tokens = usage_tokens(usage)
        return AdapterResult(
            tokens=tokens,
            cost_micros=(tokens * self.unit_cost_micros_per_1k_tokens + 999) // 1000,
            output={"text": text, "model": self.model, "provider": self.provider},
            evidence={
                "mode": "gemini",
                "model": self.model,
                "http_status": status,
                "totalTokenCount": tokens,
                "model_switched": False,  # 모델 자동 전환 없음(#195)
            },
        )

    # ── 내부 ──────────────────────────────────────────────
    def _call(self, request: Dict[str, Any]) -> TransportResponse:
        if self.transport is None:  # 방어적 재확인 — 네트워크 없는 기본값
            raise ProviderError("transport not configured", network=False)
        try:
            raw = self.transport(request)
        except ProviderError:
            raise
        except Exception as exc:  # transport 자체 예외는 일시 장애로 본다
            raise ProviderError(
                "transport error: %s" % exc.__class__.__name__,
                retryable=True, provider=self.provider, model=self.model,
            )
        if isinstance(raw, TransportResponse):
            return raw
        if isinstance(raw, dict):
            return TransportResponse(
                status=int(raw.get("status", 0) or 0),
                text=raw.get("text"),
                usage=dict(raw.get("usage") or {}),
                raw=dict(raw),
            )
        raise ProviderError(
            "transport returned an unsupported response type", type=type(raw).__name__
        )
