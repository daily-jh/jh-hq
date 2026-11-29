"""JH-HQ V3.0 — 스테이징 환경 설정 로더 (F-06 · F-09).

`staging.env.example` 에 적어 둔 **이름**을 실제로 읽어서 V3 모듈이 쓰게 한다.
값이 없으면 안전한 기본값을 쓰고, 위험한 값(`JHQ_V3_ENV=production`, 실 공급자,
실행 환경 `production`, heartbeat > TTL/3)은 **기동 전에 거부**한다.

절대 규칙
    · 비밀키 값은 저장소·로그·DB·감사이벤트에 남기지 않는다. 이 모듈은 키 **값**을
      메모리에서만 다루고, 공개용 요약(`as_public_dict`)에는 이름/개수만 낸다.
    · `production` 은 어떤 경로로도 허용하지 않는다(프로토타입·스테이징 단계).
      운영 반영은 대표 승인 뒤 별도 PR에서 이 화이트리스트를 넓히며 진행한다.
"""
from __future__ import annotations

import os
import re
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any, Dict, Mapping, Optional, Tuple

ENV_VAR = "JHQ_V3_ENV"
ENV_FILE_NAME = "staging.env.example"
DEFAULT_ENV = "staging"

# 이 단계에서 기동을 허용하는 실행 환경. `production` 은 명시적으로 거부한다.
ALLOWED_ENVS: Tuple[str, ...] = ("staging",)
# 슬롯·워커에 등록할 수 있는 execution_env 화이트리스트(F-06).
ALLOWED_EXECUTION_ENVS: Tuple[str, ...] = ("staging",)
# 스테이징에서 허용하는 공급자 어댑터. 실 공급자는 대표 승인 + 키 주입 후에만.
ALLOWED_PROVIDERS: Tuple[str, ...] = ("mock",)

DEFAULT_DB_PATH = str(Path.home() / ".local" / "state" / "jhq" / "staging" / "v3.sqlite3")

_POOL_RE = re.compile(r"^JHQ_V3_POOL_(?P<name>[A-Z0-9_]+)_(?P<kind>TOKENS|COST_MICROS)$")
_ROLE_KEY_RE = re.compile(r"^JHQ_V3_ROLE_KEY_(?P<actor>[A-Z0-9_]+)$")
_LEGACY_KEY_VAR = "JHQ_V3_LEGACY_API_KEY"


class ConfigError(RuntimeError):
    """설정이 스테이징 안전 범위를 벗어났을 때(기동 거부)."""

    code = "config_error"

    def __init__(self, message: str, **detail: Any):
        super().__init__(message)
        self.detail = detail


class ExecutionEnvNotAllowed(ConfigError):
    """`execution_env` 가 화이트리스트 밖일 때(F-06)."""

    code = "execution_env_not_allowed"


@dataclass(frozen=True)
class Settings:
    env: str = DEFAULT_ENV
    db_path: str = DEFAULT_DB_PATH
    api_host: str = "127.0.0.1"
    api_port: int = 8789
    worker_health_port: int = 8790
    provider: str = "mock"
    lease_ttl: float = 120.0
    heartbeat: float = 30.0
    pool_caps: Dict[str, Dict[str, Optional[int]]] = field(default_factory=dict)
    role_keys: Dict[str, str] = field(default_factory=dict)
    legacy_api_key: Optional[str] = None
    source: str = "defaults"

    @property
    def heartbeat_limit(self) -> float:
        """환경 예시의 규칙: heartbeat 는 TTL 의 1/3 이하."""
        return self.lease_ttl / 3.0

    def assert_startable(self) -> None:
        """기동 전 최종 확인. 실패하면 예외로 멈춘다(조용히 production 을 돌리지 않는다)."""
        if self.env not in ALLOWED_ENVS:
            raise ConfigError(
                "V3 는 스테이징에서만 기동합니다 (JHQ_V3_ENV=%s). "
                "production 기동은 대표 승인 뒤 별도 절차로만 허용됩니다." % self.env,
                env=self.env,
            )
        if self.provider not in ALLOWED_PROVIDERS:
            raise ConfigError(
                "스테이징에서 허용되지 않은 공급자입니다: %s (허용: %s)"
                % (self.provider, ", ".join(ALLOWED_PROVIDERS)),
                provider=self.provider,
            )
        if self.lease_ttl <= 0:
            raise ConfigError("JHQ_V3_LEASE_TTL 은 0보다 커야 합니다", lease_ttl=self.lease_ttl)
        if self.heartbeat <= 0 or self.heartbeat > self.heartbeat_limit:
            raise ConfigError(
                "JHQ_V3_HEARTBEAT 은 0보다 크고 TTL/3 이하여야 합니다 "
                "(heartbeat=%s, ttl=%s)" % (self.heartbeat, self.lease_ttl),
                heartbeat=self.heartbeat, lease_ttl=self.lease_ttl,
            )

    def as_public_dict(self) -> Dict[str, Any]:
        """로그·화면에 내도 되는 요약. 키 값은 절대 포함하지 않는다."""
        return {
            "env": self.env,
            "db_path": self.db_path,
            "api": "%s:%d" % (self.api_host, self.api_port),
            "worker_health_port": self.worker_health_port,
            "provider": self.provider,
            "lease_ttl": self.lease_ttl,
            "heartbeat": self.heartbeat,
            "pool_caps": {k: dict(v) for k, v in sorted(self.pool_caps.items())},
            "role_key_actors": sorted(self.role_keys),
            "legacy_key_configured": bool(self.legacy_api_key),
            "source": self.source,
        }


