"""V6.25 durable pull-only delivery receipts, not a task ledger or worker.

Install schema explicitly before enabling. Use the same connection and atomic
transaction as the real task mutation. No model calls, remote sends or claims.
A receipt means the assigned account saw an invitation, NOT task ACK/RUNNING.
"""
from dataclasses import dataclass
from contextlib import contextmanager
import re
from .delegation_policy import Identity, ACCOUNTS, PENDING
from . import db

KEY = re.compile(r"msg:hq:[1-9][0-9]{0,19}(?::item:[a-z0-9][a-z0-9_-]{0,47})?\Z")
TID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}\Z")
MAX_INT = 2**63-1
SCHEMA = """
CREATE TABLE IF NOT EXISTS v6_delivery_receipts(
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key TEXT NOT NULL,
  task_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version>=1),
  account TEXT NOT NULL,
  role TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('handoff_pending','manual_required')),
  created_at INTEGER NOT NULL,
  seen_at INTEGER,
  superseded INTEGER NOT NULL DEFAULT 0 CHECK(superseded IN (0,1)),
  UNIQUE(source_key,version)
);
CREATE INDEX IF NOT EXISTS v6_delivery_inbox
ON v6_delivery_receipts(account, superseded, seen_at, seq);
"""

@dataclass(frozen=True)
class Current:
    task_id: str
    source_key: str
    version: int
    account: str
    role: str
    status: str
    visible: bool = False  # server-authoritative ACL incl. source visibility

def install(conn):
    if conn.in_transaction:
        raise RuntimeError("install outside transaction")
    conn.executescript(SCHEMA)

def _valid(c):
    return (isinstance(c,Current) and type(c.task_id) is str
            and TID.fullmatch(c.task_id) and type(c.source_key) is str
            and KEY.fullmatch(c.source_key) and type(c.version) is int
            and 1<=c.version<=MAX_INT and c.account in ACCOUNTS
            and type(c.role) is str and c.visible is True and c.status in PENDING)

def _actor(identity):
    return (isinstance(identity,Identity) and identity.credential=="role_key"
            and identity.role=="agent" and identity.actor in ACCOUNTS)

def _clock(now):
    if type(now) is not int or not 0<=now<=MAX_INT: raise ValueError("invalid clock")

@contextmanager
def _read_snapshot(conn):
    # Deferred read snapshot; frequent inbox polls must not reserve write locks.
    conn.execute('BEGIN')
    try:
        yield
        conn.execute('COMMIT')
    except BaseException:
        if conn.in_transaction: conn.execute('ROLLBACK')
        raise

class Delivery:
    def __init__(self,conn,resolve):
        self.conn=conn
        # resolve(source_key, actor) returns current authoritative task AND ACL;
        # must use this same connection/transaction. Never accept it from client.
        self.resolve=resolve

    def enqueue(self,source_key,account,mode,now):
        """Join the task write transaction; no commit inside this function."""
        if not self.conn.in_transaction: raise RuntimeError("task transaction required")
        _clock(now)
        c=self.resolve(source_key,account)
        if not _valid(c) or c.source_key!=source_key or c.account!=account:
            raise ValueError("unverified assignment")
        if mode not in ("handoff_pending","manual_required"): raise ValueError("invalid mode")
        prior=self.conn.execute("SELECT seq,task_id,account,role,mode,superseded FROM v6_delivery_receipts WHERE source_key=? AND version=?",(source_key,c.version)).fetchone()
        if prior:
            if tuple(prior[1:])!=(c.task_id,c.account,c.role,mode,0):
                raise ValueError("delivery version conflict")
            return prior[0]
        latest=self.conn.execute("SELECT MAX(version) FROM v6_delivery_receipts WHERE source_key=?",(source_key,)).fetchone()[0]
        if latest is not None and latest>=c.version: raise ValueError("stale delivery version")
        self.conn.execute("UPDATE v6_delivery_receipts SET superseded=1 WHERE source_key=? AND superseded=0",(source_key,))
        return self.conn.execute("INSERT INTO v6_delivery_receipts(source_key,task_id,version,account,role,mode,created_at) VALUES(?,?,?,?,?,?,?)",
            (source_key,c.task_id,c.version,c.account,c.role,mode,now)).lastrowid

    def _current(self,row,actor):
        c=self.resolve(row[1],actor)
        return (_valid(c) and c.account==actor and
                (c.source_key,c.task_id,c.version,c.role)==(row[1],row[2],row[3],row[4]))

    def inbox(self,identity,limit=30,after=0):
        """Repeated reads are safe; unacknowledged invitations remain pending.
        Cursor is scan pagination, not a durable delivery watermark. Start at
        zero every new scan. No writes on poll, and no title/content returned.
        """
        if not _actor(identity): raise PermissionError("role key required")
        if type(limit) is not int or not 1<=limit<=100 or type(after) is not int or not 0<=after<=MAX_INT:
            raise ValueError("invalid pagination")
        with _read_snapshot(self.conn):
            rows=self.conn.execute("SELECT seq,source_key,task_id,version,role,mode FROM v6_delivery_receipts WHERE account=? AND superseded=0 AND seen_at IS NULL AND seq>? ORDER BY seq LIMIT ?",
                (identity.actor,after,limit+1)).fetchall()
            page=rows[:limit]
            items=[dict(seq=r[0],source_key=r[1],task_id=r[2],version=r[3],role=r[4],delivery=r[5],execution_allowed=False)
                   for r in page if self._current(r,identity.actor)]
            return dict(items=items,next_after=page[-1][0] if len(rows)>limit else None,
                        execution_allowed=False)

    def seen(self,identity,seq,version,now):
        if not _actor(identity): raise PermissionError("role key required")
        _clock(now)
        if type(seq) is not int or not 1<=seq<=MAX_INT or type(version) is not int or not 1<=version<=MAX_INT:
            raise ValueError("invalid receipt")
        with db.transaction(self.conn):
            row=self.conn.execute("SELECT seq,source_key,task_id,version,role,mode,seen_at FROM v6_delivery_receipts WHERE seq=? AND account=? AND superseded=0",
                (seq,identity.actor)).fetchone()
            if row is None or row[3]!=version or not self._current(row,identity.actor):
                return dict(state="not_current",execution_allowed=False)
            if row[6] is None:
                self.conn.execute("UPDATE v6_delivery_receipts SET seen_at=? WHERE seq=? AND seen_at IS NULL",(now,seq))
            return dict(state="delivery_seen",execution_allowed=False)
