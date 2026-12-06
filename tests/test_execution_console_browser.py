"""Real Chromium browser, only synthetic state, isolated local HTML harness.
Uses installed Google Chrome on GitHub's standard Ubuntu runner.
Does not access live server, user records, credentials or providers.
"""
import asyncio
import functools
import http.server
import threading
from pathlib import Path
from playwright.async_api import async_playwright

ROOT=Path(__file__).resolve().parents[1]
HTML="""<!doctype html><html lang=ko data-theme=light><meta charset=utf-8>
<meta name=viewport content="width=device-width,initial-scale=1">
<link rel=stylesheet href="/css/v6-ai-report.css"><link rel=stylesheet href="/css/v6-execution-console.css"><link rel="stylesheet" href="/css/v6-usage-collab.css">
<style>html,body{margin:0;font:16px Arial,sans-serif}html[data-theme=dark]{--g-surface:#20242b;--g-fill:#2a3038;--g-label:#f3f4f6;--g-label2:#bfc8d4;--g-sep:#424852;background:#15191f;color:#f3f4f6}#viewAireport{width:100%;box-sizing:border-box;padding:12px}#airBody{min-width:0}</style>
<section id=viewAireport><div id=airBody></div></section><div id=hqSingleOffice style="position:relative;height:340px"></div>
<link rel=stylesheet href="/css/hq-work-status-v68.css"><script>
window.HQOfficeAssignments={source:()=>'server',jobs:()=>({gpt:[{doing:true}]}),account:()=>true};
window.HQOfficeV6Scene={actors:[{id:'gpt',name:'GPT'}]};window.HQWorkspace={open:(view,scope)=>{window.opened=[view,scope]}};
</script>
<script>
window.HQDB={getMode:()=>window.mode,getConnectionGeneration:()=>window.gen,getStatus:()=>({snapshotFresh:window.fresh}),
officeRequest:(method,path)=>{window.calls.push([method,path]);if(method!=='GET')throw Error('write forbidden');
if(path==='/api/v6/session-observations')return Promise.resolve({status:'observed',observed_at:Math.floor(Date.now()/1000),execution_authority:false,accounts:[{account:'gpt',working:0,permission_wait:1,idle:0,unknown:0,ended:0}]});
return Promise.resolve(path.includes('profiles')?{profiles:[{agent_id:'gpt',kind:'account',enabled:true,mode:'worker',quota:'available',probe:'passed',executor_verified:true,budget_allowed:true,checked_at:new Date().toISOString()}]}:{runs:[{id:'run_1',task_id:'1',agent:'gpt',status:'failed',started_at:new Date().toISOString(),evidence:[],usage:{input_tokens:10,output_tokens:20,cost:0.01,currency:'USD'}}]});}};
window.gen=1;window.mode='office_api';window.fresh=true;window.calls=[];
window.fixture={members:[],messages:[],tasks:[{id:'1',title:'복구 확인이 필요한 가상 업무',assigneeId:'gpt',status:'doing'},{id:'2',title:'긴제목'+('ABCDEFGHIJK'.repeat(18)),assigneeId:'claude',status:'todo'}]};
</script>
<script src="/js/v6/dispatch-foundation.js"></script><script src="/js/v6/dispatch-panel.js"></script><script src="/js/v6/schedule-draft.js"></script><script src="/js/v6/task-evidence.js"></script><script src="/js/v6/ai-report.js"></script>
<script src="/js/v6/session-observation.js"></script><script src="/js/hq-work-status-v68.js"></script><script>document.addEventListener('DOMContentLoaded',()=>{HQAIReport.render(fixture);});</script></html>"""
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_GET(self):
        if self.path=="/fixture":
            b=HTML.encode();self.send_response(200);self.send_header("Content-Type","text/html; charset=utf-8");self.send_header("Content-Length",str(len(b)));self.end_headers();self.wfile.write(b)
        else:super().do_GET()

