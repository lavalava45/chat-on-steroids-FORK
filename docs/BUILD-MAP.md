# COS — current source and retained packages (2026-12-04)

| Role | Path relative to COS | Source |
|---|---|---|
| Sole checkout | source/COS-FORK | main, production source `1ead56f7`; previous stack `463f9fa2` + local refresh patch `305f480e` + upstream `b4619703`. Old WIP archived as `f9e2dfaa`. |
| Launcher-selected 2.1.57 | _cos-build-2.1.57-20261201/release/win-unpacked | 307d40519161102f98530ef2a5cece0eb9e1b7ae (build/current). |
| Manually running 2.1.58 (observed 04.12.2026) | _cos-build-2.1.58-20261204-editor-storage-no-host-stop/release/win-unpacked | `463f9fa2ba23aa4ed59d8293d4272569d764649f`; packaged extension `23e9b87dc664`. Previous live Chrome reports still named `fe171655aded`; do not infer its activation from the package stamp. |
| Rollback 2.1.56 | releases/rollback/COS-Portable | ef82c88f5e0278ea47e7ef72b8cf96171d452346 (build/rollback). |
| New unselected candidate 2.1.58 | _cos-build-2.1.58-20261204-large-plugin-refresh/release/win-unpacked | `1ead56f7caed51259384f6093daadc0bb60c7d57`; extension `494c00a4a9c7`; separate large schema refresh patch `305f480e`, upstream `b4619703`. Typecheck, 753 targeted tests (1 skipped), actual paired HTTP claim/complete near 3 MiB, 167 packaged refresh tests, independent review and runtime smoke PASS. Full verify deliberately not repeated per owner request; live signed-in refresh not tested. See candidate.json and patch-inventory.json. |

The current executable and Chrome extension path cannot move while COS is running. The directory is package-only, not a Git worktree. `releases/selected.json` and `releases/rollback.json` record exact EXE, ASAR, content and overlay SHA256. `LAUNCH-COS.ps1 -Describe` and `-Rollback -Describe` verified both; rollback is not a live acceptance result. Do not start two instances or alter the active user profile. The offline profile backup gate remains enabled. The default launcher selects the current package; `LAUNCH-COS.ps1 -Rollback` is explicit and only works after full exit and backup checks.

**Permanent FORK build policy:** retain both user-confirmed exclusions: Core `session_stop_status` (`54615310`, `6c400030`) and optional Photoshop Host Stop (`463f9fa2`). Preserve ordinary Stop/Block, project permissions, independent exact request/turn evidence, review provenance and PaintPilot's own Guard. No automatic endpoint/key/lease or mandatory Photoshop Host Stop proof. #2330/#2363/#2367/#2351/#2385/#2386 are upstream-owned with no duplicate replay. Main is the authoritative source for future builds; archived temporary worktree refs are evidence only, not additional active checkouts. Historical full-verify results belong to older candidates. Promote only after live validation and safe shutdown; preserve exactly one rollback. No active profile or launcher changes during the build.

Active patches: [FORK-PATCHES](../FORK-PATCHES.md). Active PRs: [tracker](upstream-contributions-tracker.md).
