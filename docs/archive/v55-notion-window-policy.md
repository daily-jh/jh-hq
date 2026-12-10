# Notion daily integration — retrieval boundary

Owner instruction (2026-12-01): retrieve only two weeks of Notion data. No live Notion synchronization is implemented by this document.

Proposed implementation: server-side authenticated read only, Asia/Seoul calendar dates from today inclusive through 13 days after today inclusive; filter at the Notion query boundary, not after downloading the entire database. Include only approved personal daily-task and blog scheduling sources, minimum fields (title, status, due or confirmed visit date, source link). Keep unscheduled and older overdue records in the original Notion workspace unless a separately approved query is added. Never copy private records, credentials, or case-management data into public GitHub/Pages. Display retrieval timestamp and unknown state on failures; do not convert tentative dates to confirmed dates. No automatic writes or duplicate task creation.

The current daily UI provides source links; a protected server integration and end-to-end verification are prerequisites to claiming live synchronization.