async def main():
    srv=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(ROOT)))
    th=threading.Thread(target=srv.serve_forever,daemon=True);th.start()
    base=f"http://127.0.0.1:{srv.server_port}"
    try:
        async with async_playwright() as p:
            browser=await p.chromium.launch(channel="chrome",args=["--no-sandbox"])
            for width,height in [(390,844),(768,1024),(1440,900)]:
                page=await browser.new_page(viewport={"width":width,"height":height},reduced_motion="reduce")
                errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
                await page.route("**/*",lambda route:route.continue_() if route.request.url.startswith(base+"/") else route.abort())
                await page.goto(base+"/fixture")
                await page.locator(".hq-work-status summary").click()
                assert "진행 표시 1" in await page.locator(".hq-work-status summary").inner_text()
                assert await page.locator(".hq-work-status").get_attribute("data-active")=="false"
                await page.wait_for_function("document.querySelector('.hq-session-observation')?.textContent.includes('도구 승인 대기 1건')")
                assert await page.evaluate("HQSessionObservation.account('gpt').kind==='permission_wait'")
                assert await page.evaluate("HQSessionObservation.account('claude').kind==='unknown'")
                await page.locator(".hq-island-ops").click()
                assert await page.evaluate("opened[0]==='aireport'")
                assert await page.locator("[data-aip-tab=dispatch]").get_attribute("aria-selected")=="true"
                await page.wait_for_function("document.querySelectorAll('.dsp6-task').length===2 && document.querySelector('.dsp6-task').textContent.includes('확인 필요')")
                for theme in ["light","dark"]:
                    await page.evaluate("(theme)=>document.documentElement.dataset.theme=theme",theme)
                    assert await page.locator(".dsp6").evaluate("(e)=>e.scrollWidth<=e.clientWidth+1"),(width,theme,"console overflow")
                    assert await page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"),(width,theme,"page overflow")
                    assert await page.locator(".dsp6-actions button").first.evaluate("e=>e.getBoundingClientRect().height>=44")
                await page.locator("[data-sch6-open]").click()
                dialog=page.locator(".sch6-dialog")
                await dialog.locator("[data-sch-account=gpt]").wait_for()
                assert await dialog.locator(".sch6-card").count()==7
                assert "운영 예약 비활성화" in await dialog.inner_text()
                for theme in ["light","dark"]:
                    await page.evaluate("(theme)=>document.documentElement.dataset.theme=theme",theme)
                    assert await dialog.evaluate("e=>e.scrollWidth<=e.clientWidth+1"),(width,theme,"schedule overflow")
                poll=dialog.locator("[data-sch-poll=gpt]")
                await poll.fill("4")
                await dialog.get_by_role("button",name="검증 및 정책 JSON 저장").click()
                assert "5~1440" in await dialog.locator(".sch6-status").inner_text()
                await poll.fill("20")
                await page.evaluate("HQAIReport.refresh()")
                assert await poll.input_value()=="20"
                async with page.expect_download() as download:
                    await dialog.get_by_role("button",name="검증 및 정책 JSON 저장").click()
                saved=await download.value
                import json
                result=json.loads(Path(await saved.path()).read_text())
                assert result["status"]=="proposed_disabled" and result["profiles"]["gpt"]["poll_minutes"]==20
                await dialog.locator('input[type=file]').set_input_files(str(ROOT/"assets/org/agent-schedules.json"))
                await page.wait_for_function("document.querySelector('.sch6-status').textContent.includes('불러왔습니다')")
                assert await poll.input_value()=="15"
                await dialog.get_by_label("대표 지시 원글 번호").fill("186")
                await dialog.get_by_label("예약 시작 (KST)").fill("2026-12-08T09:00")
                async with page.expect_download() as res:
                    await dialog.get_by_role("button",name="개별 예약 초안 JSON 저장").click()
                saved_res=await res.value
                assert json.loads(Path(await saved_res.path()).read_text())["not_before"]=="2026-12-08T09:00:00+09:00"
                await page.keyboard.press("Escape")
                assert not await dialog.is_visible()
                field=page.locator("[data-aip-f=dspQ]")
                await field.fill("복구")
                assert await page.locator(".dsp6-task").count()==1
                assert await field.evaluate("e=>document.activeElement===e")
                await page.locator("[data-dsp-reset]").click()
                assert await page.locator(".dsp6-task").count()==2
                await page.locator(".dsp6-help summary").click()
                await page.evaluate("HQAIReport.refresh()")
                assert await page.locator(".dsp6-help").evaluate("e=>e.open")
                await page.locator("[data-aip-f=dspAgent]").select_option("claude")
                assert await page.locator(".dsp6-task").count()==1
                await page.locator("[data-dsp-reset]").click()
                await page.locator(".dsp6-task [data-aip-task]").first.click()
                assert await page.locator("#aipDrawer").is_visible()
                await page.keyboard.press("Escape")
                assert not await page.locator("#aipDrawer").is_visible()
                await page.locator("#aipTab-usage").click()
                assert "30" in await page.locator(".usage6-grid").inner_text()
                assert "운영 예약 원장 미연결" in await page.locator(".usage6-grid").inner_text()
                for theme in ["light","dark"]:
                    await page.evaluate("(theme)=>document.documentElement.dataset.theme=theme",theme)
                    assert await page.locator(".usage6").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
                await page.locator("[data-aip-quota]").click()
                assert await page.evaluate("opened[0]==='quota'")
                await page.evaluate("window.mode='local';window.gen++;window.fresh=false;HQAIReport.refresh()")
                assert "실행기록 미확인" in await page.locator(".usage6-note").first.inner_text()
                await page.locator("#aipTab-dispatch").click()
                assert await page.locator(".dsp6-task").count()==0
                assert "로컬 예시" in await page.locator(".dsp6-sources").inner_text()
                assert await page.evaluate("HQSessionObservation.account('gpt').kind==='unknown'")
                assert await page.evaluate("calls.every(c=>c[0]==='GET')")
                assert not errors,errors
                print(f"PASS {width}x{height}: light/dark, overflow, controls, focus, detail, scope reset",flush=True)
                await page.close()
            await browser.close()
    finally:srv.shutdown();srv.server_close()
if __name__=="__main__":asyncio.run(main())
