# PR #2296 — reproducible isolated live app proof

Tested source: `2a0fd077877c7ea1368cc2b8730cfb23dc3d1490`, based on `3d9d07d7934b2158b585561b7c62b16018766076` (CoS 2.1.56). This separate evidence branch is not part of the PR diff.

## Reproduction (Windows, Node 22)

1. In a disposable checkout of the tested PR SHA, run `npm ci` and `npm run build`. The latter succeeded before the proof.
2. Copy `pr2296-live-proof.cjs` into the checkout's `.tmp/` directory. Run the following PowerShell commands from the checkout root (use a new output directory for each run):

   ```powershell
   $env:PR2296_PROOF_OUTPUT = Join-Path (Get-Location).Path ('.tmp/proof-' + [guid]::NewGuid())
   $p = Start-Process -FilePath (Resolve-Path node_modules/electron/dist/electron.exe) -ArgumentList @('.tmp/pr2296-live-proof.cjs','--disable-gpu') -WorkingDirectory (Get-Location).Path -PassThru -Wait -WindowStyle Hidden
   $p.Refresh()
   Write-Output ('PROOF_EXIT=' + $p.ExitCode)
   if ($p.ExitCode -ne 0) { throw 'Live proof failed' }
   ```

   The script argument is relative to the explicit working directory, so PowerShell does not split an absolute argument containing spaces. This launch form was tested with the actual Electron executable and an isolated argument probe in a working directory containing spaces (exit 0); the strict proof harness and its original recorded run remain unchanged. The harness creates a new isolated userData/sessionData/home/temp directory and uses an OS-assigned loopback bridge port. It refuses external browser launches and does not pair an actual browser or use a provider account.
3. The script loads the built production main process, real renderer and preload, pairs a synthetic HTTP client and records artificial user/assistant events. It injects a one-shot EACCES only at the filesystem rename boundary of each named ledger; the production writer, bridge, settings IPC, session IPC and renderer are not replaced. It asserts HTTP status, objective and switch ledger contents, equality of the original nonempty `replyId` **and the entire previously accepted reply row** after reply-write failure, real session controls, explicit retry, and repeated master Off/On/Off. The screenshot capture checks exactly one selected mode and the actual composer label before and after capture, validates the PNG header and dimensions, reads back the saved bytes and requires all three new images before success. Capture and assertion errors propagate to a nonzero exit. Negative assertion checks reject a changed reply ID, changed reply row and empty PNG.
4. Expect process exit 0, the assertion result log, the actual app log excerpt and three screenshots. Raw profile files and pairing credentials are deliberately not published. The synthetic conversation ID is replaced with `[synthetic chat]` in the log excerpt. No production profile was used.

Actual strict proof rerun (2026-11-28 22:39 UTC, 2026-11-29 local): `proof-result.txt` (process exit 0), `proof-exit.txt`, and `app-log-excerpt.txt`. This supersedes the earlier evidence run, strengthening both assertions raised in review; no production source or PR SHA changed. The screenshots show the same patched build before and after the controlled failure and after repeated master Off; they are not a simulated before/after redesign. No new visual controls, labels, or layout are introduced. The existing Goal/Normal indicator now reflects durable acceptance. The extension is covered by the existing automated tests; no live ChatGPT webpage or extension was used in this isolated run.

## Local verification limits

Full local `npm run verify` returned exit 1: 12,983 passed, 10 failed, 197 skipped; the last two serial files were not reached by the chained command. Running `test/computer.test.ts` and `test/mcp-shutdown.test.ts` separately with one worker then returned 30/30 PASS, exit 0.

Independent `npm ci` on the clean upstream SHA and direct Node 22.23.5 one-worker reruns of the ten failed scenarios (`--testTimeout=120000`) produced 7 PASS/3 FAIL on clean upstream and 6 PASS/4 FAIL on the PR. See `local-recheck.csv` for the exact case-by-case results. Both Control API failures (refusal status 0 instead of 403; Expect/Continue not observed) and the repeated handoff capture failure (zero browser opens instead of one) are reproduced on unchanged upstream. Their exact host-side cause is not established. Six failures recovered on both. The remaining deferred-transcript case is intermittent: on the same clean checkout with only the PR's one-line conditional renderer change alternately applied/reverted, baseline passed twice, patched passed once and failed once (`renderer-ab.txt`). The test supplies controls without `objectiveSavePending`, so both versions assign the same `dataset.saved` value; no patch-specific functional failure has been demonstrated, although the intermittent discrepancy remains documented. No unrelated fixes were included.

**Successful full local verification (2026-11-29):** the unchanged PR head passed `npm run verify` on local Ubuntu 24.04.3 LTS under WSL, Node 22.23.5/npm 10.9.9, using the repository's CI retry setting (`COS_TEST_RETRY=1`) and CPU affinity to four logical CPUs. Exit 0; main suite 12,990 passed, 206 skipped; serial suite 6 passed, 24 skipped (the Windows-only computer suite). No failed tests in the final result. The earlier native Windows failure remains disclosed, not reclassified as a pass. See [the isolated WSL reproduction and actual result](wsl-verify.md) and [selected original log lines](wsl-verify-excerpt.txt).

See `local-recheck-details.md` for reproducible filters, original failure messages and classification limits. GitHub CI on the exact tested head passed Windows/Linux/macOS verification shards, all Windows/macOS UI shards, typecheck/privacy, fail-first runner and test, and CodeQL/analyze. The initial checklist failure was missing live proof/screenshots, not a code-test failure; the subsequent checklist and fail-first both passed.
