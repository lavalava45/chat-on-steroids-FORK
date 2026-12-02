# COS fork patch — manual Plugins mention (per chat)

**Upstream-scope review, archived 19.11.2026:** COS Settings already choose Plugins over Core for **COS-managed** messages; the native ChatGPT @ menu already permits manual Plugins selection. This fork button only handles **human-typed chatgpt.com drafts** (per-chat opt-in, no Send). Its proposed PR priority was lowered **below Queue Inspector**; do not submit as a duplicate of merged PR #1297. Full decision and cross-links: [active patch registry](../FORK-PATCHES.md).

Patch ID: **`plugins-mention-manual-chat-drafts`**. Separate from merged upstream [PR #1297](https://github.com/totec448-spec/chat-on-steroids/pull/1297) for COS-managed sends; this manual-draft patch remains fork-only.

## Почему это понадобилось

В чате PaintPilot **«Создание картины тигра»** 11 октября 2026 года после успешных вызовов Photoshop MCP был ответ (около 17:44 по Израилю), в котором агент сообщил, что не видит инструментов, и не вызвал ни одного. Через минуту вызовы в том же чате опять работали. Локальные COS 2.1.34, MCP Plugins и Photoshop UXP оставались исправными. Поэтому перезапуск MCP не является доказанным решением; проблема касается доступности инструментария для **конкретного хода ChatGPT**.

Реализованный upstream механизм выбора Plugins помогает **только сообщениям, отправленным COS**. Он не касается текста, который пользователь вводит прямо в браузерный редактор ChatGPT. Наш отдельный патч покрывает этот второй путь, **не пытаясь автоматически отправлять сообщения или управлять решением самой модели**.

## Пользовательский сценарий

1. Открыть **существующий чат** в ChatGPT с загруженным и подключённым расширением COS. В панели рядом с полем ввода появляется кнопка **Plugins** (отдельно от Compact).
2. После получения от ChatGPT подтверждённого ID **Chat On Steroids Plugins данного компьютера** нажать **Plugins**. Кнопка становится **Plugins ✓**. Режим сохранится для этого конкретного `conversationId`, в других чатах по умолчанию выключен.
3. Если в редакторе уже есть обычный текст, к нему добавится **видимый настоящий app-mention**. При вводе нового ручного текста в том же чате токен добавляется к черновику. **Send остаётся исключительно за пользователем**.
4. Токен можно удалить перед отправкой; расширение не вставит его снова в этот же незавершённый черновик. После очистки редактора новый ручной черновик снова получает токен. Пользователь может отключить режим кнопкой; уже вставленный в редактор токен удаляется им самим.
5. Если ChatGPT не сообщил подходящего ID Plugins, кнопка не активирует режим. Выберите реальное приложение в меню `@` или дождитесь обновления списка; никакой угаданный либо чужой ID использоваться не должен.

## Engineering and security contract

- **Strict identity:** use `CLF_DOM.connectorNames()[2]` for this install plus the exact unambiguous `app://asdk_app_...` entry observed in ChatGPT's system hints. Never substitute the other computer's app or fall back to Core.
- **2.1.35 fix (2026-10-12):** upstream connector identity history can contain both Core and Plugins App IDs under both surfaces after earlier request sightings. Do not treat every historical Plugins-surface ID as equally eligible: prefer the unique current native hint with this install's exact Plugins name **and** a confirmed Plugins-surface ID. For a renamed Plugins app, use only the latest proven Plugins-surface ID/name matched to the native hint, refusing a foreign app that merely reused the original name. Re-render the button immediately when the native hints arrive, not only after another status poll. Historical identity records are left untouched; this fixes selection, not their underlying attribution.
- **Scope:** key `cosManualPlugins:<uuid>` in extension `chrome.storage.local`; per-conversation setting, off by default. No provider-project-wide, global, or cross-conversation consent. On SPA route change or uncertain ownership, disarm and load the new conversation separately; storage reads check the original conversation before applying.
- **Human control:** a visible `Plugins`/`Plugins ✓` button is required for opt-in, and only trusted edits trigger subsequent insertions in production. Reuse the existing `addAppMention` editor token path; no Send interception, click, replay, interception of clipboard, automatic browser navigation, or Photoshop mutation.
- **No override:** if another app mention already exists, keep it. If the user removes the inserted token from a populated draft, never reinstate it in that draft; wait until the composer has genuinely cleared and a new human draft begins. Do not modify a worker or id-less New Chat composer.
- **Failure:** an unavailable/ambiguous ID, disabled/unmounted composer, React remount, provider refusal or provider-side tool catalog omission may still leave the draft without a token. A visible token itself **does not prove** ChatGPT will expose Photoshop tools. Do not report success from local tests alone.
- **Concurrency:** same-chat preference changes propagate through Chrome storage events; changing one chat cannot authorize another chat. The older COS-owned send path (#1297) remains independent.

## Verification and live acceptance

Run `npm run typecheck`, targeted `vitest` for exact token, per-chat opt-in, persistence, removal, navigation, other-computer ID, and extension localization. Build Windows x64 separately from the active installation and verify package/extension stamp. After the user fully quits COS, back up its profile, activate the matching binary and reload its extension. Live acceptance requires manually composing in PaintPilot's existing chat, visually confirming a native Plugins app token, sending a harmless prompt and proving a real `photoshop_get_state` succeeds from the **same assistant turn**. Do not overwrite PSDs for the connectivity test. If the tools remain unavailable despite a real token, investigate ChatGPT's model-facing tool catalog rather than claiming a COS-side fix.

**Rollback:** turn off the per-chat Plugins button, or restore previous known-good COS binary/extension after a clean quit. No migration of the original COS profile is part of implementing this patch.
