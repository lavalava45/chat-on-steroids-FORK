# Gemini Web Provider Integration Plan (COS 2.1.61)

Date: 2026-12-22
Status: Milestone 1 — Architecture & Implementation Plan (no code changes)
Target branch/worktree: `checkout/` (`feature/gemini-web-antigravity-20261222`, base `19859c5f79d75bd07824b8afd5eb0bf9f0d0b039` per `START-HERE.md`)

> **Verification note on baseline:** In this sandbox, `checkout/.git` points to `E:/Downloads/devspace-test/COS/git/chat-on-steroids.git/worktrees/checkout`, which is outside the sandbox root, so `git status` and `HEAD` could not be re-verified directly here. `checkout/package.json` and `checkout/extension/manifest.json` both confirm version `2.1.61`. No application files were modified, no live models were called, and installed COS was untouched.

---

## 1. Goal & Non-Negotiable Constraints

Turn COS into a **multi-provider** workspace supporting **Gemini Web** (`https://gemini.google.com/app/...` in an ordinary signed-in browser) alongside unchanged **ChatGPT** and **PaintPilot** workflows.

Architectural rules (from `START-HERE.md` and `checkout/AGENTS.md`):
- **One canonical owner per fact.** Reuse existing `session/store.ts`, `session/input.ts` outbox, `session/recorder.ts`, `session/finish.ts`, `session/continuation.ts`, `goal.ts`, `bridge.ts`, `mcp/kernel.ts` + `tools-core.ts` / `tools-desktop.ts` / `tools-plugins.ts`, and the single `extension/` Companion.
- **No duplicate engines.** No parallel queue, no separate Goal driver, no second MCP tool runner, no competing Chrome extension in the same profile.
- **No hidden ChatGPT dependency in Gemini-only mode.** Both the executor *and* the Goal/Loop decision helper must have an explicit Gemini Web browser route (or explicit user-selected backend such as API/templates), never silently falling back to ChatGPT quota.
- **No arbitrary prototype caps or preset-only tool allowlists.** Enforce existing COS approved roots, capabilities, read-only mode, `secrets-shield.ts`, and `kernel.ts` guards.
- **Dev isolation.** Separate dev profile/settings/port (`3115` via `CLF_BRIDGE_PORTS`) vs production (`8765`).

---

## 2. End-to-End Native COS Path (2.1.61 Baseline)

```text
UI (src/renderer/chat.ts)
  → IPC (src/main/ipc.ts)
  → Outbox (src/main/session/input.ts)          [durable state/session-input.json]
  → Bridge (src/main/bridge.ts)                 [paired loopback HTTP + wake WS]
  → Single Companion (extension/background.js)  [MV3 worker, storage.session election/journal]
  → Page adapter (content.js + chatgpt-dom.js)  [+ MAIN world fiber.js / usage.js on ChatGPT]
  → Native Browser Chat DOM
  → Recorder (src/main/session/recorder.ts → store.ts)
  → Finish / Goal / Loop / Compaction
      (src/main/session/finish.ts, src/main/goal.ts, src/main/session/continuation.ts)

Tool execution path (canonical, must be reused for Gemini Web):
  Model tool call
  → MCP Ingress (src/main/mcp/server.ts, inbound.ts, provider-session.ts)
     [ChatGPT only: public tunnel + x-request-id / openai/session]
  → SurfaceRegistrar & kernel.ts (createRegistrar → dispatch → guard → CallContext)
     [live caps, Read-only, blocked-chats, strict allowlist, reviewerRefusal,
      projectAdmission, workspace, secrets-shield, recordToolCall]
  → tools-core.ts / tools-desktop.ts / tools-plugins.ts
```

### Canonical Owners Verified in `checkout/` (2.1.61)