def guard_execution_env(execution_env: Any) -> str:
    """슬롯·워커의 `execution_env` 화이트리스트(F-06).

    기본값은 `staging` 뿐이다. `production`/`prod` 를 등록하거나 실행하려 하면 거부한다.
    """
    value = str(execution_env or "").strip().lower()
    if not value:
        raise ExecutionEnvNotAllowed(
            "execution_env is required (허용: %s)" % ", ".join(ALLOWED_EXECUTION_ENVS)
        )
    if value not in ALLOWED_EXECUTION_ENVS:
        raise ExecutionEnvNotAllowed(
            "execution_env '%s' 는 이 단계에서 허용되지 않습니다 (허용: %s). "
            "운영 실행 환경은 대표 승인 뒤 별도 PR에서 연다."
            % (value, ", ".join(ALLOWED_EXECUTION_ENVS)),
            execution_env=value,
        )
    return value


def read_env_file(path: Any) -> Dict[str, str]:
    """`KEY=VALUE` 형식 파일을 읽는다(주석·빈 줄 무시, 따옴표 제거).

    `staging.env.example` 을 그대로 읽어 "예시에 적힌 이름이 실제로 로딩되는지"를
    테스트할 수 있게 한다.
    """
    file_path = Path(path)
    values: Dict[str, str] = {}
    for raw in file_path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        name, _, value = line.partition("=")
        name = name.strip()
        if not name:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        values[name] = value
    return values


def _as_int(name: str, raw: Any, default: int, low: int = 0, high: int = 10 ** 9) -> int:
    if raw is None or str(raw).strip() == "":
        return default
    try:
        value = int(str(raw).strip())
    except ValueError:
        raise ConfigError("%s 는 정수여야 합니다: %r" % (name, raw), name=name)
    if value < low or value > high:
        raise ConfigError(
            "%s 범위를 벗어났습니다: %d (허용 %d~%d)" % (name, value, low, high), name=name
        )
    return value


def _as_float(name: str, raw: Any, default: float) -> float:
    if raw is None or str(raw).strip() == "":
        return default
    try:
        value = float(str(raw).strip())
    except ValueError:
        raise ConfigError("%s 는 숫자여야 합니다: %r" % (name, raw), name=name)
    if value <= 0:
        raise ConfigError("%s 는 0보다 커야 합니다: %r" % (name, raw), name=name)
    return value


def _pool_id_from_env_name(name: str) -> str:
    """`JHQ_V3_POOL_POOL_OPENAI_DAY_TOKENS` → `pool-openai-day`."""
    return name.strip().lower().replace("_", "-")


def _actor_from_env_name(name: str) -> str:
    """`JHQ_V3_ROLE_KEY_PICKLE1` → `pickle1`."""
    return name.strip().lower().replace("_", "")


