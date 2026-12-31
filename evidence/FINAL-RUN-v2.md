# Final run summary — rework round v2 (generated from the final tree)

- Generated (UTC): 2026-12-31T13:42:17.438Z
- Environment: Node v22.22.2; Electron 45.8.2; platform win32-x64
- v1 originals in this directory (files without `-v2` suffix) are preserved unchanged; this file and all `*-v2.*` files are the 2026-12-31 rework re-run.

## Variants (`node grader/run-grade.mjs --variant all --ui-concurrency 1`, exit 0)

| variant | expectation | met | pass | fail | legacy pass/fail | change pass/fail | duration | generated (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| initial | initial | true | 23 | 83 | 23/0 | 0/83 | 238.4s | 2026-12-31T12:35:31.806Z |
| reference | pass | true | 106 | 0 | 23/0 | 83/0 | 396.7s | 2026-12-31T12:39:38.086Z |
| equivalent | pass | true | 106 | 0 | 23/0 | 83/0 | 369.7s | 2026-12-31T12:46:22.357Z |

## Mutants (`yt:mutants`: 11 mutants in parallel, complete 106 tests each)

- total=11, caught=11, missed=0, buildErrors=0, runnerErrors=0, fatal=null, testCount=106, generated 2026-12-31T12:52:52.903Z

| mutant | status | failCount | failed tests |
| --- | --- | --- | --- |
| m01-stale-note-index | caught | 3 | v1.ui.create-delete, search.sync.create-update-delete, search.performance |
| m02-stale-tag-assignment | caught | 1 | search.sync.tags |
| m03-highlight-unescaped-html | caught | 3 | search.performance, ui.search.escape-xss, tags.move.validation |
| m04-export-absolute-links | caught | 6 | tags.move.validation, export.zip.structure-and-manifest, export.zip.attachment-links-encoding, export.zip.reuse-same-content, export.zip.collision-disambiguation, export.zip.missing-attachment |
| m05-export-drops-missing-link | caught | 1 | export.zip.missing-attachment |
| m06-bulk-conflict-accepted | caught | 5 | tags.preview.path-mode, tags.preview.no-write, tags.bulk.conflicts-and-atomic, ui.tags.bulk-conflict-disables-apply, ui.tags.filter-descendants |
| m07-migration-no-transaction | caught | 3 | search.performance, migrate.fault.before-commit, ui.migrate.failure-hint |
| m08-shortcut-search-guard-removed | caught | 2 | menu.disabled-on-search-focus, menu.blocked-in-search |
| m09-export-mutates-source | caught | 3 | search.performance, export.zip.manifest-deterministic, export.zip.readonly-source |
| m10-move-root-only | caught | 3 | search.performance, tags.move.subtree-and-associations, tags.move.validation |
| m11-tag-filter-no-descendants | caught | 5 | search.filters.notebook-tag-descendants, tags.move.subtree-and-associations, tags.bulk.conflicts-and-atomic, tags.filter.descendants-notes, ui.tags.filter-descendants |

Collateral failures in a mutant run (for example `search.performance` under 11-way parallel load) do not negate `caught`: the rule is that every expectedFailures entry must match at least one failed test.

## Gates

- yt:pack: ok=true (checks=16, mutants=11), generated 2026-12-31T13:36:22.200Z
- yt:replay: ok=true (checks=6, all ok=true), generated 2026-12-31T13:36:50.407Z
- yt:rights: ok=true, generated 2026-12-31T13:36:25.986Z

Raw logs and JSON copies are in this directory. Absolute local paths are sanitized to `<repo>`.
