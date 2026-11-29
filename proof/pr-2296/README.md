# PR #2296 — reproducible isolated live app proof

Tested source: `a7f6a7bad4d71b8e9b26be6616cdf7b54dc9c486`, based on `3d9d07d7934b2158b585561b7c62b16018766076` (CoS 2.1.56). This separate evidence branch is not part of the PR diff. Prior results for `2a0fd077` remain available in the previous evidence commit `da514f6a5b5c9610e2ad1fc849ac01d59f419362`.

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

   The script argument is relative to the explicit working directory, so PowerShell does not split an absolute argument containing spaces. This launch form was tested with the actual Electron executable and an isolated argument probe in a working directory containing spaces (exit 0). The harness creates a new isolated userData/sessionData/home/temp directory and uses an OS-assigned loopback bridge port. It refuses external browser launches and does not pair an actual browser or use a provider account.
3. The script loads the built production main process, real renderer and preload, pairs a synthetic HTTP client and records artificial user/assistant events. It injects a one-shot EACCES only at the filesystem rename boundary of each named ledger; the production writer, bridge, settings IPC, session IPC and renderer are not replaced. It asserts HTTP status, objective and switch ledger contents, equality of the original nonempty `replyId` **and the entire previously accepted reply row** after reply-write failure, real session controls, explicit retry, and repeated master Off/On/Off. It also clicks the actual Goal option, checks a fresh refusal log and Normal after the IPC returns, clicks the actual Goal pencil, and verifies that the unchanged task and an enabled Save task button are visible while automation is Off. Clicking Save task without retyping must durably remove the fence and return the UI to Goal. Capture checks verify the relevant visible UI before and after capture, PNG dimensions and bytes, and require all four images. Assertion/capture errors propagate to nonzero exit. Negative assertion checks reject changed reply IDs, changed reply contents and empty PNGs.
4. Expect process exit 0, the assertion result log, the actual app log excerpt and four screenshots. Raw profile files and pairing credentials are deliberately not published. The synthetic conversation IDs are replaced with `[synthetic chat]`, `[resume source]` and `[resume destination]` in the log excerpt. No production profile was used.

Actual strict proof rerun (2026-11-29 00:17 UTC, 02:17 local): `proof-result.txt`, `proof-exit.txt` (process exit 0), and `app-log-excerpt.txt`. The screenshots show the same patched build before and after the controlled failure and after repeated master Off; they are not a simulated before/after redesign. [Retry editor while Normal](retry-editor-off.png) is the requested additional screenshot: the existing pencil opens Goal's task editor; Save task remains enabled even for unchanged text. No new visual controls, labels, or layout are introduced. The new harness also drives actual normal Compact & Resume through the production HTTP routes, including a failed objective-transfer rename and successful retry with durable Off, then explicit named re-save. A separate two-process proof below exercises the exact historical shadow-repair path in the real app; browser reply races are covered by automated integration regressions, not by a live provider page.

## Historical resume-shadow proof (2026-11-29 00:28 UTC)

Copy `pr2296-shadow-proof.cjs` to `.tmp/` in the same disposable checkout and run:

```powershell
$env:PR2296_SHADOW_OUTPUT = Join-Path (Get-Location).Path ('.tmp/shadow-proof-' + [guid]::NewGuid())
foreach ($phase in @('seed','verify')) {
  $env:PR2296_SHADOW_PHASE = $phase
  $p = Start-Process -FilePath (Resolve-Path node_modules/electron/dist/electron.exe) -ArgumentList @('.tmp/pr2296-shadow-proof.cjs','--disable-gpu') -WorkingDirectory (Get-Location).Path -PassThru -Wait -WindowStyle Hidden
  $p.Refresh()
  if ($p.ExitCode -ne 0) { throw "Shadow proof $phase failed" }
}
```

