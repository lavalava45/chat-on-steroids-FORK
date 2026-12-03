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
| Chat Resync / ownership | browser-wake.ts, bridge.ts, session/recorder.ts | Reconcile only observed chats, bounded drain; do not invent final. browser-wake, bridge, integration tests. |
| Stop authority and Photoshop Host Stop | mcp/stop-status.ts, tools-core.ts, recorder.ts, correlation.ts, plugins/host-stop.ts | Explicit page turn evidence follows each native request. Other requests in the same turn preserve it. Contradictory turns deny access. Tests in stop-status, provisional-attribution and host-stop. |
| Goal completion evidence | goal-completion-evidence.ts, goal-completion-adapters.ts, goal.ts, session/finish.ts | Native test/patch receipts and PaintPilot adapter; no automatic STOP on proven debt. goal-completion-evidence, goal-native-completion, painting-guard-continuation. |
| Plugins owner transfer / publication | plugins/manager.ts, exposure.ts, retained-results.ts, mcp/surfaces.ts, tools-plugins.ts | Rebind, exact ownership, bounded fairness/publication, retained results. plugins-manager, plugin-exposure-budget, plugin-retained-results. |
| Optional quiet Chrome / legacy project migration | browser.ts, config.ts, renderer, chatgpt-project-catalog.ts | Preserve actual upstream native project ownership; no retired mirror. browser, chatgpt-project-link, renderer tests. |
| Developer Trace | request-trace.ts, bridge.ts, config/IPC, extension/content.js | `b759a568`; persistent opt-in, bounded diagnostics, no permission changes. |
| Local Control API automation | control-actions.ts, bridge.ts, goal.ts, shared/control-api.ts | `3548abfb`; exact current conversation, existing durable mode switch, live action permission, Stop/Block/role fences; control-api-actions and goal-control-race tests. |

## Excluded or upstream-owned

