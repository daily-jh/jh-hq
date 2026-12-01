# V5.5.13 — Gemini #47 foreground handoff integration gate

The #595 report states that two source files exist, but neither raw file has been accessible in GitHub or project/library search. This draft does not contain fabricated coordinates, PNGs or approval. Do not merge until both originals are verified.

## Expected source and conversion
- Source: foreground-masks.json and foreground_desks_mask.png (reported 1448×1086), plus SHA256 of each and master noon.png.
- Compare actual JSON schema, pixel/normalized coordinate units, bbox origin and extent, occludeBelowY semantics and zIndex against approved main layout. Do not infer units or assume an arbitrary raw schema.
- Confirm all 9 layer IDs and all 13 actor IDs match actual source, inspect transparent RGBA pixels, compare morning/day/evening furniture alignment. Confirm anchor-to-target mapping and each actor's seated sprite contains no duplicated chair/desk. Existing collision geometry remains authoritative.
- Normalize approved data into layout.occlusion: approved=true; alpha.approved=true, semantics="foreground-alpha", units="normalized-xyxy", width/height matching layout, alignedAllMoods=true, image="assets/office/backgrounds/single/foreground_desks_mask.png", layers=[{id,bbox:[left,top,right,bottom],occludeBelowY}]. Each layer clips the current mood background using the full canvas alpha mask. If not aligned across moods, leave feature disabled until separate approved masks exist.
- layout.occlusion.seats=[{actor,target,x,y,h,sitPose,facing,maskId}], x/y/h normalized; target must be actual navigation target. Only activate for verified, non-moving actor at exact measured point and working state. Facing is retained as metadata; no unverified sprite flips.
- Runtime validates alpha asset dimensions and nonempty coverage within every configured furniture rectangle plus transparency, fails closed. These are structural checks, not visual proof of correct masking. Existing polygons remain a fallback where approved. 
- After asset integration, run all tests, inspect 13 actors seated and walking, no floating or double sprites, compare all 3 moods, mobile zoom, route collision/arrival, and existing commands, meetings, approvals. Actual browser QA mandatory.
