#!/usr/bin/env python3
"""office/workspace 인덱스 생성기.

브라우저는 office/workspace/*.md 를 직접 읽을 수 없으므로(디렉터리 목록 API 없음),
파일의 frontmatter·해시·크기를 JSON 한 장으로 모아 둔다. 결재함·보고함은 이 인덱스를
정적 카탈로그로 쓰고, 서버 /api/reports 가 살아 있으면 서버 응답을 우선한다.

사용:  python3 tools/build-workspace-index.py
"""
import hashlib
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WS = ROOT / "office" / "workspace"
STAGES = ["01_inbox", "02_in_progress", "03_approval_queue", "04_archive"]
STAGE_LABEL = {
    "01_inbox": "접수",
    "02_in_progress": "진행",
    "03_approval_queue": "결재 대기",
    "04_archive": "보관",
}


def frontmatter(text):
    if not text.startswith("---"):
        return {}, text
    end = text.find("\n---", 3)
    if end < 0:
        return {}, text
    head = text[3:end].strip("\n")
    body = text[end + 4:]
    out = {}
    for line in head.splitlines():
        if ":" not in line or line.strip().startswith("#"):
            continue
        k, v = line.split(":", 1)
        v = v.strip().strip('"').strip("'")
        out[k.strip()] = None if v in ("null", "~", "") else v
    return out, body


def git_time(path: Path):
    try:
        r = subprocess.run(
            ["git", "log", "-1", "--format=%cI", "--", str(path.relative_to(ROOT))],
            cwd=ROOT, capture_output=True, text=True, timeout=10,
        )
        return r.stdout.strip() or None
    except Exception:
        return None


def main():
    items = []
    for stage in STAGES:
        for path in sorted((WS / stage).glob("*.md")):
            if path.name.lower() == "readme.md":
                continue
            raw = path.read_bytes()
            text = raw.decode("utf-8", "replace")
            fm, body = frontmatter(text)
            rel = path.relative_to(ROOT).as_posix()
            title = fm.get("title") or path.stem
            items.append({
                "id": "%s:%s" % (fm.get("task_id") or path.stem, fm.get("version") or "v1"),
                "task_id": fm.get("task_id") or path.stem,
                "title": title,
                "version": fm.get("version") or "v1",
                "owner": fm.get("owner"),
                "reviewer": fm.get("reviewer"),
                "approver": fm.get("approver"),
                "stage": stage,
                "stage_label": STAGE_LABEL[stage],
                "path": rel,
                "bytes": len(raw),
                "sha256": hashlib.sha256(raw).hexdigest(),
                "approved_at": fm.get("approved_at"),
                "return_reason": fm.get("return_reason"),
                "committed_at": git_time(path),
                "headline": next((ln.strip("# ").strip() for ln in body.splitlines() if ln.strip()), ""),
            })
    doc = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "source": "office/workspace",
        "pipeline": STAGES,
        "stage_labels": STAGE_LABEL,
        "security": {
            "publicRepo": "비공개 원본·대표 자료는 공개 GitHub 에 올리지 않는다. 이 인덱스는 파일명·해시만 담는다.",
            "googleAccount": "개인 계정 3daily89@gmail.com 만 허용. 기관 계정 3daily89@osgwc.or.kr 은 접근·업로드·공유 금지.",
            "upload": "서버 업로드 API(/api/artifacts)는 아직 미구현이다. docs/aws-server-upgrade-guide.md 참고.",
        },
        "items": items,
    }
    out = WS / "index.json"
    out.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("wrote", out.relative_to(ROOT), "items:", len(items))


if __name__ == "__main__":
    main()
