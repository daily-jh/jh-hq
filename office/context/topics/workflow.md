# Workflow (draft)
Use existing inbox, in-progress, approval and archive stages. Store a minimal checkpoint and immutable result reference. Do not create a duplicate task ledger. Separate logical quarantine and approved restoration from final archive; never use public Git history as private-data storage. Restore as a new revision after conflict check.
