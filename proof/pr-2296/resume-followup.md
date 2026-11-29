# Interrupted Goal transfer — review follow-up

Tested source: `a7f6a7bad4d71b8e9b26be6616cdf7b54dc9c486`.

On previous head `346e4aa9`, the `/activity` resume-shadow repair moved partially accepted text to a destination with an independently enabled Loop and no objective. The actual response was `enabled: true` instead of `false`. The first negative run also had an unrelated fixture collision in its Off parameter case; only the enabled case demonstrated the defect. The fixture now uses distinct session IDs for each case. See `resume-test-excerpts.txt`.

The interrupted transfer now accepts a revoked Off fence durably at the destination before moving text. An existing destination task is preserved; a durable source disposition prevents later historical repair from restoring the retained text to the destination. Write errors leave source text available for retry. Both normal committed resume/recovery and historical shadow repair use the ordered path. Ordinary confirmed objectives retain previous behavior; ordinary mode On cannot remove the interrupted fence.

## Actual verification

- Focused regression matrix: 14 PASS / 0 FAIL / 1016 filtered skips, exit 0. Tests exercise actual `/activity`, live/revoked source tokens, destination Loop On/Off, already-confirmed destination objective, confirmed source, actual final named-save write failure, switch/objective transfer write errors, retries, restart restoration and stale source refusal.
- Full `goal-control-race`, `continuation`, `goal`, `goal-backends`: 371/371 PASS, exit 0. Includes gated rename ordering, concurrent destination named save, capacity protection.
- Full `bridge` and `content-script`: 1998/1998 PASS, exit 0. Six non-overlapping full test files total 2369 PASS. Focused subset above is not added to this total.
- Typecheck and production build exit 0.
- Strict real Electron proof exit 0. In addition to all prior assertions and four mandatory screenshots, a synthetic browser exercises actual `/compact`, `/commands/redeem`, destination attempt/dispatch/ack and `/activity` in the built app. An actual final Goal switch rename failure leaves the source text durable and Off; the destination starts with its own Loop On and no objective. Injected EACCES at the objective transfer rename returns 503, keeps source text and durable destination Off. A repeated ack commits the move; the bridge and real preload IPC report Off. Ordinary Loop On is refused. Explicit named retry saves the same text and enables Goal. No working profile or provider calls are used.
- Separate historical shadow proof, actual Electron seed and restart, both exit 0. Production HTTP-created source/destination sessions and stored handoff; only the synthetic historical `meta.origin` is seeded offline. The real `/activity` repair encounters transfer EACCES, retains source text and target Off, then moves the text on retry. The destination draft and ordinary Loop On are refused, IPC reports Off, explicit named retry enables Goal. See README reproduction and `shadow-*.txt` logs. No live provider or existing profile.

## Reproduction

In a clean checkout of the tested SHA with Node 22.23.5, run `npm ci`, then:

```sh
node node_modules/vitest/vitest.mjs run test/goal-control-race.test.ts test/continuation.test.ts test/goal.test.ts test/goal-backends.test.ts --maxWorkers=3 --reporter=dot
node node_modules/vitest/vitest.mjs run test/bridge.test.ts test/content-script.test.ts --maxWorkers=2 --reporter=dot
npm run typecheck
npm run build
```

Follow the README for the isolated Electron harness. The source of the synthetic compact brief is the tested checkout's `test/helpers.ts` SAMPLE_BRIEF fixture. Assertion failures exit nonzero. Only the redacted selected log and screenshots are published, not profile files or credentials.

Prior `346e4aa9`: full WSL verify exit 0, 13001 PASS / 230 SKIP / 0 FAIL; all 18 GitHub checks including repeated fail-first passed. The initial native Windows exit 1 on `2a0fd077` is still documented in README and historical evidence. The new full WSL verify completed independently on `a7f6a7ba`: exit 0, 13013 PASS / 230 SKIP / 0 FAIL; all 18 standard GitHub checks SUCCESS. See [actual WSL result](wsl-a7f6a7ba-excerpt.txt) and [CI snapshot](ci-a7f6a7ba.json).