| Concern | Owner | Key ChatGPT-Coupled Spots to Generalize |
| --- | --- | --- |
| Provider URL / ID parsing | `src/shared/chat-url.ts`, `src/shared/cos-browser-sites.ts` | `CHAT_HOSTS` (`chatgpt.com`, `chat.openai.com`), UUID-only `CHAT_PATH`, `IN_BROWSER_HOSTS` missing `gemini.google.com`. |
| Session identity & history | `src/main/session/store.ts`, `src/shared/session.ts` | `conversationId` is currently untyped string (no explicit `provider` field; `emptySummary` defaults title to `'ChatGPT session'`). |
| Input outbox & claims | `src/main/session/input.ts` | `NATIVE_ID` UUID regex on `branch`/`edit` (fine to keep ChatGPT-only), `acknowledgeBrowserInput` already accepts `[0-9a-z-]{8,256}`, `lifetime: 'temporary-planner'`. |
| Bridge routing & URLs | `src/main/bridge.ts`, `src/main/ipc.ts` | Hardcoded `https://chatgpt.com/c/...` in `chatUrl()` (`bridge.ts:8726`), `commandUrl()` (`bridge.ts:8731`), `wakeBrowserUrl` (`bridge.ts:7805`, `ipc.ts:3036`), `/goal/open` (`bridge.ts:6165`), `ipc.ts:2208/2215/2223/3134`. |
| Bridge ports | `src/shared/browser-bridge.ts`, `src/main/bridge-ports.ts` | `BROWSER_BRIDGE_PORTS` = `[8765..8769]` + fallbacks; `CLF_BRIDGE_PORTS=3115` overrides for dev. Companion `manifest.json` lacks `http://127.0.0.1:3115/*` and `https://gemini.google.com/*`. |
| Tool dispatch & caller proof | `src/main/mcp/kernel.ts`, `call-context.ts`, `correlation.ts` | `createRegistrar()` (`kernel.ts:1636`) already separates `handlers` map from `server.registerTool()`! **Biggest clean seam.** `dispatch()` takes `(name, args, transportKey, requestId, surface, run, parent?, setupProfileId?, signal?)`. |
| Goal / Loop / Helper | `src/main/goal.ts`, `src/main/session/finish.ts` | `GoalBackend = 'api' \| 'chatgpt' \| 'templates'` (`shared/types.ts:355`). `requestGoalDecision()` (`goal.ts:2229`) calls `requestBrowserDecision(..., { lifetime: 'temporary-planner' })` only for `backend === 'chatgpt'`. **Already in 2.1.61:** `goalCompletionRevisionFor`, `goalCompletionCurrent`, `ackGoalDraftNow`, `consumeGoalReplyForInputNow`. |
| Extension DOM & lifecycle | `extension/manifest.json`, `background.js`, `content.js`, `chatgpt-dom.js` | Single Companion injects `chatgpt-dom.js` + `content.js` + MAIN-world `fiber.js`/`usage.js` strictly on `chatgpt.com`/`chat.openai.com`. `background.js` handles port scan, tab election, journal, `/input/claim`, `/commands/redeem`, `/events`, `/activity`. |

---

## 3. Comparison: Reference Prototype (2.1.60) vs Actual Baseline (2.1.61)

### Already Present in 2.1.61 (Do NOT re-port)
- `goalCompletionRevisionFor()`, `goalCompletionCurrent()` (`src/main/goal.ts:831-843`)
- `ackGoalDraftNow()` (`src/main/goal.ts:1798`)
- `consumeGoalReplyForInputNow()` (`src/main/goal.ts:897`)
- `finish.ts` Goal completion revision wiring (verify diff only before Milestone 3)
- `createRegistrar()` separation of schema validation + `dispatch()` from MCP HTTP transport (`src/main/mcp/kernel.ts:1636-1702`)

### Prototype-Only Scaffolding (DO NOT copy into production)
| Reference file | Why it must be replaced |
| --- | --- |
| `src/shared/gemini-dev-session.ts` | Hardcodes single chat `gemini-c8e5214e85ee3824` and session `gemini-dev-stand`. |
| `src/main/gemini-stand.ts` | Parallel HTTP endpoint (`/v1/gemini-dev-step`), custom JSON ledger (`gemini-run-*.json`), custom `enqueueGeminiDev` guard, custom `advanceGoal()` loop, and `busy` mutex bypassing `bridge.ts`. |
| `src/main/gemini-project-tools.ts`, `gemini-audit-catalog.ts`, `gemini-repair.ts` | Fake `SurfaceRegistrar` stub calling `registerCoreRead`/`registerCoreTools` directly with `command: false`, bypassing `kernel.ts` (`dispatch`, `CallContext`, `correlation`, `recorder`, `blocked-chats`, `secrets-shield`, `workspace`, `agents`). |
| `src/main/gemini-approved-tests.ts` | Hardcoded SHA-256 diff presets (`calc.cjs`, `durable-vitest-v1`). Real Gemini must use normal COS `exec_command` / `write_stdin` under user capabilities. |
| `reference/gemini-extension/` (0.6.6) | Second competing extension (`COSG_V059`, hardcoded single URL match, `pairing-private.js` token). Must be folded as a provider adapter into `extension/`. |
| `prepare-gemini-*.mjs`, `stand-bootstrap.cjs` | Prototype stand setup helpers; inspect only. |

