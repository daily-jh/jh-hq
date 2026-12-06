"""Isolated real Chrome fixture for ssalmuk. No live requests."""
import asyncio
import functools
import http.server
import threading
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]
HTML = """<!doctype html><html lang="ko" data-theme="light"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/css/styles.css">
<style>html,body{height:auto;overflow:auto}#host{padding:10px;min-width:0}</style>
<div id="host"></div><script src="/js/daily-room-v3.js"></script>
<script>
window.sent=[];
window.reader={actor:'jihun',role:'owner',can_write:true,can_write_summary:true};
window.report={key:'ssalmuk',headline:'fixture',updated_at:new Date().toISOString(),
 metric_updated_at:{today_points:new Date().toISOString(),month_points:new Date().toISOString()},
 metrics:{today_points:120,month_points:2500,joined_panels:2,total_panels:3,events_applied:4,withdrawable_panels:['가상패널']},
 details:{panels:[{name:'가상패널',status:'완료',points:500,threshold:500},{name:'패널 B',status:'대기',points:100,threshold:500}],
 events:[{title:'가상 행사',prize:'상품권',announce:'2026-12-15'},{title:'<img src=x onerror=alert(1)>',prize:'가상',announce:null}]}};
window.client={whoami:async()=>reader,contract:async()=>({categories:[{key:'ssalmuk',label:'쌀먹 현황',owner:'pickle1'}]}),
 getSummary:async()=>({summary:{categories:[report],actions:[]},reader}),getMessages:async()=>({messages:[],reader})};
window.mount=()=>{if(window.tab)tab.destroy();window.tab=HQDailyRoom.mountTab(document.getElementById('host'),
 {client:client,pollMs:999999,onSsalmukRun:async(cmd)=>{sent.push(cmd);return {id:'fixture-1'};}});};
mount();
</script></html>"""

class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        if self.path == "/fixture":
            data=HTML.encode()
            self.send_response(200)
            self.send_header("Content-Type","text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(data)
        else: super().do_GET()

async def main():
    srv=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(ROOT)))
    threading.Thread(target=srv.serve_forever,daemon=True).start()
    base=f"http://127.0.0.1:{srv.server_port}"
    try:
        async with async_playwright() as p:
            browser=await p.chromium.launch(channel="chrome",args=["--no-sandbox"])
            for width in (390,1280):
                page=await browser.new_page(viewport={"width":width,"height":900})
                errors=[]
                page.on("pageerror",lambda e:errors.append(str(e)))
                await page.route("**/*",lambda route:route.continue_() if route.request.url.startswith(base+"/") else route.abort())
                await page.goto(base+"/fixture")
                card=page.locator(".hqd-ss")
                btn=card.locator("button")
                await btn.wait_for()
                await page.wait_for_function("!document.querySelector('.hqd-ss-run').disabled")
                assert "120 P" in await card.inner_text()
                assert "2,500 P" in await card.inner_text()
                assert "출금 기준 도달" in await card.inner_text()
                assert "2026-12-15" in await card.inner_text()
                assert await card.locator("progress").count()==2
                assert await card.locator("progress").first.get_attribute("value")=="100"
                assert await card.locator("img").count()==0
                for theme in ("light","dark"):
                    await page.evaluate("(t)=>document.documentElement.dataset.theme=t",theme)
                    assert await card.evaluate("(e)=>e.scrollWidth<=e.clientWidth+1"),(width,theme)
                    assert await btn.evaluate("(e)=>e.getBoundingClientRect().height>=44")
                await page.evaluate("report.metric_updated_at.today_points='2000-01-01T00:00:00Z';tab.refresh()")
                await page.wait_for_function("document.querySelector('.hqd-ss-tiles').textContent.includes('미보고')")
                await btn.click()
                await page.wait_for_function("document.querySelector('.hqd-ss').textContent.includes('fixture-1')")
                assert await page.evaluate("sent.length===1&&sent[0]===HQDailyRoom.SSALMUK_COMMAND")
                assert await btn.is_disabled()
                await page.evaluate("reader={actor:'pickle2',role:'report_subject',can_write:true};mount()")
                await page.wait_for_function("tab.room.state.summaryOk")
                assert await btn.is_disabled()
                await page.evaluate("reader={actor:'jihun',role:'owner',can_write:true};client.getSummary=async()=>{throw Error('offline')};mount()")
                await page.wait_for_function("tab.room.state.connection==='offline'")
                assert await btn.is_disabled()
                assert "미보고" in await card.inner_text()
                assert not errors,errors
                await page.close()
            await browser.close()
    finally:
        srv.shutdown()
    print("ssalmuk real Chrome fixture: 390/1280px, light/dark, ACL, request, escaping, offline passed")

if __name__=="__main__": asyncio.run(main())
