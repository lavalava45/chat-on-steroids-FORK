# COS FORK — актуальные патчи

База: `upstream/main` `23c6d1b5182f928718cb094cb80798d6f46a1f6f` (2.1.57). Локальный main — компактный интегрированный diff от этой базы. Источник интеграции: фактически работающая сборка `307d40519`, её tree и три последующих upstream-коммита; Git merge-tree без конфликтов. Старые отдельные staging-деревья не переигрываются. Состав проверяется через `git diff upstream/main HEAD -- src extension test`; реальная приёмка не заменяется ancestry.

| Семейство действующих отличий | Основные владельцы | Регрессии / границы |
|---|---|---|
| Browser pairing / security | bridge, config, extension | Проверять pairing и origin fences; не ослаблять ради Send. |
| Core/Plugins routing, manual Plugins | extension/content.js, chatgpt-dom.js | Обязательный Core для Goal/Loop/worker/recovery; ручной Plugins только с явным opt-in и точным App ID. Не дублировать upstream #1297. |
| Local project permissions | projects.ts, mcp/kernel.ts, shared/projects.ts | Read + Plugins deny-only; неизвестная идентичность не даёт права записи. project-permissions-kernel.test.ts. |
| Native Queue, After Goal, Queue Inspector | session/input.ts, goal.ts, bridge.ts, extension/content.js | Durable receipt, exact draft, rebind, revision, Ask ChatGPT quote и тема picker. input-delivery-integration, completion-input-integration, extension/content-script. |
| Goal/Loop durable save, Off и resume | goal.ts, session/continuation.ts, bridge.ts, renderer/chat.ts | PR #2347 / FORK #2; durable Off fence и capacity, browser visit ownership. goal-control-race.test.ts. |
| Rotation, Continue, repair | owed-continue.ts, session/input.ts, bridge.ts, extension | Draft remount, exact frontend, no replay; bounded anonymous hold, exact-owned calls veto. continue-rebind, bridge, content-script, extension. |
| Compact & Resume editor remount | extension/content.js | PR #2330, claim/dispatch fence. content-script.test.ts. |
| Chat Resync / ownership | browser-wake.ts, bridge.ts, session/recorder.ts | Reconcile only observed chats, bounded drain; do not invent final. browser-wake, bridge, integration tests. |
| Stop authority and Photoshop Host Stop | mcp/stop-status.ts, tools-core.ts, recorder.ts, plugins/host-stop.ts | Fail closed; exact turn evidence; stop-status, provisional-attribution, host-stop. |
| Goal completion evidence | goal-completion-evidence.ts, goal-completion-adapters.ts, goal.ts, session/finish.ts | Native test/patch receipts and PaintPilot adapter; no automatic STOP on proven debt. goal-completion-evidence, goal-native-completion, painting-guard-continuation. |
| Plugins owner transfer / publication | plugins/manager.ts, exposure.ts, retained-results.ts, mcp/surfaces.ts, tools-plugins.ts | Rebind, exact ownership, bounded fairness/publication, retained results. plugins-manager, plugin-exposure-budget, plugin-retained-results. |
| Optional quiet Chrome / legacy project migration | browser.ts, config.ts, renderer, chatgpt-project-catalog.ts | Preserve actual upstream native project ownership; no retired mirror. browser, chatgpt-project-link, renderer tests. |

## Excluded or upstream-owned

- #2219/#2221 Skills import and controls, #1297 managed Plugins, #1950/#2050 opening and close fixes: upstream implementation, no duplicate cherry-pick.
- #2220 optional GitHub PAT: not installed; closed unmerged. #1998 old native-only proposal, #1548/#1677 old proposals: not replayed.
- Retired ChatGPT Projects mirror, two-profile/dual-slot experiments, obsolete discovery wording WIP: not included.
- Old fail-first test trees are not active tests. Retained one additional meaningful regression for late anonymous calls; corresponding tests from other trees already present in integrated source.

## Stabilization — 2026-12-02

Five fork-specific failures reproduced before fixing, with focused regressions passing after the fixes:

- Goal evidence resolves the canonical reply or the matching silence obligation to the exact source turn, not an arbitrary recent turn.
- Native Queue carries the browser's expected conversation into durable admission. Rebind and publication share the session fence; outbox operations acquire locks in a consistent order.
- A successful native patch with the same absolute targets, operations, changed lines and hunk anchors can reconcile a verified pre-execution rejection after correcting context. Unrelated edits and uncertain execution failures retain their blockers.
- `session_stop_status` is classified as a read-only Core tool, without granting mutation rights or changing Stop authority.
- Chat Resync separates browser and COS host flights; same-host coalescing, exact sockets and nonce checks remain.

Validation: five fail-first reproductions, all passing after the changes; additional durable-write/rebind and silence-source regression coverage. Typecheck PASS; expanded Vitest run 978/978 tests in 15 files. Full verify and live ChatGPT acceptance not performed; no package replacement.

## Audit next

Remaining static review candidates (not proven live; outside this five-item fix): mixed After Goal/After Turn queue, stale Astra completion revision, stale Stop request authority. Reproduce on the current baseline before changes. Do not delete regression tests to make verify green. Source fixes are not installed until a new package is validated and selected.

Active PRs: [tracker](docs/upstream-contributions-tracker.md). Current and rollback packages: [build map](docs/BUILD-MAP.md).
