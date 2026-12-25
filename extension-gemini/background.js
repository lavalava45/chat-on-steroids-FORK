// Gemini-only Companion. The desktop remains the sole durable input/receipt owner.
import { createActiveTabs } from './active-tabs.js';
import { uploadGeminiResult } from './gemini-upload.js';
import { createGeminiHandlers } from './handlers.js';

const PORTS = [8765, 8766, 8767, 8768, 8769, 18765, 18766, 18767, 18768, 18769, 38765, 38766, 38767, 38768, 38769];
const REQUEST_TIMEOUT_MS = 10000, EVENTS_REQUEST_TIMEOUT_MS = 60000;
const GEMINI = 'https://gemini.google.com/*';
const uuid = value => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
export function isGeminiUrl(value) {
  try { return new URL(value).origin === 'https://gemini.google.com'; } catch { return false; }
}
export function geminiConversationFromUrl(value) {
  try { const u = new URL(value); return isGeminiUrl(value) ?
    (u.pathname.match(/^\/(?:u\/\d+\/)?app\/([0-9a-z_-]{8,128})\/?$/i)?.[1] || '').toLowerCase().replace(/^(.+)$/, 'gemini-$1') || null : null;
  } catch { return null; }
}
const geminiId = value => typeof value === 'string' && /^gemini-[0-9a-z_-]{8,128}$/i.test(value);
const marker = value => { try { const url = new URL(value), q = url.searchParams.get('cos-input'), h = new URLSearchParams(url.hash.slice(1)).get('cos-input'); return isGeminiUrl(value) && (!q || !h || q === h) && uuid(q || h) ? q || h : null; } catch { return null; } };
const urlFor = row => row.conversationId ? `https://gemini.google.com/app/${encodeURIComponent(row.conversationId.slice(7))}` : `https://gemini.google.com/app?cos-input=${encodeURIComponent(row.id)}#cos-input=${encodeURIComponent(row.id)}`;
// During navigation either the committed or pending URL may still own work.
// Neither a loading replacement nor a departing exact page proves absence.
const matches = (row, tab) => [tab.url, tab.pendingUrl].some(url => isGeminiUrl(url) && (row.conversationId ? geminiConversationFromUrl(url) === row.conversationId : marker(url) === row.id));
const providerRow = row => uuid(row?.id) && row.provider === 'gemini' && (!row.conversationId || geminiId(row.conversationId));

