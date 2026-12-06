# V6.31 manual capacity planner (2026-12-07)
## Benchmark
The supplied screenshot shows a shared dashboard for Gemini app, Antigravity and Google Flow, including current usage, per-job cost, reset time, reset buffer, estimated task quantity, current-cycle time allocation and a 24-hour cycle forecast. The screenshot itself contains both 10% and 13% per-item figures; treat these as illustrative, not verified provider limits. No provider subscriptions, actual account limits, reset behavior or shared quota independence are inferred.
## Implementation
- Existing AI quota and dispatch panels link to the manual calculator. Supports existing AI accounts plus separate Gemini app, Antigravity and Flow entries; no new agent or provider integration.
- Integer input in %, credits, requests, tokens or minutes. Available = max(0, cap - used - reserved - unknown - safety). Capacity = floor(available / per-job estimate). Optional independent secondary quota reduces capacity to the lower count. Avoid double-counting shared pools; user must enter same pool and account for competing reservations.
- Optional next reset in KST with safety buffer and job duration. Sequential preview count is bounded by both quota and time; preview is limited to 100 rows. Without a usable reset no schedule is asserted.
- Next 24h preview requires an explicit full-reset scenario and cycle length. It excludes partial future windows; at most 24 cycles. Secondary quota, outstanding reservations and unknown usage suppress the projection. This is a scenario, not proof that provider resets or credits replenish.
- Manual calculations, account-specific in-memory inputs, explicit calculation log (30 records), JSON export, clearing all inputs/log. Nothing is saved to the server or automatically run. Data is lost on refresh. Existing observed usage data is not overwritten.
- No automatic provider polling, execution, token spending, notification, purchase, SSH, task reservation, server settlement or budget authorization. Real usage adapters and scheduling remain operational work.
## Validation
Node tests include screenshot-style example, credit arithmetic, shared quota, stale/unknown reset, non-overlap, bounded forecast, invalid inputs and large preview. Browser tests exercise existing index at mobile and desktop sizes, dark/light, calculation, history and separate account inputs.
