# V6.22 production integration

## Scope and source of truth
- Current baseline V6.21. Keep the V6 office and only its existing #208 dock effect; no scene, character, or data changes.
- Four generated bundles replace 24 ordered local source links. Original modules are canonical compatibility sources, including V5 shell/navigation and V3/V4 workflow helpers. Do not delete old paths: standalone pages, tests and the explicit V5 fallback can depend on them. This is runtime packaging, not a completed semantic migration of every legacy subsystem.
- Entry point: index.html. Manifest: config/v6-bundles.json. Rebuild: `node scripts/build-v6-bundles.mjs`; validate: `node scripts/build-v6-bundles.mjs --check`. Update bundle cache version when sources change. Do not hand-edit generated bundles.
- Script order and CSS cascade preserved; all bundle sources have identical directory paths and no currentScript/import.meta dependencies. Original source bytes are included, with separators. A runtime exception within a concatenated group may stop later modules in that group: check console and compatibility routes before declaring release stable.

## Lucian ports
- Original MIT styles retrieved from https://github.com/Seokwoooo/lucian-uxui-prompt/blob/main/api/v1/ko/e/475.txt (blob 67551f57c427f9027390b32fe8d146e9fb3c8e7b), 046.txt (dcaff2830717bed948df8a5030b7fa0e9f56794b), 001.txt (95d7ff6031ae173c5b3bebca1d8761b2917e6333). Credits retained in stylesheet. Map tokens to existing theme.
- #475: morph the existing three draft presets; use actual existing handler and read-only/draft guard. No fake success.
- #046: use existing shell menu search and actual navigation tiles; arrow/Enter/Escape and Ctrl/Cmd+K in tools view; no automatic message sending or privileged action.
- #001: original glass shell and cursor-reflection styling adapted to actual send button; preserve real promise-based loading state. Not full original magnetic/capsule-to-circle demo.

## Verification
- Four bundles regenerated in memory and compared exactly against committed content; both JS bundles parsed. Original entrypoint tags removed only from contiguous ordered groups. 90 original local CSS/JS references -> 72 (includes two new UI assets).
- Source checks: existing form and presets, API-free navigation, credits, IME, reduced motion, guard and cache continuity. Browser/full regression, iOS and authenticated real send not yet verified. No claim of original pixel parity or complete legacy subsystem retirement.
