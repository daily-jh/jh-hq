# JH-HQ Office UX v2

## Visual direction
Bright ivory, white, light oak, sage accents, glass partitions and natural light. Miniature flocked animal characters. Original branding.

## Space model
CEO, operations, GPT design/data, Claude development, Pickle infrastructure, Pickle support, meeting, lobby, garden, lounge. Lounge target 20–25% of usable area, seating 13+, cafe, sofas, dining, quiet window zone. Keep separate team rooms. Full map and explicit room zoom; never auto zoom on keyboard or state updates.

## State contract proposal (not deployed)
Agent ID, room ID, activity, observed timestamp, source, optional task ID. Unknown when no evidence; distinguish virtual roles from independent agents. Map work/design/research/meeting/approval/error/rest to poses and props. Never infer real rest or attendance from animation. Reduced motion and static fallback.

## Acceptance
Mobile map fills available width, no horizontal scroll, input font >=16px, keyboard does not resize map, rotation works, room zoom has reset. Validate iOS Safari and in-app browser. No actual case-management data or private storage references in UI, events, logs or shared repositories.

## Dependencies
New artwork, room coordinates, server roster and state events require implementation. Current API does not expose agent creation or room events. Existing map remains until replacement is verified.
