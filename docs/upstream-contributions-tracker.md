# Active upstream contributions — 2026-12-04

Checked on 2026-12-04 through live GitHub CLI, including the maintainer's latest comment, exact new PR head and line count. Of 27 submitted upstream PRs, 18 merged, seven closed without merge and two remain open.

| PR | Current head | State / next step |
|---|---|---|
| [#2347 A](https://github.com/totec448-spec/chat-on-steroids/pull/2347) | `603f6b739`, fix/named-goal-save-core-split-20261130 | OPEN, not draft, UNSTABLE (fresh CI: 4 completed, 16 in progress when checked). Prior head `0274cf3a` passed all 19 checks. [Maintainer 2026-12-04](https://github.com/totec448-spec/chat-on-steroids/pull/2347#issuecomment-7414944109) requested explicit capacity policy and size ≤600. The new head documents durable Off over a hard cap and is 598 changed lines (501 added, 97 deleted), verified by GitHub. [Thread response](https://github.com/totec448-spec/chat-on-steroids/pull/2347#discussion_r4806075896) published; deliberately left open for maintainer assessment. Await fresh CI and maintainer, not merged yet. |
| [FORK #2 B](https://github.com/lavalava45/chat-on-steroids-FORK/pull/2) | `e8b248993`, fix/named-goal-resume-split-20261130 | OPEN, DRAFT, stacked on A. After A merges, rebase the narrow resume slice onto upstream and verify before publishing. |
| [#2296 umbrella](https://github.com/totec448-spec/chat-on-steroids/pull/2296) | `a7f6a7bad`, fix/named-goal-save-durability-20261126 | OPEN, DRAFT. Split per maintainer request; do not revive the large PR instead of A/B. [Published proof](https://github.com/lavalava45/chat-on-steroids-FORK/tree/26a206222a264f64f0cfd9330dd29ecbb7dd196d/proof/pr-2296). |

## #2347 capacity decision and test-only follow-up

- Durable Off fences are exempt from the ordinary 400-row admission target. Distinct rejected targets may grow the ledger and whole-file write cost without a strict cap; deleting a fence could restart that chat On. No production behavior changed in this revision.
- Local-only follow-up `fix/named-goal-ledger-regressions-followup-20261204`, commit `3ab169481da5c27c5d0ce5dd254f2ecd04500b3b`, restores all 87 moved lines / six cases (capacity/write failure, mixed restore, damaged marker). Their complete test file matches the previous A head byte-for-byte; those cases also remain in main. After A merges, rebase/extract the test-only follow-up separately, avoiding duplicate tests in B.
- Windows verification: before splitting 531 passed / 4 skipped (four Goal/control/backend/IPC suites); after splitting 525 passed / 4 skipped, 24 focused Bridge/content-script tests passed, TypeScript and diff checks passed. Full local verify not rerun on the comment/test-only revision. Prior full CI belongs to `0274cf3a`. The public PR description now distinguishes the results and known limitations.
- Only A was pushed by fast-forward. No force-push, no changes to B or umbrella, no new upstream PR before A merges. Temporary isolated worktree removed; original main and shared dependencies retained. Local Plugins refresh patches `305f480e` and `0bb5b32f` still need live provider acceptance before submission.

## Accepted; exclude from future local patch replay

- [#2330](https://github.com/totec448-spec/chat-on-steroids/pull/2330): MERGED 2026-12-02 12:44:05 UTC; head `bb53afc24`, upstream merge `4258cf176ff10e5a3f8498ba1fe8d71ce4cb1e57`, 22 successful checks. Editor remount before handoff Send is upstream-owned. On 2026-12-03, integration `3b737f65` incorporated official v2.1.58; #2330 is now an ancestor and its exact implementation/tests have no duplicate diff against the release. Independent rotation changes are retained; content-script 1190/1190 PASS. Never replay the old PR. No publication or active runtime replacement was performed.

Prepared but not listed as an open PR: rotation recovery/draft rebind `fix/rotation-recovery-draft-rebind-20261201` (`b98fd6852`). Latest integrated local runtime also contains bounded anonymous repair holds and early Stop authority. Extract independently only after reproduction on upstream, confirm no duplicate upstream fix. No new publication in this cleanup.

Local-only patch families and audit candidates: [FORK-PATCHES](../FORK-PATCHES.md). Preserve distinct PR bases; never merge the umbrella again over the local stack. Check current GitHub state and exact head before any new push or review response.
