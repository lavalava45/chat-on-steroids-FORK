# Reproducing the Windows local comparison

The original full local `npm run verify` exited 1 (12,983 PASS, 10 FAIL, 197 SKIP). The following are **not** a substitute for claiming that gate passed. They are focused comparisons against the exact clean upstream base `3d9d07d7934b2158b585561b7c62b16018766076` and PR `2a0fd077877c7ea1368cc2b8730cfb23dc3d1490`.

Use disposable checkouts, Node 22.23.5, `npm ci`, and run the same command on each checkout (PowerShell):

```powershell
$filter = 'keeps the prior transcript inert|reports each path.s own sign-in|what the shell really does with a cut pipeline|drains an accepted request while its provider-session admission|discards pending in-memory notification|spends none of that budget|invites the body of an action|keeps an idle stream alive|stores one brief for a retried capture'
node node_modules/vitest/vitest.mjs run test/renderer-timeline.part1.test.ts test/renderer-state.part2.test.ts test/exec-hints.test.ts test/mcp.test.ts test/session-list-refresh.test.ts test/control-api-actions.test.ts test/control-api-stream.test.ts test/resume.test.ts -t $filter --maxWorkers=1 --testTimeout=120000 --reporter=verbose --reporter=json --outputFile.json=local-recheck.json
```

The case-by-case results are in `local-recheck.csv` (PR 6 passed / 4 failed, upstream 7 passed / 3 failed). Three identical failure messages reproduced on both trees:

| Test | Assertion failure on both |
|---|---|
| `control-api-actions.test.ts`: spends none of that budget on requests refused while actions are off | expected +0 to be 403 |
| `control-api-actions.test.ts`: invites the body of an action that passed every check, and only that one | expected false to be true |
| `resume.test.ts`: stores one brief for a retried capture and never a second | expected [] to have a length of 1 but got +0 |

Six cases passed on both reruns. They are consistent with intermittent or load-dependent local failures; an exact root cause was not established. The three common failures demonstrate they are not introduced by this PR; whether the underlying cause is upstream behavior, host behavior or test timing remains open.

One deferred-transcript case failed on PR but passed on the clean base in the initial comparison. The observed PR failure was an assertion that the timeline contains `CURRENT A ANSWER`. To isolate the renderer change, in the **same disposable clean upstream checkout**, alternate `src/renderer/chat.ts` between its base content and the corresponding PR content, leaving all other files unchanged, and run:

```powershell
node node_modules/vitest/vitest.mjs run test/renderer-timeline.part1.test.ts -t 'keeps the prior transcript inert.*deferred traces' --maxWorkers=1 --testTimeout=120000 --reporter=dot
```

The four actual outcomes are in `renderer-ab.txt`: base PASS, patched PASS, base PASS, patched FAIL. Restore the original file after the comparison. The fixture returns controls without `objectiveSavePending`, so the conditional reads as false and both implementations assign the same `dataset.saved` value. This does not prove that the patch can never affect timing; the sample is small and the root cause is uncertain. No functional regression attributable to the PR was demonstrated.

The serial files skipped when the original chained gate stopped were subsequently run as follows:

```powershell
node node_modules/vitest/vitest.mjs run --maxWorkers=1 test/computer.test.ts test/mcp-shutdown.test.ts --reporter=dot
```

Actual result: 2 files passed, 30 tests passed, exit 0. No unrelated changes to production code or test expectations were made.
