"""Synthetic SQLite workspace reservation and revision prototype.

No filesystem or Git mutations. No real documents, credentials, external
calls or production DB. All actors/time come from a trusted fixture service.
Production requires authenticated actor/lease, isolated worktrees and an
atomic repository CAS; this prototype is not a bypass-resistant OS lock.
"""
from contextlib import contextmanager
from hashlib import sha256
import math
from pathlib import Path
import re
import tempfile
from .ops_efficiency import canonical_path, overlaps


class GuardError(Exception):
    pass


class WorkspaceGuard:
    def __init__(self, store):
        self.store = store
        self.conn = store.conn
        p = Path(self.conn.execute("PRAGMA database_list").fetchone()[2]).resolve()
        if (Path(tempfile.gettempdir()).resolve() not in p.parents
                or not p.parent.name.startswith("jhq-workspace-fixture-")
                or p.suffix != ".sqlite3" or self.conn.in_transaction):
            raise GuardError("isolated fixture database required")
        with self._tx():
            self.conn.execute("""CREATE TABLE IF NOT EXISTS fixture_write_leases(
                lease_id INTEGER PRIMARY KEY AUTOINCREMENT,
                task_id TEXT NOT NULL REFERENCES v6_tasks(task_id),
                actor TEXT NOT NULL, task_version INTEGER NOT NULL,
                task_fence INTEGER NOT NULL, expires_at REAL NOT NULL,
                state TEXT NOT NULL CHECK(state IN ('active','released','expired')))""")
            self.conn.execute("""CREATE TABLE IF NOT EXISTS fixture_write_paths(
                lease_id INTEGER NOT NULL REFERENCES fixture_write_leases(lease_id),
                path TEXT NOT NULL, expected_generation INTEGER NOT NULL,
                PRIMARY KEY(lease_id,path))""")
            self.conn.execute("""CREATE TABLE IF NOT EXISTS fixture_revisions(
                path TEXT NOT NULL, generation INTEGER NOT NULL,
                digest TEXT, operation TEXT NOT NULL CHECK(operation IN ('write','quarantine','restore')),
                restored_from INTEGER, task_id TEXT NOT NULL REFERENCES v6_tasks(task_id),
                actor TEXT NOT NULL, lease_id INTEGER NOT NULL REFERENCES fixture_write_leases(lease_id),
                PRIMARY KEY(path,generation))""")
            self.conn.execute("""CREATE TABLE IF NOT EXISTS fixture_recovery_permits(
                lease_id INTEGER NOT NULL REFERENCES fixture_write_leases(lease_id),
                path TEXT NOT NULL, operation TEXT NOT NULL,
                generation INTEGER NOT NULL, restored_from INTEGER NOT NULL,
                approver TEXT NOT NULL, consumed INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY(lease_id,path,operation))""")

    @contextmanager
    def _tx(self):
        if self.conn.in_transaction:
            raise GuardError("nested transaction not allowed")
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            yield
            self.conn.commit()
        except BaseException:
            self.conn.rollback()
            raise

    @staticmethod
    def _clock(now):
        if type(now) not in (int,float) or not math.isfinite(now) or now < 0:
            raise GuardError("invalid server clock")

    def _task(self, task_id, actor, version, fence):
        task = self.store.get(task_id)
        if (task.get("requester") != self.store.owner
                or task.get("data_scope") != ["synthetic"]
                or task.get("status") != "RUNNING"
                or task.get("assigned_account") != actor
                or task.get("executing_account") != actor
                or type(version) is not int or version < 1 or task.get("version") != version
                or type(fence) is not int or fence < 1 or task.get("fencing_token") != fence):
            raise GuardError("stale or unauthorized task")
        return task

    def current(self, path):
        path = canonical_path(path)
        row = self.conn.execute("SELECT * FROM fixture_revisions WHERE path=? ORDER BY generation DESC LIMIT 1",(path,)).fetchone()
        return dict(row) if row is not None else {"path":path,"generation":0,"digest":None}

    def _expire(self, now):
        self.conn.execute("UPDATE fixture_write_leases SET state='expired' WHERE state='active' AND expires_at<=?",(now,))

    def reserve(self, task_id, *, actor, version, fence, expected, now, ttl=60):
        self._clock(now)
        if type(ttl) not in (int,float) or not math.isfinite(ttl) or not 1 <= ttl <= 300:
            raise GuardError("invalid TTL")
        if type(expected) is not dict or not 1 <= len(expected) <= 100:
            raise GuardError("invalid write set")
        paths = sorted(canonical_path(p) for p in expected)
        if any(overlaps(a,b) for i,a in enumerate(paths) for b in paths[i+1:]):
            raise GuardError("overlapping paths in one write set")
        with self._tx():
            self._task(task_id,actor,version,fence)
            self._expire(now)
            active = self.conn.execute("""SELECT p.path FROM fixture_write_paths p
                JOIN fixture_write_leases l ON l.lease_id=p.lease_id WHERE l.state='active'""").fetchall()
            history = [r[0] for r in self.conn.execute("SELECT DISTINCT path FROM fixture_revisions")]
            for p in paths:
                if type(expected[p]) is not int or expected[p] < 0 or self.current(p)["generation"] != expected[p]:
                    raise GuardError("revision conflict")
                if any(overlaps(p,r[0]) for r in active):
                    raise GuardError("write lease conflict")
                if any(p != h and p.casefold() == h.casefold() for h in history):
                    raise GuardError("case alias conflict")
                if any(p != h and overlaps(p,h) and self.current(h)["digest"] is not None for h in history):
                    raise GuardError("existing file/descendant conflict")
            cur = self.conn.execute("""INSERT INTO fixture_write_leases(task_id,actor,task_version,task_fence,expires_at,state)
                VALUES(?,?,?,?,?,'active')""",(task_id,actor,version,fence,now+ttl))
            lease = cur.lastrowid
            self.conn.executemany("INSERT INTO fixture_write_paths VALUES(?,?,?)",[(lease,p,expected[p]) for p in paths])
            return lease

    def _lease(self, lease, actor, now):
        self._clock(now)
        if type(lease) is not int:
            raise GuardError("invalid lease")
        row = self.conn.execute("SELECT * FROM fixture_write_leases WHERE lease_id=?",(lease,)).fetchone()
        if row is None or row["state"] != "active" or row["expires_at"] <= now or row["actor"] != actor:
            raise GuardError("inactive or unauthorized write lease")
        self._task(row["task_id"],actor,row["task_version"],row["task_fence"])
        expected = {r["path"]:r["expected_generation"] for r in self.conn.execute(
            "SELECT * FROM fixture_write_paths WHERE lease_id=?",(lease,))}
        if any(self.current(p)["generation"] != g for p,g in expected.items()):
            raise GuardError("revision changed after reservation")
        return row,expected

    def _insert(self,row,path,generation,digest,operation,restored_from=None):
        self.conn.execute("INSERT INTO fixture_revisions VALUES(?,?,?,?,?,?,?,?)",
            (path,generation,digest,operation,restored_from,row["task_id"],row["actor"],row["lease_id"]))

    def _release(self, lease):
        self.conn.execute("UPDATE fixture_write_leases SET state='released' WHERE lease_id=?",(lease,))

    def write(self, lease, *, actor, digests, now):
        # Digests are synthetic artifact references only; no bytes or paths opened.
        if type(digests) is not dict or any(type(d) is not str or re.fullmatch(r"[0-9a-f]{64}",d) is None for d in digests.values()):
            raise GuardError("invalid synthetic digests")
        with self._tx():
            row,expected = self._lease(lease,actor,now)
            if set(digests) != set(expected):
                raise GuardError("write set mismatch")
            for p,g in expected.items():
                current = self.current(p)
                if g and current["operation"] == "quarantine":
                    raise GuardError("quarantined path requires approved restore")
                self._insert(row,p,g+1,digests[p],"write")
            self._release(lease)

    def approve_recovery(self,lease,*,owner,path,operation,restored_from=0,now):
        if owner != self.store.owner or operation not in ("quarantine","restore"):
            raise GuardError("owner approval required")
        path = canonical_path(path)
        if type(restored_from) is not int or (operation == "restore" and restored_from < 1) or (operation == "quarantine" and restored_from != 0):
            raise GuardError("invalid recovery revision")
        with self._tx():
            row = self.conn.execute("SELECT actor FROM fixture_write_leases WHERE lease_id=?",(lease,)).fetchone()
            if row is None:
                raise GuardError("unknown lease")
            _,expected = self._lease(lease,row["actor"],now)
            if set(expected) != {path} or expected[path] < 1:
                raise GuardError("recovery requires one existing path")
            current = self.current(path)
            if operation == "quarantine" and current["digest"] is None:
                raise GuardError("already quarantined")
            if operation == "restore":
                old = self.conn.execute("SELECT digest FROM fixture_revisions WHERE path=? AND generation=?",(path,restored_from)).fetchone()
                if current["digest"] is not None or old is None or old["digest"] is None:
                    raise GuardError("restore cannot overwrite live or missing revision")
            self.conn.execute("INSERT INTO fixture_recovery_permits VALUES(?,?,?,?,?,?,0)",
                (lease,path,operation,expected[path],restored_from,owner))

    def recover(self,lease,*,actor,path,operation,now):
        path = canonical_path(path)
        with self._tx():
            row,expected = self._lease(lease,actor,now)
            permit = self.conn.execute("SELECT * FROM fixture_recovery_permits WHERE lease_id=? AND path=? AND operation=?",
                (lease,path,operation)).fetchone()
            if (set(expected) != {path} or permit is None or permit["consumed"]
                    or permit["approver"] != self.store.owner or permit["generation"] != expected[path]):
                raise GuardError("exact unconsumed approval required")
            current = self.current(path)
            digest = None
            restored_from = None
            if operation == "restore":
                restored_from = permit["restored_from"]
                old = self.conn.execute("SELECT digest FROM fixture_revisions WHERE path=? AND generation=?",(path,restored_from)).fetchone()
                if current["digest"] is not None or old is None or old["digest"] is None:
                    raise GuardError("restore conflict")
                digest = old["digest"]
            elif operation != "quarantine" or current["digest"] is None:
                raise GuardError("quarantine conflict")
            self._insert(row,path,expected[path]+1,digest,operation,restored_from)
            self.conn.execute("UPDATE fixture_recovery_permits SET consumed=1 WHERE lease_id=? AND path=? AND operation=?",
                (lease,path,operation))
            self._release(lease)
            return self.current(path)
