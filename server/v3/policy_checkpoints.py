"""Offline, synthetic policy manifest and project checkpoint metadata.

No provider, network, filesystem content, real personal data or automatic
session resume. Trusted fixture caller strings do not establish authentication.
Production must use approved server policy, exact executor registry and claim.
"""
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from hashlib import sha256
import json
from pathlib import Path
import tempfile
from .ops_efficiency import ACCOUNTS, TOPICS, HEX, IDENT, select_context


class CheckpointError(Exception):
    pass


def digest(value):
    return sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def identity(value):
    return type(value) is str and IDENT.fullmatch(value) is not None


def hash_ok(value):
    return type(value) is str and HEX.fullmatch(value) is not None


@dataclass(frozen=True)
class ProjectBinding:
    account: str
    role: str
    project: str
    model: str
    session: str
    executor_profile: str


class PolicyCheckpoints:
    def __init__(self, store):
        self.store = store
        self.conn = store.conn
        p = Path(self.conn.execute("PRAGMA database_list").fetchone()[2]).resolve()
        if (Path(tempfile.gettempdir()).resolve() not in p.parents
                or not p.parent.name.startswith("jhq-context-fixture-")
                or p.suffix != ".sqlite3" or self.conn.in_transaction):
            raise CheckpointError("isolated fixture database required")
        with self._tx():
            self.conn.execute("""CREATE TABLE IF NOT EXISTS fixture_policy_manifests(
                revision INTEGER PRIMARY KEY, policy_version TEXT NOT NULL,
                manifest_json TEXT NOT NULL, manifest_hash TEXT NOT NULL,
                approver TEXT NOT NULL)""")
            self.conn.execute("""CREATE TABLE IF NOT EXISTS fixture_context_pins(
                task_id TEXT PRIMARY KEY REFERENCES v6_tasks(task_id),
                revision INTEGER NOT NULL REFERENCES fixture_policy_manifests(revision),
                binding_json TEXT NOT NULL, topics_json TEXT NOT NULL,
                bundle_hash TEXT NOT NULL, source_task_id TEXT REFERENCES v6_tasks(task_id),
                source_checkpoint INTEGER, bound_by TEXT NOT NULL)""")
            self.conn.execute("""CREATE UNIQUE INDEX IF NOT EXISTS fixture_one_continuation
                ON fixture_context_pins(source_task_id,source_checkpoint) WHERE source_task_id IS NOT NULL""")
            self.conn.execute("""CREATE TABLE IF NOT EXISTS fixture_checkpoints(
                task_id TEXT NOT NULL REFERENCES v6_tasks(task_id),
                seq INTEGER NOT NULL, task_version INTEGER NOT NULL,
                fence INTEGER NOT NULL, bundle_hash TEXT NOT NULL,
                result_hash TEXT NOT NULL, next_action TEXT NOT NULL,
                PRIMARY KEY(task_id,seq))""")

    @contextmanager
    def _tx(self):
        if self.conn.in_transaction:
            raise CheckpointError("nested transaction")
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            yield
            self.conn.commit()
        except BaseException:
            self.conn.rollback()
            raise

    def active(self):
        r = self.conn.execute("SELECT * FROM fixture_policy_manifests ORDER BY revision DESC LIMIT 1").fetchone()
        return dict(r) if r else None

    def approve_manifest(self, *, owner, expected_revision, hashes):
        allowed = {"core"} | {"role:"+a for a in ACCOUNTS} | {"topic:"+t for t in TOPICS}
        required = {"core"} | {"role:"+a for a in self.store.roles.values()}
        if (owner != self.store.owner or type(expected_revision) is not int
                or type(hashes) is not dict or not required <= set(hashes) <= allowed
                or any(not hash_ok(v) for v in hashes.values())):
            raise CheckpointError("invalid or unauthorized manifest")
        with self._tx():
            prev = self.active()
            if (prev["revision"] if prev else 0) != expected_revision:
                raise CheckpointError("stale policy revision")
            if prev and prev["manifest_hash"] == digest(hashes) and prev["policy_version"] == self.store.active_policy_version:
                return prev["revision"]
            revision = expected_revision+1
            self.conn.execute("INSERT INTO fixture_policy_manifests VALUES(?,?,?,?,?)",
                (revision,self.store.active_policy_version,json.dumps(hashes,sort_keys=True),digest(hashes),owner))
            return revision

    def _task(self, task_id):
        t = self.store.get(task_id)
        if (t["requester"] != self.store.owner or t["data_scope"] != ["synthetic"]
                or t.get("parent_task_id") is not None
                or not isinstance(t.get("idempotency_key"),str)
                or not t["idempotency_key"].startswith("msg:hq:")):
            raise CheckpointError("synthetic root task required")
        return t

    def _pin(self, task_id):
        p = self.conn.execute("SELECT * FROM fixture_context_pins WHERE task_id=?",(task_id,)).fetchone()
        if not p:
            raise CheckpointError("no approved task binding")
        return p

    def latest(self, task_id):
        r = self.conn.execute("SELECT * FROM fixture_checkpoints WHERE task_id=? ORDER BY seq DESC LIMIT 1",(task_id,)).fetchone()
        return dict(r) if r else None

    def bind(self, task_id, *, owner, binding, topics, documents, expected_revision,
             source_task_id=None, source_checkpoint=None):
        if (owner != self.store.owner or type(binding) is not ProjectBinding
                or not all(identity(v) for v in asdict(binding).values())
                or self.store.roles.get(binding.role) != binding.account
                or type(expected_revision) is not int):
            raise CheckpointError("invalid or unauthorized binding")
        with self._tx():
            t = self._task(task_id)
            active = self.active()
            if (t["status"] != "QUEUED" or t["assigned_account"] != binding.account
                    or t["assigned_role"] != binding.role or not active
                    or active["revision"] != expected_revision
                    or t["policy_version"] != active["policy_version"]):
                raise CheckpointError("task or policy not eligible")
            if self.conn.execute("SELECT 1 FROM fixture_context_pins WHERE task_id=?",(task_id,)).fetchone():
                raise CheckpointError("task already bound")
            if (source_task_id is None) != (source_checkpoint is None):
                raise CheckpointError("incomplete continuation reference")
            binding_json = json.dumps(asdict(binding),sort_keys=True)
            if source_task_id is not None:
                if source_task_id == task_id or type(source_checkpoint) is not int or source_checkpoint < 1:
                    raise CheckpointError("invalid continuation")
                if self.conn.execute("SELECT 1 FROM fixture_context_pins WHERE source_task_id=? AND source_checkpoint=?",
                    (source_task_id,source_checkpoint)).fetchone():
                    raise CheckpointError("checkpoint already has a continuation")
                src = self._task(source_task_id)
                pin = self._pin(source_task_id)
                latest = self.latest(source_task_id)
                if (src["status"] not in ("WAITING","COMPLETED")
                        or pin["binding_json"] != binding_json or not latest
                        or latest["seq"] != source_checkpoint
                        or latest["fence"] != src["fencing_token"]
                        or latest["bundle_hash"] != pin["bundle_hash"]):
                    raise CheckpointError("continuation binding or checkpoint mismatch")
            hashes = json.loads(active["manifest_json"])
            bundle = select_context(account=binding.account,topic_ids=topics,documents=documents,approved_hashes=hashes)
            self.conn.execute("INSERT INTO fixture_context_pins VALUES(?,?,?,?,?,?,?,?)",
                (task_id,expected_revision,binding_json,json.dumps(sorted(topics)),bundle.digest,
                 source_task_id,source_checkpoint,owner))
            return bundle

    def _running(self, task_id, actor, version, fence):
        t = self._task(task_id)
        p = self._pin(task_id)
        b = json.loads(p["binding_json"])
        if (t["status"] != "RUNNING" or t["assigned_account"] != actor
                or t["executing_account"] != actor or b["account"] != actor
                or t["assigned_role"] != b["role"] or t["executing_role"] != b["role"]
                or type(version) is not int or t["version"] != version
                or type(fence) is not int or fence < 1 or t["fencing_token"] != fence):
            raise CheckpointError("stale or unauthorized execution")
        if p["source_task_id"] is not None:
            src = self._task(p["source_task_id"])
            latest = self.latest(p["source_task_id"])
            if (src["status"] not in ("WAITING","COMPLETED") or not latest
                    or latest["seq"] != p["source_checkpoint"]
                    or latest["fence"] != src["fencing_token"]):
                raise CheckpointError("continuation source changed")
        return t,p,b

    def context(self, task_id, *, actor, version, fence, documents, known_bundle_hash=None):
        # An unchanged hash only describes a previously validated bundle; it
        # does not prove a provider session has retained the policy.
        with self._tx():
            t,p,b = self._running(task_id,actor,version,fence)
            manifest = self.conn.execute("SELECT * FROM fixture_policy_manifests WHERE revision=?",(p["revision"],)).fetchone()
            if manifest["policy_version"] != t["policy_version"]:
                raise CheckpointError("policy version mismatch")
            hashes = json.loads(manifest["manifest_json"])
            if digest(hashes) != manifest["manifest_hash"]:
                raise CheckpointError("manifest integrity failure")
            bundle = select_context(account=actor,topic_ids=json.loads(p["topics_json"]),documents=documents,approved_hashes=hashes)
            if bundle.digest != p["bundle_hash"]:
                raise CheckpointError("pinned bundle changed")
            return bundle, known_bundle_hash == bundle.digest

    def save(self, task_id, *, actor, version, fence, expected_seq, result_hash, next_action):
        if (type(expected_seq) is not int or expected_seq < 0 or not hash_ok(result_hash)
                or next_action not in ("continue","review","blocked")):
            raise CheckpointError("invalid synthetic checkpoint")
        with self._tx():
            _,p,_ = self._running(task_id,actor,version,fence)
            last = self.latest(task_id)
            if (last["seq"] if last else 0) != expected_seq:
                raise CheckpointError("stale checkpoint sequence")
            seq = expected_seq+1
            self.conn.execute("INSERT INTO fixture_checkpoints VALUES(?,?,?,?,?,?,?)",
                (task_id,seq,version,fence,p["bundle_hash"],result_hash,next_action))
            return seq
