# COS FORK — Changelog

Журнал **наших** подтверждённых изменений, отдельно от upstream [CHANGELOG.md](CHANGELOG.md). [ROADMAP.md](ROADMAP.md) — задачи и критерии; [FORK-PATCHES.md](FORK-PATCHES.md) — актуальный состав патчей; [BUILD-MAP](docs/BUILD-MAP.md) — пакет/выбор/фактический запуск. Не переписывать авторскую историю.

Записывать дату, ревизию, изменение, проверку (команда/набор, результат), связь с roadmap, остаточный блокер. Различать локально проверенный код, собранный пакет и живую приёмку. Если работа частична, фиксировать проверенную часть и оставлять открытый критерий в roadmap. План, queued, чтение, запущенная команда или неподтверждённая подпись не являются выполненной задачей. При добавлении записей использовать обратную хронологию.

## 2026-12-06 — Compact & Resume и регрессии выпуска (локальная реализация)

**Код:** `fa4bcd1151a429ab437d39d2ecf0925e296de84a`, поверх `9676c449`. Полный verify и пакет ещё не приняты.

- REC-01 / CMP-01: восстановление актуального WAL-токена независимо от старого маркера; проверка точного источника и durable receipt перед повторным Send. Fail-first параллельного dispatch двух заявок воспроизвёл потерю одной отметки Send на диске после двух успешных ACK; общий WAL теперь сериализует построение, запись и публикацию поколения. Поздний receipt сверяется с единственным точным маркером журнала; отсутствие ещё не поступившего журнала допускает retry, а не завершает marker. Две ротации restart и no-replay проверены. Историческая причина неполучения резюме B не доказана.
- CMP-04: подтверждённый текущий failed turn не наследует отказ другого поколения; sourceTurnId сохраняется, тот же отказ не получает новую заявку. Все четыре исследованные oversize-сессии завершены с browserRecoveryDismissedAt, одна с отказом последнего turn; исторические логи не содержат совпадающей диагностики по ID. Не восстановлены значения порога и рабочая eligibility на историческом crossing; это не доказательство четырёх пропущенных trigger.
- CMP-02/03: first-dispatch askedAt остаётся durable после release и повторного restart, TTL 6h не продлевается и не сокращается произвольно. На границе expiry новая terminal-запись получает время обнаружения, сохраняет причину для UI и не возобновляет transfer lease. Watch сообщает фазу, known next check или неизвестность, slow/exhausted, Stop/Block/Off и отказ; commit не выдаётся за waiting Send. Локализации всех 12 каталогов. Сохранены штатные интервалы восстановления, так как измерения не обосновали ускорение.
- CMP-05: вместо обрезания середины новый brief либо целиком помещается в лимит вместе с сохранённым планом, pending-request notice и точным resume framing, либо отвергается до записи. Отказ durable и относится только к своему токену; ранее сохранённый brief не переписывается. Проверены поздняя коррекция, worker receipt, план, pending user request, reopen и отказ записи. Это гарантия транспортной целостности, не гарантия того, что LLM сформулирует каждое существенное обязательство в своём резюме; профили short/standard/thorough и пользовательские инструкции не изменены.
- REL-01a–c: TCP disconnect и уникальный request ID в MCP fixture, управляемые часы и барьер restart таймеров, синхронизация early/late вывода до единственного reservation; три целевые регрессии PASS. REL-01d–f: bounded half-close Windows, admission fence закрывающегося socket, SSE complete/end и cleanup, без ослабления authorization. В изолированном воспроизведении старый teardown терял 50/80 ответов; окончательный actions/stream 71/71 PASS без retry, включая реальный TCP отказ и попытку повторного запроса на retiring socket.
- Проверки: typecheck PASS до последних terminal-regressions; 195 целевых Compact & Resume, затем 144 WAL/recovery, затем 129/129 полные continuation/resume; counts пересекаются. Control API reads/workers/listener и i18n PASS; renderer-timeline совместный прогон 223 PASS / 1 FAIL (A→B→A), изолированный повтор обеих вариаций и compact status 3/3 PASS; причина нестабильности пока не установлена, assertions не ослаблены. Независимое ревью выявило late receipt, failed turn, WAL и retiring socket; замечания исправлены и проверены, WAL/receipt narrow re-review без новых замечаний. Финальный полный verify необходим.
- Не запускались новый COS, активный Chrome и публикация PR B. Выбор сборки не менялся. REL-01/03 остаются release gates, REL-02 — живая приёмка после действия владельца.

