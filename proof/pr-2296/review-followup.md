# Follow-up to the additional review of `2a0fd077`

New PR head: `346e4aa9006af7571a9d2625dc62775d3442acc3`.

Two real edge cases were reproduced against the previous PR code. A legacy resume-shadow repair retaining a destination's own switch could clear the source's live or revoked named-save fence, allowing inherited automation on the source. The old browser save response could close the next visit's editor, apply its own accepted Goal state, or release that visit's busy guard. The fix retains/revokes the source fence instead of deleting it, preserves ordinary clear semantics, and checks the save's owner, visit epoch and actual route before dispatch/acceptance; only the owning request releases its busy guard. No unrelated FORK patches were added.

## Actual targeted results

Windows, Node 22.23.5, previous code plus the first four new regression cases: exit 1, 4 failed (both stale source states inherited On; stale successful reply removed B's editor; stale failure released B's busy guard). Same four with fixes: exit 0, 4 passed. Subsequently the successful-reply test's diagnostic was made explicit (non-null editor assertion), and an actual `/activity` resume-shadow integration test was added. An initial integration fixture with an already-present destination objective did not enter the route's repair gate; the fixture was corrected to a destination with its own switch and no objective. The corrected test requires transfer of prime ownership, retained destination Loop, durable revoked source Off and rejection of the stale commit. Final focused run: 3 files, 14 passed, 2,015 filtered, exit 0. Typecheck and `npm run build` also passed.

Reproduce the final focused run in the exact tested checkout after `npm ci` (PowerShell):

```powershell
node node_modules/vitest/vitest.mjs run test/goal-control-race.test.ts test/content-script.test.ts test/bridge.test.ts -t 'keeps a stale resume source Off|ignores a named save reply from a previous visit|keeps the fenced source Off|named Goal Off|named save Off|interrupted named save Off|offers a safe named retry|follows the mode slider|repairs Goal onto the exact pre-fix|does not report the same no-Goal' --maxWorkers=1 --reporter=dot
npm run typecheck
npm run build
```

The actual desktop UI proof now exercises the normal Goal radio button, verifies that it returns to Normal and emits the refusal log, opens the Goal pencil, and presses enabled Save task with the unchanged partially accepted text. This is a real renderer event through production preload/IPC, not a direct simulated UI state. [Screenshot](retry-editor-off.png). It requires the durable fence to disappear, the original text to remain, and Goal to be rendered. The browser content script's delayed response scenarios use the existing automated DOM harness, not a live provider account.

The earlier full WSL verify and green platform CI belong to `2a0fd077`. A new local WSL verify and new CI runs were started for `346e4aa9`; see the PR for their status. The maintainer's earlier UI request is now directly demonstrated; the later decision to return the PR to draft is not assumed to have any particular cause.
