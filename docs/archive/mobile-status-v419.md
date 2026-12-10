# V4.19 mobile status contract

The reference uses a public HTML dashboard, home-screen installation and status.json aggregation. JH-HQ already has an installable manifest and a protected AWS daily summary. Keep the office map as the main screen; never publish personal status.json, task details or credentials to GitHub/Netlify. No new hosting or paid API required.

## Worker reporting
Use the existing authenticated /api/daily/summary merge contract (see server/v3 daily contract). Each owner updates only authorized categories with existing category keys; do not replace the complete snapshot. Report actual evidence, not planned runs as successes. Optional scalar metrics supported by the existing metrics object:
- last_success_at: ISO 8601 with timezone, only actual successful completion
- next_run_at: ISO 8601 with timezone, only verified scheduled execution
- interval_minutes: positive numeric interval if recurring at a fixed interval
- run_status: running / success / error / blocked, only if actually known
- updated_at: server report timestamp, not execution timestamp
Absent evidence displays 실행 미확인. A 15-minute grace period is a display default, not a new scheduler. Existing scheduled workers remain unchanged. No browser background execution or push permission is assumed. The 30-second existing poll is only for visible pages; resume triggers refresh. True locked-screen push would require separate opt-in, infrastructure and verification.

## QA
Pickle2 task #39 / lounge #488: validate real schedules, ownership, missing reports, role-key access, mobile installation; report findings. No duplicate automation or credential sharing. No public status data or service-worker private cache. iOS installed web app may need separate authentication.
