# COS — current source and two packages (2026-12-02)

| Role | Path relative to COS | Source |
|---|---|---|
| Sole checkout | source/COS-FORK | main, compact integrated stack and fork stabilization on upstream/main 23c6d1b51; source ahead of the running package. |
| Running / selected 2.1.57 | _cos-build-2.1.57-20261201/release/win-unpacked | 307d40519161102f98530ef2a5cece0eb9e1b7ae (build/current). |
| Rollback 2.1.56 | releases/rollback/COS-Portable | ef82c88f5e0278ea47e7ef72b8cf96171d452346 (build/rollback). |

The current executable and Chrome extension path cannot move while COS is running. The directory is package-only, not a Git worktree. `releases/selected.json` and `releases/rollback.json` record exact EXE, ASAR, content and overlay SHA256. `LAUNCH-COS.ps1 -Describe` and `-Rollback -Describe` verified both; rollback is not a live acceptance result. Do not start two instances or alter the active user profile. The offline profile backup gate remains enabled. The default launcher selects the current package; `LAUNCH-COS.ps1 -Rollback` is explicit and only works after full exit and backup checks.

Main integrates three newer upstream commits (23c6d1b51) and the runtime's net patch stack; not newly packaged or installed. Do not claim live acceptance from unit tests. The next intentional build should replace the current package only after validation and preserve exactly one rollback; old physical path can be retired after safe shutdown and matching extension rebind.

Active patches: [FORK-PATCHES](../FORK-PATCHES.md). Active PRs: [tracker](upstream-contributions-tracker.md).
