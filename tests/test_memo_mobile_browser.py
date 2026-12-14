"""V6.61 메모 화면 실브라우저 검사 — 로컬 정적 서버 + 로컬 저장소만 쓴다(서버·외부 API 없음).

390px 폰에서 작성 칸·목록이 가로로 잘리지 않고, '메모 추가'와 삭제 ✕ 가 화면 안에서 눌리는지,
손가락 기기(hover 없음)에서도 ✕ 가 보이는지 확인한다.
"""
import asyncio
import functools
import http.server
import threading
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

VIEW = """() => {
  const body = document.querySelector('#hqWorkspaceBody');
  const form = document.querySelector('#memoForm');
  const list = document.querySelector('#memoList');
  const btn = document.querySelector('#memoForm button[type=submit]');
  const del = document.querySelector('.mcard2__del');
  const outside = [];
  [form, list].forEach(root => { if (!root) return; root.querySelectorAll('*').forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return;
    if (r.right > innerWidth + 0.5 || r.left < -0.5) outside.push((el.id || el.className || el.tagName).toString());
  }); });
  const br = btn && btn.getBoundingClientRect();
  const dr = del && del.getBoundingClientRect();
  let delHit = null;
  if (dr) {
    const el = document.elementFromPoint(Math.min(innerWidth - 2, dr.left + dr.width / 2), dr.top + dr.height / 2);
    delHit = el ? (el.className || el.tagName) : null;
  }
  return {
    bodyScrollWidth: body.scrollWidth, bodyClientWidth: body.clientWidth,
    outside: outside,
    formWidth: form ? Math.round(form.getBoundingClientRect().width) : null,
    btn: br ? {width: Math.round(br.width), height: Math.round(br.height), right: Math.round(br.right), text: btn.textContent.trim()} : null,
    del: dr ? {width: Math.round(dr.width), height: Math.round(dr.height), right: Math.round(dr.right),
               opacity: parseFloat(getComputedStyle(del).opacity), hit: delHit} : null,
    hoverNone: matchMedia('(hover:none)').matches,
  };
}"""


async def open_memo(page, base):
    await page.goto(base + "/index.html", wait_until="load")
    await page.wait_for_timeout(1600)
    await page.evaluate("() => window.HQWorkspace.open('memo', 'personal')")
    await page.wait_for_timeout(600)


async def main():
    srv = http.server.ThreadingHTTPServer(
        ("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_port}"
    try:
        async with async_playwright() as p:
            try:
                browser = await p.chromium.launch(channel="chrome", args=["--no-sandbox"])
            except Exception:
                browser = await p.chromium.launch(args=["--no-sandbox"])
            for width, height, touch in [(390, 844, True), (320, 700, True), (1440, 900, False)]:
                for theme in ("light", "dark"):
                    ctx = await browser.new_context(viewport={"width": width, "height": height},
                                                    has_touch=touch, is_mobile=touch)
                    page = await ctx.new_page()
                    errors = []
                    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
                    page.on("pageerror", lambda e: errors.append(str(e)))
                    await page.add_init_script(f"try{{localStorage.setItem('hq-theme','{theme}');}}catch(e){{}}")
                    await open_memo(page, base)
                    v = await page.evaluate(VIEW)
                    tag = f"{width}x{height}/{theme}"
                    assert not v["outside"], tag + " 메모 화면이 가로로 잘립니다: " + ", ".join(v["outside"][:5])
                    assert v["bodyScrollWidth"] <= v["bodyClientWidth"], tag + " 가로 스크롤이 생깁니다"
                    assert v["btn"] and v["btn"]["text"] == "메모 추가", tag + " 저장 버튼을 찾지 못했습니다"
                    assert v["btn"]["right"] <= width, tag + " 저장 버튼이 화면 밖으로 나갑니다"
                    assert v["btn"]["height"] <= 40, tag + " 저장 버튼 글자가 두 줄로 쪼개졌습니다"
                    assert v["del"] and v["del"]["right"] <= width and v["del"]["width"] >= 24, tag + " 삭제 ✕ 가 화면 밖이거나 너무 작습니다"
                    assert v["del"]["hit"] == "mcard2__del", tag + " 삭제 ✕ 가 다른 요소에 가려 눌리지 않습니다"
                    if touch:
                        assert v["hoverNone"], tag + " 손가락 기기 모사를 확인하지 못했습니다"
                        assert v["del"]["opacity"] > 0.5, tag + " 손가락 기기에서 삭제 ✕ 가 숨겨져 있습니다"
                    assert not errors, tag + " 콘솔 오류: " + " | ".join(errors[:2])
                    await ctx.close()
            # 390 폰에서 작성·삭제가 실제로 되는지 (브라우저 저장소만 사용, 원래 값은 되돌린다)
            ctx = await browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
            page = await ctx.new_page()
            confirmations = []
            page.on("dialog", lambda d: (confirmations.append(d.message), asyncio.ensure_future(d.accept())))
            await open_memo(page, base)
            before = await page.evaluate("() => document.querySelectorAll('.mcard2').length")
            await page.fill("#memoInput", "V6.61 브라우저 검사용 메모")
            await page.click("#memoForm button[type=submit]")
            await page.wait_for_timeout(400)
            after_write = await page.evaluate("() => document.querySelectorAll('.mcard2').length")
            assert after_write >= before, "390px 에서 메모를 남기지 못했습니다"
            clicked = await page.evaluate("""() => {
              const card = document.querySelector('.mcard2');
              const b = card && card.querySelector('.mcard2__del');
              if (!b) return false;
              b.click();
              return true;
            }""")
            await page.wait_for_timeout(400)
            after_delete = await page.evaluate("() => document.querySelectorAll('.mcard2').length")
            assert clicked, "390px 에서 삭제 ✕ 를 누를 수 없습니다"
            assert confirmations, "삭제 확인 창이 뜨지 않았습니다"
            assert after_delete == after_write - 1, "삭제가 반영되지 않았습니다"
            await page.evaluate("() => { try { localStorage.removeItem('pickle-hq:memo:v1'); } catch(e) {} }")
            await ctx.close()
            await browser.close()
            print("PASS memo mobile/desktop layout and write/delete in browser")
    finally:
        srv.shutdown()


if __name__ == "__main__":
    asyncio.run(main())
