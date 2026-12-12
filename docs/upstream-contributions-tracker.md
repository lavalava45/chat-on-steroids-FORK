# Upstream contributions — current check 2026-12-12

## 2026-12-12 — Seven exact-base independent PR candidates

All have sole parent `8f7ea54d2`; local branches `pr/<name>-20261212`. Drafts and checklist receipts in `migration/pr-preparation-20261212`.

| Candidate | Head | State |
|---|---|---|
| fiber-sightings | `bcb3a72ec` | [PR #2475](https://github.com/totec448-spec/chat-on-steroids/pull/2475) OPEN, ready; full verify exit 0, fork CI 13/13 SUCCESS; upstream PR checklist SUCCESS, remaining upstream checks pending |
| handoff-generation | `2696b46ac` | Prior targeted fail-first PASS |
| continuation-wal | `d385a4cdb` | Prior targeted fail-first PASS |
| mcp-retirement | `2d4c27df9` | Prior targeted fail-first PASS; long-wait explanation required |
| rotation-continue | `0ab11003a` | Prior targeted fail-first PASS |
| large-schema | `0adc25af1f` | Prior targeted fail-first PASS; contract/decision checklist open |
| compaction-late-final | `8f90805c3` | Fresh independent fail-first not yet run |

Fiber alone was pushed to `origin/pr/fiber-sightings-20261212` for [preflight CI](https://github.com/lavalava45/chat-on-steroids-FORK/actions/runs/48966756574) on the exact candidate; all 13 jobs SUCCESS. After the independent local full verify passed, submitted [PR #2475](https://github.com/totec448-spec/chat-on-steroids/pull/2475) against `8f7ea54d2`, not draft, maintainer edits enabled. No other candidate pushed. Upstream PR checks run after creation, not yet all completed. Do not treat integrated FORK tests as independent verification or an offline controlled reproduction as a naturally occurring provider conflict.

### Fiber independent evidence (2026-12-12)

- Windows x64, Node 22.23.5, Vitest 5.1.2; new regression fails on the original stable and upstream main Fiber implementation at the empty-sightings assertion. Candidate shell-compat and connector-identity: 190/190 PASS, no retry. Diff 24 lines, 3 files; no UI change or additional provider requests.
- First full `npm run verify` with CI retry=1: exit 1, 13,382 PASS / 197 SKIP / 2 FAIL, 529 passed files / 16 skipped / 2 failed. `renderer-timeline.part1` immediate A→B→A and `bridge.test.ts` Loop show retry; exact upstream code/test files unchanged. Isolated affected tests (3 including deferred trace variant) PASS on upstream and candidate without retry. Cause of full-run instability not proven. CSS error printed by a passing renderer-state file is not a reported failing test. Native serial phase not reached. Fresh full verify with `VITEST_MAX_WORKERS=3` and CI retry=1 exit 0 on unchanged candidate: 13,384 main PASS / 197 SKIP and 30/30 native PASS (13,414 total PASS, 533 passed files / 16 skipped). Both formerly failing files passed. No test weakening or unrelated edits.
- Chrome 158.0.8127.108, actual full unpacked extension (32 files byte-verified), isolated profile and synthetic page, provider network blocked: baseline/candidate valid sightings 1/1, conflicting requests 0/0, conflicting sightings 1/0, recovered sightings 1/1. This is a controlled browser reproduction, not evidence of a natural provider incident. Temporary browser profiles removed. Local PR checklist returns zero findings, but that does not prove full verify or acceptance.
- Receipts: `migration/pr-preparation-20261212/fiber-{before-*,adjacent-node22,full-verify-node22,full-verify-node22-workers3,upstream-*,candidate-*,full-extension-proof,fork-ci-48966756574}*`. Final PR description contains the first failure, successful rerun, exact fork CI and controlled-browser proof with its limitation. PR confirmed OPEN/non-draft, maintainerCanModify=true, exact head/base, 22 additions/2 deletions/3 files, upstream checklist and Typecheck/privacy SUCCESS, other upstream checks including Fail-first and CodeRabbit pending at publication. Disposable worktree removed, sole canonical checkout retained. Running FORK package not modified.

GitHub CLI and remote refs checked on 2026-12-12. Official stable `v2.1.59` = `7546c4337`; latest main = `8f7ea54d2`.

| PR | Current status / action |
|---|---|
| [#2347 A](https://github.com/totec448-spec/chat-on-steroids/pull/2347) | MERGED 2026-12-08 08:56:42 UTC; already an ancestor of FORK main. Do not resubmit. |
| [#2296 umbrella](https://github.com/totec448-spec/chat-on-steroids/pull/2296) | OPEN, draft; do not revive the broad duplicate. |
| [FORK #2 B](https://github.com/lavalava45/chat-on-steroids-FORK/pull/2) | OPEN, draft, remote head `e8b248993`, GitHub DIRTY. Prepared local head `895c49a59` conflicts with current upstream in goal.ts; re-extract the still-needed subset and verify before publication. |

All ten independent local candidates merge without textual conflict on both stable and current main. Selected fresh fail-first tests on both bases: 27 failed / 9 passed before, 36 passed after. Highest-priority preparation: Fiber sightings, handoff generation, continuation WAL, MCP retirement; then rotation Continue and large schema. See [audit results](upstream-alignment-audit.md) for exact branches and limits. No new upstream PR or push. Each still needs current isolated full verify and maintainer-required live proof/checklist. Do not use integrated FORK verify as proof for an independent PR.

## Historical tracker — 2026-12-04 (superseded status above)

Checked on 2026-12-04 through live GitHub CLI, including the maintainer's latest comment, exact new PR head and line count. Of 27 submitted upstream PRs, 18 merged, seven closed without merge and two remain open.

| PR | Current head | State / next step |
|---|---|---|
| [#2347 A](https://github.com/totec448-spec/chat-on-steroids/pull/2347) | `603f6b739`, fix/named-goal-save-core-split-20261130 | OPEN, not draft, CLEAN. 21 SUCCESS, 1 superseded CANCELLED, no failures or running checks at 2026-12-04 23:38 Israel time. Prior head `0274cf3a` passed all 19 checks. [Maintainer 2026-12-04](https://github.com/totec448-spec/chat-on-steroids/pull/2347#issuecomment-7414944109) requested explicit capacity policy and size ≤600. Current head documents durable Off over a hard cap and is 598 changed lines (501 added, 97 deleted), verified by GitHub. [Thread response](https://github.com/totec448-spec/chat-on-steroids/pull/2347#discussion_r4806075896) published; deliberately left open for maintainer assessment. Await maintainer, not merged yet. |
| [FORK #2 B](https://github.com/lavalava45/chat-on-steroids-FORK/pull/2) | remote `e8b248993`; prepared local `895c49a5`, fix/named-goal-resume-prepared-20261204 | OPEN, DRAFT, stacked on A. Local preparation merges A `603f6b73`, retains the A refusal regression, moves only B-specific resume coverage into a 520-line slice (491 additions, 29 deletions). Typecheck, 46 control-race tests and 51 focused Bridge/content tests PASS. Temporary worktree removed. After A merges, rebase/extract onto exact accepted upstream and verify before publishing; no push yet. |
| [#2296 umbrella](https://github.com/totec448-spec/chat-on-steroids/pull/2296) | `a7f6a7bad`, fix/named-goal-save-durability-20261126 | OPEN, DRAFT. Split per maintainer request; do not revive the large PR instead of A/B. [Published proof](https://github.com/lavalava45/chat-on-steroids-FORK/tree/26a206222a264f64f0cfd9330dd29ecbb7dd196d/proof/pr-2296). |

## #2347 capacity decision and test-only follow-up

- Durable Off fences are exempt from the ordinary 400-row admission target. Distinct rejected targets may grow the ledger and whole-file write cost without a strict cap; deleting a fence could restart that chat On. No production behavior changed in this revision.
- Local-only follow-up `fix/named-goal-ledger-regressions-followup-20261204`, commit `3ab169481da5c27c5d0ce5dd254f2ecd04500b3b`, restores all 87 moved lines / six cases (capacity/write failure, mixed restore, damaged marker). Their complete test file matches the previous A head byte-for-byte; those cases also remain in main. After A merges, rebase/extract the test-only follow-up separately, avoiding duplicate tests in B.
- Windows verification: before splitting 531 passed / 4 skipped (four Goal/control/backend/IPC suites); after splitting 525 passed / 4 skipped, 24 focused Bridge/content-script tests passed, TypeScript and diff checks passed. Full local verify not rerun on the comment/test-only revision. Prior full CI belongs to `0274cf3a`. The public PR description now distinguishes the results and known limitations.
- Only A was pushed by fast-forward. No force-push, no remote changes to B or umbrella, no new upstream PR before A merges. Both temporary isolated worktrees removed; original main and shared dependencies retained. Local Plugins refresh patches `305f480e` and `0bb5b32f` still need live provider acceptance before submission.
- CI cancellation resolved: [run 47427011006](https://github.com/totec448-spec/chat-on-steroids/actions/runs/47427011006) was superseded by [run 47427152602](https://github.com/totec448-spec/chat-on-steroids/actions/runs/47427152602) for the same head after the description edit (workflow concurrency group per PR, cancel-in-progress). The old fail-first job was cancelled during setup-node, before installation or tests; replacement SUCCESS. Do not rerun or modify tests for the historical cancellation.

## Accepted; exclude from future local patch replay

- [#2330](https://github.com/totec448-spec/chat-on-steroids/pull/2330): MERGED 2026-12-02 12:44:05 UTC; head `bb53afc24`, upstream merge `4258cf176ff10e5a3f8498ba1fe8d71ce4cb1e57`, 22 successful checks. Editor remount before handoff Send is upstream-owned. On 2026-12-03, integration `3b737f65` incorporated official v2.1.58; #2330 is now an ancestor and its exact implementation/tests have no duplicate diff against the release. Independent rotation changes are retained; content-script 1190/1190 PASS. Never replay the old PR. No publication or active runtime replacement was performed.

Prepared but not listed as an open PR: rotation recovery/draft rebind `fix/rotation-recovery-draft-rebind-20261201` (`b98fd6852`). Latest integrated local runtime also contains bounded anonymous repair holds and early Stop authority. Extract independently only after reproduction on upstream, confirm no duplicate upstream fix. No new publication in this cleanup.

Local-only patch families and audit candidates: [FORK-PATCHES](../FORK-PATCHES.md). Preserve distinct PR bases; never merge the umbrella again over the local stack. Check current GitHub state and exact head before any new push or review response.