## 2026-12-05 — Документация roadmap и финальная диагностика (не релиз)

- Создан единый ROADMAP.md: стратегические направления P0–P3, release gates, шесть фактических отказов текущего verify, отдельный P0 AUD-01/02 по преждевременному завершению и ложным подписям. Аудит зарегистрирован, **не реализован**; его журнал пока не проверен независимо.
- Полный verify `9676c449`, команда `npm run verify` (COS_TEST_RETRY=1, VITEST_MAX_WORKERS=3), session 83395 exit 1: 527 файлов прошли, 5 упали, 16 skipped; 13 432 passed, 6 failed, 195 skipped, 2 unhandled errors. Privacy, notices, native archive validation и TypeScript прошли. Полный verify **не пройден**, последующие фазы не выполнены. REL-01 открыт. В числе пройденных наборов renderer-state.part1 73/73 (Disconnecting исправлен), content-script 1212/1212, bridge 923/923, input-delivery-integration 365/365.
- Fail-first диагностика двух дополнительных отказов: отдельно запущены `vitest run test/mcp.test.ts -t "reoffers completed output after the real HTTP connection closes before publication"` (exit 1, publication.failed false) и `vitest run test/session-list-refresh.test.ts -t "discards pending in-memory notification and detail timers"` (exit 1, лишнее уведомление). Три других файла требуют диагностики/коррекции; точные шесть сценариев в REL-01a–f. Исправления этих дополнительных отказов ещё не внесены.
- Подготовлены локальные migration-скрипты `finalize-refresh-contracts.mjs` и `rotate-refresh-contracts.ps1`, добавлены проверки proof-скрипта; rotation preflight выполнен: 35 старых SHA256, 18 файлов Chrome Preferences/Secure Preferences, отсутствие ссылки на удаляемый кандидат в живых процессах и reparse points. Финальное переключение и удаление **не выполнялись**.
- Подготовлен runbook `../../migration/REFRESH-LIVE-ACCEPTANCE.md` и проверен read-only `../../migration/check-refresh-live.ps1`. Наблюдение подтвердило старый EXE 0bb5b32f, stamp 494c00a4a9c7 и Plugins ledger attempted=true/failure=confirmation/completedSchemaId=null. Backup gate сохранён. Новая сборка и живое подтверждение ещё не получены (REL-02/03).

## 2026-12-05 — Refresh contracts и deterministic Disconnecting (локально проверено)

**Ревизия:** `9676c4496283f991f05329453ab85d58d53bf244`, fix(fork): restore refresh observation contracts and deterministic renderer timing.

- Восстановлена совместимость manual recreation: только явно запрошенное read-only наблюдение, приоритет прежнего native App ID, новый ID требует полного совпадения деклараций и принадлежности туннеля. Обычное наблюдение сохраняет прежний App ID; новый клик не разрешён.
- Разделены фаза текущей inspection и исторический attempted; durable readOnlyRound защищает ID наблюдения после неудачи/перезапуска и legacy repair. complete запрещён для read-only ID. Явный scoped Restart допускает наблюдение даже при выключенном auto refresh, не восстанавливая израсходованное право клика.
- Исправлена тестовая нестабильность Disconnecting: fake clock и граница 1099/1100 ms, без изменения production hold. Файлы: src/main/plugin-refresh.ts, src/shared/plugin-refresh.ts, extension/chatgpt-dom.js, extension/content.js, test/plugin-refresh-{confirmation,evidence,workflow}.test.ts, test/renderer-state.part1.test.ts.
- Проверки: 330 ранее пройденных refresh-тестов, после замечаний 209, финальный изменённый ledger 123/123 и три authenticated bridge HTTP случая, отдельный Disconnecting PASS; счётчики пересекаются. TypeScript PASS. Независимое ревью выявило проблемы auto-off Restart, completion по ID наблюдения; замечания исправлены, финальный re-review последней delta чистый. Не считать очередь задания ревью заключением.
- Оставалось: полный verify и точная Windows x64 сборка; см. более новую запись и REL-01–03. Не активировано.