The seed process records two independent sessions through the production HTTP bridge, injects a final named-save switch rename failure, captures and cancels an actual Compact & Resume handoff, records the exact bootstrap into the destination, and gives that destination its own Loop On without a task. After seed exits, the verify process sets only the synthetic destination's persisted `meta.origin` to the source session to reproduce the historical shadow state. The original handoff, task, fences and transcript were created by the actual app, not fabricated. Verify restarts Electron on that isolated profile, injects EACCES at the transfer rename during the destination `/activity` poll, checks source text and target durable Off, repeats the poll, checks the moved task and both Off fences, refuses draft and ordinary Loop On, checks real preload IPC Off, and accepts an explicit named retry. Both processes exit 0; see `shadow-exit.txt`, `shadow-seed-result.txt`, `shadow-verify-result.txt`, and `shadow-app-log.txt`. Only redacted outputs and the harness are published. No provider account or existing profile was used.

## Prior local verification (head `2a0fd077`)

Full local `npm run verify` returned exit 1: 12,983 passed, 10 failed, 197 skipped; the last two serial files were not reached by the chained command. Running `test/computer.test.ts` and `test/mcp-shutdown.test.ts` separately with one worker then returned 30/30 PASS, exit 0.

Independent `npm ci` on the clean upstream SHA and direct Node 22.23.5 one-worker reruns of the ten failed scenarios (`--testTimeout=120000`) produced 7 PASS/3 FAIL on clean upstream and 6 PASS/4 FAIL on the PR. See `local-recheck.csv` for the exact case-by-case results. Both Control API failures (refusal status 0 instead of 403; Expect/Continue not observed) and the repeated handoff capture failure (zero browser opens instead of one) are reproduced on unchanged upstream. Their exact host-side cause is not established. Six failures recovered on both. The remaining deferred-transcript case is intermittent: on the same clean checkout with only the PR's one-line conditional renderer change alternately applied/reverted, baseline passed twice, patched passed once and failed once (`renderer-ab.txt`). The test supplies controls without `objectiveSavePending`, so both versions assign the same `dataset.saved` value; no patch-specific functional failure has been demonstrated, although the intermittent discrepancy remains documented. No unrelated fixes were included.

**Successful full local verification (2026-11-29, previous head `2a0fd077`):** that PR head passed `npm run verify` on local Ubuntu 24.04.3 LTS under WSL, Node 22.23.5/npm 10.9.9, using the repository's CI retry setting (`COS_TEST_RETRY=1`) and CPU affinity to four logical CPUs. Exit 0; main suite 12,990 passed, 206 skipped; serial suite 6 passed, 24 skipped (the Windows-only computer suite). No failed tests in the final result. The earlier native Windows failure remains disclosed, not reclassified as a pass. See [the isolated WSL reproduction and actual result](wsl-verify.md) and [selected original log lines](wsl-verify-excerpt.txt).

See `local-recheck-details.md` for reproducible filters, original failure messages and classification limits. All 18 standard GitHub checks passed on `2a0fd077`. New code was needed for two additional CodeRabbit findings. For `346e4aa9`, 14 focused regressions, TypeScript, production build and strict Electron proof passed; full WSL verify subsequently completed with 13,001 PASS, 0 FAIL, 230 SKIP, exit 0 (see wsl-346e4aa9-excerpt.txt), all 18 GitHub checks passed, including repeated fail-first. Those results apply only to that SHA. Prior proof is immutable at cfaf0e39a2b86204b208bd7c89635076cd12bce0.

## Resume transfer follow-up (a7f6a7ba)

See [resume follow-up](resume-followup.md) for the regression matrix, commands and evidence boundaries. Full local WSL verify on this exact SHA completed with exit 0, 13,013 PASS / 0 FAIL / 230 SKIP: [reproduction](wsl-a7f6a7ba.md), [actual summary](wsl-a7f6a7ba-excerpt.txt). All 18 standard GitHub checks passed on this exact SHA, including the description-edit fail-first; [recorded CI snapshot](ci-a7f6a7ba.json). Earlier results are not substituted for the new SHA.
