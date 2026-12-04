# COS — current source, retained packages and temporary candidate (2026-12-04)

| Role | Path relative to COS | Source |
|---|---|---|
| Sole checkout | source/COS-FORK | main `3b737f65` with existing uncommitted changes preserved; not the baseline for future packaging without the Core exclusion. |
| Launcher-selected 2.1.57 | _cos-build-2.1.57-20261201/release/win-unpacked | 307d40519161102f98530ef2a5cece0eb9e1b7ae (build/current). |
| Manually running 2.1.58 (observed 04.12.2026) | _cos-build-2.1.58-20261203-upstream-2351/release/win-unpacked | `adb96076f74b73b8dc9f8bbf751f50444eea4002`; packaged extension `fe171655aded`; active EXE and ASAR hashes reconfirmed. |
| Rollback 2.1.56 | releases/rollback/COS-Portable | ef82c88f5e0278ea47e7ef72b8cf96171d452346 (build/rollback). |
| New unselected candidate 2.1.58 | _cos-build-2.1.58-20261204-editor-storage/release/win-unpacked | `4aad613d70a8a2768e46b60f1a1444ac8d76473a`; extension `23e9b87dc664`; editor ownership and storage lifetime fix, upstream `3d72e371`. 30/30 source and packaged tests, real two-tab Chromium fixture, runtime smoke PASS. Full verify retains known proxy failure after six successful isolated repeats; live signed-in acceptance pending. See candidate.json and patch-inventory.json. |

The current executable and Chrome extension path cannot move while COS is running. The directory is package-only, not a Git worktree. `releases/selected.json` and `releases/rollback.json` record exact EXE, ASAR, content and overlay SHA256. `LAUNCH-COS.ps1 -Describe` and `-Rollback -Describe` verified both; rollback is not a live acceptance result. Do not start two instances or alter the active user profile. The offline profile backup gate remains enabled. The default launcher selects the current package; `LAUNCH-COS.ps1 -Rollback` is explicit and only works after full exit and backup checks.

**Permanent FORK build policy:** use the baseline with `54615310` and `6c400030` (or their equivalent exclusion) for all future integrations. Never restore the Core `session_stop_status` tool. Preserve Photoshop Host Stop, its exact request/turn proof and signed lease, ordinary Stop/Block, and folder permissions. Test Core discovery and the packaged artifact against this policy. #2330/#2363/#2367/#2351 are upstream-owned with no duplicate replay. The integration branch `build/upstream-2351-no-stop-preflight-20261203` preserves both the running baseline and upstream `3d72e371` by ancestry. Original local WIP remains in main; its reviewed snapshot is included in the new branch. Historical full-verify results belong to the older candidate, not this integration. Promote only after live validation and safe shutdown; preserve exactly one rollback. No active profile or launcher changes during the build.

Active patches: [FORK-PATCHES](../FORK-PATCHES.md). Active PRs: [tracker](upstream-contributions-tracker.md).
