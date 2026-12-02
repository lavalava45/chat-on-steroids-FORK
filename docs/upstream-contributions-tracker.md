# Active upstream contributions — 2026-12-02

Checked through `gh pr list --repo totec448-spec/chat-on-steroids --state open --author lavalava45` and `gh pr view 2 --repo lavalava45/chat-on-steroids-FORK`.

| PR | Current head | State / next step |
|---|---|---|
| [#2347 A](https://github.com/totec448-spec/chat-on-steroids/pull/2347) | `0274cf3ab`, fix/named-goal-save-core-split-20261130 | OPEN, not draft. Durable Goal save/Off. Respond to actual review; wait for merge. |
| [FORK #2 B](https://github.com/lavalava45/chat-on-steroids-FORK/pull/2) | `e8b248993`, fix/named-goal-resume-split-20261130 | OPEN, DRAFT, stacked on A. After A merges, rebase the narrow resume slice onto upstream and verify before publishing. |
| [#2296 umbrella](https://github.com/totec448-spec/chat-on-steroids/pull/2296) | `a7f6a7bad`, fix/named-goal-save-durability-20261126 | OPEN, DRAFT. Split per maintainer request; do not revive the large PR instead of A/B. [Published proof](https://github.com/lavalava45/chat-on-steroids-FORK/tree/26a206222a264f64f0cfd9330dd29ecbb7dd196d/proof/pr-2296). |
| [#2330](https://github.com/totec448-spec/chat-on-steroids/pull/2330) | `bb53afc24`, fix/auto-compaction-editor-remount-20261129 | OPEN, not draft. Editor remount before handoff send. Earlier WSL verify and isolated Electron proof, not live signed-in ChatGPT. |

Prepared but not listed as an open PR: rotation recovery/draft rebind `fix/rotation-recovery-draft-rebind-20261201` (`b98fd6852`). Latest integrated local runtime also contains bounded anonymous repair holds and early Stop authority. Extract independently only after reproduction on upstream, confirm no duplicate upstream fix. No new publication in this cleanup.

Local-only patch families and audit candidates: [FORK-PATCHES](../FORK-PATCHES.md). Preserve distinct PR bases; never merge the umbrella again over the local stack. Check current GitHub state and exact head before any new push or review response.
