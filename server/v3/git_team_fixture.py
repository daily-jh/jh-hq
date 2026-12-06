"""Offline Git worktree and TEAM planning fixtures, never a production executor.

Owns a freshly created local repository; no caller-supplied repository,
remote, credentials, shell, provider, or real files. Not an OS sandbox.
A successful candidate is not permission to merge or execute an AI.
"""
from dataclasses import dataclass
from hashlib import sha256
import os
from pathlib import Path
import re
import subprocess
import tempfile
from .ops_efficiency import canonical_path, overlaps, ACCOUNTS


class TeamError(Exception):
    pass


class FixtureGit:
    def __init__(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="jhq-git-fixture-")
        self.root = Path(self._tmp.name)
        self.repo = self.root / "repo"
        self.repo.mkdir()
        home = self.root / "home"
        home.mkdir()
        self.env = {"PATH": os.defpath, "HOME": str(home), "XDG_CONFIG_HOME": str(home),
                    "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
                    "GIT_TERMINAL_PROMPT": "0", "GIT_ALLOW_PROTOCOL": "",
                    "GIT_AUTHOR_NAME": "Fixture", "GIT_AUTHOR_EMAIL": "fixture@example.invalid",
                    "GIT_COMMITTER_NAME": "Fixture", "GIT_COMMITTER_EMAIL": "fixture@example.invalid",
                    "LC_ALL": "C"}
        self.jobs = {}
        self._git(self.repo, "init", "-b", "main")
        (self.repo / "a.txt").write_bytes(b"fixture A\n")
        (self.repo / "b.txt").write_bytes(b"fixture B\n")
        self._git(self.repo, "add", "--", "a.txt", "b.txt")
        self._git(self.repo, "commit", "-m", "synthetic base")
        self.base = self._git(self.repo, "rev-parse", "HEAD").decode().strip()

    def close(self):
        self._tmp.cleanup()

    def _git(self, cwd, *args):
        if self.root not in cwd.resolve().parents:
            raise TeamError("fixture workspace only")
        p = subprocess.run(["git","-c","core.hooksPath="+os.devnull,
                            "-c","commit.gpgsign=false","-c","protocol.allow=never",*args],
                           cwd=cwd,env=self.env,stdin=subprocess.DEVNULL,
                           stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=15,check=False)
        if p.returncode:
            raise TeamError("fixture git command failed: "+args[0])
        return p.stdout

    def create(self, job_id, paths):
        if type(job_id) is not str or re.fullmatch(r"[a-z0-9][a-z0-9-]{0,39}",job_id) is None:
            raise TeamError("invalid job id")
        if job_id in self.jobs or type(paths) not in (tuple,list) or not 1 <= len(paths) <= 8:
            raise TeamError("invalid or duplicate worktree")
        clean = tuple(sorted(canonical_path(p) for p in paths))
        if any(overlaps(a,b) for i,a in enumerate(clean) for b in clean[i+1:]):
            raise TeamError("overlap within write set")
        if any(overlaps(p,q) for p in clean for j in self.jobs.values() for q in j["paths"]):
            raise TeamError("another fixture job reserves this path")
        # No arbitrary fixture paths outside the two known base files.
        if not set(clean) <= {"a.txt","b.txt"}:
            raise TeamError("only known synthetic fixture files")
        path = self.root / ("work-"+job_id)
        ref = "job/"+job_id
        self._git(self.repo,"worktree","add","-b",ref,str(path),self.base)
        self.jobs[job_id] = {"path":path,"ref":ref,"paths":clean,"candidate":None}
        return path

    def write(self,job_id,path,content):
        j = self.jobs[job_id]
        path = canonical_path(path)
        if path not in j["paths"] or j["candidate"] is not None:
            raise TeamError("unreserved or finalized path")
        # Known synthetic payloads only, no documents or user data.
        if content not in (b"fixture change A\n",b"fixture change B\n"):
            raise TeamError("synthetic payload required")
        target = j["path"]/path
        if target.is_symlink() or not target.is_file() or target.resolve().parent != j["path"]:
            raise TeamError("unsafe fixture path")
        target.write_bytes(content)

    def commit(self,job_id):
        j = self.jobs[job_id]
        path = j["path"]
        if j["candidate"] is not None:
            raise TeamError("already finalized")
        if self._git(path,"symbolic-ref","--short","HEAD").decode().strip() != j["ref"] or self._git(path,"rev-parse","HEAD").decode().strip() != self.base:
            raise TeamError("branch or base changed")
        self._git(path,"add","-A")
        changed = self._git(path,"diff","--cached","--name-only","--no-renames","-z").decode().split("\x00")
        changed = {p for p in changed if p}
        if not changed or not changed <= set(j["paths"]):
            raise TeamError("empty or unauthorized candidate changes")
        for p in changed:
            f=path/p
            if f.is_symlink() or not f.is_file() or f.read_bytes() not in (b"fixture change A\n",b"fixture change B\n"):
                raise TeamError("non-fixture candidate")
        self._git(path,"commit","-m","synthetic candidate")
        candidate = self._git(path,"rev-parse","HEAD").decode().strip()
        if self._git(self.repo,"rev-parse","refs/heads/main").decode().strip() != self.base:
            raise TeamError("fixture main changed")
        j["candidate"] = candidate
        return {"commit":candidate,"paths":tuple(sorted(changed)),"base":self.base}

    def integrate(self,job_ids,*,expected_base,approved=False):
        """Build a local integration candidate, never mutate fixture main."""
        if approved is not True or expected_base != self.base or type(job_ids) not in (tuple,list):
            raise TeamError("fixture approval and exact base required")
        if not 1 <= len(job_ids) <= 2 or len(set(job_ids)) != len(job_ids):
            raise TeamError("invalid candidate set")
        if self._git(self.repo,"rev-parse","refs/heads/main").decode().strip() != expected_base:
            raise TeamError("stale base")
        jobs = [self.jobs[k] for k in job_ids]
        for j in jobs:
            if not j["candidate"] or self._git(self.repo,"rev-parse","refs/heads/"+j["ref"]).decode().strip() != j["candidate"]:
                raise TeamError("candidate not finalized or changed")
        path = self.root/"integration"
        if path.exists():
            raise TeamError("one integration fixture only")
        self._git(self.repo,"worktree","add","-b","integration",str(path),expected_base)
        for j in jobs:
            self._git(path,"cherry-pick",j["candidate"])
        if self._git(self.repo,"rev-parse","refs/heads/main").decode().strip() != expected_base:
            raise TeamError("fixture main changed")
        return self._git(path,"rev-parse","HEAD").decode().strip()


