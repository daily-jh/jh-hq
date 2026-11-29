#!/usr/bin/env python3
"""층별 오피스 무대(.hq-frame)만 캡처 — 배치 반복 검수용.

usage: python3 work/shot.py 3f 1f 2f [--dsf 2] [--out work/shots] [--tag name]
"""
from __future__ import annotations

import functools
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1] / "work" / "pickle-hq-v3-plush"
ROOT = Path(__file__).resolve().parents[1]


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve(directory: Path, port: int) -> ThreadingHTTPServer:
    srv = ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Quiet, directory=str(directory)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def main() -> int:
    args = [a for a in sys.argv[1:]]
    dsf = 2
    if "--dsf" in args:
        dsf = float(args[args.index("--dsf") + 1])
        del args[args.index("--dsf"):args.index("--dsf") + 2]
    out = ROOT / "work" / "shots"
    if "--out" in args:
        out = Path(args[args.index("--out") + 1])
        del args[args.index("--out"):args.index("--out") + 2]
    tag = ""
    if "--tag" in args:
        tag = args[args.index("--tag") + 1]
        del args[args.index("--tag"):args.index("--tag") + 2]
    floors = [a for a in args if a in ("1f", "2f", "3f", "building")] or ["3f"]
    out.mkdir(parents=True, exist_ok=True)

    srv = serve(ROOT, 8791)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            for floor in floors:
                ctx = browser.new_context(viewport={"width": 1536, "height": 900}, device_scale_factor=dsf)
                ctx.add_init_script("try{localStorage.setItem('hq-mood','day');localStorage.setItem('hq-motion','low');}catch(e){}")
                page = ctx.new_page()
                errs = []
                page.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
                page.goto("http://127.0.0.1:8791/index.html", wait_until="load")
                page.wait_for_timeout(1400)
                page.evaluate("""(f) => {
                    const b = document.querySelector('.hq-tab[data-floor="' + f + '"]');
                    if (b) b.click();
                }""", floor)
                page.wait_for_timeout(1800)
                page.evaluate("""() => {
                    const b = document.querySelector('.hq-mood__btn[data-mood="day"]');
                    if (b) b.click();
                }""")
                page.wait_for_timeout(900)
                path = out / f"stage-{floor}{tag}.png"
                page.locator(".hq-frame").screenshot(path=str(path))
                print(path, "console", len(errs), errs[:2])
                ctx.close()
            browser.close()
    finally:
        srv.shutdown()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