## 2026-12-05 — Exact refresh confirmation, native-control custody и диагностика (локальная реализация)

**Ревизии:** 8adc149a, ec601d73, e44c85dd. Сохраняют upstream 54b46df7, integration 7504a3a1 и прежние согласованные FORK-семейства.

- Read-only наблюдение после consumed claim, exact App ID/tunnel, сохранение receipt при transient A→B→A, поколение deferred explicit intent, повторная проверка свежей native Refresh-кнопки после claim. Смена или исчезновение кнопки, другая схема и уже current защищены от повторного/чужого клика.
- Реальные fingerprints/counts tools/list и observed mismatch diagnostics без хранения приватных схем. Точное UTF-8 bounded projection, сохранение privacy allowlist. Пять исправлений локализации Goal; proxy fixture совместима с CONNECT и absolute-form HTTP, production proxy не изменён.
- Проверено: 283 focused + 3 paired HTTP, более ранние пересекающиеся 581 и 96 tests, typecheck. Windows x64 Electron 45.5.0 package/native smoke PASS, exact 358 compiled / 33 extension, 35 hashes до/после перемещения, stamp 13ce06d3d123. Offline Chrome 158 fixture: claim before click, old control not clicked, replacement clicked once, актуальная synthetic declaration. Это не живая регистрация.
- Полный e44c85dd verify exit 1: 13 426 passed / 3 failed / 195 skipped (manual recreation, inspection phase, Disconnecting), исправлены в 9676c449. e44c85dd выбран для следующего запуска, не запущен и не принят. Старая неактивированная a0fcfcae сборка удалена после хешей, проверки процессов/профилей; три пакета сохранены. Живая приёмка открыта.

## 2026-12-04 — Upstream 54b46df7 и Goal wait compatibility (локальная интеграция)

**Интеграция:** 7504a3a1, **Goal:** a0fcfcae; архив WIP f9e2dfaa.

- Встроена выбранная upstream-база `54b46df72b65179d5fb40c4e0bf01e0d2ee5cac0`, сохранены согласованные FORK-патчи, включая большие схемы, Rearm, HTTP Bridge, manual Plugins, Goal/After Goal, recovery, проектные права и PaintPilot review provenance.
- WAIT_FOR_USER только как точный самостоятельный marker, structured await_user не completion, не выпускает After Goal; native finish revision fence, bounded Loop refusal, pending continuation сохранена. Проверено 322 + 13 targeted, 36 editor/manual/send, 29 refresh, 2 HTTP (пересечение возможно), TypeScript и prior package/native smoke. Независимое статическое ревью предыдущего a0fcfcae без новых замечаний.
- По решению владельца исключены optional Core session_stop_status и Photoshop Host Stop; штатные Stop/Block, права проектов, Guard и exact review provenance остаются. Не возвращать исключённый preflight/lease.
- Ротация и предыдущая сборка проверены; живой ChatGPT не принят. Текущий пакет и точные статусы в BUILD-MAP и roadmap REL-02/03.

## Ранее — Опорные локальные изменения, сохранённые интеграцией

- 305f480e: large Plugins schema, UTF-8 ceiling 8 MiB + bounded envelope, 2049 declarations включая local exec, отдельный authenticated HTTP bound; exact claim/tunnel не ослаблены.
- 0bb5b32f: durable pre-claim rearm, bounded park, shipped build recovery и deferred restart; фактически работающий EXE по последнему наблюдению. Не означает принятие свежей схемы.
- 5b355301, 4aad613d: ручной Plugins editor и storage/visit ownership, prior offline two-tab Chrome evidence.
- b759a568: Developer Trace; 3548abfb: Local Control API automation с явными permission и ownership fences.
- Upstream #2330 принят автором и уже включён в базу; не накладывать повторно. PR A #2347 OPEN/CLEAN по последней проверке; B 895c49a5 подготовлена локально, ещё не отправлена (UP-01). Исторические доказательства и точные коммиты — в FORK-PATCHES, BUILD-MAP и upstream tracker.

История выше — начальное наполнение по уже проверенным результатам сессий и локальным документам; она не является утверждением о полном закрытии текущей интеграции или об успешном релизе.