@dataclass(frozen=True)
class Step:
    id: str
    account: str
    dependencies: tuple
    paths: tuple
    budget_units: int


def team_ready(steps, states, *, approved=False, reserved_budget=0, concurrency=2):
    """Deterministic TEAM eligibility only; not a claim or budget reservation.

    States are supplied by a trusted fixture authority. VERIFIED means
    independently verified result, not ACK or a worker's self-report.
    """
    if approved is not True:
        return ()
    if (type(steps) not in (tuple,list) or not 1 <= len(steps) <= 4
            or type(concurrency) is not int or not 1 <= concurrency <= 2
            or type(reserved_budget) is not int or reserved_budget < 0):
        raise TeamError("invalid team envelope")
    ids = {}
    for s in steps:
        if (type(s) is not Step or type(s.id) is not str or re.fullmatch(r"[a-z0-9-]{1,40}",s.id) is None
                or s.id in ids or s.account not in ACCOUNTS or type(s.dependencies) is not tuple
                or type(s.paths) is not tuple or len(s.paths)>8
                or type(s.budget_units) is not int or s.budget_units < 1):
            raise TeamError("invalid step")
        for p in s.paths:
            canonical_path(p)
        if any(overlaps(a,b) for i,a in enumerate(s.paths) for b in s.paths[i+1:]):
            raise TeamError("overlap within step")
        ids[s.id]=s
    if type(states) is not dict or set(states)!=set(ids) or any(v not in ("QUEUED","RUNNING","VERIFIED","BLOCKED","UNKNOWN") for v in states.values()):
        raise TeamError("unknown step state")
    for s in steps:
        if any(type(d) is not str or d not in ids or d==s.id for d in s.dependencies) or len(set(s.dependencies))!=len(s.dependencies):
            raise TeamError("invalid dependency")
    visiting,done=set(),set()
    def visit(k):
        if k in visiting:
            raise TeamError("cycle")
        if k in done:
            return
        visiting.add(k)
        for d in ids[k].dependencies:
            visit(d)
        visiting.remove(k)
        done.add(k)
    for k in ids:
        visit(k)
    if sum(s.budget_units for s in steps)>reserved_budget:
        return ()
    # An unknown prior execution blocks new dispatch for the whole fixture plan.
    if "UNKNOWN" in states.values():
        return ()
    active=[s for s in steps if states[s.id]=="RUNNING"]
    if len(active)>concurrency:
        raise TeamError("active concurrency exceeded")
    ready=[]
    for s in sorted(steps,key=lambda x:x.id):
        if len(active)+len(ready)>=concurrency:
            break
        if states[s.id]!="QUEUED" or any(states[d]!="VERIFIED" for d in s.dependencies):
            continue
        if any(s.account==a.account or any(overlaps(p,q) for p in s.paths for q in a.paths) for a in active+ready):
            continue
        ready.append(s)
    return tuple(s.id for s in ready)
