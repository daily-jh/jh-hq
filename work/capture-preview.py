#!/usr/bin/env python3
"""JH-HQ V3 플뤄시 프리뷰 실화면 재캡처 — docs/v3-plush-preview + downloads/v3-plush-preview.

usage: python3 work/capture-preview.py [outdir ...]
"""
from __future__ import annotations

import functools
import json
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUT = [ROOT / "docs" / "v3-plush-preview", Path("/workspace/downloads/v3-plush-preview")]

SHOTS = [
    # name, floor, w, h, mode(local), extra
    ("pc-1f-day", "1f", 1536, 900, "local", {}),
    ("pc-2f-day", "2f", 1536, 900, "local", {}),
    ("pc-3f-day", "3f", 1536, 900, "local", {}),
    ("pc-3f-night", "3f", 1536, 900, "local", {"mood": "night"}),
    ("pc-3f-meeting-walk", "3f", 1536, 900, "local", {"demo": True}),
    ("pc-3f-motion-off", "3f", 1536, 900, "local", {"motion_off": True}),
    ("pc-legacy-3f", "3f", 1536, 900, "legacy", {}),
    ("mobile-1f-day", "1f", 390, 844, "local", {}),
    ("mobile-3f-day", "3f", 390, 844, "local", {}),
]


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve(directory: Path, port: int) -> ThreadingHTTPServer:
    srv = ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Quiet, directory=str(directory)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def main() -> int:
    outs = [Path(a) for a in sys.argv[1:]] or DEFAULT_OUT
    for o in outs:
        o.mkdir(parents=True, exist_ok=True)
    report = []
    srv = serve(ROOT, 8791)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            for name, floor, w, h, mode, extra in SHOTS:
                ctx = browser.new_context(viewport={"width": w, "height": h},
                                          device_scale_factor=2 if w < 600 else 1)
                pg = ctx.new_page()
                errs, https = [], []
                pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
                pg.on("response", lambda r: https.append({"url": r.url, "status": r.status})
                      if r.status >= 400 else None)
                url = "http://127.0.0.1:8791/index.html" + ("?office=legacy" if mode == "legacy" else "")
                pg.goto(url, wait_until="load")
                pg.wait_for_timeout(1500)
                pg.evaluate("""(f) => {
                    const b = document.querySelector('.hq-tab[data-floor="' + f + '"]');
                    if (b) b.click();
                }""", floor)
                pg.wait_for_timeout(2000)
                pg.evaluate("""(m) => {
                    const b = document.querySelector('.hq-mood__btn[data-mood="' + m + '"]');
                    if (b) b.click();
                }""", extra.get("mood", "day"))
                pg.wait_for_timeout(700)
                if extra.get("motion_off"):
                    for _ in range(2):
                        pg.evaluate("() => document.querySelector('.hq-motion').click()")
                        pg.wait_for_timeout(400)
                if extra.get("demo"):
                    pg.evaluate("""() => {
                        const b = document.getElementById('demoBtn');
                        if (b) b.click();
                    }""")
                    pg.wait_for_timeout(2200)
                pg.wait_for_timeout(600)
                paths = []
                for out in outs:
                    path = out / f"{name}.png"
                    pg.screenshot(path=str(path), full_page=False)
                    paths.append(path)
                report.append({
                    "name": name, "path": "index.html", "size": [w, h],
                    "shot": str(paths[0]), "bytes": paths[0].stat().st_size,
                    "console_errors": errs, "http_errors": https,
                })
                print(name, "console", len(errs), "http", len(https))
                ctx.close()
            browser.close()
    finally:
        srv.shutdown()
    for out in outs:
        (out / "capture-report.json").write_text(
            json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
