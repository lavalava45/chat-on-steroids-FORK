// Gemini provider adapter. These native handlers were qualified in the integrated prototype.
export function createGeminiHandlers({ownsDocument, geminiConversationFromUrl, isGeminiUrl, call, activeTabs, tabReply, uploadGeminiResult, EVENTS_REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS}) {
  // Every request must still belong to the exact source at the transport boundary,
  // including after discovery/headers yield. A stale reply does not undo a sent request.
  const request = (source, route, init) => call(route, { ...init, isCurrent: () => ownsDocument(source) });
  const handlers = {
  async gemini_send_guard(message, _sender, source) {
    if (!ownsDocument(source) || !/^[a-f0-9-]{36}$/i.test(message.inputId || '') || typeof message.owner !== 'string')
      return { ok: false, error: 'gemini_send_owner_changed' };
    const tab = await chrome.tabs.get(source.tab).catch(() => null);
    if (!tab || tab.pendingUrl || !isGeminiUrl(tab.url) || !ownsDocument(source)) return { ok: false, error: 'gemini_send_owner_changed' };
    const cid = geminiConversationFromUrl(tab.url);
    if (cid !== (message.conversationId ?? null)) return { ok: false, error: 'gemini_send_owner_changed' };
    const matches = url => {
      if (!isGeminiUrl(url)) return false;
      if (cid) return geminiConversationFromUrl(url) === cid;
      const u = new URL(url), q = u.searchParams.get('cos-input'), h = new URLSearchParams(u.hash.slice(1)).get('cos-input');
      return (!q || !h || q === h) && (q || h) === message.inputId;
    };
    if (!matches(tab.url)) return { ok: false, error: 'gemini_send_owner_changed' };
    const tabs = await chrome.tabs.query({ url: 'https://gemini.google.com/*' }).catch(() => null);
    const latest = await chrome.tabs.get(source.tab).catch(() => null);
    if (!tabs || !latest || latest.pendingUrl || latest.url !== tab.url || !ownsDocument(source)) return { ok: false, error: 'gemini_send_owner_changed' };
    const peers = tabs.filter(t => !t.incognito && (matches(t.url) || (t.pendingUrl && matches(t.pendingUrl))));
    if (peers.length !== 1 || peers[0].id !== source.tab) return { ok: false, error: 'gemini_duplicate_tabs' };
    return { ok: true };
  },
  /** Isolated Gemini Web handlers — strict document + origin + exact chat binding. */
  async gemini_claim(message, _sender, source) {
    if (!ownsDocument(source)) return { ok: false, error: 'stale_document' };
    const tab = await chrome.tabs.get(source.tab).catch(() => null);
    if (!tab || !isGeminiUrl(tab.url)) return { ok: false, error: 'wrong_provider' };
    const tabCid = geminiConversationFromUrl(tab.url);
    if (message.conversationId && tabCid && message.conversationId !== tabCid) {
      return { ok: false, error: 'wrong_chat' };
    }
    const id = typeof message.id === 'string' && /^[a-f0-9-]{36}$/i.test(message.id) ? message.id : null;
    if (!id) return { input: null };
    return request(source, '/input/claim', {
      method: 'POST',
      body: JSON.stringify({
        id,
        owner: message.owner,
        conversationId: tabCid ?? null,
        provider: 'gemini',
        requiresAuthorization: message.requiresAuthorization === true
      })
    });
  },
  async gemini_authorize(message, _sender, source) {
    if (!ownsDocument(source)) return { ok: false, error: 'stale_document' };
    const tab = await chrome.tabs.get(source.tab).catch(() => null);
    if (!tab || !isGeminiUrl(tab.url) || tab.pendingUrl || !ownsDocument(source)) return { ok: false, error: 'wrong_provider' };
    const cid = geminiConversationFromUrl(tab.url);
    if (cid !== (message.conversationId ?? null) || !/^[a-f0-9-]{36}$/i.test(message.id || ''))
      return { ok: false, error: 'wrong_chat' };
    if (!cid) {
      const url = new URL(tab.url), query = url.searchParams.get('cos-input'),
        hash = new URLSearchParams(url.hash.slice(1)).get('cos-input');
      if ((query || hash) !== message.id || (query && hash && query !== hash)) return { ok: false, error: 'wrong_opening' };
    }
    const result = await request(source, '/input/claim', { method: 'POST',
      body: JSON.stringify({ id: message.id, owner: message.owner, conversationId: cid, authorize: true }) });
    const latest = await chrome.tabs.get(source.tab).catch(() => null);
    return ownsDocument(source) && latest?.url === tab.url && !latest.pendingUrl ? result : { ok: false, error: 'stale_document' };
  },
  async gemini_insert_text(message, _sender, source) {
    if (!ownsDocument(source) || !activeTabs || typeof message.text !== 'string' || !message.text ||
        !/^[a-f0-9-]{36}$/i.test(message.inputId || '') || typeof message.nonce !== 'string')
      return { ok: false, error: 'gemini_edit_ownership_changed' };
    const tab = await chrome.tabs.get(source.tab).catch(() => null);
    if (!tab || !isGeminiUrl(tab.url) || tab.pendingUrl) return { ok: false, error: 'wrong_provider' };
    const cid = geminiConversationFromUrl(tab.url);
    if (cid !== (message.conversationId ?? null)) return { ok: false, error: 'wrong_chat' };
    if (!cid) {
      const url = new URL(tab.url), q = url.searchParams.get('cos-input'), h = new URLSearchParams(url.hash.slice(1)).get('cos-input');
      if ((q || h) !== message.inputId || (q && h && q !== h)) return { ok: false, error: 'wrong_opening' };
    }
    const authorize = async () => {
      if (!ownsDocument(source)) return false;
      const proof = await tabReply(source.tab, { type: 'clf-gemini-edit-probe', nonce: message.nonce,
        conversationId: cid, inputId: message.inputId, owner: message.owner }, { documentId: source.documentId });
      const current = await chrome.tabs.get(source.tab).catch(() => null);
      return proof?.safe === true && ownsDocument(source) && current?.url === tab.url && !current.pendingUrl;
    };
    try {
      await activeTabs.geminiNativeInsert(tab, message.text, authorize);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: /^gemini_[a-z_]+$/.test(err?.message || '') ? err.message : 'gemini_native_edit_failed' };
    }
  },
  async gemini_ack(message, _sender, source) {
    if (!ownsDocument(source)) return { ok: false, error: 'stale_document' };
    const tab = await chrome.tabs.get(source.tab).catch(() => null);
    if (!tab || !isGeminiUrl(tab.url)) return { ok: false, error: 'wrong_provider' };
    const tabCid = geminiConversationFromUrl(tab.url);
    if (tab.pendingUrl || tabCid !== (message.conversationId ?? null) || !ownsDocument(source))
      return { ok: false, error: 'wrong_chat' };
    return request(source, '/input/ack', {
      method: 'POST',
      body: JSON.stringify({
        id: message.id,
        owner: message.owner,
        conversationId: tabCid,
        // The executor has verified the matching user echo. This stable input
        // identity projects the original authored request into the COS history.
        messageId: `gemini-input-${message.id}`
      })
    });
  },
  async gemini_answer(message, _sender, source) {
    if (!ownsDocument(source)) return { ok: false, error: 'stale_document' };
    const tab = await chrome.tabs.get(source.tab).catch(() => null);
    if (!tab || !isGeminiUrl(tab.url)) return { ok: false, error: 'wrong_provider' };
    const tabCid = geminiConversationFromUrl(tab.url);
    return request(source, '/input/answer', {
      method: 'POST',
      body: JSON.stringify({
        id: message.id,
        owner: message.owner,
        conversationId: tabCid ?? message.conversationId ?? null,
        response: message.response
      })
    });
  },
  async gemini_fail(message, _sender, source) {
    if (!ownsDocument(source)) return { ok: false, error: 'stale_document' };
    const tab = await chrome.tabs.get(source.tab).catch(() => null);
    if (!tab || !isGeminiUrl(tab.url)) return { ok: false, error: 'wrong_provider' };
    const cid = geminiConversationFromUrl(tab.url);
    if (message.detail === 'gemini-response-error' && (!cid || cid !== message.conversationId || !ownsDocument(source)))
      return { ok: false, error: 'wrong_chat' };
    return request(source, '/input/fail', {
      method: 'POST',
      body: JSON.stringify({ id: message.id, owner: message.owner, error: message.error,
        ...(message.detail === 'gemini-response-error' ? { detail: message.detail, conversationId: cid } : {}) })
    });
  },
  async gemini_events(message, _sender, source) {
    if (!ownsDocument(source)) return { ok: false, error: 'stale_document' };
    const tab = await chrome.tabs.get(source.tab).catch(() => null);
    if (!tab || !isGeminiUrl(tab.url)) return { ok: false, error: 'wrong_provider' };
    const tabCid = geminiConversationFromUrl(tab.url);
    if (!tabCid || (message.conversationId && message.conversationId !== tabCid)) {
      return { ok: false, error: 'wrong_chat' };
    }
    return request(source, '/events', {
      method: 'POST',
      body: JSON.stringify({ conversationId: tabCid, events: Array.isArray(message.events) ? message.events : [] })
    });
  },
  async gemini_activity(message, _sender, source) {
    if (!ownsDocument(source)) return { ok: false, error: 'stale_document' };
    const tab = await chrome.tabs.get(source.tab).catch(() => null);
    if (!tab || !isGeminiUrl(tab.url)) return { ok: false, error: 'wrong_provider' };
    const tabCid = geminiConversationFromUrl(tab.url);
    if (!tabCid || (message.conversationId && message.conversationId !== tabCid)) {
      return { ok: false, error: 'wrong_chat' };
    }
    return request(source, `/activity?conversationId=${encodeURIComponent(tabCid)}&goalClient=${encodeURIComponent(String(source.tab))}`, { method: 'GET' });
  },
  async gemini_goal_draft(message, _sender, source) {
    if (!ownsDocument(source)) return { ok: false, error: 'stale_document' };
    const tab = await chrome.tabs.get(source.tab).catch(() => null);
    const cid = geminiConversationFromUrl(tab?.url);
    if (!cid || cid !== message.conversationId || !ownsDocument(source)) return { ok: false, error: 'wrong_chat' };
    const result = await request(source, '/goal/draft', { method: 'POST', body: JSON.stringify({
      conversationId: cid, turnId: String(message.turnId || ''), clientId: String(source.tab), terminalRequired: true
    }) });
    return ownsDocument(source) ? result : { ok: false, error: 'stale_document' };
  },
  async gemini_goal_ack(message, _sender, source) {
    if (!ownsDocument(source)) return { ok: false, error: 'stale_document' };
    const tab = await chrome.tabs.get(source.tab).catch(() => null);
    const cid = geminiConversationFromUrl(tab?.url);
    if (!cid || cid !== message.conversationId || !ownsDocument(source)) return { ok: false, error: 'wrong_chat' };
    const result = await request(source, '/goal/ack', { method: 'POST', body: JSON.stringify({
      conversationId: cid, token: String(message.token || ''), clientId: String(source.tab)
    }) });
    return ownsDocument(source) ? result : { ok: false, error: 'stale_document' };
  },
  async gemini_tool_step(message, _sender, source) {
    if (!ownsDocument(source)) return { ok: false, error: 'stale_document' };
    const tab = await chrome.tabs.get(source.tab).catch(() => null);
    if (!tab || !isGeminiUrl(tab.url)) return { ok: false, error: 'wrong_provider' };
    const tabCid = geminiConversationFromUrl(tab.url);
    if (!tabCid || (message.conversationId && message.conversationId !== tabCid)) {
      return { ok: false, error: 'wrong_chat' };
    }
    const result = await request(source, '/provider-tool/step', {
      method: 'POST',
      // Dispatch executes the local tool and persists its receipt. An ordinary
      // 10s read deadline can expire before exec_command returns its process id.
      timeoutMs: message.action === 'dispatch' ? EVENTS_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS,
      body: JSON.stringify({
        action: message.action,
        conversationId: tabCid,
        inputId: message.inputId,
        turnId: message.turnId,
        owner: message.owner,
        surface: message.surface,
        tool: message.tool,
        args: message.args,
        callId: message.callId
      })
    });
    return ownsDocument(source) ? result : { ok: false, error: 'stale_document' };
  },
  async gemini_upload_result(message, _sender, source) {
    const tab = await chrome.tabs.get(source.tab).catch(() => null);
    const cid = geminiConversationFromUrl(tab?.url);
    const isInputBatch = message.kind === 'input-files';
    const isResultBatch = message.kind === 'result-files';
    const isBatch = isInputBatch || isResultBatch;
    const isInput = message.kind === 'input' || isInputBatch;
    if (!tab || !isGeminiUrl(tab.url) || tab.pendingUrl || (!cid && !isInput) || cid !== message.conversationId || !ownsDocument(source) ||
        !activeTabs || ((!isInputBatch || message.includePrompt) && !/^[a-f0-9]{64}$/.test(message.digest || ''))) return { ok: false, error: 'gemini_upload_ownership_changed' };
    if (isInput) {
      if (!/^[a-f0-9-]{36}$/i.test(message.inputId || '')) return { ok: false, error: 'wrong_opening' };
      if (!cid) {
        const url = new URL(tab.url), q = url.searchParams.get('cos-input'), h = new URLSearchParams(url.hash.slice(1)).get('cos-input');
        if ((q || h) !== message.inputId || (q && h && q !== h)) return { ok: false, error: 'wrong_opening' };
      }
    }
    let batchArtifacts = null;
    const probe = async stage => {
      if (!ownsDocument(source)) return null;
      return tabReply(source.tab, { type: 'clf-gemini-upload-probe', stage, conversationId: cid, ...(message.kind ? { kind: message.kind } : {}),
        inputId: message.inputId, turnId: message.turnId, owner: message.owner, filename: message.filename,
        ...(batchArtifacts ? { filenames: batchArtifacts.map(a => a.filename) } : {}) },
        { documentId: source.documentId });
    };
    const authorize = async () => {
      if (!ownsDocument(source)) return false;
      const proof = await probe('guard');
      if (proof?.safe !== true || !(await handlers.gemini_send_guard(message, _sender, source)).ok) return false;
      const current = await chrome.tabs.get(source.tab).catch(() => null);
      return proof?.safe === true && ownsDocument(source) && current?.url === tab.url && !current.pendingUrl;
    };
    if (!isBatch && !(await authorize())) return { ok: false, error: 'gemini_upload_ownership_changed' };
    const staged = await request(source, isInput ? '/input/stage-prompt' : '/provider-tool/step', {
      method: 'POST', ...(isBatch ? { timeoutMs: EVENTS_REQUEST_TIMEOUT_MS } : {}),
      body: JSON.stringify(isInput
        ? { id: message.inputId, conversationId: cid, owner: message.owner, ...(isBatch ? { kind: message.kind, includePrompt: message.includePrompt === true } : {}) }
        : { action: 'stage_result', conversationId: cid, inputId: message.inputId,
          turnId: message.turnId, owner: message.owner, callIds: message.callIds })
    });
    const artifact = staged.data;
    if (isBatch) {
      batchArtifacts = artifact?.artifacts;
      if (!staged.ok || !Array.isArray(batchArtifacts) || batchArtifacts.length !== message.count ||
          !batchArtifacts.every(a => typeof a.file === 'string' && typeof a.filename === 'string' && /^[a-f0-9]{64}$/.test(a.digest)) ||
          new Set(batchArtifacts.map(a => a.filename)).size !== batchArtifacts.length ||
          (isInputBatch && message.includePrompt && !batchArtifacts.some(a => a.filename === message.filename && a.digest === message.digest)) ||
          (isResultBatch && (artifact.sourceDigest !== message.digest || artifact.filename !== message.filename ||
            batchArtifacts[0]?.filename !== artifact.filename || batchArtifacts[0]?.digest !== artifact.digest ||
            !Array.isArray(message.filenames) || message.filenames.length !== batchArtifacts.length ||
            batchArtifacts.some((a, index) => a.filename !== message.filenames[index]))) ||
          !(await authorize())) return { ok: false, error: 'gemini_attachment_stage_failed' };
    } else if (!staged.ok || artifact?.digest !== message.digest || artifact?.filename !== message.filename ||
        typeof artifact.file !== 'string') return { ok: false, error: isInput ? 'gemini_prompt_stage_failed' : 'gemini_result_stage_failed' };
    try {
      await activeTabs.geminiResultUpload(source.tab, tab.url, authorize, (send, guard, cleanup) =>
        uploadGeminiResult(chrome, source.tab, isBatch ? batchArtifacts.map(a => a.file) : artifact.file, send, guard, cleanup, probe));
      return { ok: true, ...(isBatch ? { filenames: batchArtifacts.map(a => a.filename) } : {}) };
    } catch (err) {
      return { ok: false, error: /^gemini_[a-z_]+$/.test(err?.message || '') ? err.message : 'gemini_native_upload_failed' };
    }
  },
  };
  return handlers;
}