def load_settings(
    environ: Optional[Mapping[str, str]] = None,
    env_file: Any = None,
    source: str = "env",
) -> Settings:
    """환경변수(그리고 선택적 env 파일)에서 설정을 만든다.

    우선순위: `environ` > `env_file` > 기본값. `environ` 을 주지 않으면 `os.environ`.
    """
    file_values = read_env_file(env_file) if env_file is not None else {}
    proc_values = dict(os.environ if environ is None else environ)
    values: Dict[str, str] = {**file_values, **proc_values}
    label = source if env_file is None else "file:%s" % Path(env_file).name

    env = str(values.get(ENV_VAR) or DEFAULT_ENV).strip().lower()
    if env not in ALLOWED_ENVS:
        # production 기동 거부(F-06). 값은 그대로 알려 주되 키 값은 다루지 않는다.
        raise ConfigError(
            "JHQ_V3_ENV=%s 로는 V3 를 기동할 수 없습니다. 스테이징은 staging 만 허용합니다." % env,
            env=env,
        )

    provider = str(values.get("JHQ_V3_PROVIDER") or "mock").strip().lower()
    if provider not in ALLOWED_PROVIDERS:
        raise ConfigError(
            "JHQ_V3_PROVIDER=%s 는 스테이징에서 허용되지 않습니다 (허용: %s). "
            "실 공급자 어댑터는 대표 승인과 키 주입 뒤에만 붙입니다."
            % (provider, ", ".join(ALLOWED_PROVIDERS)),
            provider=provider,
        )

    db_path = str(values.get("JHQ_V3_DB") or "").strip() or DEFAULT_DB_PATH

    settings = Settings(
        env=env,
        db_path=db_path,
        api_host=str(values.get("JHQ_V3_API_HOST") or "127.0.0.1").strip() or "127.0.0.1",
        api_port=_as_int("JHQ_V3_API_PORT", values.get("JHQ_V3_API_PORT"), 8789, 1, 65535),
        worker_health_port=_as_int(
            "JHQ_V3_WORKER_HEALTH_PORT", values.get("JHQ_V3_WORKER_HEALTH_PORT"), 8790, 1, 65535
        ),
        provider=provider,
        lease_ttl=_as_float("JHQ_V3_LEASE_TTL", values.get("JHQ_V3_LEASE_TTL"), 120.0),
        heartbeat=_as_float("JHQ_V3_HEARTBEAT", values.get("JHQ_V3_HEARTBEAT"), 30.0),
        source=label,
    )
    pool_caps: Dict[str, Dict[str, Optional[int]]] = {}
    role_keys: Dict[str, str] = {}
    legacy_key: Optional[str] = None
    for name, raw in values.items():
        pool_hit = _POOL_RE.match(name)
        if pool_hit:
            pool_id = _pool_id_from_env_name(pool_hit.group("name"))
            slot = pool_caps.setdefault(pool_id, {"token_cap": None, "cost_cap_micros": None})
            text = str(raw or "").strip()
            if text == "":
                continue  # 비어 있으면 '미계량'(차단 없음)
            limit = _as_int(name, text, 0, 0)
            if pool_hit.group("kind") == "TOKENS":
                slot["token_cap"] = limit
            else:
                slot["cost_cap_micros"] = limit
            continue
        role_hit = _ROLE_KEY_RE.match(name)
        if role_hit:
            text = str(raw or "").strip()
            if text:
                role_keys[_actor_from_env_name(role_hit.group("actor"))] = text
            continue
        if name == _LEGACY_KEY_VAR:
            legacy_key = str(raw or "").strip() or None

    settings = replace(
        settings, pool_caps=pool_caps, role_keys=role_keys, legacy_api_key=legacy_key
    )
    settings.assert_startable()
    return settings


_cached: Optional[Settings] = None


def get_settings(environ: Optional[Mapping[str, str]] = None,
                 env_file: Any = None, refresh: bool = False) -> Settings:
    """프로세스 공용 설정. 실패는 예외로 드러내 조용히 기본값으로 돌지 않게 한다."""
    global _cached
    if refresh or _cached is None:
        _cached = load_settings(environ=environ, env_file=env_file)
    return _cached


def reset_cache() -> None:
    """테스트·재기동용 캐시 초기화."""
    global _cached
    _cached = None