// Exported for isolated transport/ownership regression tests. No native API runs until start().
export function createGeminiAddon(chrome, fetcher = fetch, Socket = globalThis.WebSocket) {
  const activeTabs = createActiveTabs(chrome);
  let options, loading, port, socket, socketPort, pumpFlight, pumpAgain = false, pairing, pairingEpoch, discovery, connectionEpoch = 0;
  const docs = new Map(), retired = new Map(), queues = new Map(), revisions = new Map(), discardedWakes = new Map();
  let elections = {}, stateSaved = Promise.resolve(), electionSaved = Promise.resolve();
  const KEY = 'cosGeminiAddon';
  const stamp = fetcher(chrome.runtime.getURL('build-stamp.txt')).then(r => r.text()).then(s => s.trim()).catch(() => '');
  async function load() {
    loading ??= (async () => {
      const stored = await chrome.storage.local.get([KEY, 'geminiOpeningElections']);
      options = stored[KEY] || {};
      if (!/^[a-z0-9]{16,64}$/.test(options.id || '')) options.id = crypto.randomUUID().replace(/-/g, '');
      elections = stored.geminiOpeningElections && typeof stored.geminiOpeningElections === 'object' ? stored.geminiOpeningElections : {};
      const live = (await chrome.storage.session.get('geminiDocuments')).geminiDocuments || {};
      for (const [id, doc] of Object.entries(live)) if (Number.isInteger(Number(id)) && typeof doc.documentId === 'string') docs.set(Number(id), doc);
      const old = (await chrome.storage.session.get('geminiRetiredDocuments')).geminiRetiredDocuments || {};
      for (const [id, rows] of Object.entries(old)) if (Number.isInteger(Number(id)) && Array.isArray(rows)) retired.set(Number(id), new Set(rows.filter(x=>typeof x==='string').slice(-8)));
      await persist();
    })();
    return loading;
  }
  async function persist() { await chrome.storage.local.set({ [KEY]: options }); }
  function saveDocs() { stateSaved = stateSaved.catch(() => {}).then(() => chrome.storage.session.set({geminiDocuments: Object.fromEntries(docs),geminiRetiredDocuments:Object.fromEntries([...retired].map(([id,v])=>[id,[...v]]))})); return stateSaved; }
  function saveElections() { electionSaved = electionSaved.catch(() => {}).then(() => chrome.storage.local.set({geminiOpeningElections: structuredClone(elections)})); return electionSaved; }
  async function headers(auth = false) {
    return {'content-type': 'application/json', 'x-extension-version': chrome.runtime.getManifest().version, 'x-extension-protocol': '15',
      'x-extension-provider': 'gemini', 'x-extension-host': 'gemini', 'x-extension-browser': options.id,
      ...(await stamp ? {'x-extension-build': await stamp} : {}), ...(auth ? {authorization: `Bearer ${options.token}`} : {})};
  }
  async function bounded(url, init, ms) {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), ms);
    try { return await fetcher(url, {...init, signal: controller.signal, cache: 'no-store'}); }
    finally { clearTimeout(timer); }
  }
  async function hello(candidate) {
    try { const res = await bounded(`http://127.0.0.1:${candidate}/hello`, {headers: await headers()}, 1200);
      const body = await res.json(); return res.ok && body.app === 'chat-on-steroids' && body.geminiAddonProtocol === 1 && body.bridge === 15 && body.compatible !== false ? body : null;
    } catch { return null; }
  }
  async function discover() {
    await load();
    if (port) return port;
    discovery ??= (async () => {
      for (const candidate of [...new Set([options.port, ...PORTS])]) {
        if (!Number.isInteger(candidate) || !PORTS.includes(candidate)) continue;
        if (await hello(candidate)) { port = candidate; options.port = candidate; await persist(); return port; }
      }
      return null;
    })().finally(() => { discovery = null; });
    return discovery;
  }
  function closeSocket() { const old = socket; socket = null; socketPort = null; try { old?.close(); } catch {} }
  const connected = epoch => epoch === connectionEpoch && !!options?.token && !options.disconnected;
  function connectWake() {
    if (!Socket || !port || !options.token || options.disconnected) return;
    if (socketPort === port && socket && socket.readyState <= 1) return;
    closeSocket(); const current = new Socket(`ws://127.0.0.1:${port}/wake?host=gemini`); socket = current; socketPort = port;
    current.onopen = () => { if (socket === current && options.token && !options.disconnected) current.send(options.token); else current.close(); };
    current.onmessage = e => { if (socket !== current) return; if (e.data === 'ping') current.send('pong'); else if (e.data === 'wake' || e.data === 'activity' || String(e.data).startsWith('activity:gemini-')) void pump().catch(() => {}); };
    current.onerror = () => { if (socket === current) closeSocket(); };
  }
  const allowedRoute = /^\/(?:status|input\/(?:claim|ack|answer|fail|opening-unavailable|stage-prompt)|events|activity|goal\/(?:draft|ack)|provider-tool\/step|repairs\/claim|gemini\/update)(?:\?|$)/;
  async function call(route, init = {}) {
    if (!allowedRoute.test(route)) return {ok:false,status:403,error:'wrong_provider_route'};
    await load(); const epoch = connectionEpoch;
    const candidate = await discover();
    if (!candidate || !connected(epoch)) return {ok:false,status:0,error:'gemini_addon_not_paired'};
    const credential=options.token, current=()=>connected(epoch)&&credential===options.token&&candidate===port;
    const stale={ok:false,status:0,error:'stale_connection'};
    const {timeoutMs = REQUEST_TIMEOUT_MS, isCurrent, ...rest} = init;
    try {
      const requestHeaders=await headers(true);
      if(!current())return stale;
      if(isCurrent&&!isCurrent())return {ok:false,status:0,error:'stale_document'};
      const r = await bounded(`http://127.0.0.1:${candidate}${route}`, {...rest, headers: requestHeaders}, timeoutMs);
      const data = await r.json().catch(() => ({}));
      if(!current())return stale;
      if (r.status === 401) { connectionEpoch++;delete options.token; options.disconnected = true;closeSocket();await Promise.all([persist(),activeTabs.revoke().catch(()=>{})]); }
      if (r.ok) connectWake();
      return {ok:r.ok,status:r.status,data};
    } catch { if(!current())return stale;closeSocket(); port = null; return {ok:false,status:0,error:'bridge_unconfirmed'}; }
  }
  // Pair explicitly in the app; never silently rotate a shared browser token.
  async function pair() {
    await load();const epoch=connectionEpoch;
    if (pairing&&pairingEpoch===epoch) return pairing;
    const tracked = (async () => {
      const candidate = await discover();
      if (!candidate) return {ok:false,error:'app_not_found'};
      try {
        const requestHeaders=await headers();
        if(connectionEpoch!==epoch)return {ok:false,error:'disconnected'};
        const res = await bounded(`http://127.0.0.1:${candidate}/pair`, {method:'POST',headers:requestHeaders,body:JSON.stringify({reuse:true,reconnect:true})}, 120000);
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body.token || connectionEpoch !== epoch) return {ok:false,error:body.error || 'pairing_failed'};
        const pairedEpoch=++connectionEpoch;closeSocket();options.token = body.token; options.disconnected = false; await persist();
        if(!connected(pairedEpoch))return {ok:false,error:'disconnected'};
        connectWake(); void pump().catch(() => {}); return {ok:true};
      } catch { return {ok:false,error:'pairing_unconfirmed'}; }
    })().finally(() => { if(pairing===tracked){pairing=null;pairingEpoch=undefined;} });
    pairing=tracked;pairingEpoch=epoch;return tracked;
  }
  function ownsDocument(source) { const d = docs.get(source?.tab); return !!d && d.documentId === source.documentId && d.navigationEpoch === source.navigationEpoch && d.url === source.url && (d.revision ?? 0) === (source.revision ?? 0) && (source.revision ?? 0) === (revisions.get(source.tab) ?? 0); }
  async function authorizeDocument(sender, message) {
    await load(); const id = sender?.tab?.id, doc = sender?.documentId;
    if (!Number.isInteger(id) || sender.frameId !== 0 || !doc || !isGeminiUrl(sender.url) || sender.documentLifecycle && sender.documentLifecycle !== 'active') return {ok:false,error:'document_identity_missing'};
    const revision = revisions.get(id) ?? 0;
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (!tab || tab.incognito || tab.pendingUrl || !isGeminiUrl(tab.url)) return {ok:false,error:'wrong_provider'};
    const previous = docs.get(id), epoch = Number(message.navigationEpoch);
    if (!Number.isSafeInteger(epoch) || epoch < 0 || retired.get(id)?.has(doc) || previous?.documentId === doc && epoch < previous.navigationEpoch) return {ok:false,error:'stale_document'};
    // Only explicit registration may replace a document. Late handlers never replace a newer registration.
    if (message.type !== 'register_document' && (previous?.documentId !== doc || (previous?.revision ?? 0) !== revision)) return {ok:false,error:'document_unregistered'};
    const currentUrl = new URL(tab.url).href;
    if (new URL(sender.url).href !== currentUrl) {
      // Chrome may retain the initial sender URL after Gemini's same-document /app -> /app/id transition.
      // Do not accept an asserted URL alone: address the exact active document and ask it for its live
      // location, then recheck the tab. The proof cannot come from a replacement document or other tab.
      const proof=await tabReply(id,{type:'clf-gemini-driver-ping'},{documentId:doc});
      const latest=await chrome.tabs.get(id).catch(()=>null);
      if(proof?.ok!==true||proof.documentUrl!==currentUrl||!latest||latest.pendingUrl||
        latest.url!==tab.url||!isGeminiUrl(latest.url))return {ok:false,error:'stale_document'};
    }
    if(message.type==='register_document'&&message.url&&new URL(message.url).href!==currentUrl)return {ok:false,error:'wrong_chat'};
    if ((revisions.get(id) ?? 0) !== revision) return {ok:false,error:'stale_document'};
    if (previous && previous.documentId !== doc) { const old = retired.get(id) || new Set(); old.add(previous.documentId); retired.set(id,new Set([...old].slice(-8))); }
    const source = {ok:true,tab:id,documentId:doc,navigationEpoch:epoch,url:currentUrl,revision}; docs.set(id,source); await saveDocs(); return ownsDocument(source) ? source : {ok:false,error:'stale_document'};
  }
  async function tabReply(id, message, opts, ms = 3500) {
    let timer; try { return await Promise.race([chrome.tabs.sendMessage(id,message,opts), new Promise(resolve => {timer = setTimeout(() => resolve(null),ms);})]); }
    catch {return null;} finally {clearTimeout(timer);}
  }
  const ownsOperation = source => connected(source.connectionEpoch) && ownsDocument(source);
  const handlers = createGeminiHandlers({ownsDocument:ownsOperation,geminiConversationFromUrl,isGeminiUrl,call,activeTabs,tabReply,uploadGeminiResult,EVENTS_REQUEST_TIMEOUT_MS,REQUEST_TIMEOUT_MS});
  async function ownedSource(tab) { const source = docs.get(tab.id); return source && ownsDocument(source) ? source : null; }
  async function ensureDriver(tab, epoch=connectionEpoch) {
    await load();if(!connected(epoch))return;
    if (!isGeminiUrl(tab.url) || tab.pendingUrl || tab.incognito || tab.discarded || tab.status !== 'complete' || !Number.isInteger(tab.id)) return;
    if ((await tabReply(tab.id,{type:'clf-gemini-driver-ping'}))?.ok === true) return;
    const current = await chrome.tabs.get(tab.id).catch(()=>null);
    if (!connected(epoch)||!current || current.url !== tab.url || current.pendingUrl || current.discarded || current.status !== 'complete' || !isGeminiUrl(current.url)) return;
    await chrome.scripting.executeScript({target:{tabId:tab.id},files:['gemini-dom.js','gemini-driver.js']}).catch(()=>{});
  }
  async function closeTerminal(row, tabs, epoch=connectionEpoch) {
    if (tabs.length !== 1) return; const tab = tabs[0], source = await ownedSource(tab);
    if (!source || tab.pinned || tab.pendingUrl || tab.incognito || tab.discarded) return;
    const message = row.lifetime === 'temporary-planner' && row.conversationId && row.owner ? {type:'clf-close-temporary-planner',id:row.id,owner:row.owner} :
      row.opening && !row.conversationId ? {type:'clf-close-cancelled-opening',id:row.id} : null;
    if (!message) return;
    const proof = await tabReply(tab.id,message,{documentId:source.documentId});
    const current = await chrome.tabs.get(tab.id).catch(() => null);
    if (connected(epoch)&&proof?.safe === true && (message.type !== 'clf-close-temporary-planner' || proof.conversationId === row.conversationId) && ownsDocument(source) && current && current.url === tab.url && !current.pendingUrl && !current.pinned && !current.incognito && matches(row,current)) await chrome.tabs.remove(tab.id);
  }
  async function deliver(row, list, background, allowWake = false, epoch=connectionEpoch) {
    if (!connected(epoch)||!providerRow(row)) return;
    const candidates = list.filter(tab => matches(row,tab) && !tab.incognito);
    if (row.close) { await closeTerminal(row,candidates,epoch); return; }
    if (candidates.length > 1) return; // Never choose among duplicated exact chats/drafts.
    let tab = candidates[0], elected = elections[row.id];
    if (tab && elected?.tab !== undefined && elected.tab !== tab.id) return;
    if (!tab && elected) {
      if (!row.conversationId && !row.lifetime && Number.isInteger(elected.tab) && elected.stage === 'ready') {
        const all = await chrome.tabs.query({}).catch(() => null);
        if (connected(epoch)&&all && !all.some(t=>t.id===elected.tab || matches(row,t))) {
          const receipt = await call('/input/opening-unavailable',{method:'POST',body:JSON.stringify({id:row.id,tab:elected.tab,stage:'ready'})});
          if (connected(epoch)&&receipt.ok && receipt.data?.reopen) { delete elections[row.id]; await saveElections(); }
        }
      }
      return; // No tab recreation after uncertain creation/Send.
    }
    if (!tab) {
      if (Object.keys(elections).length >= 1000) return;
      const url = urlFor(row);
      if (!row.conversationId && row.lifetime !== 'temporary-planner') {
        for (const home of list.filter(t=>!t.pinned&&!t.incognito&&!t.pendingUrl&&isGeminiUrl(t.url)&&!marker(t.url)&&!geminiConversationFromUrl(t.url)&&/^\/(?:u\/\d+\/)?app\/?$/.test(new URL(t.url).pathname))) {
          const source = await ownedSource(home); if (!source) continue;
          const probe = ()=>tabReply(home.id,{type:'clf-gemini-reuse-home'},{documentId:source.documentId});
          if ((await probe())?.safe !== true || !ownsDocument(source)) continue;
          if(!connected(epoch))return;
          elections[row.id]={tab:home.id,stage:'ready'}; await saveElections();
          const current=await chrome.tabs.get(home.id).catch(()=>null);
          if (!current || current.url!==home.url || current.pinned || current.pendingUrl || !ownsDocument(source) || (await probe())?.safe!==true) return;
          const latest=await chrome.tabs.query({}).catch(()=>null);
          const exact=latest?.filter(t=>!t.incognito&&matches(row,t));
          if(!connected(epoch)||!latest || exact.length){
            // No navigation occurred. Retire the unused election so a later
            // pass can adopt the exact opening instead of borrowing this home.
            delete elections[row.id];await saveElections();return;
          }
          const homeNow=latest.find(t=>t.id===home.id);
          if(!homeNow||homeNow.url!==home.url||homeNow.pendingUrl||homeNow.pinned||homeNow.incognito||!ownsDocument(source))return;
          tab=await chrome.tabs.update(home.id,{url}); break;
        }
      }
      if (!tab && !elections[row.id]) {
        if(!connected(epoch))return;
        elections[row.id]={stage:'creating'}; await saveElections(); // A crash cannot buy another opening.
        // The storage write yields; Chrome may have opened the exact chat in
        // the meantime. Query failure is not evidence of an empty browser.
        const latest=await chrome.tabs.query({}).catch(()=>null);
        if(!connected(epoch)||!latest){delete elections[row.id];await saveElections();return;}
        if(latest.some(t=>!t.incognito&&matches(row,t)))return;
        tab=await chrome.tabs.create({url,active:!background});
      }
      if (!tab) return;
      elections[row.id]={tab:tab.id,stage:'ready'};await saveElections();
    } else if (!elected || elected.stage === 'creating') { elections[row.id]={tab:tab.id,stage:'ready'};await saveElections(); }
    // Chrome can discard the exact existing chat: there is no document to
    // receive the wake hint. Restore only that unique queued tab, never a new
    // tab or a live/claimed Send. The driver must still prove custody after load.
    if (tab.discarded === true) {
      if (!allowWake || !row.conversationId || row.directTurn || row.recovery || tab.pendingUrl || tab.frozen || discardedWakes.get(row.id) === tab.id) return;
      const current = await chrome.tabs.get(tab.id).catch(() => null);
      const exact = (await chrome.tabs.query({url:GEMINI})).filter(t => matches(row,t) && !t.incognito);
      if (!connected(epoch) || exact.length !== 1 || exact[0].id !== tab.id ||
          !current || current.url !== tab.url || current.incognito || current.pendingUrl || current.frozen || current.discarded !== true ||
          exact[0].discarded !== true || exact[0].pendingUrl || exact[0].frozen || elections[row.id]?.tab !== tab.id) return;
      discardedWakes.set(row.id,tab.id);
      await chrome.tabs.reload(tab.id).catch(()=>{discardedWakes.delete(row.id);});
      return;
    }
    discardedWakes.delete(row.id);
    // The driver authorizes Send from the exact document; this message is only a wake hint.
    const source=await ownedSource(tab);
    if (connected(epoch)&&source && !tab.pendingUrl) await tabReply(tab.id,{type:'clf-desktop-input',id:row.id,conversationId:row.conversationId??null},{documentId:source.documentId});
  }
  async function repair(row, list, epoch=connectionEpoch) {
    // A queued Continue/Goal follow-up uses the same claimed reload protocol.
    // The exact idle document and server-side repair custody still gate it.
    if (!connected(epoch)||!geminiId(row.conversationId)||!['silence','goal'].includes(row.reason)||!row.requiresClaim) return;
    const candidates=list.filter(t=>!t.incognito&&matches(row,t));
    if(candidates.length!==1)return;const tab=candidates[0],source=await ownedSource(tab);
    if(!source||tab.pendingUrl||tab.incognito||tab.discarded||tab.frozen)return;
    const token=encodeURIComponent(row.token), probe=expected=>tabReply(tab.id,{type:'clf-repair-check',conversationId:row.conversationId,...(expected?{expected}:{})},{documentId:source.documentId});
    const check=await probe();if(!connected(epoch))return;if(check?.safe!==true||check.conversationId!==row.conversationId){if(check?.safe===false)await call(`/status?repairHeld=${token}&why=${encodeURIComponent(check.why||'page-busy')}`);return;}
    const claim=await call('/repairs/claim',{method:'POST',body:JSON.stringify({token:row.token})});if(!claim.ok||claim.data?.allowed!==true)return;
    const latest=await probe({revision:check.revision}),current=await chrome.tabs.get(tab.id).catch(()=>null);
    if(!connected(epoch))return;
    if(!current||current.pendingUrl||current.url!==tab.url||!ownsDocument(source)||latest?.safe!==true||latest.conversationId!==row.conversationId||latest.revision!==check.revision){await call(`/status?repairFailed=${token}&repairAction=reloaded&why=changed`);return;}
    try{await chrome.tabs.reload(tab.id);if(connected(epoch))await call(`/status?repaired=${token}&repairAction=reloaded`);}catch{if(connected(epoch))await call(`/status?repairFailed=${token}&repairAction=reloaded&why=error`);}
  }
  async function pumpOnce() {
    await load(); if (!options.token || options.disconnected) { await activeTabs.revoke().catch(()=>{}); return; }
    const epoch = connectionEpoch;
    const list=await chrome.tabs.query({url:GEMINI});
    for (const tab of list) {if(!connected(epoch))return;await ensureDriver(tab,epoch);}
    if(!connected(epoch))return;
    const open=[...new Set(list.filter(t=>!t.incognito).flatMap(t=>[geminiConversationFromUrl(t.url),geminiConversationFromUrl(t.pendingUrl)]).filter(Boolean))];
    const status=await call('/status',{method:'POST',body:JSON.stringify({openConversations:[],geminiOpenConversations:open})});
    if(!connected(epoch))return;
    if(!status.ok){await activeTabs.revoke().catch(()=>{});return;}const data=status.data||{};
    const offer=data.extensionUpdate;
    if(offer?.build && !offer.busy && options.lastReloadOffer!==offer.build &&
      !data.inputSendingIds?.length && !queues.size) {
      // inputOpeningIds is the retention set for elections, including merely
      // queued messages. It is not Send authority: persisted elections survive
      // reload, whereas actual delivery and live document proofs remain fenced.
      // Missing, loading, or uncertain pages are not evidence of an idle add-on.
      const current=await chrome.tabs.query({url:GEMINI});
      let idle=true;
      for(const tab of current) {
        // Like the stock Companion, skip discarded pages: Chrome has no live
        // content script there. Pending input and tool work is already fenced
        // by the desktop. A loading, frozen or uncertain live page still holds.
        if(tab.incognito||tab.discarded===true)continue;
        if(tab.pendingUrl||tab.frozen||tab.status!=='complete'){idle=false;break;}
        const source=await ownedSource(tab);
        const proof=source&&await tabReply(tab.id,{type:'clf-gemini-driver-ping'},{documentId:source.documentId});
        if(!proof?.ok||proof.busy!==false||proof.deliveryUnsafe!==false||!ownsDocument(source)){idle=false;break;}
      }
      if(!connected(epoch))return;
      if(idle) {
        const prepared=await call('/gemini/update',{method:'POST',body:'{}'});
        if(connected(epoch)&&prepared.ok&&prepared.data?.ready===true&&prepared.data.build===offer.build) {
          options.lastReloadOffer=offer.build;await persist();if(connected(epoch))chrome.runtime.reload();return;
        }
      }
    }
    if(!connected(epoch))return;
    if(Array.isArray(data.inputOpeningIds)){const active=new Set(data.inputOpeningIds);for(const id of Object.keys(elections))if(!active.has(id))delete elections[id];for(const id of discardedWakes.keys())if(!active.has(id))discardedWakes.delete(id);await saveElections();}
    for(const row of (data.inputs||[]).slice(0,50)){if(!connected(epoch))return;await deliver(row,await chrome.tabs.query({url:GEMINI}),data.background===true,Array.isArray(data.inputSendingIds)&&!data.inputSendingIds.includes(row.id),epoch).catch(()=>{});}
    for(const row of (data.repairs||[]).slice(0,40)){if(!connected(epoch))return;await repair(row,await chrome.tabs.query({url:GEMINI}),epoch).catch(()=>{});}
    // A Gemini-only rendering policy cannot hold any other provider's native debugger.
    const busy=new Set((data.conversations||[]).filter(row=>geminiId(row.conversationId)&&(row.generating||row.activeTurnId)).map(row=>row.conversationId));
    const renderTabs = await chrome.tabs.query({url:GEMINI});
    if (!connected(epoch)) return;
    await activeTabs.set('gemini-policy',renderTabs.filter(t=>busy.has(geminiConversationFromUrl(t.url)))).catch(()=>{});
  }
  function pump(){if(pumpFlight){pumpAgain=true;return pumpFlight;}pumpFlight=(async()=>{do{pumpAgain=false;await pumpOnce();}while(pumpAgain);})().finally(()=>{pumpFlight=null;});return pumpFlight;}
  function message(input,sender,reply){
    if(sender?.id!==chrome.runtime.id)return false;
    // Capture authority on arrival, not when an older operation releases this tab's queue.
    const epoch=connectionEpoch, revision=revisions.get(sender.tab?.id)??0;
    const run=async()=>{
      await load();
      if(!sender.tab){if(input.type==='pair')return pair();if(input.type==='disconnect'){connectionEpoch++;delete options.token;options.disconnected=true;closeSocket();await Promise.all([persist(),activeTabs.revoke()]);return {ok:true};}if(input.type==='status')return {ok:true,paired:!!options.token&&!options.disconnected,port:await discover()};return {ok:false,error:'wrong_provider'};}
      if(input.type!=='register_document'&&!Object.hasOwn(handlers,input.type))return {ok:false,error:'wrong_provider'};
      if(input.type!=='register_document'&&(!connected(epoch)||(revisions.get(sender.tab.id)??0)!==revision))return {ok:false,error:'stale_document'};
      const prior=docs.get(sender.tab.id);
      const source=await authorizeDocument(sender,input);if(!source.ok)return source;
      if(input.type==='register_document'){if(prior?.documentId!==source.documentId)void pump().catch(()=>{});return source;}
      // The connection stamp is transient, never written to the durable document registry.
      const operationSource={...source,connectionEpoch:epoch};
      if(!ownsOperation(operationSource)||source.revision!==revision)return {ok:false,error:'stale_document'};
      const result=await handlers[input.type](input,sender,operationSource);
      return ownsOperation(operationSource)?result:{ok:false,error:'stale_document'};
    };
    const id=sender.tab?.id;
    // Document registration is identity evidence, not a tab operation. It
    // must retire an old document even while its long tool call is in flight.
    const queued=Number.isInteger(id)&&input.type!=='register_document';
    const operation=queued?(queues.get(id)||Promise.resolve()).catch(()=>{}).then(run):run();
    if(queued){queues.set(id,operation);void operation.finally(()=>{if(queues.get(id)===operation)queues.delete(id);}).catch(()=>{});}
    operation.then(reply,()=>reply({ok:false,error:'gemini_addon_operation_failed'}));return true;
  }
  function start(){chrome.runtime.onMessage.addListener(message);chrome.tabs.onUpdated?.addListener((id,change)=>{if(!docs.has(id)||(!change.url&&change.status!=='loading'))return;revisions.set(id,(revisions.get(id)??0)+1);void activeTabs.navigation(id).catch(()=>{});});chrome.tabs.onRemoved.addListener(id=>{docs.delete(id);retired.delete(id);revisions.delete(id);void saveDocs();});chrome.debugger.onDetach.addListener(source=>void activeTabs.detached(source).catch(()=>{}));chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name==='gemini-cos-poll')void pump().catch(()=>{});});chrome.alarms.create('gemini-cos-poll',{periodInMinutes:0.5});void pump().catch(()=>{});}
  return {start,pump,call, message, deliver, pair, ensureDriver, closeTerminal, repair};
}

if (globalThis.chrome?.runtime?.onMessage && !globalThis.__COS_GEMINI_ADDON_TEST__) createGeminiAddon(chrome).start();
