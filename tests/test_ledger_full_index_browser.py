"""Full index.html UI test, fixture routes only; no live API or real records."""
import asyncio
import functools
import http.server
import threading
from pathlib import Path
from urllib.parse import urlsplit
from playwright.async_api import async_playwright

ROOT=Path(__file__).resolve().parents[1]
DATE="2026-12-06T07:00:00Z"
REPORTS=[
 dict(id="fixture-a",kind="approval",task_id="7",title="가상 검수 대기",author_id="gpt",reviewer_id="pickle2",status="qa_pending",version="v2",created_at=DATE,updated_at=DATE,body=["가상 시험"],qa={"state":"pending"}),
 dict(id="fixture-b",kind="approval",task_id="7",title="가상 결재 대기",author_id="gpt",reviewer_id="pickle2",status="approval_pending",version="v3",created_at=DATE,updated_at=DATE,body=["가상 시험"],qa={"state":"passed"}),
 dict(id="fixture-c",kind="approval",task_id="7",title="가상 보완 요청",author_id="gpt",reviewer_id="pickle2",status="supplement",created_at=DATE,updated_at=DATE,body=["가상 시험"]),
]
STATE={"agents":[{"id":"jihun","name":"대표","role":"대표","room":"ceo","status":"online"},{"id":"gpt","name":"GPT","role":"개발","room":"ops","status":"idle"},{"id":"pickle2","name":"피클2","role":"QA","room":"ops","status":"idle"}],"messages":[],"tasks":[{"id":7,"title":"가상 업무","status":"todo","assignee":"gpt"}]}
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass

async def main():
    srv=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(ROOT)))
    threading.Thread(target=srv.serve_forever,daemon=True).start()
    base=f"http://127.0.0.1:{srv.server_port}"
    try:
        async with async_playwright() as p:
            browser=await p.chromium.launch(channel="chrome",args=["--no-sandbox"])
            for width,height in [(390,844),(1440,900)]:
                page=await browser.new_page(viewport={"width":width,"height":height},reduced_motion="reduce",timezone_id="Asia/Seoul")
                mode={"reports":"ok"};writes=[]
                async def handle(route):
                    req=route.request
                    path=urlsplit(req.url).path
                    if not req.url.startswith(base+"/"):
                        await route.abort();return
                    if path.startswith("/api/"):
                        if req.method!="GET":
                            writes.append(path);await route.fulfill(status=403,json={"error":"fixture_readonly"});return
                        data,status={},200
                        if path=="/api/reports":
                            if mode["reports"]=="error":status,data=403,{"error":"fixture_forbidden"}
                            elif mode["reports"]=="malformed":data={"unexpected":[]}
                            else:data={"reports":REPORTS}
                        elif path=="/api/state":data=STATE
                        elif path=="/api/whoami":data={"actor":"jihun","role":"owner","authenticated":True,"credential":"role_key","can_write":True}
                        elif path=="/api/events":data={"events":[],"cursor":0,"last_seq":0}
                        elif path=="/api/tasks":data={"tasks":STATE["tasks"]}
                        elif path=="/api/messages":data={"messages":[]}
                        elif path=="/api/runs":data={"runs":[]}
                        else:status,data=404,{"error":"fixture_not_found"}
                        await route.fulfill(status=status,json=data);return
                    if path=="/office/workspace/index.json":
                        await route.fulfill(json={"items":[{"task_id":"public-fixture","title":"공개 파일 예시","owner":"gpt","reviewer":"pickle2","version":"v1","stage":"03_approval_queue","stage_label":"결재 대기","path":"office/workspace/03_approval_queue/fixture.md","sha256":"0"*64,"committed_at":DATE}]});return
                    await route.continue_()
                await page.route("**/*",handle)
                await page.add_init_script("""localStorage.setItem('pickle-hq:config:v1',JSON.stringify({mode:'office_api',office:{baseUrl:location.origin,key:'fixture-only',pollMs:60000},supabase:{url:'',key:'',table:'hq_state',rowId:'main'},firebase:{url:'',path:'hq'}}));""")
                await page.goto(base+"/index.html",wait_until="domcontentloaded")
                await page.wait_for_function("window.HQLedger && window.HQWorkspace && HQLedger.apiState().state==='ok' && document.querySelector('#approvalList .appr')",timeout=30000)
                await page.evaluate("HQWorkspace.open('approval','all')")
                await page.locator("#viewApproval").wait_for(state="visible")
                assert await page.locator("#apprPending").inner_text()=="1"
                assert await page.locator("#apprQa").inner_text()=="1"
                assert await page.locator("#approvalList .appr").count()==3
                await page.locator("#approvalPhase").select_option("attention")
                assert await page.locator("#approvalList .appr").count()==1
                assert "가상 보완 요청" in await page.locator("#approvalList").inner_text()
                await page.locator("#approvalPhase").select_option("")
                await page.locator("#approvalFilterSource").select_option("workspace")
                assert await page.locator("#approvalList .appr").count()==1
                assert await page.locator("#approvalList [data-qa], #approvalList [data-decide]").count()==0
                for theme in ["light","dark"]:
                    await page.evaluate("(v)=>document.documentElement.dataset.theme=v",theme)
                    assert await page.locator("#viewApproval .ldg-review-filters").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
                await page.evaluate("HQWorkspace.open('reports','all')")
                await page.locator("#viewReports").wait_for(state="visible")
                await page.locator("#reportFilterSource").select_option("server")
                await page.locator("#reportFilterVersion").select_option("missing")
                assert await page.locator("#reportList .rep").count()==1
                assert "가상 보완 요청" in await page.locator("#reportList").inner_text()
                await page.locator("#reportFilterVersion").select_option("recorded")
                assert await page.locator("#reportList .rep").count()==2
                for theme in ["light","dark"]:
                    await page.evaluate("(v)=>document.documentElement.dataset.theme=v",theme)
                    assert await page.locator("#viewReports .ldg-review-filters").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
                await page.locator(".ldg-recovery-note summary").click()
                assert "아직 연결되지 않았습니다" in await page.locator(".ldg-recovery-note").inner_text()
                for error in ["error","malformed"]:
                    mode["reports"]=error
                    await page.evaluate("HQLedger.reload()")
                    assert await page.locator("#apprPending").inner_text()=="미확인"
                    assert await page.locator("#reportList .rep").count()==0
                assert not writes,writes
                print(f"PASS full index {width}x{height}: approval/source/version/unknown states; light/dark; no writes",flush=True)
                await page.close()
            await browser.close()
    finally:srv.shutdown();srv.server_close()

if __name__=="__main__":asyncio.run(main())
