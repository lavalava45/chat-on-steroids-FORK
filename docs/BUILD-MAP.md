# COS — current source, two retained packages and temporary candidate (2026-12-02)

| Role | Path relative to COS | Source |
|---|---|---|
| Sole checkout | source/COS-FORK | main, compact integrated stack and fork stabilization on upstream/main 23c6d1b51; source ahead of the running package. |
| Launcher-selected 2.1.57 | _cos-build-2.1.57-20261201/release/win-unpacked | 307d40519161102f98530ef2a5cece0eb9e1b7ae (build/current). |
| Manually running 2.1.57 (observed 02.12.2026) | _cos-build-2.1.57-20261202-shell-budget-fix/release/win-unpacked | b0b98e85; extension 7c5f3f5ed0bd; live exact Stop identity and source writes confirmed. |
| Rollback 2.1.56 | releases/rollback/COS-Portable | ef82c88f5e0278ea47e7ef72b8cf96171d452346 (build/rollback). |
| Temporary unselected candidate 2.1.57 | _cos-build-2.1.57-20261202-developer-api/release/win-unpacked | 3548abfb; includes Developer Trace and Control API automation; extension 1a846fe5dd28. Packaging and native runtime smoke passed; live acceptance requires switching. |

The current executable and Chrome extension path cannot move while COS is running. The directory is package-only, not a Git worktree. `releases/selected.json` and `releases/rollback.json` record exact EXE, ASAR, content and overlay SHA256. `LAUNCH-COS.ps1 -Describe` and `-Rollback -Describe` verified both; rollback is not a live acceptance result. Do not start two instances or alter the active user profile. The offline profile backup gate remains enabled. The default launcher selects the current package; `LAUNCH-COS.ps1 -Rollback` is explicit and only works after full exit and backup checks.

Main retains the integrated stack based on 23c6d1b51 and adds the P0 diagnostics, shell budget fix and the independent developer-setting and API commits. The new candidate is built but not selected or installed. Earlier full verify was not green; consult the new candidate's verification log and manifest for the latest result. Do not claim live acceptance from unit tests. Promote only after validation and safe shutdown, preserving exactly one rollback; retire the temporary candidate or its superseded package after the decision and matching extension rebind. No extra permanent build ref.

Active patches: [FORK-PATCHES](../FORK-PATCHES.md). Active PRs: [tracker](upstream-contributions-tracker.md).
