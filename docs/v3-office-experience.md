# V3.0 Office Experience — living workplace / design-first
Decision: #214, tasks #24 motion / #25 research / #26 independent QA. Existing main/AWS unchanged. GPT art direction & UI, Pickle1 animation/scene engine, Gemini interaction research, Pickle2 test. Claude suspended, Notion knowledge store.
 
## Source inspection
- Existing 1F, 2F, 3F day backgrounds visually reopened, including desks, lounge/cafe, meeting spaces. Keep bright wood/glass/white miniature office, no exterior garden.
- Current GPT stand/tablet/sofa, Pickle1 desk, Gemini stand and GPT avatar actually viewed. Current characters have felt/plush textures and distinct parent identities; same parent sprite in buildRoles/refreshRoles causes scaled duplicates. `roleActivity` currently labels generic connected standby as working even without a role match. `rolePose` chooses parent desk/sofa/stand; `stepActor` uses fixed -01 walk frames rather than multi-frame cycles. Existing seat maps use sofa-containing images for desk meeting seats: review furniture collision, don't put a sofa sprite onto meeting chair.
- Prior master spec 1.1 and Notion JHK-5 record 19 original source sheets, 245 draft sprites, 7 avatars; ZIP/video bytes unavailable in this session. Retrieve original from Pickle1, inspect visually, do not treat draft crop outputs as approved. `assets/org/office-appearance-v3.json` is an actual 15-path verified pose catalog and new six-model art brief, not generated new art.

## Visual contract
- Keep verified identities: representative golden retriever/navy, GPT husky/black hoodie/glasses, Pickle1 white rabbit/mint/headset, Pickle2 brown bear/blue vest/glasses, Gemini silver fox/purple knit. Claude preserved but excluded. Notion owl becomes library/archive guide illustration, not executing employee.
- Six new model designs use distinct species, silhouettes, fur, attire and accessories in appearance catalog; no scaled parent reuse. New art requires transparent original frames, consistent light/camera/size, foot/seat anchors, texture match. Candidate models show in model catalog only until true execution binding. Flash-Lite pilot verified but no general work dispatch; don't spawn a second Gemini doing phantom jobs.
- Target walk 4 directions × 6 frames, type/read/review/present/hand-off, sit/stand transition, idle blink, coffee/lounge/casual chat. If unavailable, use verified pose + explicit visual-only transition, not fake frame count. Avoid sliding a standing person as the final walk solution. Separate chair/desk/character, use front masks and correct groundY depth. Preview gallery is separate from live status.
- Existing 3F strategy/management and large meeting, 2F system/QA/development & meeting, 1F archive/research/cafe/lounge. Resolve prior master spec's research room difference against actual layout before moving walls. No new floor art without approval; reserve empty dev room for collaboration only if feasible.

## Motion contract (Pickle1)
Projection, not a task execution engine. Inputs are server-confirmed actor identity/presence, assigned task IDs/status, explicitly shared collaboration/project IDs/participant IDs, event evidence, seat/route data. Don't derive membership from keyword/title similarity, don't change task status due to a scene animation. Distinguish received, accepted, doing, QA, completed, blocked, idle, unknown. Actual task state and scene action separate.
 
| Source condition | scene action | explicit label |
|---|---|---|
| newly assigned task todo, awaiting confirmation | neutral idle / optional notification | 배정 대기 |
| accepted/doing, verified actor | route to reserved suitable work seat, sit, role pose | 업무명/진행 중; evidence timestamp |
| 2+ active verified participants in explicit shared work session | route separately to one room, reserve distinct seats, stagger entry; shared table if seats available | 협업 / same task group |
| QA handoff confirmed | author hands off result, reviewer walks to QA seat and reviews | 검수 요청 / 검수 중 according to server |
| done/idle connected, no active work | choose lounge/cafe/corridor, small irregular dwell, casual gesture | 대기 · 시각 연출 |
| offline/unknown/suspended | no active work/meeting motion; optional muted resting/home marker | 접속 미확인 or 운영 제외 |
| user pauses / prefers reduced motion | stop nonessential motion, maintain functional state | 움직임 줄임 |

Use stable actor ID, route version, explicit floor transfer portals, no walls/furniture path, seat reservation and TTL release, dynamic replan on task/state/occupancy change, throttle repeated polling, avoid rewinding actors on identical state, bounded pathing, no simultaneous double placement. Existing engine layer/back/front, seat anchors, collisions preserved. Ambient motion only when verified active idle, never call provider or incur tokens for animation. Shared room task group if no known collaboration, display related team work as separate tasks, not invented joint meeting. User can switch "업무만"/"자유 이동"/"움직임 정지"; use reduced-motion and hidden-tab pause. Show room names and active work counts based on source, not animation.
 
## Acceptance
- Test 390×844 and 1366/1920 desktop. No wall-crossing, no chair overlap, no duplicate employees/false active candidates; no background work calls from motion; stable tasks over 10 polls; transition idle→assign→work→QA→done→lounge; actual shared session two seats, reassign mid-route, blocked/suspended, route absent, full room, reload, reduced motion/hidden tab, keyboard/zoom.
- Capture same scripted timeline before/after as video, compare representative's original when available. Record frame timing/performance, test FPS target 30+ desktop/20+ mobile on named devices (not measured yet). Avoid permanent bubbles; compact hover/select panel, room-level summaries, min touch targets.
- Release gate: real new plush artwork approved + motion engine integration + independent QA, no fake online/working, no production deploy before verification.