### Proven Patterns to Reuse from Reference
1. **Gemini Web DOM adapter (`reference/gemini-extension/content.js`):**
   - Selectors: `section[data-test-id="user-query"]`, `section[data-test-id="model-response"]`, `[data-testid="user-prompt-content"]`, `[data-test-id="prompt-input"][contenteditable="true"]`, `button[aria-label="Send message"]`, `button[data-test-id="send-button"]`.
   - **32,000-char editor threshold:** Gemini Web editor degrades/caps above ~32k chars — send larger payloads as an attached file packet via `input[type="file"][multiple]` + `DataTransfer` (needs verification against live Gemini DOM).
   - Strict `visible()` check (`getClientRects().length && !closest('[inert],[aria-hidden="true"]')`) and exact single-editor assertion.
2. **Pre-send reservation & receipt discipline:**
   - Never claim `sent` from composer insertion or button click. Reserve send → insert/attach → click → observe matching `user-query` echo → confirm receipt.
3. **Structured in-band tool protocol (required because Gemini Web has no native ChatGPT MCP tunnel):**
   - Single fenced code block tool invocation (`COSG-CALL` concept, upgraded to a provider-neutral versioned envelope) + explicit turn finish marker (`COSG-FINISH` concept) to distinguish tool-request turns from final assistant answers.
4. **Restart replay fences:**
   - `helperStarted`-equivalent durability fence so an app/MV3 restart never replays an ambiguous helper prompt whose send state is unconfirmed.
5. **Single-tab owner election in MV3 `storage.session`:**
   - Same invariant COS `background.js` already enforces; keep one tab election registry keyed by `(provider, conversationId)`.

---

## 4. Target Architecture & Smallest Seams

### Seam A — Provider Descriptor (`src/shared/provider.ts`, new tiny pure module)
```ts
export type ChatProvider = 'chatgpt' | 'gemini';
```
Single pure source of truth for:
- `providerForConversationId(id: string | null): ChatProvider` (namespaced `gemini:<hex>` or legacy ChatGPT UUID; also stored explicitly as optional `provider?: ChatProvider` on `SessionSummary` / `InputEntry` defaulting to `'chatgpt'` for full backward compatibility).
- `providerChatUrl(provider, conversationId)` / `providerNewChatUrl(provider, opts)` — replaces hardcoded `https://chatgpt.com/...` in `bridge.ts` and `ipc.ts`.
- `providerCapabilities(provider)`:
  - `chatgpt`: `{ nativeMcpTunnel: true, modelPicker: 'catalog', reasoningPicker: true, temporaryChatUrl: true, nativeFileUpload: true, branchEdit: true, fiberObserver: true }`
  - `gemini`: `{ nativeMcpTunnel: false, modelPicker: 'dom-observed' | 'none', reasoningPicker: false, temporaryChatUrl: false, nativeFileUpload: true, branchEdit: false, fiberObserver: false, editorCharLimit: 32_000 }`
- `parseProviderChatUrl(text)` called from `src/shared/chat-url.ts` (handles `chatgpt.com/c/...` and `gemini.google.com/app/<id>` without breaking existing ChatGPT URL search tests).

### Seam B — In-Process Tool Bridge through `kernel.ts` (Zero Tool Duplication)
Gemini Web cannot connect to COS via an OpenAI MCP tunnel. Instead of calling `registerCoreRead` directly (prototype hack), add a small **provider-neutral in-process dispatcher** over the **already-registered** `SurfaceRegistrar` handlers:
- `src/main/mcp/provider-dispatch.ts` (new small module, ~100–150 lines):
  - Instantiates/reuses the existing `core` (and optionally `desktop` / `plugins` when enabled) `SurfaceRegistrar` tool maps created by `createRegistrar()` (`src/main/mcp/kernel.ts:1636`).
  - Generates a trusted synthetic request id (`gw_<uuid>`) and **synchronously registers exact correlation** in `correlation.ts` (`provider='gemini'`, `conversationId`, `sessionId`, `turnId`) **before** invoking `dispatch()`.
  - Routes **every** call through `kernel.ts::dispatch()` so Gemini automatically gets:
    - Live `effectiveCapabilities(config)` & `Read-only` enforcement
    - Approved roots + symlink/path sandbox
    - `blocked-chats.ts`, `strictChatAllowlist`, `rotation-fence`, `reviewerRefusal`, `projectAdmission`
    - `workspace.ts` & `secrets-shield.ts`
    - `CallContext` tracking (`runningToolCalls`, `onRunningToolChange`, activity UI)
    - Canonical `recordToolCall` into `sessions/<id>/` (exact same timeline cards, diffs, summaries, images)
    - Durable result custody (so an ambiguous reload recovers the already-computed tool output without re-executing mutations like `apply_patch` or `exec_command`!).
