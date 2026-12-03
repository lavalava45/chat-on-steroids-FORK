# Active upstream contributions — 2026-12-02

Checked on 2026-12-02 through `gh pr view` and `gh run view`, including the second CI attempt and the merged PR's exact merge commit.

| PR | Current head | State / next step |
|---|---|---|
| [#2347 A](https://github.com/totec448-spec/chat-on-steroids/pull/2347) | `0274cf3ab`, fix/named-goal-save-core-split-20261130 | OPEN, not draft, UNSTABLE. Durable Goal save/Off. CI attempt 2 cancelled the same two macOS jobs before any steps; all other checks green. [Maintainer notified 2026-12-02](https://github.com/totec448-spec/chat-on-steroids/pull/2347#issuecomment-7358018987). Await rerun/merge; no head change. |
| [FORK #2 B](https://github.com/lavalava45/chat-on-steroids-FORK/pull/2) | `e8b248993`, fix/named-goal-resume-split-20261130 | OPEN, DRAFT, stacked on A. After A merges, rebase the narrow resume slice onto upstream and verify before publishing. |
| [#2296 umbrella](https://github.com/totec448-spec/chat-on-steroids/pull/2296) | `a7f6a7bad`, fix/named-goal-save-durability-20261126 | OPEN, DRAFT. Split per maintainer request; do not revive the large PR instead of A/B. [Published proof](https://github.com/lavalava45/chat-on-steroids-FORK/tree/26a206222a264f64f0cfd9330dd29ecbb7dd196d/proof/pr-2296). |

## Accepted; exclude from future local patch replay

- [#2330](https://github.com/totec448-spec/chat-on-steroids/pull/2330): MERGED 2026-12-02 12:44:05 UTC; head `bb53afc24`, upstream merge `4258cf176ff10e5a3f8498ba1fe8d71ce4cb1e57`, 22 successful checks. Editor remount before handoff Send is upstream-owned. On 2026-12-03, integration `3b737f65` incorporated official v2.1.58; #2330 is now an ancestor and its exact implementation/tests have no duplicate diff against the release. Independent rotation changes are retained; content-script 1190/1190 PASS. Never replay the old PR. No publication or active runtime replacement was performed.

Prepared but not listed as an open PR: rotation recovery/draft rebind `fix/rotation-recovery-draft-rebind-20261201` (`b98fd6852`). Latest integrated local runtime also contains bounded anonymous repair holds and early Stop authority. Extract independently only after reproduction on upstream, confirm no duplicate upstream fix. No new publication in this cleanup.

Local-only patch families and audit candidates: [FORK-PATCHES](../FORK-PATCHES.md). Preserve distinct PR bases; never merge the umbrella again over the local stack. Check current GitHub state and exact head before any new push or review response.
