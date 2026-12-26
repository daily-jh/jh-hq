"""Full index.html UI test, fixture routes only; no live API or real records."""
import asyncio
import functools
import http.server
import threading
from datetime import datetime, timezone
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
BOARD={"today":"2026-12-17","updatedAt":DATE,"areas":[{"name":"일상","total":4,"done":1,"doing":1,"waiting":0,"todo":2,"overdue":2}],
 "tasks":[{"id":"b1","title":"지난 일 하나","area":"일상","status":"미진행","done":False,"date":"2026-12-14"},
          {"id":"b2","title":"지난 일 둘","area":"일상","status":"진행중","done":False,"date":"2026-12-16"},
          {"id":"b3","title":"오늘 마감","area":"일상","status":"진행중","done":False,"date":"2026-12-17"},
          {"id":"b4","title":"7일 뒤 마감","area":"일상","status":"미진행","done":False,"date":"2026-12-24"}]}
STATE={"agents":[{"id":"jihun","name":"대표","role":"대표","room":"ceo","status":"online"},{"id":"gpt","name":"GPT","role":"개발","room":"ops","status":"idle"},{"id":"pickle2","name":"피클2","role":"QA","room":"ops","status":"idle"}],"messages":[],"tasks":[{"id":7,"title":"가상 업무","status":"todo","assignee":"gpt"},{"id":8,"title":"가상 진행 업무 - 긴 제목으로 줄바꿈을 확인한다","status":"doing","assignee":"gpt"}]}
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
    def copyfile(self,source,outputfile):
        try:super().copyfile(source,outputfile)
        except (BrokenPipeError,ConnectionResetError):pass  # browser cancelled resource request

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
                        elif path=="/api/state":
                            data=dict(STATE,quotas={"gpt":{"remaining_tokens":120,"source":"fixture","observed_at":datetime.now(timezone.utc).isoformat()}},presence={"gpt":{"source":"role_key","age_seconds":1,"last_seen":DATE}})
                        elif path=="/api/v6/session-observations":data={"status":"observed","observed_at":int(datetime.now(timezone.utc).timestamp()),"execution_authority":False,"accounts":[{"account":"gpt","working":0,"permission_wait":1,"idle":0,"unknown":0,"ended":0}]}
                        elif path=="/api/rooms/daily/contract":data={"categories":[{"key":"ssalmuk","label":"쌀먹 현황","owner":"pickle1"}],"ssalmuk":{"version":1}}
                        elif path=="/api/daily/summary":
                            data={"summary":{"categories":[{"key":"ssalmuk","label":"쌀먹 현황","updated_at":datetime.now(timezone.utc).isoformat(),"metric_updated_at":{"today_points":datetime.now(timezone.utc).isoformat()},"metrics":{"today_points":120}}],"actions":[]},"reader":{"actor":"jihun","role":"owner","credential":"role_key","can_write":True,"can_write_summary":True}}
                        elif path=="/api/rooms/daily/messages":data={"messages":[],"reader":{"actor":"jihun","role":"owner","credential":"role_key","can_write":True,"can_write_summary":True}}
                        elif path=="/api/whoami":data={"actor":"jihun","role":"owner","authenticated":True,"credential":"role_key","can_write":True}
                        elif path=="/api/events":data={"events":[],"cursor":0,"last_seq":0}
                        elif path=="/api/tasks":data={"tasks":STATE["tasks"]}
                        elif path=="/api/messages":data={"messages":[]}
                        elif path=="/api/runs":data={"runs":[{"id":"run_usage_fixture","task_id":"7","agent":"gpt","status":"succeeded","started_at":datetime.now(timezone.utc).isoformat(),"evidence":[],"usage":{"input_tokens":20,"output_tokens":10,"cost":0.01,"currency":"USD"}}]}
                        elif path=="/api/notion/board":data=BOARD
                        elif path=="/api/rooms/meeting/sessions":
                            data={"contract":1,"total":1,"sessions":[{"id":"mtg_1","version":2,"title":"가상 협업 회의","invited":["gpt","pickle2"],"people":{"gpt":{"joined":True},"pickle2":{"joined":False}},"events":[{"actor":"gpt","action":"join","text":"","at":DATE}],"event_count":1,"closed_at":None}]}
                        else:status,data=404,{"error":"fixture_not_found"}
                        await route.fulfill(status=status,json=data);return
                    if path=="/office/workspace/index.json":
                        await route.fulfill(json={"items":[{"task_id":"public-fixture","title":"공개 파일 예시","owner":"gpt","reviewer":"pickle2","version":"v1","stage":"03_approval_queue","stage_label":"결재 대기","path":"office/workspace/03_approval_queue/fixture.md","sha256":"0"*64,"committed_at":DATE}]});return
                    await route.continue_()
                await page.route("**/*",handle)
                await page.add_init_script("""localStorage.setItem('pickle-hq:config:v1',JSON.stringify({mode:'office_api',office:{baseUrl:location.origin,key:'fixture-only',pollMs:60000},supabase:{url:'',key:'',table:'hq_state',rowId:'main'},firebase:{url:'',path:'hq'}}));""")
                await page.goto(base+"/index.html",wait_until="domcontentloaded")
                await page.wait_for_function("window.HQLedger && window.HQWorkspace && HQLedger.apiState().state==='ok' && document.querySelector('#approvalList .appr')",timeout=30000)
                await page.wait_for_function("document.querySelector('.v6-chip[data-actor=gpt]')?.dataset.session==='permission_wait'",timeout=20000)
                assert await page.locator(".v6-chip[data-actor=gpt] .v6-chip__status").inner_text()=="도구 승인 대기"
                assert await page.locator(".v6-chip[data-actor=gpt]").get_attribute("data-real")=="false"
                print(f"PASS office session chip {width}x{height}: permission wait observed; not approval evidence",flush=True)
                # Actual index mount, header shortcut, visibility and old server label alias.
                for theme in ("light","dark"):
                    await page.evaluate("(v)=>document.documentElement.dataset.theme=v",theme)
                    await page.locator("#harvestJump").click()
                    card=page.locator("#dailyRoomBody .hqd-ss")
                    await card.wait_for(state="visible")
                    await page.wait_for_function("document.querySelector('#dailyRoomBody .hqd-ss')?.textContent.includes('120 P')")
                    assert "일일수확" in await card.inner_text()
                    assert "쌀먹" not in await card.inner_text()
                    assert await card.evaluate("e=>e.getBoundingClientRect().height>0&&e.scrollWidth<=e.clientWidth+1")
                    assert await page.locator("#harvestJump").evaluate("e=>e.getBoundingClientRect().right<=innerWidth+1")
                    await page.evaluate("HQWorkspace.close()")
                    await page.locator("#hqWorkspaceDialog").wait_for(state="hidden")
                assert await page.evaluate("!document.querySelector('#dailyRoomBody').hidden")
                print(f"PASS actual daily harvest shortcut {width}x{height}: light/dark",flush=True)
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
                # V6.59: 분류·작성자·출처/버전·폐기 안내는 접이식 「필터」 상자 안에 있고 기본은 접힘이다.
                box=page.locator("#reportFilterBox")
                assert await box.evaluate("e=>e instanceof HTMLDetailsElement && e.open===false")
                assert await page.locator("#reportFilterSource").is_visible() is False
                await box.locator("summary").first.click()
                assert await box.evaluate("e=>e.open===true")
                await page.locator("#reportFilterSource").wait_for(state="visible")
                await page.locator("#reportFilterSource").select_option("server")
                await page.locator("#reportFilterVersion").select_option("missing")
                assert await page.locator("#reportList .rep").count()==1
                assert "가상 보완 요청" in await page.locator("#reportList").inner_text()
                await page.locator("#reportFilterVersion").select_option("recorded")
                assert await page.locator("#reportList .rep").count()==2
                for theme in ["light","dark"]:
                    await page.evaluate("(v)=>document.documentElement.dataset.theme=v",theme)
                    assert await page.locator("#viewReports .ldg-review-filters").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
                # V6.60: 묶음 바 — 좁은 화면은 짧은 문구로 한 줄, 넓은 화면은 기존 두 줄 그대로.
                bar=page.locator("#viewReports .v615-batch")
                assert await bar.locator(".v615-batch__note-full").is_visible() is (width>430)
                assert await bar.locator(".v615-batch__note-short").is_visible() is (width<=430)
                bar_h=await bar.evaluate("e=>Math.round(e.getBoundingClientRect().height)")
                if width<=430:
                    assert bar_h<=58,f"390 묶음 바 높이가 {bar_h}px"
                    assert await bar.evaluate("e=>getComputedStyle(e).padding")=="6px 8px","좁은 화면 묶음 바 여백 규칙이 적용되지 않았다"
                else:
                    assert await bar.evaluate("e=>getComputedStyle(e).padding")=="10px","좁은 화면 규칙이 넓은 화면에 샜다"
                assert await bar.locator("button").first.evaluate("e=>e.getBoundingClientRect().height>=44"),"묶음 바 버튼 터치 높이 44px 미만"
                assert await page.evaluate("document.documentElement.scrollWidth<=innerWidth"),"묶음 바에서 가로 넘침"
                # V6.60: 「미열람 보고」 전용 열기는 안 읽음 필터를 켜고, 일반 자료실 열기는 끈 채로 시작한다.
                await page.evaluate("HQWorkspace.close()")
                await page.evaluate("HQLedger.openReportsUnread()")
                await page.locator("#viewReports").wait_for(state="visible")
                assert await page.locator("#reportUnreadToggle").get_attribute("aria-pressed")=="true","미열람 보고 전용 열기에서 필터가 켜지지 않았다"
                assert "안 읽음만" in await page.locator("#reportFilterSummary").inner_text()
                await page.evaluate("HQWorkspace.close()")
                await page.evaluate("HQWorkspace.open('reports','all')")
                await page.locator("#viewReports").wait_for(state="visible")
                assert await page.locator("#reportUnreadToggle").get_attribute("aria-pressed")=="false","일반 자료실 열기에 안 읽음 필터가 남았다"
                assert "안 읽음만" not in await page.locator("#reportFilterSummary").inner_text()
                print(f"PASS V6.60 unread jump and compact batch bar {width}x{height}: {bar_h}px",flush=True)
                # V6.62: 본문이 목록 아래로 쌓이는 폭에서는 보고를 누르면 본문으로 옮겨 가고, 「목록으로」로 돌아온다.
                # 쌓임 여부는 폭 상수가 아니라 실제 배치로 판단한다(넓은 화면에서도 채팅 칸 때문에 좁아질 수 있다).
                stacked = await page.evaluate("() => { const l=document.getElementById('reportList'), d=document.getElementById('reportDetail'); const lr=l.getBoundingClientRect(), dr=d.getBoundingClientRect(); return dr.top>=lr.bottom-4; }")
                st_before = await page.evaluate("document.getElementById('hqWorkspaceBody').scrollTop")
                back_btn = page.locator("#reportDetail .repd__back")
                await page.evaluate("() => document.querySelector('#reportList .rep__btn').click()")
                await page.wait_for_function("() => !!document.querySelector('#reportDetail .repd__title')",timeout=15000)
                if stacked:
                    await page.wait_for_function("() => { const b=document.getElementById('hqWorkspaceBody'); const d=document.getElementById('reportDetail'); const br=b.getBoundingClientRect(), dr=d.getBoundingClientRect(); return dr.top>=br.top-2 && dr.top<br.bottom; }",timeout=15000)
                    assert await back_btn.is_visible(),"좁은 화면에서 「목록으로」가 보이지 않는다"
                    assert await back_btn.evaluate("e=>e.getBoundingClientRect().height>=32"),"「목록으로」 터치 높이 부족"
                    assert await page.evaluate("document.activeElement && document.activeElement.id==='reportDetail'"),"본문으로 초점이 옮겨 가지 않았다"
                    assert await page.evaluate("document.getElementById('hqWorkspaceBody').scrollTop")>=st_before,"본문으로 스크롤하지 않았다"
                    await back_btn.click()
                    await page.wait_for_function("() => { const c=document.querySelector('#reportList .rep.is-open'); if(!c) return false; const r=c.getBoundingClientRect(); return r.top>=0 && r.bottom<=innerHeight; }",timeout=15000)
                    assert await page.evaluate("!!(document.activeElement&&document.activeElement.dataset&&document.activeElement.dataset.openReport)"),"「목록으로」가 고른 보고 카드로 초점을 돌려주지 않았다"
                else:
                    assert await back_btn.is_visible() is False,"넓은 화면은 목록이 옆에 있어 「목록으로」가 필요 없다"
                    assert await page.evaluate("document.getElementById('hqWorkspaceBody').scrollTop")==st_before,"넓은 화면에서 본문으로 스크롤했다"
                assert await page.evaluate("document.documentElement.scrollWidth<=innerWidth"),"자료실 본문에서 가로 넘침"
                print(f"PASS V6.62 report detail reveal {width}x{height}: stacked={stacked}",flush=True)
                # V6.62: 검색으로 빈 작업 보드는 이유와 「조건 지우기」를 함께 보여 준다.
                await page.evaluate("HQWorkspace.open('work','personal')")
                await page.locator("#viewWork").wait_for(state="visible")
                await page.locator("#hqQuestSearch").fill("없는업무zzz")
                await page.locator("#boardWide .board__filter-note").wait_for(state="visible")
                note_tx=await page.locator("#boardWide .board__filter-note").inner_text()
                assert "조건에 맞는 업무 0건" in note_tx,"빈 결과에 0건 안내가 없다: "+note_tx
                assert "조건 지우기" in note_tx,"빈 결과에 「조건 지우기」가 없다"
                assert await page.locator("#boardWide .board__filter-note").evaluate("e=>e.scrollWidth<=e.clientWidth+1"),"보드 안내 줄 가로 넘침"
                assert await page.evaluate("Array.from(document.querySelectorAll('#boardWide .lane__empty')).map(e=>e.textContent)")==["조건에 맞는 업무 없음"]*3,"빈 줄이 이유를 말하지 않는다"
                await page.locator("#boardWide [data-board-clear]").click()
                assert await page.locator("#hqQuestSearch").input_value()=="","「조건 지우기」가 검색어를 비우지 않았다"
                assert await page.locator("#boardWide .board__filter-note").count()==0,"조건이 풀렸는데 안내 줄이 남았다"
                assert "비어 있음" in (await page.evaluate("Array.from(document.querySelectorAll('#boardWide .lane__empty')).map(e=>e.textContent)")),"조건이 풀리면 원래 문구로 돌아와야 한다"
                # V6.63: 키보드로 카드에 들어오면 단계 버튼이 보인다(마우스를 올린 것과 같다).
                await page.evaluate("HQWorkspace.open('work','personal')")
                await page.locator("#viewWork").wait_for(state="visible")
                await page.wait_for_function("document.querySelector('#hqWorkspaceBody .tcard .tcard__actions button')",timeout=15000)
                kb=await page.evaluate("""() => { const c=Array.from(document.querySelectorAll('#hqWorkspaceBody .tcard')).filter(x=>x.getBoundingClientRect().width>10)[0]||document.querySelector('#hqWorkspaceBody .tcard'), b=c.querySelector('.tcard__actions button');
                  b.focus(); const a=c.querySelector('.tcard__actions'), r=b.getBoundingClientRect();
                  return {focused:document.activeElement===b, opacity:getComputedStyle(a).opacity, w:r.width, h:r.height}; }""")
                assert kb["focused"],("카드 버튼에 초점이 가지 않았다",width)
                assert float(kb["opacity"])>=0.99,("키보드 초점에서 카드 버튼이 숨겨져 있다",width,kb)
                assert kb["w"]>=24 and kb["h"]>=24,("V6.64: 카드 단계 버튼 터치 크기 24px 미만",width,kb)
                print(f"PASS V6.63 card actions on keyboard focus {width}x{height}: opacity={kb['opacity']}",flush=True)
                # V6.64: V6.63 초점 테두리가 셸의 카드 테두리 규칙에 밀리지 않고 실제로 바뀐다.
                await page.mouse.move(0,0)  # V6.65: hover 테두리와 겹치지 않게 마우스를 카드 밖으로 치운다
                await page.wait_for_timeout(80)
                focus_line=await page.evaluate("""() => { const c=Array.from(document.querySelectorAll('#hqWorkspaceBody .tcard')).filter(x=>x.getBoundingClientRect().width>10)[0]||document.querySelector('#hqWorkspaceBody .tcard');
                  if(document.activeElement&&document.activeElement.blur) document.activeElement.blur();
                  const before=getComputedStyle(c).borderTopColor; const b=c.querySelector('.tcard__actions button'); b.focus();
                  return {before, after:getComputedStyle(c).borderTopColor, focused:document.activeElement===b}; }""")
                assert focus_line["focused"],("초점이 카드 버튼에 있지 않다",width)
                assert focus_line["before"]!=focus_line["after"],("V6.64: 초점이 와도 카드 테두리 색이 그대로다",width,focus_line)
                print(f"PASS V6.64 card focus border {width}x{height}: {focus_line['before']} -> {focus_line['after']}",flush=True)
                # V6.65: hover 해도 카드 테두리가 바뀐다(셸 규칙 1,2,1 을 이기는 1,3,1).
                await page.evaluate("HQWorkspace.open('work','personal')")
                await page.locator("#viewWork").wait_for(state="visible")
                await page.wait_for_function("document.querySelector('#hqWorkspaceBody .tcard .tcard__v6 .v6-ev')",timeout=15000)
                await page.mouse.move(0,0)
                await page.wait_for_timeout(80)
                vis_card=await page.evaluate("""() => { if(document.activeElement&&document.activeElement.blur) document.activeElement.blur(); const cs=Array.from(document.querySelectorAll('#hqWorkspaceBody .tcard'));
                  const c=cs.filter(x=>{const r=x.getBoundingClientRect(); return r.width>10&&r.height>10&&r.right>0&&r.left<innerWidth&&r.bottom>0&&r.top<innerHeight;})[0];
                  if(!c) return null; const r=c.getBoundingClientRect(); return {x:r.left+Math.min(30,r.width/2), y:r.top+Math.min(10,r.height/2), rest:getComputedStyle(c).borderTopColor}; }""")
                assert vis_card,("V6.65: 화면에 보이는 업무 카드가 없다",width)
                assert vis_card["rest"]!="rgba(141, 171, 209, 0.34)",("V6.65: 마우스를 치웠는데 hover 색이다",width,vis_card)
                await page.mouse.move(vis_card["x"],vis_card["y"])
                await page.wait_for_timeout(260)
                hovered=await page.evaluate("""() => { const c=Array.from(document.querySelectorAll('#hqWorkspaceBody .tcard')).filter(x=>x.matches(':hover'))[0]; return c?{border:getComputedStyle(c).borderTopColor}:null; }""")
                assert hovered and hovered["border"]=="rgba(141, 171, 209, 0.34)",("V6.65: hover 해도 카드 테두리가 바뀌지 않는다",width,hovered)
                print(f"PASS V6.65 card hover border {width}x{height}: {vis_card['rest']} -> {hovered['border']}",flush=True)
                if width>=761:
                    # V6.65: 호버/초점 때 상태 칩이 단계 버튼 줄(24px)에 겹치지 않는다 — 칩이 자리를 비우고 말줄임으로 줄어든다.
                    doing_card=page.locator("#hqWorkspaceBody .lane--doing .tcard").first
                    await page.mouse.move(0,0)
                    await page.wait_for_timeout(80)
                    rest_do=await doing_card.evaluate("""c => { const t=c.querySelector('.tcard__title'); const lh=parseFloat(getComputedStyle(t).lineHeight)||1; return {h:Math.round(c.getBoundingClientRect().height), lines:Math.round(t.getBoundingClientRect().height/lh), chip:Math.round(c.querySelector('.v6-ev').getBoundingClientRect().width)}; }""")
                    await doing_card.hover()
                    await page.wait_for_timeout(260)
                    ov=await doing_card.evaluate("""c => { const ev=c.querySelector('.v6-ev'), a=c.querySelector('.tcard__actions'), t=c.querySelector('.tcard__title');
                      const er=ev.getBoundingClientRect(), ar=a.getBoundingClientRect(); const lh=parseFloat(getComputedStyle(t).lineHeight)||1;
                      return {overlap:Math.round(Math.max(0,er.right-ar.left)), gap:Math.round(ar.left-er.right), cardH:Math.round(c.getBoundingClientRect().height),
                              lines:Math.round(t.getBoundingClientRect().height/lh), opacity:getComputedStyle(a).opacity, chip:Math.round(er.width), display:getComputedStyle(ev).display}; }""")
                    assert float(ov["opacity"])>=0.99,("V6.65: 호버 때 단계 버튼 줄이 보이지 않는다",width,ov)
                    assert ov["overlap"]==0,("V6.65: 호버 때 상태 칩이 단계 버튼 줄에 겹친다",width,ov)
                    assert ov["gap"]>=4,("V6.65: 상태 칩과 단계 버튼 줄 사이 간격이 없다",width,ov)
                    # 높이는 ±1px 허용: .tcard:hover 의 translateY(-1px) 가 서브픽셀 높이(예: 120.5px)를 가진 카드를 픽셀 스냅해 121↔120 으로 보일 수 있다(CI Chrome). 레이아웃 변경은 줄 수로 본다.
                    assert abs(ov["cardH"]-rest_do["h"])<=1 and ov["lines"]==rest_do["lines"],("V6.65: 호버 때 카드 높이나 제목 줄 수가 바뀐다",width,rest_do,ov)
                    kov=await page.evaluate("""() => { const c=document.querySelector('#hqWorkspaceBody .lane--doing .tcard'); const b=c.querySelector('.tcard__actions button');
                      if(document.activeElement&&document.activeElement.blur) document.activeElement.blur(); b.focus();
                      const ev=c.querySelector('.v6-ev'), a=c.querySelector('.tcard__actions'); const er=ev.getBoundingClientRect(), ar=a.getBoundingClientRect();
                      return {overlap:Math.round(Math.max(0,er.right-ar.left)), focused:document.activeElement===b, opacity:getComputedStyle(a).opacity}; }""")
                    assert kov["focused"] and float(kov["opacity"])>=0.99,("V6.65: 키보드 초점에서 단계 버튼 줄이 보이지 않는다",width,kov)
                    assert kov["overlap"]==0,("V6.65: 초점 때 상태 칩이 단계 버튼 줄에 겹친다",width,kov)
                    await page.mouse.move(0,0)
                    print(f"PASS V6.65 chip yields to card actions {width}x{height}: gap={ov['gap']}px chip={rest_do['chip']}->{ov['chip']}px cardH={ov['cardH']} lines={ov['lines']}",flush=True)
                # V6.63: 일상 보고 띠는 '앞으로 7일 마감'에 기한 지난 일을 섞지 않고, 「기한 지남 N건 먼저 보기」로 따로 연다.
                await page.evaluate("HQWorkspace.open('daily','personal')")
                await page.locator("#viewDaily").wait_for(state="visible")
                await page.locator("#sbRoot .sb-week").wait_for(state="visible",timeout=20000)
                band=await page.locator("#sbRoot .sb-week").inner_text()
                assert "앞으로 7일 마감 2건" in band,("7일 띠 숫자에 기한 지난 일이 섞였다",band)
                assert "기한 지남 2건 먼저 보기" in band,band
                rows=await page.locator("#sbRoot .sb-week ul").inner_text()
                assert "지남 " not in rows,("7일 띠 목록에 기한 지난 줄이 남아 있다",rows)
                late_btn=page.locator("#sbRoot .sb-week [data-scope='late']")
                assert await late_btn.evaluate("e=>e.getBoundingClientRect().height")>=34,("「먼저 보기」 터치 높이 부족",width)
                await late_btn.click()
                await page.locator("#sbSheet").wait_for(state="visible")
                title=await page.locator("#sbSheetTitle").inner_text()
                assert "기한 지남 2건" in title,title
                assert await page.locator("#sbSheet .sb-row").count()==2
                await page.locator("#sbSheet [data-sb-close]").click()
                await page.locator("#sbSheet").wait_for(state="hidden")
                print(f"PASS V6.63 week band separates late items {width}x{height}: {title}",flush=True)
                print(f"PASS V6.62 board filter note {width}x{height}",flush=True)
                await page.evaluate("HQWorkspace.open('reports','all')")
                await page.locator("#viewReports").wait_for(state="visible")
                await page.locator(".ldg-recovery-note summary").click()
                assert "아직 연결되지 않았습니다" in await page.locator(".ldg-recovery-note").inner_text()
                for error in ["error","malformed"]:
                    mode["reports"]=error
                    await page.evaluate("HQLedger.reload()")
                    assert await page.locator("#apprPending").inner_text()=="미확인"
                    assert await page.locator("#reportList .rep").count()==0
                await page.evaluate("HQWorkspace.open('quota','system')")
                await page.locator("#viewQuota").wait_for(state="visible")
                await page.wait_for_function("document.querySelector('[data-token-quota=gpt]')?.textContent.includes('120')",timeout=15000)
                assert await page.evaluate("HQQuota.judge({remaining_tokens:10,source:'fixture',observed_at:new Date(Date.now()+60000).toISOString()}).k==='unsupported'")
                assert await page.evaluate("HQQuota.judge({remaining_tokens:10,source:'fixture',observed_at:new Date(Date.now()-700000).toISOString()}).k==='old'")
                await page.locator("#viewQuota [data-cap631-open]").click()
                cap=page.locator(".cap631-dialog")
                await cap.wait_for(state="visible")
                await cap.get_by_label("대상 AI·도구").select_option("gemini")
                await cap.get_by_label("한도 단위",exact=True).select_option("percent")
                for label,value in [("기준 한도","90"),("현재 사용량","53"),("이미 예약된 양","0"),("미확정 사용량","0"),("안전 여유","0"),("작업 1건 예상 소모","13"),("작업 1건 예상 시간(분)","3"),("초기화 전 여유(분)","60")]:
                    await cap.get_by_label(label,exact=True).fill(value)
                await cap.get_by_role("button",name="작업량·시간표 계산").click()
                assert await cap.locator(".cap631-summary strong").all_inner_texts()==["37 %","2건","미확인"]
                await cap.get_by_role("button",name="계산 기록에 추가").click()
                assert "Gemini 앱" in await cap.locator(".cap631-log").inner_text()
                for theme in ["light","dark"]:
                    await page.evaluate("(v)=>document.documentElement.dataset.theme=v",theme)
                    assert await cap.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
                await cap.get_by_label("대상 AI·도구").select_option("flow")
                assert await cap.get_by_label("기준 한도",exact=True).input_value()==""
                await cap.get_by_label("대상 AI·도구").select_option("gemini")
                assert await cap.get_by_label("기준 한도",exact=True).input_value()=="90"
                await page.keyboard.press("Escape")
                assert not await cap.is_visible()
                await page.locator("#viewQuota [data-rel630-open]").click()
                rd=page.locator(".rel630-dialog")
                await rd.locator("[data-release-gate=release]").wait_for(state="visible")
                assert await rd.locator(".rel630-card").count()==8
                assert await rd.locator(".rel630-state").all_inner_texts()==["운영 미검증"]*8
                for theme in ["light","dark"]:
                    await page.evaluate("(v)=>document.documentElement.dataset.theme=v",theme)
                    assert await rd.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
                await rd.get_by_role("button",name="AI별 예약 설정 초안").click()
                await page.locator(".sch6-dialog:not(.rel630-dialog):not(.cap631-dialog) [data-sch-account=pickle1]").wait_for(state="visible")
                await page.keyboard.press("Escape")
                assert not await rd.is_visible()
                await page.locator("#viewQuota [data-sch6-open]").click()
                await page.locator(".sch6-dialog [data-sch-account=pickle1]").wait_for(state="visible")
                assert await page.locator(".sch6-dialog [data-sch-poll=pickle1]").input_value()=="5"
                assert await page.locator(".sch6-dialog:not(.rel630-dialog):not(.cap631-dialog)").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
                await page.keyboard.press("Escape")
                assert not await page.locator(".sch6-dialog:not(.rel630-dialog):not(.cap631-dialog)").is_visible()
                await page.locator("[data-quota-usage]").click()
                await page.locator(".usage6").wait_for(state="visible")
                await page.wait_for_function("document.querySelector('.usage6-grid')?.textContent.includes('30')",timeout=15000)
                await page.locator("[data-aip-quota]").click()
                await page.locator("#viewQuota").wait_for(state="visible")
                await page.evaluate("HQWorkspace.open('meeting','all')")
                await page.locator("#viewMeeting").wait_for(state="visible")
                await page.locator("#hqIndependentMeeting > summary").click()
                await page.locator(".hq-collab-summary").wait_for(state="visible",timeout=15000)
                assert await page.locator(".hq-collab-summary b").all_inner_texts()==["2명","1명","1건","원장 미연결"]
                for theme in ["light","dark"]:
                    await page.evaluate("(v)=>document.documentElement.dataset.theme=v",theme)
                    assert await page.locator(".hq-collab-summary").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
                await page.locator("#hqIndependentMeeting button",has_text="실행 관제 보기").click()
                await page.locator(".dsp6").wait_for(state="visible")
                await page.wait_for_function("HQWorkspace.__shell56===true",timeout=15000)
                await page.evaluate("HQWorkspace.open('quota','system')")
                assert await page.evaluate("location.hash")=="#quota"
                await page.evaluate("HQWorkspace.open('meeting','all')")
                assert await page.evaluate("location.hash")=="#meeting?scope=all"
                await page.go_back()
                await page.wait_for_function("HQWorkspace.active()==='quota' && HQWorkspace.scope()==='system'")
                await page.go_forward()
                await page.wait_for_function("HQWorkspace.active()==='meeting' && HQWorkspace.scope()==='all'")
                await page.locator(".v54-dock-more > summary").click()
                await page.locator("#hqShellTools").wait_for(state="visible")
                await page.locator("#hqShellTools input").fill("사용량")
                assert await page.locator("#hqShellTools .hq-tool[data-tool=quota]").is_visible()
                await page.locator("#hqShellTools input").press("Escape")
                await page.locator("#hqShellTools .hq-tool[data-tool=quota]").click()
                await page.locator("#viewQuota").wait_for(state="visible")
                assert await page.evaluate("location.hash")=="#quota"
                # Test actual chat layout with synthetic long conversation nodes only.
                await page.evaluate("HQWorkspace.open('personalChat','personal')")
                await page.locator("#hqShellChat").wait_for(state="visible")
                await page.wait_for_function("document.querySelector('#homeChatLog').clientHeight>100")
                await page.evaluate("""() => { const log=document.querySelector('#homeChatLog'); log.replaceChildren();
                  for(let i=0;i<30;i++){const a=document.createElement('article');a.className='hq-personal-msg';a.textContent='가상 대화 '+i+' — 채팅 기록 세로 공간 검사';log.append(a);} }""")
                async def chat_geometry(min_log):
                    g=await page.evaluate("""() => { const box=document.querySelector('#hqShellChat'),log=document.querySelector('#homeChatLog'),input=document.querySelector('#homeChatInput'),send=document.querySelector('#homeChatSend');
                      const b=box.getBoundingClientRect(),l=log.getBoundingClientRect(),i=input.getBoundingClientRect(),s=send.getBoundingClientRect();
                      return {panel:b.height,log:l.height,scroll:log.scrollHeight,logClient:log.clientHeight,top:b.top,bottom:b.bottom,view:innerHeight,inputBottom:i.bottom,sendBottom:s.bottom,over:box.scrollWidth>box.clientWidth+1}; }""")
                    assert g["log"]>=min_log,g
                    assert g["scroll"]>g["logClient"],g
                    assert g["inputBottom"]<=g["bottom"]+1 and g["sendBottom"]<=g["bottom"]+1,g
                    assert not g["over"],g
                    return g
                for theme in ["light","dark"]:
                    await page.evaluate("(v)=>document.documentElement.dataset.theme=v",theme)
                    geom=await chat_geometry(440 if width==390 else 460)
                    print(f"PASS chat space {width}x{height} {theme}: panel={geom['panel']:.0f}px log={geom['log']:.0f}px",flush=True)
                if width==390:
                    await page.set_viewport_size({"width":360,"height":640})
                    await page.wait_for_function("Math.abs(document.querySelector('#hqShellChat').getBoundingClientRect().height-640)<3")
                    geom=await chat_geometry(260)
                    print(f"PASS compact phone 360x640: log={geom['log']:.0f}px",flush=True)
                    await page.set_viewport_size({"width":390,"height":430})
                    await page.wait_for_function("Math.abs(document.querySelector('#hqShellChat').getBoundingClientRect().height-430)<3")
                    geom=await chat_geometry(96)
                    print(f"PASS short viewport 390x430: log={geom['log']:.0f}px; composer visible",flush=True)
                    await page.set_viewport_size({"width":width,"height":height})
                    await page.locator(".hq-shell-chat-close").click()
                else:
                    await page.locator("#homeChatMax").click()
                    await page.wait_for_function("document.documentElement.classList.contains('hq-chat-max')")
                    geom=await page.evaluate("document.querySelector('#homeChatLog').getBoundingClientRect().height")
                    assert geom>=700,geom
                    print(f"PASS desktop expanded chat: log={geom:.0f}px",flush=True)
                    await page.locator("#homeChatMax").click()
                await page.evaluate("HQWorkspace.open('chat','system')")
                await page.locator("#viewChat").wait_for(state="visible")
                team=await page.locator("#chatScroll").evaluate("e=>e.getBoundingClientRect().height")
                assert team>=300,team
                print(f"PASS shared chat {width}x{height}: log={team:.0f}px",flush=True)
                if width==390:
                    # V6.65: 좁은 화면 공유 채팅의 멘션 칩 8개가 보낸사람 칸 옆에 눌리지 않고 화면 안에 모두 보인다(높이 24px).
                    mq=await page.evaluate("""() => { const q=document.getElementById('mentionBtns'), top=document.querySelector('#composer .composer__top');
                      const qr=q.getBoundingClientRect(), tr=top.getBoundingClientRect();
                      const btns=Array.from(q.querySelectorAll('button')).map(b=>{const r=b.getBoundingClientRect(); return {t:b.textContent, l:r.left, r:r.right, h:r.height, sw:b.scrollWidth, cw:b.clientWidth};});
                      return {vw:innerWidth, docSW:document.documentElement.scrollWidth, quick:{l:qr.left,r:qr.right,w:qr.width,h:qr.height}, top:{l:tr.left,r:tr.right,w:tr.width}, btns}; }""")
                    assert mq["docSW"]<=mq["vw"],("V6.65: 공유 채팅에서 가로 넘침",mq)
                    assert len(mq["btns"])==8 and "@피클" in mq["btns"][1]["t"],mq["btns"]
                    assert mq["quick"]["w"]>=mq["top"]["w"]-1,("V6.65: 멘션 칩 줄이 보낸사람 칸 옆에 눌려 있다",mq)
                    assert mq["quick"]["h"]<=28,("V6.65: 멘션 칩이 한 줄에 다 들어오지 않는다",mq)
                    for b in mq["btns"]:
                        assert b["r"]<=mq["vw"]+1 and b["l"]>=0,("V6.65: 멘션 칩이 화면 밖으로 잘린다",b)
                        assert b["h"]>=24 and b["sw"]<=b["cw"]+1,("V6.65: 멘션 칩 높이 24px 미만이거나 글자가 잘린다",b)
                    print(f"PASS V6.65 shared chat mention chips {width}x{height}: quick={mq['quick']['w']:.0f}px lastRight={mq['btns'][-1]['r']:.0f}px h={mq['btns'][0]['h']:.0f}px",flush=True)
                # V6.45: 워크스페이스는 헤더 ✕ 와 ESC 로 닫혀야 한다(셸은 showModal→show 로 열린다).
                for name in ("daily","reports","aireport","quota"):
                    await page.evaluate(f"HQWorkspace.open('{name}','personal')")
                    dialog=page.locator("#hqWorkspaceDialog")
                    await dialog.wait_for(state="visible")
                    close_btn=dialog.locator("[data-ws-close]")
                    await close_btn.wait_for(state="visible",timeout=5000)
                    head=dialog.locator(".hq-ws-head")
                    title=head.locator("h2")
                    boxes=await page.evaluate("""() => { const h=document.querySelector('#hqWorkspaceDialog .hq-ws-head'),t=h.querySelector('h2'),b=h.querySelector('[data-ws-close]');
                      const hr=h.getBoundingClientRect(),tr=t.getBoundingClientRect(),br=b.getBoundingClientRect();
                      return {headW:hr.width,headH:hr.height,titleRight:tr.right,btnLeft:br.left,btnW:br.width,btnH:br.height,btnBottom:br.bottom,headBottom:hr.bottom,
                              over:h.scrollWidth>h.clientWidth+1, btnRight:br.right, headRight:hr.right}; }""")
                    assert not boxes["over"],boxes
                    assert boxes["titleRight"]<=boxes["btnLeft"]+1,("제목이 닫기 버튼을 덮음",name,boxes)
                    assert boxes["btnLeft"]>=0 and boxes["btnRight"]<=boxes["headRight"]+1,(name,boxes)
                    assert boxes["btnW"]>=44 and boxes["btnH"]>=32,(name,boxes)
                    await page.keyboard.press("Escape")
                    await page.wait_for_function("!document.querySelector('#hqWorkspaceDialog').open",timeout=5000)
                    # ✕ 버튼 클릭으로도 닫힌다
                    await page.evaluate(f"HQWorkspace.open('{name}','personal')")
                    await dialog.wait_for(state="visible")
                    await dialog.locator("[data-ws-close]").click()
                    await page.wait_for_function("!document.querySelector('#hqWorkspaceDialog').open",timeout=5000)
                print(f"PASS workspace close {width}x{height}: 닫기 ✕ 노출·제목과 안 겹침·ESC/클릭 닫힘 4개 화면",flush=True)
                await page.evaluate("HQWorkspace.open('chat','system')")
                await page.locator("#viewChat").wait_for(state="visible")
                assert not writes,writes
                print(f"PASS full index {width}x{height}: approval/source/version/unknown states; quota/usage/meeting navigation; light/dark; no writes",flush=True)
                await page.close()
            # V6.64: 320px 폰에서 일상 보고 연결 정보 폼(#sbBase·#sbKey·sb-btn)이 화면 폭을 넘지 않는다.
            page320=await browser.new_page(viewport={"width":320,"height":568},reduced_motion="reduce",timezone_id="Asia/Seoul")
            async def handle320(route):
                req=route.request; path=urlsplit(req.url).path
                if not req.url.startswith(base+"/"):
                    await route.abort();return
                if path.startswith("/api/"):
                    await route.fulfill(status=200,json={});return
                await route.continue_()
            await page320.route("**/*",handle320)
            await page320.goto(base+"/index.html",wait_until="domcontentloaded")
            await page320.wait_for_function("window.HQWorkspace && typeof HQWorkspace.open==='function'",timeout=30000)
            await page320.evaluate("HQWorkspace.open('daily','personal')")
            await page320.locator("#viewDaily").wait_for(state="visible")
            # V6.90: 연결 전 기기에는 연결 단추 한 줄만 보이므로, 폼은 '연결 키 변경'으로 연다.
            await page320.locator("#sbRoot [data-conn-open]").wait_for(state="visible",timeout=20000)
            await page320.click("#sbKeyEdit")
            await page320.locator("#sbCfg").wait_for(state="visible",timeout=20000)
            form=await page320.evaluate("""() => { const f=document.getElementById('sbCfg'),msg=document.querySelector('#sbRoot .sb-msg');
              const r=(e)=>{const q=e.getBoundingClientRect(); return {left:Math.round(q.left),right:Math.round(q.right),w:Math.round(q.width)};};
              return {vw:innerWidth,docSW:document.documentElement.scrollWidth,form:{sw:f.scrollWidth,cw:f.clientWidth,client:r(f)},
                      base:r(document.getElementById('sbBase')),key:r(document.getElementById('sbKey')),btn:r(document.querySelector('#sbCfg .sb-btn')),
                      msg:{sw:msg.scrollWidth,cw:msg.clientWidth}}; }""")
            assert form["docSW"]<=form["vw"],("320 폰에서 문서 가로 넘침",form)
            assert form["form"]["sw"]<=form["form"]["cw"]+1,("V6.64: 연결 정보 폼이 폼 폭을 넘었다",form)
            assert form["msg"]["sw"]<=form["msg"]["cw"]+1,("V6.64: 연결 정보 안내 상자가 넘쳤다",form)
            for k in ("base","key","btn"):
                assert form[k]["right"]<=form["vw"]+1,("V6.64: 연결 정보 칸이 화면 폭을 넘었다",k,form)
                assert form[k]["left"]>=0,(k,form)
                assert form[k]["w"]>=200,("연결 정보 칸이 지나치게 좁다",k,form)
            print(f"PASS V6.64 320px connection form fits: {form['base']} (vw={form['vw']})",flush=True)
            # V6.65: 320px 공유 채팅 — 멘션 칩 8개와 발신자 칸이 화면 폭 안에 들어온다.
            await page320.evaluate("HQWorkspace.open('chat','system')")
            await page320.locator("#viewChat").wait_for(state="visible")
            await page320.wait_for_timeout(400)
            mq320=await page320.evaluate("""() => { const q=document.getElementById('mentionBtns'), top=document.querySelector('#composer .composer__top');
              const qr=q.getBoundingClientRect(), tr=top.getBoundingClientRect(); const sel=document.getElementById('senderSelect'); const sr=sel.getBoundingClientRect();
              const btns=Array.from(q.querySelectorAll('button')).map(b=>{const r=b.getBoundingClientRect(); return {t:b.textContent, l:r.left, r:r.right, h:r.height, sw:b.scrollWidth, cw:b.clientWidth};});
              return {vw:innerWidth, docSW:document.documentElement.scrollWidth, quick:{l:qr.left,r:qr.right,w:qr.width,h:qr.height}, top:{l:tr.left,r:tr.right,w:tr.width}, sel:{l:sr.left,r:sr.right}, btns}; }""")
            assert mq320["docSW"]<=mq320["vw"],("V6.65: 320 공유 채팅 가로 넘침",mq320)
            assert len(mq320["btns"])==8,mq320["btns"]
            assert mq320["quick"]["w"]>=mq320["top"]["w"]-1 and mq320["quick"]["h"]<=28,("V6.65: 320 멘션 칩 줄 배치",mq320)
            assert mq320["sel"]["r"]<=mq320["top"]["r"]+1 and mq320["sel"]["l"]>=0,("V6.65: 320 발신자 선택칸이 화면 밖으로 넘친다",mq320)
            for b in mq320["btns"]:
                assert b["r"]<=mq320["vw"]+1 and b["l"]>=0 and b["h"]>=24 and b["sw"]<=b["cw"]+1,("V6.65: 320 멘션 칩",b)
            print(f"PASS V6.65 320px shared chat chips: quick={mq320['quick']['w']:.0f}px lastRight={mq320['btns'][-1]['r']:.0f}px sel={mq320['sel']['l']:.0f}-{mq320['sel']['r']:.0f}",flush=True)
            await page320.close()
            # V6.66: 가상 픽스처만으로 공유 채팅 두 가지를 실측한다.
            #   (a) 320×640 공유 키(읽기 전용 배너) — 배너·검색 줄·작성칸이 세로로 다 들어오고(탭바 위), 검색 필터 칩이 줄바꿈된다.
            #   (b) 768×1024 — 공유 채팅 창이 화면 왼쪽 밖으로 나가지 않는다.
            AGENTS666=[{"id":i,"name":nm,"role":r,"room":"lounge","status":"idle"} for i,nm,r in [("jihun","대표","대표"),("pickle1","피클1","비서"),("pickle2","피클2","QA"),("gpt","GPT","개발"),("gemini","Gemini","연구"),("claude","Claude","자문"),("notion","Notion AI","기록")]]
            MSGS666=[dict(id=str(9001+i),sender=["pickle1","pickle2","gpt","gemini","claude","notion"][i%6],text=f"[가상] 공유 작업 기록 {i+1}",room="lounge",mentions=[],created_at=f"2026-12-18T0{i%9}:{i:02d}:00Z") for i in range(12)]
            STATE666=dict(STATE,agents=AGENTS666,messages=MSGS666,tasks=[])
            async def make666(page):
                async def handle666(route):
                    req=route.request; path=urlsplit(req.url).path
                    if not req.url.startswith(base+"/"):
                        await route.abort();return
                    if path.startswith("/api/"):
                        if req.method!="GET":
                            await route.fulfill(status=403,json={"error":"fixture_readonly"});return
                        if path=="/api/whoami":
                            await route.fulfill(status=401,json={"error":"legacy_shared_key","role":"legacy"});return
                        if path=="/api/state":
                            await route.fulfill(status=200,json=STATE666);return
                        if path=="/api/tasks":await route.fulfill(status=200,json={"tasks":[]});return
                        if path=="/api/messages":await route.fulfill(status=200,json=[]);return
                        await route.fulfill(status=200,json={});return
                    await route.continue_()
                await page.route("**/*",handle666)
                await page.add_init_script("localStorage.setItem('pickle-hq:config:v1',JSON.stringify({mode:'office_api',office:{baseUrl:location.origin,key:'fixture-only',pollMs:60000}}));")
                await page.goto(base+"/index.html",wait_until="domcontentloaded")
                await page.wait_for_function("window.HQWorkspace && typeof HQWorkspace.open==='function'",timeout=30000)
                await page.evaluate("HQWorkspace.open('chat','system')")
                await page.locator("#viewChat").wait_for(state="visible")
                await page.wait_for_function("!document.getElementById('readonlyChatBanner').hidden",timeout=15000)
                await page.wait_for_timeout(500)
            page666=await browser.new_page(viewport={"width":320,"height":640},reduced_motion="reduce",timezone_id="Asia/Seoul",has_touch=True)
            await make666(page666)
            await page666.wait_for_function("document.querySelectorAll('#loungeSenders .lq-chip').length===7",timeout=8000)
            g320=await page666.evaluate("""() => { const R=(e)=>{const r=e.getBoundingClientRect(); return {l:r.left,r:r.right,t:r.top,b:r.bottom,w:r.width,h:r.height};};
              const view=document.getElementById('viewChat'), comp=document.getElementById('composer'), dock=document.querySelector('.v54-dock-links'),
                    input=document.getElementById('chatInput'), chat=document.getElementById('chatScroll'), ban=document.getElementById('readonlyChatBanner'),
                    chipsEl=document.getElementById('loungeSenders'), search=document.querySelector('.lq-search');
              const chips=Array.from(chipsEl.querySelectorAll('.lq-chip')).map(c=>{const r=c.getBoundingClientRect(); return {t:c.textContent.trim().slice(0,10), l:r.left, r:r.right, h:r.height};});
              return {vw:innerWidth,vh:innerHeight,docSW:document.documentElement.scrollWidth,bannerHidden:ban.hidden,banner:R(ban),search:R(search),view:R(view),composer:R(comp),input:R(input),dock:R(dock),chat:R(chat),chipsBox:R(chipsEl),chipsSW:chipsEl.scrollWidth,chipsCW:chipsEl.clientWidth,chips}; }""")
            assert g320["docSW"]<=g320["vw"],("V6.66: 320 공유 채팅 가로 넘침",g320)
            assert g320["bannerHidden"] is False and g320["banner"]["h"]>0,("V6.66: 320 읽기 전용 배너가 떠 있지 않다",g320["banner"])
            assert g320["composer"]["b"]<=g320["view"]["b"]+1,("V6.66: 320 작성칸이 화면 칸 아래로 밀려 잘렸다",g320["composer"],g320["view"])
            assert g320["input"]["b"]<=g320["dock"]["t"],("V6.66: 320 작성 입력칸이 하단 탭바 뒤로 들어갔다",g320["input"],g320["dock"])
            assert g320["composer"]["b"]<=g320["dock"]["t"],("V6.66: 320 작성칸이 하단 탭바에 가린다",g320["composer"],g320["dock"])
            assert g320["chat"]["h"]>=48,("V6.66: 320 채팅 기록 칸이 너무 좁다",g320["chat"])
            assert len(g320["chips"])==7,("V6.66: 320 발신자 필터 칩 수",[c["t"] for c in g320["chips"]])
            for c in g320["chips"]:
                assert c["l"]>=0 and c["r"]<=g320["vw"]+0.5 and c["r"]<=g320["chipsBox"]["r"]+1,("V6.66: 320 검색 필터 칩이 오른쪽 밖으로 잘렸다",c)
                assert c["h"]>=24,("V6.66: 320 검색 필터 칩 터치 높이 24px 미만",c)
            assert g320["chipsSW"]<=g320["chipsCW"]+1,("V6.66: 320 검색 필터 칩 줄에 가로 스크롤이 남았다",g320["chipsSW"],g320["chipsCW"])
            print(f"PASS V6.66 320x640 read-only shared chat: banner={g320['banner']['h']:.0f}px search={g320['search']['h']:.0f}px chat={g320['chat']['h']:.0f}px composerBottom={g320['composer']['b']:.0f}px dockTop={g320['dock']['t']:.0f}px chips={len(g320['chips'])} rowsWrap sw/cw={g320['chipsSW']:.0f}/{g320['chipsCW']:.0f}",flush=True)
            await page666.close()
            page768=await browser.new_page(viewport={"width":768,"height":1024},reduced_motion="reduce",timezone_id="Asia/Seoul")
            await make666(page768)
            g768=await page768.evaluate("""() => { const R=(e)=>{const r=e.getBoundingClientRect(); return {l:r.left,r:r.right,t:r.top,b:r.bottom,w:r.width,h:r.height};};
              return {vw:innerWidth,docSW:document.documentElement.scrollWidth,dlg:R(document.getElementById('hqWorkspaceDialog')),view:R(document.getElementById('viewChat')),chat:R(document.getElementById('chatScroll')),chatW:getComputedStyle(document.documentElement).getPropertyValue('--shell-chat-w')}; }""")
            assert g768["docSW"]<=g768["vw"],("V6.66: 768 가로 넘침",g768)
            assert g768["dlg"]["l"]>=-1 and g768["view"]["l"]>=0,("V6.66: 768 공유 채팅 창이 화면 왼쪽 밖으로 나갔다",g768["dlg"],g768["view"])
            assert g768["dlg"]["r"]<=g768["vw"]-340+1,("V6.66: 768 공유 채팅 창이 오른쪽 개인 채팅 칸을 덮었다",g768["dlg"])
            assert g768["chat"]["h"]>=300,("V6.66: 768 채팅 기록 칸",g768["chat"])
            print(f"PASS V6.66 768x1024 shared chat dialog: left={g768['dlg']['l']:.0f}px width={g768['dlg']['w']:.0f}px viewLeft={g768['view']['l']:.0f}px (chat column {g768['chatW'].strip()})",flush=True)
            await page768.close()
            # V6.67: (a) 실서버 연결(작성 가능) 상태의 일상 보고 작성줄 — 폰(390)·태블릿 대화창(768)은 두 줄, 넓은 화면(1440)은 한 줄 그대로.
            #   (b) 넓은 화면(768·1440) 공유 채팅 멘션 칩 24px. (c) 업무 카드 제목 버튼 24px. (d) 데모 자료실 첨부 「열기」 24px.
            #   모두 가상 픽스처 GET 만 쓰고 쓰기는 거절한다.
            READER667={"actor":"jihun","role":"owner","credential":"role_key","can_write":True,"can_write_summary":True}
            async def make667(page,demomode=False):
                if not demomode:
                    async def handle667(route):
                        req=route.request; path=urlsplit(req.url).path
                        if not req.url.startswith(base+"/"):
                            await route.abort();return
                        if path.startswith("/api/"):
                            if req.method!="GET":
                                await route.fulfill(status=403,json={"error":"fixture_readonly"});return
                            if path=="/api/whoami":
                                await route.fulfill(status=200,json={"actor":"jihun","role":"owner","authenticated":True,"credential":"role_key","can_write":True});return
                            if path=="/api/state":
                                await route.fulfill(status=200,json=STATE);return
                            if path=="/api/notion/board":
                                await route.fulfill(status=200,json=BOARD);return
                            if path=="/api/rooms/daily/messages":
                                await route.fulfill(status=200,json={"messages":[],"reader":READER667});return
                            if path=="/api/daily/summary":
                                await route.fulfill(status=200,json={"summary":{"categories":[],"actions":[]},"reader":READER667});return
                            if path=="/api/rooms/daily/contract":
                                await route.fulfill(status=200,json={"categories":[],"ssalmuk":{"version":1}});return
                            if path=="/api/events":
                                await route.fulfill(status=200,json={"events":[],"cursor":0,"last_seq":0});return
                            if path=="/api/tasks":
                                await route.fulfill(status=200,json={"tasks":STATE["tasks"]});return
                            if path=="/api/messages":
                                await route.fulfill(status=200,json={"messages":[]});return
                            await route.fulfill(status=200,json={});return
                        await route.continue_()
                    await page.route("**/*",handle667)
                    await page.add_init_script("localStorage.setItem('pickle-hq:config:v1',JSON.stringify({mode:'office_api',office:{baseUrl:location.origin,key:'fixture-only',pollMs:60000}}));")
                await page.goto(base+"/index.html",wait_until="domcontentloaded")
                await page.wait_for_function("window.HQWorkspace && typeof HQWorkspace.open==='function'",timeout=30000)
            COMPOSE667="""() => { const R=(e)=>{const r=e.getBoundingClientRect(); return {l:r.left,r:r.right,t:r.top,b:r.bottom,w:r.width,h:r.height};};
              const comp=document.querySelector('#hqWorkspaceBody .hqd-compose'); if(!comp) return null; const sec=comp.closest('.hqd-section');
              return {vw:innerWidth,docSW:document.documentElement.scrollWidth,comp:R(comp),compSW:comp.scrollWidth,compCW:comp.clientWidth,sec:R(sec),
                sel:R(comp.querySelector('select')),ta:R(comp.querySelector('textarea')),btn:R(comp.querySelector('button'))}; }"""
            page667=await browser.new_page(viewport={"width":390,"height":844},reduced_motion="reduce",timezone_id="Asia/Seoul",has_touch=True)
            await make667(page667)
            await page667.evaluate("HQWorkspace.open('daily','personal')")
            await page667.locator("#hqWorkspaceBody .hqd-compose").wait_for(state="visible",timeout=20000)
            c390=await page667.evaluate(COMPOSE667)
            assert c390["docSW"]<=c390["vw"],("V6.67: 390 일상 보고 가로 넘침",c390)
            assert c390["compSW"]<=c390["compCW"]+1,("V6.67: 390 작성줄이 섹션을 넘었다",c390)
            assert c390["ta"]["w"]>=180,("V6.67: 390 보고 입력칸이 너무 좁다(카테고리 선택칸이 한 줄을 먹었다)",c390["ta"])
            assert c390["btn"]["r"]<=c390["sec"]["r"]+0.5 and c390["btn"]["r"]<=c390["vw"]+0.5,("V6.67: 390 보고 버튼이 오른쪽 밖으로 잘렸다",c390)
            assert c390["btn"]["h"]>=24,("V6.67: 390 보고 버튼 높이",c390["btn"])
            assert c390["sel"]["w"]>=c390["comp"]["w"]-20,("V6.67: 390 카테고리 선택칸이 윗줄 전체를 쓰지 않는다",c390)
            print(f"PASS V6.67 390x844 daily compose: select={c390['sel']['w']:.0f}px textarea={c390['ta']['w']:.0f}x{c390['ta']['h']:.0f}px buttonRight={c390['btn']['r']:.0f}<=section {c390['sec']['r']:.0f}",flush=True)
            await page667.close()
            page667t=await browser.new_page(viewport={"width":768,"height":1024},reduced_motion="reduce",timezone_id="Asia/Seoul")
            await make667(page667t)
            await page667t.evaluate("HQWorkspace.open('daily','personal')")
            await page667t.locator("#hqWorkspaceBody .hqd-compose").wait_for(state="visible",timeout=20000)
            c768=await page667t.evaluate(COMPOSE667)
            assert c768["ta"]["w"]>=200 and c768["btn"]["r"]<=c768["sec"]["r"]+0.5,("V6.67: 768 대화창 일상 보고 작성줄",c768)
            await page667t.evaluate("HQWorkspace.open('chat','system')")
            await page667t.locator("#viewChat").wait_for(state="visible")
            await page667t.wait_for_timeout(500)
            m768=await page667t.evaluate("""() => { const q=document.getElementById('mentionBtns'); const top=document.querySelector('#composer .composer__top').getBoundingClientRect();
              const btns=Array.from(q.querySelectorAll('button')).map(b=>{const r=b.getBoundingClientRect(); return {t:b.textContent,l:r.left,r:r.right,w:r.width,h:r.height};});
              return {vw:innerWidth,docSW:document.documentElement.scrollWidth,topR:top.right,btns}; }""")
            assert len(m768["btns"])==8 and m768["docSW"]<=m768["vw"],("V6.67: 768 멘션 칩",m768)
            for b in m768["btns"]:
                assert b["h"]>=24 and b["r"]<=m768["vw"]+1 and b["l"]>=0,("V6.67: 768 멘션 칩 높이 24px 미만(넓은 화면)",b)
            await page667t.evaluate("HQWorkspace.open('work','personal')")
            await page667t.wait_for_timeout(700)
            t768=await page667t.evaluate("""() => Array.from(document.querySelectorAll('#hqWorkspaceBody .tcard__title')).filter(e=>e.getBoundingClientRect().width>2).map(e=>{const r=e.getBoundingClientRect(); return {t:e.textContent.trim().slice(0,14),w:r.width,h:r.height};})""")
            assert len(t768)>=1,("V6.67: 768 업무 카드가 없다",t768)
            for t in t768:
                assert t["h"]>=24,("V6.67: 768 업무 카드 제목 버튼 높이 24px 미만",t)
            print(f"PASS V6.67 768x1024: compose textarea={c768['ta']['w']:.0f}px mention={m768['btns'][0]['w']:.0f}x{m768['btns'][0]['h']:.0f}px tcard title h={t768[0]['h']:.0f}px",flush=True)
            await page667t.close()
            page667d=await browser.new_page(viewport={"width":1440,"height":900},reduced_motion="reduce",timezone_id="Asia/Seoul")
            await make667(page667d)
            await page667d.evaluate("HQWorkspace.open('daily','personal')")
            await page667d.locator("#hqWorkspaceBody .hqd-compose").wait_for(state="visible",timeout=20000)
            c1440=await page667d.evaluate(COMPOSE667)
            assert c1440["ta"]["w"]>=500 and c1440["sel"]["w"]<=320,("V6.67: 1440 작성줄은 한 줄 배치 그대로여야 한다",c1440)
            await page667d.evaluate("HQWorkspace.open('chat','system')")
            await page667d.locator("#viewChat").wait_for(state="visible")
            await page667d.wait_for_timeout(500)
            m1440=await page667d.evaluate("""() => Array.from(document.querySelectorAll('#mentionBtns button')).map(b=>{const r=b.getBoundingClientRect(); return {w:r.width,h:r.height,r:r.right};})""")
            assert len(m1440)==8 and all(b["h"]>=24 for b in m1440),("V6.67: 1440 멘션 칩 높이 24px 미만",m1440)
            print(f"PASS V6.67 1440x900: compose textarea={c1440['ta']['w']:.0f}px (one row) mention h={m1440[0]['h']:.0f}px",flush=True)
            await page667d.close()
            page667e=await browser.new_page(viewport={"width":1440,"height":900},reduced_motion="reduce",timezone_id="Asia/Seoul")
            await make667(page667e,demomode=True)
            await page667e.wait_for_timeout(1800)
            await page667e.evaluate("HQWorkspace.open('approval','personal')")
            await page667e.wait_for_timeout(600)
            l1440=await page667e.evaluate("""() => Array.from(document.querySelectorAll('#hqWorkspaceBody .linkbtn')).filter(e=>e.getBoundingClientRect().width>2).map(e=>{const r=e.getBoundingClientRect(); return {t:e.textContent.trim(),w:r.width,h:r.height};})""")
            assert len(l1440)>=1 and all(x["w"]>=24 and x["h"]>=24 for x in l1440),("V6.67: 자료실 첨부 열기 버튼이 24px 미만",l1440)
            print(f"PASS V6.67 1440x900 demo approval linkbtn: {l1440[0]['t']} {l1440[0]['w']:.0f}x{l1440[0]['h']:.0f}px",flush=True)
            await page667e.close()
            # V6.68: 남은 24px 미만 조작 요소 — 개인 비서 칸 3종(작업실 대화 보기·대화 옵션·전송 전 확인), 접이식 요약 5종
            #   (업무 카드 관련 자료·협업 · 결재함 기존 공개 검수 문서 목록 · 자료실 대화상자 파일 등록 · 일상 보고 연결·인계 · 완료 내역),
            #   768 대화창 실서버 연결 일상 보고 카테고리 선택칸. 모두 가상 픽스처 GET 만 쓰고 쓰기는 거절한다.
            ACTIONS668=[{"action_id":"act_fixture001","kind":"deadline","title":"가상 마감 업무","status":"open","owner":"pickle2","due_at":"2026-12-17","note":""},
                        {"action_id":"act_fixture002","kind":"deadline","title":"가상 완료 업무","status":"done","owner":"gpt","due_at":"2026-12-16","note":""}]
            async def make668(page,actions=None):
                async def handle668(route):
                    req=route.request; path=urlsplit(req.url).path
                    if not req.url.startswith(base+"/"):
                        await route.abort();return
                    if path.startswith("/api/"):
                        if req.method!="GET":
                            await route.fulfill(status=403,json={"error":"fixture_readonly"});return
                        if path=="/api/whoami":
                            await route.fulfill(status=200,json={"actor":"jihun","role":"owner","authenticated":True,"credential":"role_key","can_write":True});return
                        if path=="/api/state":
                            await route.fulfill(status=200,json=STATE);return
                        if path=="/api/notion/board":
                            await route.fulfill(status=200,json=BOARD);return
                        if path=="/api/rooms/daily/messages":
                            await route.fulfill(status=200,json={"messages":[],"reader":READER667});return
                        if path=="/api/daily/summary":
                            await route.fulfill(status=200,json={"summary":{"categories":[],"actions":actions or []},"reader":READER667});return
                        if path=="/api/rooms/daily/contract":
                            await route.fulfill(status=200,json={"categories":[],"ssalmuk":{"version":1}});return
                        if path=="/api/events":
                            await route.fulfill(status=200,json={"events":[],"cursor":0,"last_seq":0});return
                        if path=="/api/tasks":
                            await route.fulfill(status=200,json={"tasks":STATE["tasks"]});return
                        if path=="/api/messages":
                            await route.fulfill(status=200,json={"messages":[]});return
                        await route.fulfill(status=200,json={});return
                    await route.continue_()
                await page.route("**/*",handle668)
                await page.add_init_script("localStorage.setItem('pickle-hq:config:v1',JSON.stringify({mode:'office_api',office:{baseUrl:location.origin,key:'fixture-only',pollMs:60000}}));")
                await page.goto(base+"/index.html",wait_until="domcontentloaded")
                await page.wait_for_function("window.HQWorkspace && typeof HQWorkspace.open==='function'",timeout=30000)
            def tiny(js): return [x for x in js if x["w"]>2 and x["h"]>2 and (x["h"]<23.5 or x["w"]<23.5)]
            PCHAT668="""(sel) => Array.from(document.querySelectorAll(sel)).map(e=>{const r=e.getBoundingClientRect(); return {t:(e.textContent||'').trim().slice(0,14),w:r.width,h:r.height};})"""
            # (1) 390×844 개인 비서 시트: 대화 옵션·전송 전 확인(작업실 대화 보기는 픽스처에 AI 작업실 대화가 없으면 숨김 상태다)
            page668a=await browser.new_page(viewport={"width":390,"height":844},reduced_motion="reduce",timezone_id="Asia/Seoul",has_touch=True)
            await make668(page668a)
            await page668a.wait_for_timeout(1200)
            await page668a.evaluate("HQWorkspace.open('personalChat','personal')")
            await page668a.wait_for_timeout(700)
            pc390=await page668a.evaluate("""(sel) => Array.from(document.querySelectorAll(sel)).map(e=>{const r=e.getBoundingClientRect(); return {t:(e.textContent||'').trim().slice(0,14),w:r.width,h:r.height};})""","#hqShellChat .hq-chat-options>summary, #hqShellChat #hqCommandPreview>summary, #hqShellChat #homeChatRoom:not([hidden])")
            assert len(pc390)>=2,("V6.68: 390 개인 비서 칸의 대화 옵션·전송 전 확인이 없다",pc390)
            for x in pc390:
                assert x["h"]>=24,("V6.68: 390 개인 비서 칸 조작 요소 높이 24px 미만",x)
            print(f"PASS V6.68 390x844 personal chat: "+", ".join(f"{x['t']} h={x['h']:.0f}px" for x in pc390),flush=True)
            await page668a.close()
            # (2) 1440×900: 오른쪽 개인 비서 칸 + 업무 카드 관련 자료·협업 + 결재함 기존 공개 검수 문서 목록 + 자료실 대화상자 파일 등록
            page668b=await browser.new_page(viewport={"width":1440,"height":900},reduced_motion="reduce",timezone_id="Asia/Seoul")
            await make668(page668b)
            await page668b.wait_for_timeout(1200)
            pc1440=await page668b.evaluate(PCHAT668,"#hqShellChat .hq-chat-options>summary, #hqShellChat #hqCommandPreview>summary, #hqShellChat #homeChatRoom:not([hidden])")
            assert len(pc1440)>=2 and all(x["h"]>=24 for x in pc1440),("V6.68: 1440 개인 비서 칸 조작 요소 높이 24px 미만",pc1440)
            await page668b.evaluate("HQWorkspace.open('work','personal')")
            await page668b.wait_for_timeout(800)
            q1440=await page668b.evaluate(PCHAT668,"#hqWorkspaceBody .hq-quest-options>summary")
            assert len(q1440)>=1 and all(x["h"]>=24 for x in q1440),("V6.68: 1440 업무 카드 관련 자료·협업 요약 높이 24px 미만",q1440)
            await page668b.evaluate("()=>{const b=document.querySelector('#hqWorkspaceBody [data-act=artifacts]'); if(b) b.click();}")
            await page668b.wait_for_timeout(800)
            u1440=await page668b.evaluate(PCHAT668,"#homeArtifactsDialog .hq-results-upload>summary")
            assert len(u1440)>=1 and all(x["h"]>=24 for x in u1440),("V6.68: 자료실 대화상자 파일 등록 요약 높이 24px 미만",u1440)
            await page668b.evaluate("()=>{const d=document.getElementById('homeArtifactsDialog'); if(d&&d.open) d.close();}")
            await page668b.evaluate("HQWorkspace.open('approval','personal')")
            await page668b.wait_for_timeout(800)
            a1440=await page668b.evaluate(PCHAT668,"#hqWorkspaceBody #artifactList details>summary")
            assert len(a1440)>=1 and all(x["h"]>=24 for x in a1440),("V6.68: 결재함 기존 공개 검수 문서 목록 요약 높이 24px 미만",a1440)
            print(f"PASS V6.68 1440x900: personal={len(pc1440)} quest h={q1440[0]['h']:.0f}px upload h={u1440[0]['h']:.0f}px approval summary h={a1440[0]['h']:.0f}px",flush=True)
            await page668b.close()
            # (3) 768×1024 실서버 연결 일상 보고: 카테고리 선택칸 ≥24px + 처리할 일 연결·인계·완료 내역 요약 ≥24px
            page668c=await browser.new_page(viewport={"width":768,"height":1024},reduced_motion="reduce",timezone_id="Asia/Seoul")
            await make668(page668c,actions=ACTIONS668)
            await page668c.wait_for_timeout(1200)
            await page668c.evaluate("HQWorkspace.open('daily','personal')")
            await page668c.locator("#hqWorkspaceBody .hqd-compose").wait_for(state="visible",timeout=20000)
            await page668c.wait_for_timeout(500)
            d768=await page668c.evaluate("""() => { const R=(e)=>{const r=e.getBoundingClientRect(); return {w:r.width,h:r.height};};
              const sel=document.querySelector('#hqWorkspaceBody .hqd-compose select');
              const more=Array.from(document.querySelectorAll('#hqWorkspaceBody .hqd-inline-more>summary')).map(R);
              const done=Array.from(document.querySelectorAll('#hqWorkspaceBody .hqd-done>summary')).map(R);
              return {vw:innerWidth,docSW:document.documentElement.scrollWidth,sel:sel?R(sel):null,more,done}; }""")
            assert d768["docSW"]<=d768["vw"],("V6.68: 768 일상 보고 가로 넘침",d768)
            assert d768["sel"] and d768["sel"]["h"]>=24,("V6.68: 768 일상 보고 카테고리 선택칸 높이 24px 미만",d768["sel"])
            assert len(d768["more"])>=1 and all(x["h"]>=24 for x in d768["more"]),("V6.68: 연결·인계 요약 높이 24px 미만",d768["more"])
            assert len(d768["done"])>=1 and all(x["h"]>=24 for x in d768["done"]),("V6.68: 완료 내역 요약 높이 24px 미만",d768["done"])
            print(f"PASS V6.68 768x1024 daily: select h={d768['sel']['h']:.0f}px inline-more h={d768['more'][0]['h']:.0f}px done h={d768['done'][0]['h']:.0f}px",flush=True)
            await page668c.close()
            # V6.69: 지도 위 상태 칩(.v6-chip) 24px — V6.64~68 뒤에 마지막으로 남은 WCAG 2.5.8 미달 조작 요소,
            #   낮은 대비 글자(라이트 역할 순위 출처 줄·회의실 탁자·다크 조직도·결재함)와 보조 글자 토큰 --muted 를 4.5:1 이상으로.
            #   로컬 데모(서버 설정 없음)만 쓰고 쓰기·외부 호출은 없다.
            CONTRAST669="""(sel) => {
              const P=(c)=>{const m=(c||'').match(/rgba?\\(([^)]+)\\)/); if(!m) return null; const p=m[1].split(/[,\\s\\/]+/).filter(Boolean).map(Number); return {r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1};};
              const L=(c)=>{const f=(v)=>{v/=255; return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);}; return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b);};
              const bl=(f,b)=>({r:f.r*f.a+b.r*(1-f.a),g:f.g*f.a+b.g*(1-f.a),b:f.b*f.a+b.b*(1-f.a),a:1});
              const el=document.querySelector(sel); if(!el) return null;
              const st=getComputedStyle(el); const fg=P(st.color);
              let layers=[], n=el, bg=null;
              while(n && n.nodeType===1){ const s=getComputedStyle(n); const c=P(s.backgroundColor); if(c && c.a>0.01){layers.push(c); if(c.a>=0.999){ bg=layers[layers.length-1]; for(let i=layers.length-2;i>=0;i--) bg=bl(layers[i],bg); break; }} n=n.parentElement; }
              if(!bg) return {color:st.color, bg:null, ratio:null};
              const fb=bl(fg,bg); const r=(Math.max(L(fb),L(bg))+0.05)/(Math.min(L(fb),L(bg))+0.05);
              const b=el.getBoundingClientRect();
              return {color:st.color, bg:'rgb('+Math.round(bg.r)+','+Math.round(bg.g)+','+Math.round(bg.b)+')', ratio:Math.round(r*100)/100, w:b.width, h:b.height, text:(el.textContent||'').trim().slice(0,18)};
            }"""
            CHIP669="""() => { const cs=Array.from(document.querySelectorAll('.v6-chip')).filter(c=>!c.hidden && c.getBoundingClientRect().width>2).map(c=>{const r=c.getBoundingClientRect(); return {t:((c.querySelector('.v6-chip__status')||c).textContent||'').trim().slice(0,12), w:r.width, h:r.height};});
              return {n:cs.length, chips:cs, docSW:document.documentElement.scrollWidth, vw:innerWidth, muted:(getComputedStyle(document.documentElement).getPropertyValue('--muted')||'').trim()}; }"""
            async def demo669(page,dark):
                if dark: await page.add_init_script("try{localStorage.setItem('hq-theme','dark')}catch(e){}")
                await page.goto(base+"/index.html",wait_until="domcontentloaded")
                await page.wait_for_function("window.HQOfficeV6Scene && document.querySelectorAll('.v6-chip').length>0",timeout=30000)
                await page.wait_for_timeout(1500)
            # (1) 390×844 라이트: 지도 상태 칩 ≥24px + 라이트 역할 순위 출처 줄·회의실 탁자 대비
            page669a=await browser.new_page(viewport={"width":390,"height":844},reduced_motion="reduce",timezone_id="Asia/Seoul",has_touch=True)
            await demo669(page669a,False)
            chips390=await page669a.evaluate(CHIP669)
            assert chips390["n"]>=3 and chips390["docSW"]<=chips390["vw"],("V6.69: 390 지도 상태 칩",chips390)
            for ch in chips390["chips"]: assert ch["h"]>=24,("V6.69: 390 지도 상태 칩 높이 24px 미만",ch)
            assert chips390["muted"]=="#66666c",("V6.69: 라이트 --muted",chips390["muted"])
            await page669a.evaluate("HQWorkspace.open('crew','personal')")
            await page669a.wait_for_selector("#hqWorkspaceBody #hqWorkRanksSrc",timeout=15000)
            src390=await page669a.evaluate(CONTRAST669,"#hqWorkspaceBody .hq-ranks__src")
            assert src390 and src390["ratio"]>=4.5,("V6.69: 390 라이트 역할 순위 출처 줄 대비 4.5 미만",src390)
            await page669a.evaluate("HQWorkspace.open('meeting','personal')"); await page669a.wait_for_timeout(600)
            mt390=await page669a.evaluate(CONTRAST669,"#hqWorkspaceBody .meeting__table span")
            assert mt390 and mt390["ratio"]>=4.5,("V6.69: 390 회의실 탁자 글자 대비 4.5 미만",mt390)
            print(f"PASS V6.69 390x844 light: chips n={chips390['n']} h={chips390['chips'][0]['h']:.0f}px ranks-src={src390['ratio']} meeting-table={mt390['ratio']}",flush=True)
            await page669a.close()
            # (2) 390×844 다크: 칩 ≥24px + 조직도(가안·오프라인·배정 차단)·결재함 독립 QA 결과 네 상태 대비
            page669b=await browser.new_page(viewport={"width":390,"height":844},reduced_motion="reduce",timezone_id="Asia/Seoul",has_touch=True)
            await demo669(page669b,True)
            chips390d=await page669b.evaluate(CHIP669)
            assert chips390d["n"]>=3 and all(x["h"]>=24 for x in chips390d["chips"]),("V6.69: 390 다크 지도 상태 칩",chips390d)
            assert chips390d["muted"]=="#9d9da5",("V6.69: 다크 --muted",chips390d["muted"])
            await page669b.evaluate("HQWorkspace.open('org','personal')"); await page669b.wait_for_timeout(700)
            org669={"가안":await page669b.evaluate(CONTRAST669,"#hqWorkspaceBody .org-acct__meta em"),
                    "오프라인":await page669b.evaluate(CONTRAST669,'#hqWorkspaceBody .org-acct__st[data-status="offline"]'),
                    "배정 차단":await page669b.evaluate(CONTRAST669,"#hqWorkspaceBody .org-role.is-blocked .org-role__s")}
            for nm,v in org669.items(): assert v and v["ratio"]>=4.5,("V6.69: 390 다크 조직도 "+nm+" 대비 4.5 미만",v)
            await page669b.evaluate("HQWorkspace.open('approval','personal')"); await page669b.wait_for_timeout(700)
            qa669={}
            for stt in ("passed","failed","blocked","pending"):
                await page669b.evaluate("(stt)=>{const q=document.querySelector('#hqWorkspaceBody .appr__qa'); if(q) q.dataset.state=stt;}",stt)
                qa669[stt]=await page669b.evaluate(CONTRAST669,"#hqWorkspaceBody .appr__qa span")
            for stt,v in qa669.items(): assert v and v["ratio"]>=4.5,("V6.69: 390 다크 결재함 QA "+stt+" 대비 4.5 미만",v)
            print(f"PASS V6.69 390x844 dark: chips h={chips390d['chips'][0]['h']:.0f}px org={[round(v['ratio'],2) for v in org669.values()]} qa={[round(v['ratio'],2) for v in qa669.values()]}",flush=True)
            await page669b.close()
            # (3) 1440×900 라이트·다크: 칩 ≥24px 와 대비 재확인
            page669c=await browser.new_page(viewport={"width":1440,"height":900},reduced_motion="reduce",timezone_id="Asia/Seoul")
            await demo669(page669c,False)
            chips1440=await page669c.evaluate(CHIP669)
            assert chips1440["n"]>=3 and all(x["h"]>=24 for x in chips1440["chips"]),("V6.69: 1440 지도 상태 칩",chips1440)
            await page669c.evaluate("HQWorkspace.open('crew','personal')")
            await page669c.wait_for_selector("#hqWorkspaceBody #hqWorkRanksSrc",timeout=15000)
            src1440=await page669c.evaluate(CONTRAST669,"#hqWorkspaceBody .hq-ranks__src")
            assert src1440 and src1440["ratio"]>=4.5,("V6.69: 1440 라이트 역할 순위 출처 줄 대비 4.5 미만",src1440)
            print(f"PASS V6.69 1440x900 light: chips h={chips1440['chips'][0]['h']:.0f}px ranks-src={src1440['ratio']}",flush=True)
            await page669c.close()
            page669d=await browser.new_page(viewport={"width":1440,"height":900},reduced_motion="reduce",timezone_id="Asia/Seoul")
            await demo669(page669d,True)
            chips1440d=await page669d.evaluate(CHIP669)
            assert chips1440d["n"]>=3 and all(x["h"]>=24 for x in chips1440d["chips"]),("V6.69: 1440 다크 지도 상태 칩",chips1440d)
            await page669d.evaluate("HQWorkspace.open('org','personal')"); await page669d.wait_for_timeout(700)
            org1440=await page669d.evaluate(CONTRAST669,"#hqWorkspaceBody .org-acct__meta em")
            assert org1440 and org1440["ratio"]>=4.5,("V6.69: 1440 다크 조직도 가안 대비 4.5 미만",org1440)
            await page669d.evaluate("HQWorkspace.open('approval','personal')"); await page669d.wait_for_timeout(700)
            qa1440=await page669d.evaluate(CONTRAST669,"#hqWorkspaceBody .appr__qa span")
            assert qa1440 and qa1440["ratio"]>=4.5,("V6.69: 1440 다크 결재함 QA 대비 4.5 미만",qa1440)
            print(f"PASS V6.69 1440x900 dark: chips h={chips1440d['chips'][0]['h']:.0f}px org-em={org1440['ratio']} qa={qa1440['ratio']}",flush=True)
            await page669d.close()
            await browser.close()
    finally:srv.shutdown();srv.server_close()

if __name__=="__main__":asyncio.run(main())