- **Idempotency & crash safety:** Before running any non-read-only tool call on `(sessionId, turnId, callIndex)`, persist a durable dispatch marker keyed by that exact call identity via `durable.ts` / existing bridge command custody. On reconnect/reload, replay the stored result — **never** re-run a mutating call whose completion is uncertain.
- **Image results:** Preserve full MCP content blocks (`text` + `image` base64/mime) bounded by existing COS image limits; return image refs/summary to Gemini Web (and attach only when supported by provider/user action), storing the actual image asset in COS `session/store.ts` like ChatGPT.

### Seam C — Native Bridge Protocol Extensions (`src/main/bridge.ts`)
Do **not** add `/v1/gemini-dev-step`. Reuse existing authenticated bridge routes:
- `/hello` & `/status`: include `providers: ['chatgpt', 'gemini']` capability advertisement (older extensions omit it → treated as `['chatgpt']`).
- `/input/claim` & `/commands/redeem`: carry `provider`, `conversationId`, `targetUrl` (from `providerChatUrl`), and `deliveryMode` (`'native'` | `'structured-tool-loop'`).
- `/events`: accept provider-scoped `user_message`, `assistant_message`, `turn_end`, `turn_error`, `tool_request` (when `nativeMcpTunnel === false`). Reject cross-provider mismatches.
- **One new narrow authenticated route** on `bridge.ts`: `POST /provider-tool/step` (only for `nativeMcpTunnel === false` providers):
  - Validates exact bearer pairing, active `owner` + `docId` + `epoch` + `conversationId` + `sessionId` + `inputId` + `turnId` + `callId`.
  - Dispatches through Seam B (`provider-dispatch.ts`).
  - Returns bounded canonical tool result payload (with chunk/file-packet indication if > `editorCharLimit`) and durable receipt id.
  - Also supports `action: 'recover'` for returning an already-completed durable result after tab reload without re-execution.

### Seam D — Single Companion Extension (`extension/`)
Keep **one** Companion extension per Chrome profile (`extension/`):
- `manifest.json`: add `"https://gemini.google.com/*"` to `host_permissions` and a **separate** content script block injecting `gemini-dom.js` + `gemini-content.js` (or shared `content-provider.js` + `gemini-dom.js`) — **do NOT inject `fiber.js` or `usage.js` into `gemini.google.com`**. This eliminates the MAIN-world observer conflict completely.
- Add `http://127.0.0.1:3115/*` via dev staging/manifest override script (or optional host permission) — do **not** pollute prod port list unless explicitly decided.
- `extension/background.js`:
  - Provider detector helper (`providerForUrl(url)` → `'chatgpt' | 'gemini' | null`).
  - Reuse the **same** port discovery, pairing, wake socket, tab election (`storage.session`), journal, ACK outbox, idle-close policy, and Stop handling.
  - Route tab messages strictly to the provider matching `sender.url` (fail closed on mismatch).
  - Forward `provider-tool/step` with exact tab/document/epoch check.
- `extension/gemini-dom.js`: pure DOM adapter (selectors, composer insert/clear, 32k file packet attach, send button, `user-query` echo verification, streaming vs final stability detection, Stop button click, model label observation, error banner detection). Deterministic JSDOM unit tests without live Chrome.
- `extension/gemini-driver.js` (isolated content script for `gemini.google.com`): thin loop reusing COS send/reserve/confirm semantics, parsing fenced tool envelope (`COS-TOOL-CALL` / `COS-FINISH`), sending tool requests through `background.js` → `POST /provider-tool/step`, injecting tool result back into Gemini (inline if ≤ 32k chars, file packet otherwise), reporting `turn_end` + final text to `/events`. **Zero autonomous Goal/Loop logic inside the content script** — `goal.ts` remains the sole driver.

