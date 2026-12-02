# Queue directly from ChatGPT; wait for Goal completion

The browser extension adds **Queue** beside the existing COS composer controls
inside a ChatGPT conversation. It does not replace ChatGPT's native Send/Stop
button and never clicks either button while accepting a queued task.

1. Type an instruction into ChatGPT's native composer while a response is in progress.
2. Select **After turn** for delivery after the next verified native final, or
   **After Goal** to wait until COS confirms the current Goal is complete.
3. Click **Queue**. The paired extension sends an idempotent request to the local
   COS bridge, which records the task in the existing durable session outbox.
4. An accepted receipt clears only the exact unchanged native draft; if the
   user edited it, navigated elsewhere or a reply was lost, the draft is preserved.
   A retry of the same draft reuses the same request ID.

**After Goal** requires an existing, unblocked, uniquely attributed COS session
with Goal enabled. It cannot be used for Loop. It is not released by a single
answer, an incomplete decision, an error or switching Goal off. The Goal STOP
is committed to the durable Goal ledger before browser pickup is admitted.
For Astra finish-only Goal, the same marker is written after successful Session
Finish release. When the first queued task is actually acknowledged, subsequent
after-Goal tasks gain a durable time barrier: the previous STOP cannot release
the entire backlog before the new Goal completes.

The bridge validates the session again; the extension worker verifies the exact
tab/document and URL before forwarding. Browser requests retain the ordinary
origin, bearer, protocol and size fences. Queue operations do not grant file or
tool access to web pages.

Known constraints: the native composer Queue currently supports text-only
messages; attached files are never silently detached. The delivery mode shown
in ChatGPT is **After turn** or **After Goal**, while the COS desktop queue can
still display, edit, reorder and cancel the underlying outbox tickets. Delivery
requires a verified native end and an available paired browser; a disconnected
browser leaves tasks pending rather than inventing success.

This change is maintained in the single local FORK checkout. No running COS process or
browser extension is automatically restarted by applying the patch.

## Queue inspector

Queue (N) opens the actual durable outbox for the current ChatGPT conversation. Waiting items may be edited, cancelled and reordered; handed items are read-only and are not labelled as sent. The extension verifies tab/document and chat URL before queue_manage; POST /input/queue-manage independently validates the uniquely bound local session, current frontend, and row state. Mutations reuse serialized edit/cancel/reorder operations, not native Send. List responses are bounded to 100 rows with an accurate total.

Primary owners: extension/content.js, extension/background.js, extension/overlay.css, src/main/bridge.ts, src/main/session/input.ts. Regression coverage: test/content-script.test.ts and test/input-delivery-integration.test.ts. See the active patch registry for unresolved audit candidates.