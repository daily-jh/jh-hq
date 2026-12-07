"""V6.41 runtime route readiness from trusted, time-bounded observations.

Not a provider adapter. The observer, not an API client, resolves route identity,
binding and evidence. A connection, active schedule or receipt alone is not
execution permission. Never resume a paused task or wake a consumer app here.
"""
from dataclasses import dataclass
from .delivery_receipts import MAX_INT

ROUTES = {
    "gpt_connector": ("gpt", "interactive"),
    "gpt_schedule": ("gpt", "scheduled"),
    "notion_agent": ("notion", "custom_agent"),
    "ieum_relay": ("ieum", "relay"),
}
MAX_AGE = 900

@dataclass(frozen=True)
class Observation:
    route: str
    account: str
    observed_at: int
    authenticated: bool = False
    binding_verified: bool | None = None
    enabled: bool | None = None
    transport_verified: bool | None = None
    independent_ack: bool | None = None

def _clock(x):
    return type(x) is int and 0 <= x <= MAX_INT

def assess(route, evidence, *, now):
    if type(route) is not str or route not in ROUTES or not _clock(now):
        raise ValueError("invalid route or clock")
    account, mode = ROUTES[route]
    def result(state):
        return {"route":route,"account":account,"mode":mode,"state":state,
                "wake_allowed":False,"execution_allowed":False}
    if (not isinstance(evidence,Observation) or evidence.route!=route
            or evidence.account!=account or evidence.authenticated is not True
            or not _clock(evidence.observed_at) or evidence.observed_at>now):
        return result("unverified")
    if now-evidence.observed_at>MAX_AGE:
        return result("stale")
    for value in (evidence.binding_verified,evidence.enabled,
                  evidence.transport_verified,evidence.independent_ack):
        if value is not None and type(value) is not bool:
            return result("unverified")
    if evidence.enabled is False:
        return result("paused_or_disabled")
    if evidence.binding_verified is False:
        return result("binding_missing")
    if evidence.binding_verified is not True:
        return result("binding_unverified")
    if evidence.transport_verified is not True:
        return result("transport_unverified")
    if mode=="interactive":
        return result("interactive_only")
    if evidence.enabled is not True:
        return result("activation_unverified")
    if evidence.independent_ack is not True:
        return result("automatic_ack_unverified")
    return result("automatic_ack_observed")