### Seam E — Goal / Loop & Independent Gemini-Only Helper (`src/main/goal.ts`)
> **Critical requirement:** In Gemini-only mode, the decision helper must NOT silently call ChatGPT.

Design explicitly:
1. Extend `GoalBackend` in `src/shared/types.ts`:
   ```ts
   export type GoalBackend = 'api' | 'chatgpt' | 'gemini' | 'templates';
   ```
   (Plus `goal.helperProvider` or explicit selection so users can pick `ChatGPT helper`, `Gemini helper`, `API`, or `Offline templates` independently of the executor chat.)
2. When an executor chat's provider is `'gemini'` and `goal.backend` is `'auto'` (or `'gemini'`), route helper decisions through **`'gemini'`** (`requestBrowserDecision` with `provider: 'gemini'`, `lifetime: 'temporary-planner'`, **never** falling back to `'chatgpt'`). If user explicitly configured `'chatgpt'` or `'api'` or `'templates'`, honor that explicit choice.
3. **Gemini Temporary/Fresh Helper Chat Policy:**
   - Gemini Web does not share ChatGPT's `?temporary-chat=true` URL flag. Check whether Gemini Web exposes a native temporary chat toggle in the DOM during live verification (Milestone 5) — **mark this unverified today**.
   - Fallback-safe helper isolation in `extension/gemini-dom.js`: open a fresh `/app` tab (or temporary chat when DOM control is verified), mark it with `purpose: 'decision'` + `lifetime: 'temporary-planner'` in `bridge.ts` and `goal.ts` so:
     - It cannot invoke local tools (`provider-tool/step` **refuses** any `decision`/`temporary-planner` conversation outright — zero risk of helper executing the task).
     - Its response is validated by the existing `normalizeGoalDecision()` JSON fenced-block parser (same GPT-6 fence rule already in `goal.ts:2240`).
     - A durable `helperStarted` fence (inside `goal.ts` reply/draft state) prevents replaying an ambiguous helper send after restart.
     - Upon accepted decision, retire/close the helper tab immediately via the existing tab-cleanup rule (respecting pinned/active/draft vetoes).
   - **No hidden fallback:** If Gemini helper is unconfirmed/unavailable, fail with explicit machine code (`goal_helper_gemini_unavailable` / `goal_helper_model_unconfirmed`), never routing to ChatGPT.
4. **Reuse `goal.ts` verbatim** for objectives, switches, reply obligations, `goalCompletionRevisionFor`/`goalCompletionCurrent`, `pauseRepeatingGoal`, `goal-reviewer.ts`, `goal-user-requests.ts`, `finish.ts`, and outbox priority.

### Seam F — UI / Renderer (`src/renderer/`, `src/main/ipc.ts`)
- Add provider selector in New Chat composer (ChatGPT | Gemini Web) alongside existing model/project controls; hide unsupported controls (reasoning effort, ChatGPT native project, branch/edit) when `providerCapabilities(provider)` says false.
- Show truthful provider badge on session sidebar rows and composer header (`Gemini Web`).
- Surface Gemini Web status separately (extension paired + Gemini tab reachable + active turn state — never falsely showing ChatGPT connector/model catalog warnings in Gemini-only mode).
- Settings → Goal & Loop: allow choosing `Gemini Web` as helper backend (and show explicit note when executor is Gemini Web and helper is ChatGPT so there is no hidden quota surprise).
- Keep ChatGPT and PaintPilot UI paths untouched when `provider === 'chatgpt'`.

---

## 5. Concrete File-by-File Plan

