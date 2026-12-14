# Обратный аудит COS-FORK: upstream как основной владелец

## 14.12.2026 — integrated #2536 and #2438 on 585729543

Baseline FORK `168be2c8a`, upstream `585729543e6f5efe936bc7ccebd8040108507369` (merged #2536 `bc1de08da`, #2438 `92b5b2933`). Same 59 Project Entry tests: clean upstream 51 PASS / 8 FAIL; prior FORK 56 PASS / 3 FAIL (one timeout in collapsed sidebar). Neither implementation alone satisfies the combined contracts. Merge uses author's exact-ID link/named uniform action and sidebar reveal; retains local active-editor/draft protections and known two-path SVG evidence. Union by element identity rejects different matching buttons; two added tests verify ambiguous distinct controls and a single control matching both. Integrated suite 61 PASS / 220 filtered, content Project Resume 9 PASS / 1239 filtered. All existing tests retained. No arbitrary click or draft clearing permitted by the fallback.

Accepted queue clock and eligibility now match upstream, with the local wider post-write session check, companion atomic requeue and After Goal barrier retained. `session-input` 292 PASS, adjacent delivery/finish/completion 383 PASS, including two real simulated continuation commits with After Goal. Other integrated author changes tested via Pets/provider 83 PASS. Final typecheck exit 0. Total 828 targeted tests, no retries; isolated native Windows checks, mocked browser/Electron dependencies. No full verify, actual provider acceptance or new package. Evidence `migration/integration-585729543-20261214` (baseline, candidate, adjacent logs). The prior candidate extractions and PR status are separate from this source merge.

## 14.12.2026 — source receipt and journal handoff extraction

Fetched upstream `585729543e6f5efe936bc7ccebd8040108507369`: #2536 merged via `bc1de08da`, #2438 via `92b5b2933`; Compact & Resume/Recorder source unchanged from `c6602bf934`. Canonical FORK still based on 2.1.60 `c6602bf934`; this fetch is not an integration or package update. Do not replay the newly accepted PRs mechanically; compare FORK-only differences at the next integration.

| Candidate | Exact commit | Base | Production / total changed lines | Evidence |
|---|---|---|---:|---|
| `audit/pr-source-receipt-v260` | `073fef7fe3f616ae6d67cce9e67c4e6ea7bc1f5d` | `585729543` | 146 / 246 | 2 baseline FAIL; 8 Bridge PASS, 105 Continuation PASS, typecheck PASS |
| `audit/pr-journal-handoff-v260` | `a04c81b0511e5c9fb93cd5ddce53c5395fa17ac4` | `073fef7fe` (depends on source receipt) | 192 / 292 | 3 FAIL + 1 control PASS on first candidate; 21 Bridge PASS, 105 Continuation PASS, 7 journal repro PASS, 25 Resume PASS after exact placement assertion, typecheck PASS |

Source receipt: share exact marker admission in the session write queue, disallow release/re-dispatch after a recorded marker, retain the first durable `askedAt` in the released state across restart, accept a late receipt only with a unique canonical marker. Initial extra unit fixture did not write the marker to the intended session; replaced it with `upsertMessageEvent` plus explicit readback. Then the released-after-restart case still failed until the existing FORK restore condition was transferred. Three direct custody tests (armed/released cold restore, duplicate markers) now pass both candidate and FORK. No new saved field.

Journal capture: /events and existing pickup may reconcile a completed current response. The source checkpoint, journal revision and current policy must still hold when the WAL commits. Preserve exact native placement for a later /compact checkpoint or existing maintenance; call-local collector replaces the shared mutable collector. The test `resume.test.ts` originally demanded one OS open even for concurrent source-page captures. Exact upstream isolated PASS, candidate initially FAIL on `opened.length`; strengthened the assertion to require one stored brief, one command, exactly one returned placement with that command ID and source chat, zero OS opens. Full named Resume file then 25/25 PASS. This is a deliberate transport contract correction, not suppressed failure. The journal-only shortfall leaves the ticket intact; the page's existing refusal path is retained. New-question-during-save and cancelled/newer-question controls passed. Existing upstream handoff size policy retained in the upstream candidate; FORK's complete-or-refuse policy unchanged.

All five previously reproduced failures are covered by these two local commits. The second must follow the first, not be presented as a fully independent PR. No fork-only `recorder.ts` request/turn provenance, PaintPilot, Goal/After Goal, trace, or maintenance policy imported; those consumers remain separate. No further generic Recorder defect independently proved. No full verify, CI, real provider or packaged/live acceptance, no push/PR. Tests on native Windows Node 22.23.5, one worker, isolated private directories and ephemeral test Bridge, no retries. Evidence `migration/audit-compaction-20261214/` (`receipt-*.log`, `journal-*.log`, `fork-receipt-regressions.log`, both commit JSON receipts and patches). Earlier failed runs retained and not counted as passes.

## 14.12.2026 — сравнительный проход после P0 Send

Canonical upstream `c6602bf934`, FORK before comparison `2f1dfcdc6`. The latter fixes the compatible #2536 `118a3aa6b` pickup-clock delta (292 input + 383 adjacent PASS, typecheck PASS). Separate preparation-budget/A→B→A review issues remain open. No live/profile/package/remote mutations.

| Focused same-scenario comparison | Clean upstream | FORK |
|---|---:|---:|
| Compact & Resume (six added test declarations plus upstream controls) | 6 PASS / 5 FAIL | 12 PASS (one duplicated WAL test) |
| DIL handoff | 7 FAIL | 7 PASS |
| Active native editor | 3 FAIL | 3 PASS |
| Refresh confirmation subset | 3 PASS / 1 FAIL | 4 PASS |

Compaction failures: exact source journal marker does not bind the armed dispatch; late receipt response differs at the first assertion; terminal journal capture without the second page checkpoint (two cases); missing maintenance placement. Preserve the proven FORK cases. The late-receipt status difference alone is not proof of every later assertion; no independent minimal Recorder/Bridge candidate yet. Recorder exact live request/turn provenance, trace and Goal revision changes are also tied to independent local consumers; do not submit them wholesale as generic bug fixes.

### Three independent local candidates

Each branch has exactly one commit on `c6602bf9345d0ac5162da831655da45bbe8d690e`, exact independently tested tree, no FORK ancestors beyond the common upstream. Fail-first tests were added to the original tree, then only the selected production hunks were applied.

| Branch (audit/pr-…-v260) | Commit | Production / total changed lines | Baseline → candidate | Focused adjacent PASS |
|---|---|---:|---|---:|
| dil-handoff | `8849364f3` | 97 / 195 | 7 FAIL → 7 PASS | 18 |
| mounted-editor | `27ebe53b5` | 24 / 53 | 3 FAIL → 3 PASS | 37 (32 DOM + 5 content) |
| refresh-control-mark | `caaedec98` | 16 / 44 | 1 FAIL + 3 PASS → 4 PASS | 184 |

DIL uses upstream shellLiveMapping and only adds exact-source consolidated final separation plus current-marker checks. No local trace/Recorder delta is imported. Mounted editor refuses hidden/inert or ambiguous retained editors and preserves unavailable-vs-missing diagnostics. Refresh removes obsolete markers when the native card reuses its controls; the other three receipt cases already pass upstream, so do not replay #2510. These are local candidates, not approved submissions; full verification, candidate typechecks, author CI and live proof not performed. Broad Shell run interrupted without a final result; the later 18-test targeted selection completed. Counts are not additive unique coverage across reruns.

### Local maintenance isolation

Extracted existing hold/epoch ownership to `src/main/plugins/refresh-publication-fence.ts`; stable publication, durable receipt and authority decisions remain in `plugin-refresh.ts`. No new state machine or changed claim/click policy. Main file net −8 lines, new module +34 lines: smaller coupling surface, not a reduction of the total production diff. Removed the identical duplicate WAL test, retaining the author's original test location (−25 test lines). Native Windows Node 22.23.5, one worker, no retries: 158/158 Refresh ledger/evidence/confirmation/late-custody PASS, 2/2 Bridge WAL/older-page PASS, TypeScript PASS. The remaining non-equivalent maintenance/schema/confirmation logic is retained rather than deleted based on three passing upstream controls. Further reduction and separate Recorder/compaction extraction remain open.

Evidence: `migration/audit-v260-20261214/compare-*.log`, `comparative-results.json`, `independent-candidates.json`, `independent-candidate-commits.json`, `candidate-*-{before,after,neighbors,content}.log`, `candidate-*.patch`, `refresh-publication-fence-{main,typecheck}.log`, `compaction-wal-dedup-main.log`. Temporary archive snapshot used mocked/isolated tests and shared dependency junction only, never live COS or Chrome.

## 14.12.2026 — остаточный аудит FORK 2.1.60

Срез: удалённый `upstream/main` и локальный tracking ref `c6602bf9345d0ac5162da831655da45bbe8d690e`; исходный FORK main `42e799c87a784d16d95dad3d8763bcac0a872112`, runtime `72ffcc420`. `git diff c6602bf934 42e799c87 -- src extension test`: 144 файла +12289/-1260, из них 55 production-файлов без локализаций +4556/-892, 25 файлов локализаций +1013/-38, 64 test-файла +6720/-330. `mcp/server.ts`, `owed-continue.ts`, `mcp/surfaces.ts`, `test/mcp-shutdown.test.ts`, `test/continue-rebind.test.ts`, package.json/lockfile идентичны upstream. Это инвентаризация по текущему diff, а не исчерпывающая верификация каждого hunk.

### P0 — подтверждённое отставание от собственных доработок #2536

PR #2536 OPEN/CLEAN, exact head `118a3aa6b15a5ce4758c48f8acb662b2d5cffda8`, upstream matrix [49302514862](https://github.com/totec448-spec/chat-on-steroids/actions/runs/49302514862), rollup 20 success / 1 skip / 3 cancelled; автору ещё предстоит принять решение по открытым замечаниям. FORK содержит исходный rebind и две отдельные группы Send/ACK регрессий, но не `rebindPickupAt` и не сброс `scheduledPickupMs` при stale authorization. `src/main/session/input.ts:898–905,1949–1961` использует исходное время создания/прошлый бюджет после возврата сообщения в очередь.

Из точного PR diff извлечены его актуальный helper и тесты в `migration/audit-v260-20261214/test/session-input.test.ts`, без изменения canonical source. Windows Node 22.23.5, один Vitest worker, mocked store/config/recorder, private TEMP/APPDATA/LOCALAPPDATA, CLF_BRIDGE_PORTS=0, zero retries. Фильтр `moves one Send to the new chat|ignores a late acknowledgment from the old chat|own pickup window after a slow authorization write|full pickup minute after a slow fallback write|fresh scheduled pickup minute`. 5 PASS / 3 FAIL / 284 filtered; `rebind-latest-on-fork.log`. Ordinary 59,999 ms и slow fallback теряют offer; scheduled row сохраняет 45,000 ms вместо нового бюджета. Контроль 60,000 ms и четыре прежних ordinary/scheduled ownership/ACK сценария PASS. Это подтверждённая несовместимость нынешнего FORK с более поздним PR-контрактом, не доказательство реально произошедшей потери пользовательского сообщения. Временные junctions сняты. Не переносить весь PR механически: сохранить локальную более широкую проверку session identity, очередь After Goal и атомарность. Перед интеграцией учесть актуальный head и разрешение оставшихся review threads; проверить все новые clock/restart/ACK/companion scenarios, typecheck, отсутствие повторного Send. Исполняемый код не менялся.

### Карта ещё не принятых семейств и решений

| Семейство | Состояние и решение | Приоритет следующего действия |
|---|---|---|
| Queued Send rebind #2536 | OPEN; основа уже локально, свежий pickup-clock delta доказанно отсутствует (3 FAIL выше). | P0 локальная совместимость; не дублировать существующий PR. |
| Project Entry #2438 (@altervantis) | OPEN; свой точный fallback сохранять до принятия. 3 FAIL / 56 PASS на предыдущей базе; 45 PASS независимой проверки #2438 на `1023c247a`; 2.1.60 adjacent tests green, не свежий A/B или live. | P0 ожидать принятия, затем заменить локальный аналог после parity. |
| Goal Plan Scope #2508 | OPEN; maintainer отложил до bounded re-ask; локальный prompt остаётся. | P1 дождаться авторской реализации. |
| Named Goal #2296 | Umbrella draft, обе части #2347/#2496 merged. Остаточные objective/completion revision относятся к After Goal и независимому локальному поведению. | Не переотправлять umbrella. |
| Compact & Resume: recorded-source trigger, exact receipt/placement, abort evidence, deferral/retry | `bridge`, `continuation`, `store`: авторские WAL/generation/late-final уже приняты. Остались late receipt, terminal journal reconciliation, отказ после несохранённого draft, диагностика и retry. Старый A/B (08.12) не доказывает нынешнюю необходимость каждого участка. | P0–P1 раздельный fail-first на c6602bf934, затем узкие PR; не вынимать весь continuation. |
| DIL/shell capture, mounted editor, native quotation | `fiber`, DOM/content, `recorder`, `correlation`: exact turn attribution, split merged handoff final, активный editor, захват native quote. Частично общие исправления, частично Queue feature. | P1 начать с независимого DIL/recorder и mounted-editor regressions; не смешивать с PaintPilot provenance. |
| Handoff complete-or-refuse | `handoff.ts` удаляет upstream section trimming, сохраняет snapshot/plan/user-request notices и проверяет полный budget, ведущие analysis blocks. Это намеренная политика полноты, не автоматически дефект оригинала. | Сохранить локально; предложить opt-in strict policy отдельно после согласования. |
| Plugin Refresh | #2510 merged. Остаток: maintenance admission/generation fence, exact read-only confirmation, card/route revalidation, publication fingerprint, async failure-save race. Предыдущие регрессии сохранены. | P1 сравнить уже принятые custody primitives, выделить отдельные оставшиеся воспроизводимые дефекты. |
| Plugins publication budget/fairness | Configurable exposure, external 8 MiB/2049, UTF-8 relay/observation bounds, owner transfer. #2492 принял dense schema accounting, а не повышение внешнего лимита. | Сохранить функциональность; отдельное обсуждение configurable limit, не повторять #2492. |
| Plugin maintenance / retained results | `manager`, `retained-results`, IPC/control: transaction receipts, drain/restart, exact owner and tool output retention. | Сохранить для PaintPilot. Разделить generic maintenance API и producer-specific contracts; не подавать большим смешанным PR. |
| Native Queue / After Goal / Inspector | Большой самостоятельный UX: extension queue, UI, persistent outbox, completion revision, ordered delivery. | Оставить в FORK; выделять transport correctness независимо. |
| Goal user-only wait / verified completion | `await_user` отдельно от STOP, finish release не является completed Goal; native evidence adapter, exact revisions. #1677 закрыт автором из-за пустой registry для внешних инструментов; предложение first-party adapter обсуждать отдельно. | Сохранять After Goal contract; generic WAIT_FOR_USER/native completion — кандидаты после feature proposal / fresh reproduction. |
| PaintPilot integration | `painting-guard-continuation`, `paintpilot-review`, call-context hashes и exact turn provenance. | FORK-specific, сохранить адаптеры; не предлагать Photoshop-specific логику как Core fix. |
| Project permissions / pairing | deny-only Read+Plugins, fail closed unknown identity, explicit first-pair approval. Upstream provider principal не заменяет локальный запрет/consent; автоматическое provisioning — сознательное авторское поведение. | Сохранить локальную политику, высокий приоритет узкого security review, не выдавать policy difference за уязвимость. |
| Core/Plugins routing / manual draft | #1297 уже принят; локальное auto-Core и явный manual Plugins, exact service ownership/storage visits. #384 закрыт из-за block-Send и устаревшего selector; нельзя просто переотправить. | Сохранить локальный сценарий после проверки actual composer; upstream только согласованный best-effort, не блокирующий Send. |
| Control API / transport | Local automation endpoints и permission gates; drain/response/shutdown изменения отдельно от новых функций. | Оставить automation feature; P1–P2 выделить доказуемый generic transport fix. |
| Chat Resync / Developer Trace / Quiet Chrome / legacy project migration | Независимые удобства и diagnostics, совместимость старых профилей. | P2; не удалять migration без legacy-data доказательства, не подавать всё одной веткой. |
| Overlay styling / small UI and test fixture diffs | Непрозрачный Goal status, queue theme, adapters of pairing/handoff/clock fixtures. | P2–P3 маленький UI PR только после before/after; fixture-only deltas сохранять лишь при изменённом контракте. |

Вывод: на текущей базе доказано новое P0 отставание #2536, но нет нового доказательства, что какое-либо из перечисленных независимых семейств можно целиком удалить. Следующие кандидаты требуют свежих сравнительных тестов и согласованного scope. Весь набор не прогонялся, packaged/native/live не выполнялись, GitHub PR/branches и текущая сборка не менялись. Один запрос к API после переопределения HOME был отклонён без авторизации; чтение повторено до изоляции без изменения credentials. Отдельный запрос истории PR вернул временный HTTP 503; выводы о #1677/#384 подтверждены реально прочитанными maintainer comments, выводов о недоступном ответе не делаем.


## Актуальная проверка — 12.12.2026, официальный v2.1.59

GitHub remote HEAD `8f7ea54d2` подтверждён через ls-remote; peeled release tag `7546c4337`. FORK до аудита `3651970fb`, интегрирован авторский `0b246a8b0`. Два последующих PR автора #2472/#2473 меняют sleeping-worker note и log redaction. `git merge-tree --write-tree HEAD upstream/main` без конфликтов; tree `fa24d5b06ad2f405fbc77a05852b0a5ff735ddd0`. В отдельном git archive snapshot (не worktree), Node 26.14.0, общие неизменённые зависимости, typecheck PASS и 196/196: logger-redact, runtime-gc, renderer-i18n-source, handoff-budget, plugin-refresh, plugin-refresh-evidence, plugin-refresh-late-custody, compaction-journal-repro. Полный verify не запускался на этом tree. Ранее полный verify `3b0b51249` с CI retry=1: 13823 PASS / 195 SKIP / 0 FAIL; это другая ревизия. Не переключать live COS по результату пробного merge.

### Независимые PR: повторный fail-first на обеих авторских базах

Для каждого кандидата создан merge tree с актуальным main и отдельно stable. В временную незарегистрированную копию оригинала перенесены только изменённые тесты, запущены выбранные регрессии; затем добавлены production/contract deltas того же merge tree, повторён тот же набор. Между кандидатами восстанавливались исходные файлы. Оба базовых набора дали одинаковые счётчики; все десять merge tree чистые. Строки вне test/ и translations включают AGENTS.md; размер от текущего upstream, не всей истории ветки.

| Candidate | Exact local head | Non-test/non-locale / total lines | Before (FAIL/PASS) | After PASS | Readiness |
|---|---|---:|---:|---:|---|
| review/pr-fiber-sightings-20261208 | b18769ca4 | 9/24 | 1/0 | 1 | Highest; live proof, full verify |
| review/pr-handoff-generation-20261208 | 05f107987 | 13/36 | 1/0 | 1 | Highest; live proof, full verify |
| review/pr-continuation-wal-20261208 | e9d358886 | 80/130 | 1/0 | 1 | Highest; durability and old-data proof |
| audit/pr-mcp-retirement-20261208 | 54fc290c9 | 58/377 | 2/7 | 9 | Highest; real HTTP fixture, full verify/live runtime receipt |
| review/pr-rotation-continue-20261208 | 4b6c1acd5 | 102/222 | 4/1 | 5 | High; crash window remains documented |
| audit/pr-large-schema-20261208 | 2726fa61c | 96/192 | 4/0 | 4 | High; authenticated HTTP and UTF-8 bounds, live provider proof |
| audit/pr-project-entry-20261208 | a6f6007e7 | 23/56 | 1/0 | 1 | Medium-high; English native label not compliant until language-independent/non-English evidence |
| audit/pr-goal-plan-scope-20261208 | 5751bd6d6 | 18/72 | 1/0 | 1 | Medium; instruction-string assertion, not provider behavior |
| audit/pr-refresh-confirmation-20261208 | ab5fd6b3d | 90/219 | 3/0 | 3 | Medium; two behavioral assertions, one absent fingerprint API TypeError; not real native confirmation proof |
| audit/pr-refresh-retry-20261208 | ee4478dc5 | 184/534 | 9/1 | 10 | Medium; recheck independently against newer maintenance/custody changes |
| Total, per base | | | 27/9 | 36 | Targeted only |

MCP pipelined HTTP regression alone now passes on both original and patched sources; the complete nine-case suite still reproduces both just-finished-response truncation cases (escalation false/true) on both upstream bases and passes 9/9 after the patch. Do not infer the whole patch is obsolete from the single green control. For the four review branches, prior broader focused results (182 / 914 / 1034 / 297) are from older bases, not re-executed full suites. No independent current full verify, live app proof, GitHub CI or publication. Author CONTRIBUTING.md requires latest stable reproduction, fail-first, edge cases, 12 locales, platforms, legacy/damaged state where applicable, logged decisions, bounded cost, live proof, UI before/after where relevant, <=600 non-test/non-locale lines, green verify, narrow contents, contract docs and correct dependency ordering.

### Additional recent deltas and unresolved candidates

Explicit-base three-way merge of individual commit (parent as merge base) onto `8f7ea54d2`: `7ee8fc983` late prior-question final, `06f75be5d` journal/attribution warning dedup, `0506964a3` opaque Goal overlay apply cleanly (108, 36, 30 total changed lines). Not independently tested in this new audit. The first is a strong next extraction; the overlay needs UI/live screenshots. `2e3a65754` queued Send ownership, `e740b740c` DIL capture, `0fb3c9a46` native quotation, `9355d3d5d` mounted editor, `c573f057d` Project draft reason, `2fe9223de` editor/custody, `d6b22af3e` stdio startup diagnostics, `56f551c1a` Refresh/brief normalization and `8738b39bd` maintenance Refresh have content conflicts as individual deltas; not ready independent PRs. Fork-only doc conflicts are separate from code conflicts. `d6b22af3e` is not in main; retain only as unintegrated candidate, re-evaluate privacy/i18n. #2347 MERGED on Dec 8; local Part B `895c49a59` conflicts in goal.ts, remote draft FORK #2 DIRTY. Do not resubmit Part A or umbrella #2296.

### Canonical Git checkout

Initial status: main `3651970fb`, modified ROADMAP.md (GOAL-02), 12 registered non-bare worktrees. Three archived dirty trees had experiment sources/tests; source snapshots stored in local archive refs `3f5eb3e4a`, `c5a9a527b`, `62ba47e1a` using temporary indexes, original HEAD/metadata/pointers retained, 17 generated matrix JSONs kept as separate hashed evidence. All eleven archived worktree registrations removed after path validation and exact dry-run; their files, ignored packages and evidence retained in place. Backup manifest `archive/source-worktrees-20261210/git-registration-backup-20261212-16931cc6/manifest.json`. GOAL-02 committed `a64bf63fa`. Final registered checkout count one (plus bare). No reset/clean, branch deletion, remote mutation, merge into main, build selection or active session/profile change.

## Исторический аудит 08.12.2026

Дата: 08.12.2026. Решение пользователя: максимальное соответствие оригиналу, минимальные точечные изменения вместо повторного исправления уже исправленного. Не переносить старые патчи автоматически; не заменять сотни строк авторского кода. Обязательное поведение и разрешения должны сохраниться.

## Контрольные точки

- Исходный FORK: `4bbadc86e`, база `eefe930bbc61ce2a13b703d7de6aeb3e14e2c512`, рабочий пакет `bb1c9bef2`. Основная рабочая копия содержит чужой WIP `ROADMAP.md`; не менять его.
- Получен актуальный upstream `4ff1398f0589533e96820ed74a1f459fe37ef8e7` (git fetch). Ветка аудита `audit/upstream-alignment-20261208`, отдельный worktree; сборка, launcher, Chrome, пользовательские профили и удалённые ветки не меняются.
- На общей старой базе: 82 файла production (`src`, `extension`), +5923/-806; с тестами 148 файлов, +13087/-1096. Не считать расхождение с ещё не интегрированным upstream объёмом локальных патчей: оно включает авторские обновления.
- Пробное `git merge-tree --write-tree --name-only` исходного FORK и нового upstream: конфликты только в `THIRD-PARTY-NOTICES.txt`, `extension/background.js`, `src/main/goal.ts`. Это не подтверждение семантической совместимости остальных файлов.

## Правило решений и критерий удаления

1. Разобрать пользовательскую возможность на конкретные сценарии, отдельно от исторического локального решения. Найти фактический авторитетный владелец в свежем upstream и исходную причину патча в истории.
2. Для исправления дефекта — выполнить один и тот же тест на оригинале и FORK. Если оригинал проходит, вернуть его реализацию и проверить смежные негативные сценарии. Для гонки использовать управляемый порядок, а не задержки.
3. Если это независимая необходимая функция, оставить её минимальный интерфейс; не изменять ядро, когда достаточно адаптера. Если причина осталась неопределённой, не считать патч доказанно нужным или ненужным.
4. После каждой порции: `git diff --check`, целевые и соседние тесты, typecheck; перед выбором EXE — полный verify, сборка, независимое ревью и живые проверки. Сохранять небольшие отдельные коммиты. Не удалять рабочий пакет, не менять live profile и не публиковать PR без отдельного основания.
5. Уменьшение локального diff — метрика, но не повод ослаблять pairing, Stop/Block, разрешения, защиту данных или повторно отправлять неоднозначный Send. Не добавлять новую локальную машину состояний ради проверки гипотезы.

## Первичная инвентаризация и решения

Статусы: **удаление** — доказанная ненужность конкретного кода; **проверить** — решение о возврате upstream ещё не доказано; **сохранить контракт** — сохранить пользовательскую возможность, но не обязательно существующую реализацию. Это реестр всего активного стека, а не заявление о завершённом ревью каждого hunk.

| Семейство | Проверенное отличие / актуальный upstream | Решение и следующая проверка |
|---|---|---|
| Compact & Resume: source capture, placement (`8522c0a85`) | Оригинал уже имеет `captureRecordedBrief`; локально добавлены независимые триггеры `recoverRecordedSourceBrief`, `currentOnly`, ревизия и другая передача `placementCollector`. `enterProject`, `projectHomeId`, `composerSubmitReady`, `composerCssVisible`, `clearResumeResidue` идентичны на старой общей базе. | Проверить первым: один и тот же Project, существующий source marker, открытие B и поздний ACK. Изолировать изменение триггера и placement, не менять селекторы без реального DOM. |
| Compact & Resume: dispatch, WAL и бюджет (`fa4bcd115`) | Upstream имеет durable checkpoints; #2389 (`25c9314a3`) сохраняет recovery перед ожиданием checkpoint. Локально сериализован WAL, усилен source fence и отказ вместо усечения brief. | Проверить отдельно конкурирующие записи WAL, потерянный ACK и слишком длинный brief. Не считать #2389 эквивалентом всех локальных изменений. Полнота требований пользователя — контракт. |
| Compact & Resume: destination replay / Goal | Новый upstream #2415 (`265061dc4`, `94a837b75`, `285305ab5`): канонический ID replay при root proof, сохранение B recorder и pending Goal saves. Эти коммиты ещё не входят в исходный FORK. | Принять авторские механизмы до оценки локальных аналогов; проверить восстановление после переноса session, два различных Send, live turn B, pending Goal save B. |
| Compact & Resume: abort provenance (`b807605a2`) | Локальные `abortEvidence`, terminal status и проекции; отдельны от source capture, но затрагивают переходы. | Проверить, достаточно ли авторского логирования; минимизировать до нужной диагностики, не изменяя решение об abort. |
| Goal/Loop durable Off, save, capacity | Локальные revision/fence и `moveInterruptedGoalForResumeNow`; свежий #2415 меняет `moveGoalObjective`, исходный конфликт подтверждён. | Раздельно доказать pending save/Off/restart/Resume. Проверить PR #2347 и не дублировать принятый код. Сохранить контракт Goal/Loop. |
| Goal completion evidence + PaintPilot | Локальные evidence/adapters и `goalReleaseCurrent`; upstream уже имеет Goal decision/finish. | Сопоставить native finish, обычный Goal и PaintPilot; оставить producer-specific адаптер только если оригинальный сценарий не удовлетворяет контракту. |
| Goal saved-plan scope | `goal-user-requests.ts`, `goal.ts`: локальная трактовка saved plan как контекста, не нового обязательства. | Проверить plan-only и позднее сужение цели в оригинале; убрать дубликат, если автор решает задачу. |
| Goal user-only wait / After Goal | #2374/#2388 уже разрешают human-only step; локальный `a0fcfcae` разделяет wait и completion. | Проверить точный WAIT_FOR_USER, structured await_user и освобождение After Goal; сохранить только доказанный пробел. |
| Native Queue / After Goal / Inspector | Собственные интерфейсы очереди и изменение admission, receipt/rebind в `input`, `bridge`, extension. | Разделить функцию UI от вмешательства в Send. Проверить, что очередь автора уже обеспечивает, затем сравнить cancel/edit/rebind и After Goal. |
| Rotation / Continue / repair | `owed-continue.ts`: локально добавлены аргументы conversation и `stillOwed` в `file`; связаны с `session/input` и bridge. | Проверить отмену/смену A→B между проверкой и durable file, повторный Continue. Оставлять только минимальную защиту подтверждённой гонки. |
| Chat Resync / ownership | Локальный read-only resync открытых вкладок и проверки exact observation. | Сопоставить с native browser recovery. Проверить stale/closed/discarded вкладки, исключить повторное сообщение и лишнее открытие. |
| Browser pairing / security | Локальные изменения `pairOnce`, origin и bridge admission; актуальный upstream добавил provider-session admission. | Сохранить защитные инварианты. Отдельно сравнить модель доверия и точные негативные тесты, не откатывать безопасность ради надёжности. |
| Exact request/turn, Fiber, Recorder, ordinary Stop/Block | Локальный WeakMap `pageTurns`, `recordRequestPageTurn`, `liveRequestTurn`, Fiber shell extraction; новый upstream #2405 добавляет provider-session principal, #2415 сохраняет destination recorder. | Разделить request ownership, exact native turn, worker ownership, диагностику. Проверить concurrent requests, неверный turn, Block и обычный Stop; не считать provider key доказательством turn. |
| Исключённые Core Stop-status и Photoshop Host Stop | `stop-status.ts` и `host-stop.ts` импортировались только друг другом и тестами. Регистрация и подключение к PluginManager ранее исключены пользователем. `mcp/surfaces.ts` отличался только порядком деклараций. | Удаление этих двух мёртвых локальных модулей и их прямых тестов. Вернуть точный upstream Core surface. Сохранить существующие тесты реального dispatch/Block и `hostStopRequestedTurn`, поскольку последний используется живым bridge. |
| Local project permissions | `read-plus-plugins` и deny-only admission в `projects.ts`/kernel отсутствуют в старой базе; файл projects не менялся в новом upstream. | Сохранить контракт ограниченных проектов; сравнить новую provider-session admission и минимизировать расширение ядра без расширения прав. |
| Core/Plugins routing + manual Plugins | Upstream #1297 уже интегрирован; локальные manual opt-in/editor mutation/storage epochs в DOM и content. | Сохранить нужную ручную функцию, если native выбор недостаточен. Разделить локальную кнопку и shared editor path; проверить настоящий provider composer и два таба, без service mutation. |
| Plugins owner transfer / publication fairness | Upstream discovery caps уже 2048/8 MiB, exposure по умолчанию 250000 bytes; локальные configurable exposure limits и round-robin. | Сохранить достаточную публикацию PaintPilot, если оригинал не выдерживает реальный каталог; проверить отдельно fairness, ownership transfer и durable settings. Не путать discovery, exposure и Refresh relay. |
| Large external Plugins schema refresh (`305f480e`) | Старый upstream DOM relay ограничивает external snapshot 257/300000, измеренный локальный каталог 229 / 486751 bytes. | Проверить фактический актуальный DOM/relay и новый upstream; это кандидат на независимое маленькое исправление лимита, а не перенос всего Refresh. |
| Plugin refresh retry / build recovery (`0bb5b32f`) | `plugin-refresh.ts` не изменён между eefe930bb и 4ff1398f0. Локально pre-claim retry и stamp. | Воспроизвести оригинальный park после reconnect/rebuild; проверить сохранение consumed receipt, не сбрасывать ledger. |
| Exact refresh confirmation/custody + observation compatibility | Локально раздельные rounds, exact schema, read-only rearm, manual recreation; общий Fiber/DOM/bridge. | Разложить на реальные provider сценарии; не повторять native click и не выводить success из tools/list. Проверить legacy migration и возможность убрать дополнительные rounds. |
| Plugins retained results | Отдельный локальный `retained-results.ts` добавляет подсказку для producer-specific result. | Проверить, нужна ли подсказка в COS вместо PaintPilot; сохранить оригинальный payload и не выполнять повторный вызов. |
| PaintPilot review delivery provenance | Своя generation и hash metadata на exact outer call. Новый #2405 меняет MCP caller evidence, но не подтверждает PaintPilot generation. | Сохранить контракт проверяемой review; минимизировать в отдельном адаптере, проверить отсутствующее/чужое evidence. |
| Plugin maintenance (`ea9d673d`, `3720bf4f3`, `bb1c9bef2`) | Отдельная локальная функция безопасного обслуживания общего command plugin; отсутствует в исходном реестре 23 семейств. Новый upstream manager меняет MCPB импорт/restore. | Проверить native per-plugin restart/disable и активные вызовы; оставить только доказанно необходимый maintenance contract и idempotent receipts. Не откатывать живой maintenance. |
| Control API automation и durable action/stream | Локальный mode switch и ограничения, ранее исправлялись гонки/verification. `control-api` и `control-actions` между старым и новым upstream не менялись. | Сохранить требуемое управление, проверить стандартные native controls и отдельно transport/receipt fixes. |
| Developer Trace | Локальный opt-in и дополнительные shell/turn diagnostics; свежий upstream #2427 добавил window diagnostics, это иной объект. | Оставлять только полезную ограниченную диагностику; проверить необходимость сканов после исключения Stop-status. |
| Quiet Chrome / legacy project catalog | `browser.ts`: opt-in silent-debugger notice; `chatgpt-project-catalog.ts`: одноразовое сохранение старого mirror при записи авторского каталога. | Независимые функции, проверить необходимость тихого режима и наличие ещё немигрированных профилей. Удалять миграцию только с доказанным безопасным контрактом, не по одному текущему профилю. |
| MCP transport retirement (`b472a44b`), verify fixtures, notices | Локальное сохранение уже готовых ответов при socket retirement; автор меняет server admission, зависимости и notices. | Отдельно проверить shutdown/late response, не переносить тестовые изменения без нужды; generated notices должны соответствовать точному lockfile. |

## Инцидент PaintPilot

07/08.12, ручная компактация: резюме сохранено (32945 символов), destination Send = `not-attempted`, `source-ready-timeout:last=candidate-count-0`. Ошибка после capture, до Send, не доказывает дефект оригинала. Проверить native Project link и путь выбора вкладки. В текущем FORK source capture может запустить replacement без requesting page (`collectPlacement=false`), в старом upstream штатный capture передаёт placement странице. Не увеличивать таймаут и не менять DOM selectors по одному логу. Живая A/B-проверка пока не выполнена.

## Порция 1 — исключённый Stop: результат

- Удалены 172 строки двух полностью локальных, не подключённых модулей и их прямые тесты (тесты действующего dispatch, Block, durable state сохранены). Текущий Core surface побайтово равен `upstream/main` (`57b094562f69881e6559e23ce199b2f403875a6f`). Поиск по `src` и `test` не выявил оставшихся импортов удалённых модулей.
- TypeScript PASS дважды. 8 целевых/смежных файлов: 1533 PASS, 6 SKIP; после возврата порядка Core дополнительно 61 PASS, 181 отфильтровано. Тесты выполнялись в отдельной копии с общей неизменённой папкой зависимостей (junction), без установки/сборки. Полный verify и live acceptance ещё не выполнены. На этой порции не удалено ни одной авторской реализации.

## Порция 2 — интеграция свежего upstream

- Приняты авторские изменения до `4ff1398f0`, включая #2415 (Resume replay, сохранение live recorder и pending Goal save), #2405 (provider-session), #2302 (native rename). Не переигрывались вручную поверх авторского кода.
- Три конфликта: лицензии приведены к точному upstream при совпадающем lockfile; объединены независимые handlers native rename и локальной очереди; `moveGoalObjective` использует авторский ранний no-op, сохранены локальные revision и защита interrupted save при действительном переносе. Оставшийся revision очищенной цели не считается задачей, которую надо переносить, и не должен отменять B save.
- `npm ci --offline` в отдельном физическом каталоге зависимостей: PASS; npm сообщил о семи заблокированных install scripts. TypeScript PASS; verify:notices PASS (102 production packages, 7 catalog entries, 730 native archives/patches); 12 suites: 2023 PASS, 1 SKIP. Это целевая проверка слияния, не полный verify и не живая приёмка.
- Дополнительный regression test на локальный tombstone revision очищенной source-цели: весь `goal-control-race.test.ts` 53 PASS, typecheck PASS. Старые тесты сохранены.

## Порция 3 — одинаковые проверки Compact & Resume на двух версиях

Контроль: чистый upstream `4ff1398f0` и кандидат `8121bee8a`, одинаковый lockfile, Vitest 5.1.2. Во временных копиях `test/bridge.test.ts` использованы одинаковые три AUDIT-сценария и два неизменённых теста автора. Production-код upstream не менялся.

| Сценарий | Upstream | Кандидат |
|---|---|---|
| Захват завершённого handoff после remount, разные streaming/final ID | PASS | PASS |
| Не передавать B странице невыбранного браузера | PASS | PASS |
| Late receipt после отказа replacement draft | FAIL: 200 вместо 409 | PASS |
| Terminal journal без следующего page checkpoint | FAIL: awaiting-summary вместо awaiting-chat | PASS |
| Два последовательных handoff token не должны использовать одну generation | FAIL: complete вместо неполного ответа | PASS |

Итого: upstream 2 PASS/3 FAIL, кандидат 5 PASS. Близкие регрессии уже находятся в постоянном `test/bridge.test.ts` (late receipt, capture после terminal journal, successive handoff tokens). Не добавлять повторно копии всего тестового файла.

Решение: обычный capture и выбор браузера не требуют самостоятельной замены авторских механизмов. Нельзя удалить защиту late receipt и разделение поколений целиком: конкретные контрпримеры воспроизводятся в актуальном upstream. Независимый terminal trigger демонстрирует отличие поведения, но сам по себе тест не доказывает, что немедленный автоматический запуск без page checkpoint необходим для пользователя. Его отделение от capture/placement остаётся предметом проверки. Ни один из этих синтетических тестов не воспроизводит живой сбой открытия Project; его причинность остаётся открытой.

Следующий участок адресного аудита: выделить минимальные контракты позднего receipt, generation identity и запуска destination, сравнить с native checkpoint/recovery. Не переносить или удалять весь `8522c0a85` как единый блок. Остальные семейства перечислены выше, их окончательная проверка ещё не выполнена.

## Порции 4–6 — результат до упаковки d02c9fae0

Контрольная база прежняя: `4ff1398f0`. Изменения в отдельных коммитах: `d51310296` общий exact source receipt, `eeac064c1` штатный native placement при раннем journal capture, `59d5c1bae` single handout, `0e5622079` Goal evidence adapter и приоритет native Block, `9432a3a77` удаление отключённого Host Stop observer, `f1636fa5b` owed Continue fence при revoke во время durable save, `a2856c4e8` PaintPilot review adapter, `14b91f301` единый After Goal admission predicate, `1ec60000c` авторское MCP request logging, `ae3c7828d` оригинальный feature parity test, `f4cdd59cd` проектные разрешения вне kernel, `594b28496` сохранение синхронного пути обычного tool admission, `d02c9fae0` native Project button при отсутствии home link.

### Сравнительные прогоны

Одинаковые локальные наборы/фильтры на текущем оригинале и FORK; исходные JSON сохранены в отдельной рабочей копии `COS-UPSTREAM-audit-20261208/.audit-matrix`. PASS/FAIL ниже не являются количеством доказанных дефектов: часть тестов импортирует отсутствующие в оригинале FORK API, часть проверяет самостоятельные функции FORK. Для queue имеется дополнительный адаптированный upstream harness.

| Группа | Upstream PASS/FAIL | FORK PASS/FAIL |
|---|---:|---:|
| Browser/misc | 75/9 | 84/0 |
| Fiber | 249/24 | 273/0 |
| Goal (filtered) | 0/30 | 46/0 |
| Pairing/Resume (filtered) | 69/12 | 81/0 |
| Permission/API | 129/20 | 149/0 |
| Plugins (filtered) | 33/12 | 46/0 |
| Queue/Rotation (adapted harness) | 75/15 | 95/0 |
| Refresh | 287/31 | 318/0 |

### Решения по оставшимся семействам

| Семейство | Фактическое решение / ограничение |
|---|---|
| Compact & Resume capture/placement | Общий receipt predicate, устранён локальный обход author placement ранним journal capture. Один handout, точный command ID. Три контрпримера порции 3 не позволяют отменить весь патч. |
| WAL/dispatch/budget | Сохранить: общий durable snapshot разных token, поздний ACK и полный brief без silent truncation. Независимая проверка handoff подтверждает различие с upstream; окончательное сокращение continuation.ts не доказано. |
| Destination replay / Goal | Принят #2415, включая native B ownership; pending Goal fence сохраняется для локального состояния. |
| Abort provenance | Сохранить до отдельного доказательства: bridge использует terminal evidence для повторяемого ответа 409, не только для логов. |
| Goal durable Off / save | Авторская ветвь no-op сохранена; локальные revision/tombstone нужны для проверенного контракта Off. |
| Goal completion evidence / PaintPilot | Изолировать: producer-specific adapter и общий порядок Block > pending correction. |
| Goal saved-plan scope | Сохранить точечное различие; независимый PR ниже. |
| Goal human-only / After Goal | WAIT_FOR_USER не означает completion; сохранить локальный контракт разблокировки очереди. |
| Queue / Finish / Inspector | Общая проверка delivery admission вместо двух; native queue/inspector остаются самостоятельными функциями. |
| Rotation / Continue / Repair | Устранена гонка revoke после проверки до durable save; сохранить exact conversation fence. |
| Chat Resync | Оставить read-only local action; полное live сравнение не выполнено. |
| Pairing / security | Не откатывать локальные deny/approval fences к silent provisioning; новый provider principal принят, не заменяет разрешение пользователя. |
| Recorder / Fiber / Stop | Сохранить ordinary Stop/Block и exact turn evidence; provider-session ownership не доказывает native turn. Сравнительный набор 24 FAIL оригинала, но необходимости каждого локального hunk не доказано. |
| Optional Stop integrations | Удалены оба мёртвых модуля (172 строки) и 8 строк observer hook. Core tool order и parity test восстановлены точно по автору. Core session_stop_status намеренно отсутствует по FORK policy. |
| Project permissions | Изолированы в project-admission.ts. Изменение author kernel сократилось с +75/-11 на базе слияния до +16/-2, без дополнительного await для безопасных инструментов. 293 PASS, 7 SKIP, затем 59 PASS после последней корректировки и тестов Project. |
| Routing / manual Plugins | Сохранить нужную ручную функцию и проверку exact editor; живые provider действия не выполнялись. |
| Plugin exposure / ownership | Сохранить конфигурируемый бюджет, fairness, owner transfer; upstream default 250 KB недостаточен для измеренного каталога. |
| Large schema refresh | Отдельный PR, без переноса всего Refresh. |
| Refresh retry | Отдельный PR для preclaim recovery и consumed receipt; дальнейшее сокращение не доказано. |
| Exact refresh confirmation | Отдельный PR для schema/confirmation; не считать tools/list доказательством native confirmation. |
| Retained results | Не удалять без подтверждения контракта producer; открытый вопрос. |
| PaintPilot provenance | Вынесен отдельный adapter; exact outer response binding сохранён. |
| Maintenance | Сохранить пользовательскую функцию и транзакционные receipts; upstream MCPB restore не заменяет maintenance. |
| Control API | Сохранить управление и ограничения; отдельная сравнительная permission/API проверка. |
| Developer Trace | Сохранить явно запрошенную opt-in диагностику с bounds; не удалять тестированные identity observations вместе с optional Stop. |
| Quiet Chrome / legacy catalog | Сохранить opt-in и одноразовую совместимость, нет доказательства безопасного удаления migration. |
| MCP transport / verify / notices | Восстановлено штатное request logging, отдельный actual-schema log сохранён; feature parity test точный upstream; native shutdown/computer 33 PASS. Packaging автоматически перегенерировал notice-файл. |

### Project entry — новая фактическая находка

В уже открытых вкладках PaintPilot (без attach, click, navigate или Send) прочитаны native DOM и URL. Источник и replacement с `clf_project=1` показывают один source conversation. Exact `a[href*="g-p-…"][href*="/project"]` отсутствует (BROWSER_SELECTOR_NOT_FOUND). Есть provider row с `data-sidebar-project-mode="chatgpt"`, точным `data-app-action-sidebar-project-id`, label PaintPilot и отдельным `button[aria-label="New chat in PaintPilot"]`. `enterProject` до `d02c9fae0` одинаков в upstream и FORK. Это конкретное объяснение `candidate-count-0`, не только предположение о placement. Ранее выявленный FORK placement defect независим.

`d02c9fae0` предпочитает штатный exact anchor; только при его отсутствии допускает одну видимую точную строку проекта и единственную соответствующую кнопку. Не меняет существующие source/editor guards, проверку целевого маршрута и отсутствия видимых source turns. Нет прямой навигации/повторного Send. На чистом upstream наблюдаемый DOM fixture FAIL до патча, 47 PASS (199 filtered) после, включая wrong project, duplicate, disabled и user draft. Ограничение: кнопка распознаётся по наблюдаемому английскому label; реальный переход и автокомпактация новым EXE не проверены. Не считать live acceptance пройденной.

### Локальные PR-кандидаты (не отправлены)

Все имеют общий merge-base `4ff1398f0`; размер включает тесты. Goal plan scope `5751bd6d6`: 72 строки, large schema `2726fa61c`: 192, exact confirmation `ab5fd6b3d`: 219, retry `ee4478dc5`: 534, Project entry `a6f6007e7`: 56. Ветки `audit/pr-*-20261208`. Каждый ниже 600; retry ещё не доведён до минимального желаемого размера. Независимость означает чистую авторскую базу, а не гарантию совместного merge без конфликтов.

### Измерение и оставшиеся границы

На одной базе `4ff1398f0`, только изменённые существующие файлы src/extension: `8121bee8a` +5457/-804, `d02c9fae0` +5373/-805 (84 добавленные строки убраны из авторских файлов, 1 дополнительная удалённая). Без локализаций: +4432/-754 -> +4348/-755. Новые файлы: +292 -> +406; полный production diff +5749/-804 -> +5779/-805. Изоляция уменьшает вмешательство в общие файлы, но общий diff вырос на 31 строку; это не полная минимизация. Удаление 172 строк optional Stop предшествует этому измерению. Сравнивать исходные +5923/-806 напрямую с новой базой некорректно.

Предыдущий verify на a2856c4e8: 13559 PASS, 2 FAIL, 195 SKIP. Feature parity исправлен возвратом авторского теста; renderer race прошёл отдельный повтор, не считать исправленным только по повтору. Дополнительные 385 PASS Queue/Finish/Plugins, 33 PASS native. Сборка и полный verify нового исходника `d02c9fae0` начаты. Независимое ревью запрошено повторно; прежние исполнители Resume/Plugins завершили лишь анализ, Fiber не предоставил результат. Это кандидат для тестирования, а не утверждение о доказанном минимуме всех патчей.

Разбор самих failureMessages (не только числа): для Browser/misc resync отсутствует как API, quiet Chrome и архив старого mirror — отдельные функции; два теста socket retirement воспроизводят loss/truncation в upstream. Для Fiber чистые доказательства — exact snapshots в крупных row/table и отказ при конфликте; остальные failures частично связаны с отсутствующими diagnostic fields / exact request-turn API. Для Goal реальные отличия — восстановление malformed Off rows, WAIT_FOR_USER и отказ записывать completion для невыполненного Guard; named save и evidence modules отсутствуют. Для pairing — выдача токена без app-side consent, concurrent consent, отказ при invalid origin; WAL — потеря одного из двух acknowledged dispatches; source receipt и brief identity — отдельные регрессии. Для Permission/API значительная часть 405/undefined — отсутствие функций (не дефект оригинала); ошибки permission denial подтверждают, что требуется локальная restrict-only политика. Для Queue adapted — 404 означает отсутствие native queue endpoint, а не сломанную авторскую очередь; в исходном rotation наборе два конкретных upstream counterexamples: stale A→B и manual Stop между retry check и filing. Для Refresh воспроизводятся large numeric / JSON byte bounds, повторное использование устаревшего card mark и click после смены card/schema, восстановление consumed/parked debt. Нельзя из этих результатов заключать, что каждый локальный hunk необходим.

## Упаковка и независимое ревью

Production source `d02c9fae0e7ce92b4c643e4488818ff5db8c3ecc`. `npm run dist:dir:x64` exit 0: 2.1.58, Electron 45.5.0, native runtime smoke PASS (MCP, sharp 0.35.4/vips 8.18.6, PNG, PTY, tree-sitter, petFocus). Не подписано сертификатом; стандартный локальный unpacked package. Штамп расширения `ceaffa0c91d5`.

Копия: `E:\Downloads\devspace-test\COS\releases\testing\2.1.58-upstream-alignment-d02c9fae0\Chat On Steroids.exe`. 316 файлов сверены SHA-256 source package vs destination; `BUILD-RECEIPT.json` содержит полный список. 358 файлов out извлечены из app.asar и побайтово совпали с build output; 33 файла extension и перегенерированный notice-файл совпали с packaged resources. EXE SHA256 `609BF51DA916BA821992593D1BF34383422ABC74442FC2EE7A015F6A6C8ABEB9`; ASAR `F4C4BA5154B03C24E27540985BDF8D5B938557C9F65504315FE3BD675F4731AE`. Отдельная запись о сборке не меняет launcher/selection.

Независимый worker-1 проверил `8121bee8a..d02c9fae0`, diff-check и 350 целевых тестов PASS (336 в шести наборах + 14 filtered bridge). Новых блокирующих регрессий не выявил. Ограничения ревью: английский Project label, настоящий provider transition не проверен; owed Continue исправляет in-process revoke, но между первой durable записью и compensating write остаётся ранее существовавшее crash window. Не обещать crash-atomic cancellation. Worker-2 не удалось разбудить из-за отсутствующего пригодного composer; отдельное итоговое Plugins review не получено. Действующий COS остаётся в `2.1.58-paintpilot-maintenance-bb1c9bef2`; исходный main `4bbadc86e`, только прежний чужой WIP ROADMAP.md. Live candidate launch, реальное авто сжатие и Resume не выполнены: нельзя безопасно менять running browser profile/companion без отдельной приёмки.

## Порция 7 — устранение результатов verify и ревью, кандидат 2a32e5dfd

- Verify `d02c9fae0`: exit 1, 13560 PASS / 6 FAIL / 195 SKIP; все шесть отказов в `session-finish.test.ts` из-за неполного mock нового общего `competesForDelivery`. Native serial stage не запускался. `2945f9094` использует реальный общий predicate вместо повторной тестовой реализации: 50/50 PASS. Production-обходов ради тестов нет.
- Дополнительное фактическое независимое ревью retained stack выявило неполный отказ Fiber: при позднем конфликте request_id прежние app sightings могли остаться, хотя requests отклонены. Такой же дефект воспроизводится на upstream `4ff1398f0`. `5a12f7cd7` очищает частичные sightings в том же conflict path; положительный контроль и конфликтный regression, shell-compat 195 PASS. Отдельный PR `4e6a75b66`: 20 изменённых строк; before FAIL, after 4 PASS (178 filtered).
- Остальные результаты второго ревью: проверены exact refresh scope/card/schema, consumed-click custody и наблюдение без повторного click, owner/exposure rechecks, PaintPilot exact review generation/response/publication, explicit pairing approval. Ограничение 4096 maintenance receipts — осознанный отказ вместо eviction с возможным replay; доступность после исчерпания лимита остаётся ограниченной. Статическое ревью не доказывает минимальность каждого hunk.
- `7f48ce50a`: две реализации session journal receipt fence сведены в одну, с прежними блокировкой, проверкой conversation и взаимоисключающими условиями `null` = ни одного marker, exact messageId = один marker. Проверены все три production callers. Net −13 строк.
- `2a32e5dfd`: восстановлен авторский short-circuit Session Finish; journal lookup выполняется только при существующем активном finish wait. Сохраняется After Goal eligibility. Net −1 строка.
- Дополнительный independent review точного дельта-коммита запрошен: worker-1 не ответил на два revival; создание нового reviewer отказано с `PRIME_TRANSFER_IN_PROGRESS`. Не засчитывать отсутствующий результат как PASS. Самостоятельный review `d02c9fae0..2a32e5dfd` и `git diff --check 4ff1398f0 2a32e5dfd` выполнены; прежние два фактических отчёта не распространять автоматически на новый delta.

### Дополнительные независимые PR

| Ветка audit/pr-…-20261208 | Коммит | Строки +/- | Проверка |
|---|---|---:|---|
| rotation-continue | `fcaafa485` | 154 | Upstream 1 PASS / 3 FAIL; после точечной защиты 292 PASS, typecheck PASS |
| fiber-sightings | `4e6a75b66` | 20 | Конфликтный fixture FAIL → PASS; 4 PASS |
| mcp-retirement | `54fc290c9` | 377 | Два исходных loss/truncation counterexamples; все 9 shutdown tests PASS на отдельной авторской базе |
| continuation-wal | `0e3c874ba` | 67 | Исходный upstream WAL counterexample; сериализация + durable askedAt; 1 regression PASS и 100 continuation PASS. Один тест заменяет неустойчивый microtask wait на фактический вход в rebind |
| handoff-generation | `293240bda` | 31 | Исходный upstream reuse generation counterexample; 6 capture tests PASS. Только durable ordering/question boundary, без локального recovery/placement |

Итого 10 локальных PR-кандидатов на общей базе `4ff1398f0`; не отправлены. Каждый меньше 600 изменённых строк. Остальные подтверждённые Resume/Refresh случаи остаются в FORK; не считать их все независимо выделенными.

### Метрика после последнего сокращения

`2a32e5dfd`: существующие авторские production-файлы (src/extension, включая locale) 75 файлов +5363/-807, новые локальные 6 файлов +406. Относительно post-merge `8121bee8a` (+5457/-804): 94 добавленные строки убраны из авторских файлов, 3 дополнительные удаления, сокращение объёма вмешательства 91 строка (6261 → 6170, 1.45%). Полный production diff 6553 → 6576 (+23), поскольку независимые адаптеры и подтверждённые исправления учитываются отдельно. 172 удалённых строк optional Stop до merge — отдельное сокращение, не складывать с этой метрикой без одинаковой базы. Это частичная адресная минимизация; не доказано, что все оставшиеся изменения минимальны. В частности, остаются вопрос producer retained results, crash window owed Continue, невыделенные Resume cases и более компактный Refresh retry.

### Новый пакет (не selected, не live)

`npm run dist:dir:x64` на чистом `2a32e5dfd845e663372f966a09022920b0baef4e`: exit 0; packaged native runtime smoke PASS (COS 2.1.58 / Electron 45.5.0). Extension `5dd72bf24302`. Копия в `E:\Downloads\devspace-test\COS\releases\testing\2.1.58-upstream-alignment-2a32e5dfd\Chat On Steroids.exe`; `BUILD-RECEIPT.json` фиксирует source/upstream/stamp и SHA256 всех 316 файлов. Все 316 копий проверены; 358 out-файлов побайтово сверены с ASAR, 33 extension-файла и notices совпадают с packaged resources. EXE SHA256 `E714BB2089C99502777FDD8E84CEBFB6CA793C2CE1605DAF131519132427CA99`, ASAR `D580B0A314A9BB90C17607786DA23384B6744F76E72FF301FA01386A2F7A4764`. Пакет unsigned. Основной COS по списку процессов всё ещё `bb1c9bef2`; основная ветка `4bbadc86e`, исходный WIP не затронут. Никакого переключения/Chrome/профиля/удалённых веток. Предыдущие пакеты оставлены.

Полный `npm run verify` точного production commit `2a32e5dfd`, сессия 77914: завершён с exit 0. Privacy, notices/native archive validation, typecheck PASS. Основной Vitest: 533 файла PASS, 16 SKIP; 13567 тестов PASS, 195 SKIP, 0 FAIL (1019.63 s). Последовательный native stage: computer.test.ts 24/24 и mcp-shutdown.test.ts 9/9 PASS (14.84 s). Всего 535 файлов PASS, 13600 тестов PASS, 195 SKIP, 0 FAIL. Повторный полный запуск не нужен без изменения кода. Это автоматическая верификация кандидата, а не замена отсутствующего заключения независимого reviewer по последней дельте.

Реальное открытие Project/автосжатие/Resume этим EXE не запускалось: действующий COS удерживает single-instance lock; отдельного подтверждённого безопасного provider profile нет. Нативный DOM fixture и интеграционные сценарии не являются живой приёмкой. Пакет готов для отдельной контролируемой пользовательской проверки, не утверждён для замены live COS. Полная минимальность оставшихся патчей не доказана.

### Четыре локальных PR: уточнение готовности, 2026-12-08

Новая общая база upstream `ddf582a6d` (автор принял #2347). Независимые локальные ветки `review/pr-<name>-20261208`:

| Name | HEAD | Production / total changed lines | Focused PASS |
|---|---|---:|---:|
| fiber-sightings | `b18769ca4` | 5 / 24 | 182 |
| handoff-generation | `05f107987` | 8 / 36 | 914 |
| continuation-wal | `e9d358886` | 73 / 130 | 1034 |
| rotation-continue | `4b6c1acd5` | 91 / 222 | 297 |

У всех четырёх подтверждён fail-first на новой авторской базе и исходниках стабильного v2.1.58 (peeled `d78860a61`), с отдельными stable-зависимостями. AGENTS.md описывает уточнённые контракты. WAL: missing/damaged legacy askedAt. Rotation: отдельная регрессия уже записанного unsent after-Stop Continue при A→B и restart, сохранение прежней границы авторизованной отправки; окно аварии до compensating durable write не закрыто.

Все четыре: git diff --check, focused tests, rg/privacy/notices/native archive/typecheck/Electron require PASS. Полный verify Fiber прерван вручную после примерно 12 минут на активном ПК с периодическим снижением свободной RAM до ~2 GB; пять завершённых файлов, 513 PASS, полного результата нет. Другие три полных verify не запускались. Ранее успешный полный verify 2a32e5dfd не переносится на новые независимые HEAD. Локальный maintainer checker у всех четырёх выявил только отсутствие Live proof; это не CI и не готовность к публикации. Windows x64, Node 26.14.0, без Linux/macOS/Node22 matrix.

Отчёт, черновики описаний PR и логи: `E:\Downloads\devspace-test\COS\archive\source-evidence-20261214\COS-PR-ready-20261208\results\PR-ready-report.md` (и соседние файлы). Исходные десять веток сохранены. Никаких push/PR, пересборки пакетов или переключения живого COS; main и его незакоммиченный ROADMAP.md не изменены. Полная готовность заблокирована отсутствием настоящего Live proof; полный verify также остаётся обязательным.

### Повторный полный verify и общий baseline blocker — 2026-12-08

Fiber `b18769ca4`: полный основной Vitest завершён, 517 файлов PASS / 6 FAIL / 16 SKIP, 13211 тестов PASS / 7 FAIL / 195 SKIP; npm verify exit 1, native stage не достигнут. Все семь отказов перепроверены изолированно на чистом `ddf582a6d` и Fiber: Node26 — 4 одинаковых FAIL, 3 PASS на обеих базах. Node22 — proxy PASS на обеих; устойчивые `control-api-actions.test.ts:381,415` и `resume.test.ts:483` FAIL на чистом upstream и каждом из четырёх точных review HEAD. Отдельный MCP counterexample также воспроизведён на upstream под Node22. Причина всех ошибок не установлена; новых Fiber-specific регрессий не доказано.

Отдельный native serial (Node 22.23.5, один worker): каждый из четырёх HEAD 30/30 PASS. Handoff `05f107987` полный verify прерван после 8 PASS файлов (1838 тестов) при подтверждённом общем блокере; WAL `e9d358886` и Rotation `4b6c1acd5` полные verify не запускались. Это частичная проверка, а не четыре завершённых verify. Никакие тесты не отключены и unrelated production changes не добавлены. Первоначальные логи сохранены; отдельные targeted JSON содержат assertions. В Fiber full log имеются ошибки PowerShell CLI-XML декодирования stderr; итоговые счётчики и названия отказов сохранились.

Отчёт: `E:\Downloads\devspace-test\COS\archive\source-evidence-20261214\COS-PR-ready-20261208\results\full-verify-20261208-report.md`. Четыре локальных PR-драфта уточнены. Temporary worktrees удалены, проверенные ветки неизменны, активный COS bb1c9bef2 не переключался. Full verify и Live proof остаются открытыми; никаких публикаций.

### Причины трёх общих baseline-отказов — 2026-12-08

Проверено на обновлённой авторской базе 26db66a13, relevant Control API/Resume unchanged from ddf582a6d. Resume: устаревший test/resume.test.ts:483 ожидает системный opener вместо передачи права открытия исходному браузеру. Независимый test-only commit 960e3b4dfae861a24e2a337d80a20e800da63ede (review/baseline-test-repair-20261208): ровно один brief, command и возвращённый placement для A; OS opener 0, все ответы 200. Полный resume.test.ts 25/25 PASS и tsc exit 0. Production не изменён.

Два Control API отказа объясняются нарушением loopback транспорта на Windows: минимальный Node HTTP server без COS получил 180/180 запросов с внедрённым Cookie и 15 ECONNRESET вместо ожидаемого 403. Один и тот же raw TCP Python probe: Windows 180/180 внедрённых Cookie, 0/180 сохранившихся compound Expect, 20 reset и 160 HTTP 403; Ubuntu WSL 0 Cookie, 180/180 Expect и 180/180 HTTP 403. AdGuard и драйвер adgnetworkwfpdrv активны; принадлежность вмешательства AdGuard пока гипотеза, нужен контролируемый A/B с исключением localhost. Не изменены настройки защиты. Исходные HTTP-тесты сохранены: временный стандартный Expect прошёл, bodyless budget всё равно получил reset, обе экспериментальные правки отменены, не ослаблять assertions. Полный verify ещё не возобновлялся. Логи, воспроизводимые probes и отчёт в archive/source-evidence-20261214/COS-PR-ready-20261208/results/baseline-diagnosis-20261208.md; четыре исходных PR HEAD и живой COS неизменны.

### Повторная проверка после изменений AdGuard — 2026-12-08

Пользователь обновил AdGuard до 8.0.5 (8.0.5604); ранее в его интерфейсе подтверждена включённая отдельная опция фильтрации loopback, несмотря на исключения частных LAN-диапазонов. После изменений повторён тот же Windows raw TCP probe: 180/180 HTTP 403, 0 внедрённых Cookie, 180/180 compound Expect, 0 reset. Node 22.23.5 budget probe: 180/180 HTTP 403, 0 Cookie/reset. Индивидуальный эффект обновления и настройки не разделён A/B; сетевой симптом устранён, агент настройки не менял.

На чистом 26db66a13, Node 22.23.5, исходные семь targeted сценариев: 6 PASS, 1 SKIP (App Proxy требует http.setGlobalProxyFromEnv, отсутствует в Node22; exit 0 не равен PASS). Полные неизменённые test/resume.test.ts и test/control-api-actions.test.ts: 80/80 PASS. Предыдущая трактовка Resume как просто устаревшего теста не доказана; 960e3b4df оставлен отдельным экспериментальным коммитом, не накладывается на кандидатов. На точном Fiber b18769ca4 полный App Proxy 5/6 PASS под Node26.14.0 (ожидание CONNECT, получен plain HTTP response), но 6/6 PASS под встроенным Electron45.5.0 Node24.22.3 в режиме run-as-node. Тест и app-proxy.ts/logger.ts идентичны чистому upstream. Runtime-специфический отказ Node26 остаётся отдельно от исходных loopback проблем.

Повторный полный verify первого точного кандидата Fiber запущен в временном post-adguard-verify, Node22, два worker, без retry/overlay, session 61968. Preflight PASS, основной Vitest ещё работает; других полных прогонов в этой серии пока нет. Отдельный настоящий native serial нужен без VITEST_MAX_WORKERS. Отчёт и JSON: archive/source-evidence-20261214/COS-PR-ready-20261208/results/post-adguard-diagnosis-20261208.md. Четыре PR HEAD неизменны, main и живой COS не менялись. Не считать все проверки завершёнными и не публиковать.