- [#2330](https://github.com/totec448-spec/chat-on-steroids/pull/2330) merged 2026-12-02 (`4258cf17`); Compact & Resume editor-remount fix and its regression tests are upstream-owned. At the next integration remove only equivalent local hunks from the consolidated stack `cbf3d8be`, do not cherry-pick the old PR again. Retain independent fork changes to the same files and run remount/reload regressions. The current package is unchanged.
- #2219/#2221 Skills import and controls, #1297 managed Plugins, #1950/#2050 opening and close fixes: upstream implementation, no duplicate cherry-pick.
- #2220 optional GitHub PAT: not installed; closed unmerged. #1998 old native-only proposal, #1548/#1677 old proposals: not replayed.
- Retired ChatGPT Projects mirror, two-profile/dual-slot experiments, obsolete discovery wording WIP: not included.
- Old fail-first test trees are not active tests. Retained one additional meaningful regression for late anonymous calls; corresponding tests from other trees already present in integrated source.

## Совместимость разметки и диагностика Stop — 02.12.2026

- Upstream [#2363](https://github.com/totec448-spec/chat-on-steroids/pull/2363) `85e37ab3` перенесён коммитом `e8e876f5`. Он восстанавливает чтение обменов при ключе первого сообщения и позиционных ключах поиска.
- Upstream [#2367](https://github.com/totec448-spec/chat-on-steroids/pull/2367) `2605deed` перенесён коммитом `7cd54bd6`. DOM-адаптер и Fiber распознают основной контейнер с `data-app-shell-focus-area="main"`. Оба исходных коммита имеют общей базой `23c6d1b5`. #2330 не является их зависимостью. Оба переноса сохраняют оригинальные ссылки на коммиты через `cherry-pick -x`.
- `5623e854` остаётся в истории. `63e0fb8c` добавляет диагностику `refreshFiber()` через существующий канал `request_trace`. `262c768f` добавляет причины отказа shell metadata, `b0b98e85` разделяет бюджеты обхода React memoCache и подходящих снимков, сохраняя отказ при конфликте или исчерпании лимита. Сохранённый переключатель Settings → General → For developers → Trace turn identity (по умолчанию Off) заменяет `COS_TRACE_STOP_TURN`. Bridge сообщает состояние при каждом опросе, включая ещё не записанные чаты. При On лог показывает результат сканирования, mapping, число читаемых обменов и requestId, generating, ownedPageTurn, activeLocalTurnId и activeTurnIndex, передачу доказательства и решение Stop. При Off подробная трассировка не пишется; существующая обычная диагностика остаётся. Смена сеанса отбрасывает снимок. Диагностика не участвует в допуске к записи.
- Проверки прошли на `63e0fb8c`. Семь наборов дали 332 PASS, включая все 181 shell-тест, Stop, корреляцию, Continue, права Plugins и гонки Goal. Целевой прогон Bridge и content-script дал 27 PASS, включая Compact & Resume и новые тесты пустого скана. Прошли TypeScript, сборка Windows x64 и packaged native smoke.
- Portable собрана в `COS/_cos-build-2.1.57-20261202-shell-stop-trace/release/win-unpacked`. Проверены основной ASAR и расширение `110f1caa8386`. Для живой диагностики этот отпечаток должен появиться в строке подключения в `app.log`.
- Живой P0 подтверждён на `b0b98e85`, расширение `7c5f3f5ed0bd`: после обновления live mapping найден, requestId передан с точным turnId, повторные session_stop_status вернули safeToMutate=true; успешная запись исходников подтверждена. Полная живая приёмка Stop/Continue/Rotation/Goal остаётся отдельной проверкой.

## P0: повторная потеря exact Stop identity — 03.12.2026

- После `b0b98e85` отказ повторился: `live=absent`, история читалась из cache, но текущий request/turn оставался недоказан. Диагностические коммиты `bf59d609`, `4a4fa14e`, `e4515e6f` локализовали отказ до `shape-map-slot-c-turns-slot-lim`. Раздельные mapping и turns не дают полномочий.
- `00539d78` проверяет строки и слоты крупных memoCache в пределах общего ограниченного бюджета, включая проверку конфликта за прежними пределами размера. Stop/Block, точное доказательство принадлежности запроса и fail-closed при конфликте/исчерпании бюджета сохранены. Upstream v2.1.58 ещё содержит прежние ограничения; живое воспроизведение на чистом upstream не проводилось. `session_stop_status` — локальная функция FORK, поэтому массовый отказ upstream не доказан.
- Живая проверка расширения `2ca467f0d18a` (отдельно от неизменённого пакета `3548abfb`): два последовательных хода, повторные `safeToMutate=true`, `live=found mapping=live pathResult=ok requests=1`, создание/чтение/удаление контрольного файла. SHA-256 установленного fiber.js совпадает с исходником: `6698c49ad3c6a5069f30913d8cb757c277ca78066daccc300b66e3a158090c70`.
- Расширенная проверка: 12 наборов, 1714/1714 PASS (shell-compat, fiber, content-script, stop-status, host-stop, correlation, provisional-attribution, recorder-reopened-stop, session-finish-stop, blocked-chats, project-permissions-kernel, control-api-actions); typecheck PASS. Живой запрос Stop предыдущего хода отклонён HTTP 409 `turn_not_running`, текущий ход, stopPending и blocked не изменились.
- P0: доступ к разработке восстановлен и подтверждён; полная живая приёмка актуального Stop/Block, смены чата и повторного reload пока не завершена. Не останавливать рабочий чат для проверки. Нужен отдельный обычный тестовый чат; Control API не поддерживает Block и не управляет worker/helper, собственное окно COS не предоставлено Desktop. Предыдущий тестовый input отменён. Полный verify этого HEAD и новый portable не выполнялись. Пакет всё ещё содержит расширение `1a846fe5dd28`; не считать `2ca467f0d18a` штатно упакованным до новой сборки. Автообновление расширения может вернуть старый вариант.

## Stabilization — 2026-12-02

Five fork-specific failures reproduced before fixing, with focused regressions passing after the fixes:

- Goal evidence resolves the canonical reply or the matching silence obligation to the exact source turn, not an arbitrary recent turn.
- Native Queue carries the browser's expected conversation into durable admission. Rebind and publication share the session fence; outbox operations acquire locks in a consistent order.
- A successful native patch with the same absolute targets, operations, changed lines and hunk anchors can reconcile a verified pre-execution rejection after correcting context. Unrelated edits and uncertain execution failures retain their blockers.
- `session_stop_status` is classified as a read-only Core tool, without granting mutation rights or changing Stop authority.
- Chat Resync separates browser and COS host flights; same-host coalescing, exact sockets and nonce checks remain.

Validation: five fail-first reproductions, all passing after the changes; additional durable-write/rebind and silence-source regression coverage. Typecheck PASS; expanded Vitest run 978/978 tests in 15 files. Full verify and live ChatGPT acceptance not performed; no package replacement.

## Stabilization — remaining three P1

All three candidates reproduced as failing tests on the five-fix baseline, then passed after correction:

- After Goal remains deferred until verified completion, without blocking eligible After Turn, finish, or recovery work. Already claimed deliveries retain exclusive custody; queue order is preserved among competing tasks. A confirmed Send advances all remaining After Goal barriers, including tasks earlier in the displayed order.
- Astra Goal decisions and deduplication carry the completion revision, including objective changes A → B → A. Goal release authority is checked inside the serialized session journal admission, before the append; a stale revision waiting for that admission cannot release the hold. This is not a cross-store atomic disk transaction.
- Stop status requires exact live request/turn evidence even when an active turn is already recorded. The evidence is checked again after reading controls; missing or obsolete identity returns unknown, not mutation authority. The evidence wait remains bounded.

Additional focused regressions cover Astra with only an After Goal task waiting, and revision-aware deduplication. Validation: typecheck PASS; expanded Vitest run 1091/1091 tests in 20 files, including the preceding five fixes. Full verify and live ChatGPT acceptance remain separate gates. Source fixes are not installed until a new package is validated and selected.

## Full-suite findings and candidate — 2026-12-02

- Publication limit writes serialize, publish only after durable success and replace a failed retry with the last accepted limits.
- Photoshop mutation admission requires exact request/turn proof; host Stop status rereads durable session state after controls and uses the shared fail-closed decision. Obsolete leases, requests and publication ownership cannot admit a mutation.
- Project permissions remain a deny-only layer: absent session metadata does not deny otherwise permitted upstream operations when the catalog confirms no restricted project; restrictions, unreadable catalogs and conflicting identities still fail closed. Known missing project rows remain denied.
- Keep the Core tool discovery byte budget and Russian mode-name contract.

Verification: initial full verify failed (13,275 passed, 20 failed, 195 skipped; 544 files). After fixes, focused serial runs passed all 19 of the original failures other than the unchanged upstream app-proxy HTTP test (Node 26.14.0); six new plugin authority/durability tests and two new project permission tests pass. Computer and MCP shutdown tests pass. Final typecheck, privacy, notices and native source checks pass. Windows x64 2.1.57 packaging and packaged runtime smoke pass (Electron 45.5.0). A complete second full-suite pass and live ChatGPT acceptance are not established. The package is an unselected candidate, not a promoted stable build.

## Goal helper final-answer acknowledgement — 2026-12-02

- Reproduced an upstream defect shared by the old and current builds: a proved final sets `decision.response`, but one missed worker/HTTP acknowledgement leaves it stranded because later completion scans exit on that field. This is a confirmed mechanism, not a proven attribution of all 207 historical Goal failures.
- `extension/content.js::publishDesktopDecision` now retries the same frozen answer, claim owner and visit on the existing bounded 1/2/4/8-second ACK schedule. Missing responses, status 0 (except stale document) and HTTP 5xx are retryable; explicit refusals, disconnect, Stop, changed route/epoch and accepted answers terminate the flight. No native Send is repeated, no new helper is created, and the existing server identity checks remain in force. Exhausted transport retries still leave the original timeout path responsible for settlement.
- Browser regression fixtures cover transient transport loss, persistent outage, refusal, cancelled decision, stale document, disconnect and navigation; app regression checks exact temporary receipt replay, changed response/owner rejection and unchanged private-storage redaction. Before production fix: 4 failing and 3 passing new cases. After fix: 18 focused content tests plus 332 session-input/Goal-backend tests passed. Expanded complete suites `content-script`, `extension`, `session-input`, `goal-backends`: 1921/1921 PASS (218.46 s), including nine new browser cases and exact temporary receipt assertions. Typecheck, JS syntax, public-history privacy and notices/native-source checks passed. Full repository verify and live patched extension acceptance not performed.
- The manually running candidate is still `b522a6cd`, extension stamp `796da487e273` confirmed at 12:09:58 UTC. This subsequent source patch is not installed there. Do not overwrite its executable/extension or change the active profile during testing. Historical empty Fiber reads and prolonged Goal retries remain separate open investigations.

## Developer Trace and local automation API — 2026-12-02

- Independent local changes `b759a568` and `3548abfb` preserve the prior P0 patches. The first adds persistent opt-in trace settings and extension projection; the second changes the existing per-session automation switch only through exact conversation identity and authorized actions.
- Focused trace/settings/locale/IPC regressions: 30 passed. Automation/control race suites: 112 passed. Expanded API and stream suites: 218 passed, one existing stream test failed with HTTP 503 instead of 200; its separate suite rerun passed all 8. Typecheck, package build and packaged Windows x64 runtime smoke passed. Isolated settings UI checks: 4/4 passed. Repository-wide main suite: 13,335 passed, 3 failed, 195 skipped. Serial rerun of the three failing suites plus computer and MCP shutdown: 111 passed, one failed (pre-existing app-proxy HTTP test, plain instead of reached). Both transient failures passed; full verify is not entirely green. Logs are in the candidate directory.
- The candidate contains both patches, exact source `3548abfb`, extension `1a846fe5dd28`. It has not been installed. No live API automation switch has yet been claimed on this candidate.
- On the manually running P0 build `b0b98e85`, the inspected premature finals were canonical completed responses, not proved forced stops. Goal was enabled by the person and a generated continuation actually started the next turn. The live Rotation trigger ran at 16:17 and 16:22 local time, but its two exact continues were withdrawn before pickup at the 15-second bound. The isolated Stop test could not reach an active browser turn: its new-chat request stayed queued. These delivery failures are observations, not proof of a shared cause or successful Stop/Continue/Rotation acceptance. Do not resend unconfirmed inputs or weaken the ownership/Stop fences.

Active PRs: [tracker](docs/upstream-contributions-tracker.md). Current and rollback packages: [build map](docs/BUILD-MAP.md).