### Milestone 2 — Provider Boundary, In-Process Tool Dispatch & Gemini DOM Adapter
| Action | File | Responsibility |
| --- | --- | --- |
| Add | `src/shared/provider.ts` | `ChatProvider`, `providerForConversationId`, `providerCapabilities`, URL builders/parsers. |
| Edit | `src/shared/chat-url.ts` | Delegate Gemini `/app/<id>` parsing safely alongside existing ChatGPT rule. |
| Edit | `src/shared/cos-browser-sites.ts` | Add `gemini.google.com` to `IN_BROWSER_HOSTS` (built-in browser option). |
| Edit | `src/shared/session.ts`, `src/main/session/store.ts` | Optional `provider?: ChatProvider` on `SessionSummary` (default `'chatgpt'`). Keep existing sessions compatible. |
| Add | `src/main/mcp/provider-dispatch.ts` | Bridge `SurfaceRegistrar` handlers → `kernel.ts::dispatch()` with synthetic `gw_<uuid>` correlation + durable result custody for idempotent replay + image content preservation. |
| Edit | `src/main/mcp/kernel.ts` | Minimal export/hook so `provider-dispatch.ts` reuses the exact live `SurfaceRegistrar` tool map (no duplicated registration logic). |
| Edit | `src/main/bridge.ts` | Provider-aware `chatUrl()`/`commandUrl()`, capability field in `/hello` & `/status`, new `POST /provider-tool/step` authenticated route refusing helper chats. |
| Edit | `extension/manifest.json` | Add `gemini.google.com` content script entry (isolated only, no `fiber.js`/`usage.js`) + dev port mechanism. |
| Add | `extension/gemini-dom.js` | Pure DOM adapter ported & cleaned from `reference/gemini-extension/content.js`. |
| Add | `extension/gemini-driver.js` | Isolated structured tool-loop driver using COS `reserve-send`/`confirm-send`, `provider-tool/step`, `/events`, Stop handling. |
| Edit | `extension/background.js` | Provider-aware URL matching, routing, single tab election across both providers, `provider-tool/step` relay. |

### Milestone 3 — UI, Goal/Loop, Independent Gemini Helper & Stop/Recovery
| Action | File | Responsibility |
| --- | --- | --- |
| Edit | `src/shared/types.ts` | Extend `GoalBackend` with `'gemini'`; add optional `helperProvider` / provider config. |
| Edit | `src/main/goal.ts` | Add `'gemini'` browser helper branch in `requestGoalDecision()` & `goalBackendFor()`, `helperStarted` durable fence, explicit failure codes (no silent ChatGPT fallback), reuse existing `normalizeGoalDecision()`. |
| Edit | `src/main/session/input.ts` | Optional `provider?: ChatProvider` on `InputArgs`/`InputEntry` (backward compatible); keep `branch`/`edit` ChatGPT-only. |
| Edit | `src/main/ipc.ts` | Route `openInPreferredBrowser` / `wakeBrowserUrl` / session creation through `providerChatUrl()`; expose `provider` on session summaries. |
| Edit | `src/renderer/chat.ts` (+ `i18n.ts` / styles) | Provider selector on New Chat, capability-gated composer controls, Gemini badge & status wording. |
| Edit | `src/renderer/` Settings Goal section | Add Gemini Web helper option & explicit cross-provider quota notice. |

### Milestone 4 — Qualification & Dev Candidate
- Isolated dev Electron app (`CLF_BRIDGE_PORTS=3115`, separate `--user-data-dir`, separate extension load dir).
- Run focused regression suites + typecheck after each cohesive change; run full Windows `verify:ci` once when candidate is complete.
- Never install to production or push without owner approval.

### Milestone 5 — Bounded Live Acceptance (Requires Explicit User Permission)
- Synthetic copy of a small repo containing one real bug.
- User starts Gemini-only Goal: `"find and fix one proven bug in this copy; run a relevant test"`.
- Zero ChatGPT model calls, zero manual reload/Insert/Run steps.
- Verify: read → `apply_patch` → `exec_command` test → verified diff in COS timeline → Goal helper decides Stop → Stop mid-turn + interrupt/reload recovery → ChatGPT & PaintPilot regression smoke.

---

## 6. Test Matrix & Exact Commands

No WSL, no unapproved network/push, no live quota calls in Milestones 2–4.

### Unit / Integration Tests (New)
- `test/provider.test.ts` — URL parsing, ID namespace, capability matrix, legacy ChatGPT defaults.
- `test/provider-dispatch.test.ts` — routes `read`, `find`, `apply_patch`, `exec_command`, `view_image` through `kernel.ts::dispatch()`; verifies Read-only refusal, approved-root boundary, `blocked-chats`, `secrets-shield`, canonical recording, idempotent replay after simulated restart, and refusal for helper/decision conversations.
- `test/gemini-dom.test.ts` (JSDOM) — single editor detection, inline vs >32k file packet attach, `user-query` echo receipt, streaming vs settled final, Stop button, tool-call fence parsing/rejection of multiple/malformed blocks, error banners.
- `test/gemini-background-routing.test.ts` — single Companion routes ChatGPT tabs to ChatGPT handlers and Gemini tabs to Gemini handlers; no `fiber.js` on Gemini; no wrong-tab delivery; tab election survives simulated MV3 worker restart.
- `test/gemini-goal-integration.test.ts` — two-turn simulated Goal (`read` → `apply_patch` → `exec_command` → `COS-FINISH` → Gemini helper continues → second turn verifies → Gemini helper stops); asserts zero ChatGPT calls in Gemini-only mode, `helperStarted` prevents replay, Stop retires turn cleanly.

