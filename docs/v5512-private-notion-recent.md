# V5.5.12 private Notion 14-day summary — deployment gate

This feature is OFF unless an operator provisions a dedicated, read-only Notion integration and explicitly approves private data-source IDs. Do not reuse agency or case-management databases, tokens or identifiers. Only owner actor jihun may access GET /api/notion/recent; the existing server send_json has Cache-Control: no-store. Browser stores the aggregate in memory only and discards on stop/scope change. No private data, source IDs or credentials should be committed, copied to reports, or published.

Environment variables (server only):
- JHQ_NOTION_RECENT_TOKEN
- JHQ_NOTION_RECENT_TASK_SOURCE
- JHQ_NOTION_RECENT_BLOG_SOURCE
- JHQ_NOTION_RECENT_DAILY_SOURCE

Only configure an exclusively personal source after its scope is independently verified. Do not configure mixed institution/case-management TASK sources. The endpoint uses official data source query (Notion-Version 2025-09-03), last_edited_time from midnight KST 13 days before today to now; outputs counts of unique recently edited pages and per-day aggregate, not task completion counts or titles. Five pages per source cap; incomplete pagination is labeled partial. No automatic writes, no raw page properties sent to clients, no public cache.

Before production: run backend unit tests and existing server suite, deploy the upgraded service and add an exact reverse-proxy route for /api/notion/recent to that service without changing existing daily, reports or demo routes. Confirm owner GET 200, agent/legacy GET 403, no key GET 401; no configuration returns not_configured, upstream failure returns unavailable, no secret in logs. Confirm PC/mobile UI renders current 14-day window and non-owner sees no aggregate. Test real query only after personal-source approval. The frontend may display 연동 미확인 until server configuration and proxy deployment are done.

Reference: https://developers.notion.com/reference/query-a-data-source ; https://developers.notion.com/reference/filter-data-source-entries