### Exact Verification Commands (inside `checkout/`)
```powershell
# After each cohesive block (Milestones 2–3):
npm run typecheck
npx vitest run test/provider.test.ts test/provider-dispatch.test.ts test/gemini-dom.test.ts test/gemini-background-routing.test.ts test/gemini-goal-integration.test.ts

# Focused existing regressions affected by seams:
npx vitest run test/goal.test.ts test/goal-control-race.test.ts test/session-input.test.ts test/session-finish.test.ts test/bridge.test.ts test/kernel-reviewer-readonly.test.ts test/chat-url.test.ts

# Dev build check (no prod install):
npm run build

# Once candidate is ready (Milestone 4, full Windows verify):
npm run verify:ci
```

---

## 7. Open Risks & Missing Evidence

| Risk | Severity | Mitigation / Status |
| --- | --- | --- |
| **MAIN ARCHITECTURE RISK: Dual tool-execution & identity split when bypassing MCP tunnel.** ChatGPT gets caller proof from `x-request-id` / `openai/session` over the public MCP tunnel; Gemini Web uses in-band structured text calls relayed by the extension. If those calls don't carry an unforgeable `(sessionId, conversationId, inputId, turnId, callId)` bound synchronously into `correlation.ts` and routed through `kernel.ts::dispatch()` with durable idempotency, Gemini could execute unattributed/duplicated mutations or drift from COS permissions, recording, and Goal. | **High** | Solved structurally by Seam B (`provider-dispatch.ts`) + Seam C (`POST /provider-tool/step`) + refusing tool calls from `decision`/`temporary-planner` chats. |
| **Gemini Web Temporary Chat URL / DOM selector.** No confirmed equivalent of ChatGPT's `?temporary-chat=true` URL flag. | Medium | **Unverified live.** Plan supports fresh isolated `/app` helper tab with `purpose: 'decision'` fence until live DOM inspection confirms a native toggle. |
| **32k editor limit & file-packet attachment in live Gemini.** Prototype measured ~32k chars in `content.js`; Gemini DOM updates can break selectors or `input[type="file"]` handling. | Medium | Keep thresholds & selectors isolated in `extension/gemini-dom.js` with JSDOM fixtures; re-verify live in Milestone 5. |
| **Extension conflict in same Chrome profile.** Prototype 2.1.60 + prod 2.1.61 injected duplicate MAIN-world observers. | High (operational) | Eliminate by shipping provider routing inside the single `extension/` with NO MAIN-world scripts matched on `gemini.google.com`. |
| **Git worktree metadata unreachable in sandbox.** `checkout/.git` targets external worktree path. | Low | Owner verifies `git status`/`HEAD` outside sandbox before Milestone 2 edits. |

### Missing Evidence (Explicitly Unproven Today)
- Live Gemini Web helper cycle in ordinary Chrome (prototype only proved transitional ChatGPT helper).
- Live Gemini Web autonomous bug-finding + `exec_command` test execution on an arbitrary copy (prototype used preset SHA-256 diff tests).
- Live multi-turn Stop / tab-reload / MV3-suspension recovery on `gemini.google.com`.
- Live image attachment/return round-trip between Gemini Web and COS `view_image` / `save_image`.

---

## 8. Next First Implementation Block (Milestone 2A)

Start small, deterministic, zero UI risk, zero quota:
1. Create `src/shared/provider.ts` + update `src/shared/chat-url.ts` + `src/shared/cos-browser-sites.ts` + `test/provider.test.ts`.
2. Create `src/main/mcp/provider-dispatch.ts` with minimal export in `src/main/mcp/kernel.ts` + `test/provider-dispatch.test.ts`.
3. Run `npm run typecheck` and the two new unit tests before touching `bridge.ts` or `extension/`.
