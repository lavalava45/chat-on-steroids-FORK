/**
 * Canonical in-process tool dispatcher for non-tunnel browser providers (Gemini Web).
 *
 * Security invariants:
 * - Identity (provider, sessionId, conversationId, inputId, turnId, owner) comes strictly
 *   from `ProviderToolAuthority` built by the authenticated bridge from durable COS state.
 *   Never populate authority fields from model-supplied JSON.
 * - Receipt keys are scoped to `(sessionId, conversationId, turnId, callId)` — NEVER keyed
 *   by `inputId` — so an older `sent` input cannot create a duplicate key for the same
 *   turn/call. Each receipt and turn binds its original `inputId` and `owner`.
 * - Every call runs through `kernel.ts::dispatch()` via the exact same `SurfaceRegistrar`
 *   handlers (`core`, `desktop`, `plugins`), preserving live permissions, Read-only mode,
 *   approved roots, sandbox, blocked-chats, reviewer refusal, project admission,
 *   secrets-shield, image content blocks, and canonical session recording.
 * - Helper/decision/temporary-planner chats are unconditionally refused.
 * - Durable receipts (`state/provider-tool-receipts.json`) are read strictly via
 *   `readDurable(..., { strict: true })`: damaged or unreadable ledgers fail closed and
 *   are never treated as empty or overwritten. Initial loading is single-flight.
 * - All ledger mutations are serialized through one lock using copy-on-write snapshots:
 *   `cache` is only replaced AFTER `writeDurableNow()` succeeds, so a failed persist can
 *   never roll back or clobber another caller's receipts.
 * - Pruning protects the caller's turn, EVERY `reserved` turn, AND EVERY active turn of
 *   all competing sessions (`indexedSessions()`), advancing `prunedBefore` monotonically.
 */

import { createHash, randomUUID } from 'node:crypto';
import { getConfig, effectiveCapabilities } from '../config.js';
import { readDurable, writeDurableNow } from '../durable.js';
import { observeRequestCorrelation, recordRequestPageTurn } from '../session/correlation.js';
import { getSession, indexedSessions } from '../session/store.js';
import { withManagedSkills } from '../skill-access.js';
import { isGeminiConversationId, type ChatProvider } from '../../shared/provider.js';
import { createRegistrar, type ToolContext, type ToolResult } from './kernel.js';
import { registerCoreTools } from './tools-core.js';
import { registerCodeMode } from './code-mode-tool.js';
import { invokePluginTool } from './tools-plugins.js';
import type { SurfaceId } from './surfaces.js';

const RECEIPTS_LEDGER = 'provider-tool-receipts';
const RECEIPTS_VERSION = 1;
const MAX_RECEIPTS = 2_000;
const CALL_ID_RE = /^[A-Za-z0-9_-]{4,128}$/;

export interface ProviderToolAuthority {
  provider: ChatProvider;
  sessionId: string;
  conversationId: string;
  inputId: string;
  turnId: string;
  owner: string;
  isDecisionChat: boolean;
  isTemporaryPlanner: boolean;
  isBlocked: boolean;
  /** Live fence checked before execution: Stop, shutdown, lifecycle epoch, session rebind. */
  isCurrent: () => boolean;
  /** When true, session.activeTurnId must match turnId right before dispatch. */
  requireActiveTurn?: boolean;
  /** Canonical start time of the active turn (from session metadata), used for prune fencing. */
  turnStartedAt?: number;
  signal?: AbortSignal;
  setupProfileId?: string | null;
}

export interface ProviderToolRequest {
  surface?: SurfaceId;
  tool: string;
  args: unknown;
  callId: string;
}

export type ProviderToolErrorCode =
  | 'provider_unsupported'
  | 'provider_tool_helper_forbidden'
  | 'chat_blocked'
  | 'identity_mismatch'
  | 'input_mismatch'
  | 'turn_not_active'
  | 'turn_mismatch'
  | 'turn_stopped'
  | 'invalid_call_id'
  | 'invalid_surface'
  | 'unknown_tool'
  | 'call_id_reused_mismatch'
  | 'operation_uncertain'
  | 'receipt_pruned'
  | 'receipt_ledger_corrupt'
  | 'receipt_ledger_full'
  | 'correlation_refused'
  | 'receipt_persist_failed';

export type ProviderToolOutcome =
  | {
      ok: true;
      replayed: boolean;
      requestId: string;
      surface: SurfaceId;
      tool: string;
      result: ToolResult;
      completedAt: number;
    }
  | {
      ok: false;
      code: ProviderToolErrorCode;
      message: string;
    };

export type ProviderToolRecovery =
  | {
      status: 'completed';
      requestId: string;
      surface: SurfaceId;
      tool: string;
      result: ToolResult;
      completedAt: number;
    }
  | {
      status: 'uncertain';
      requestId: string;
      surface: SurfaceId;
      tool: string;
      reservedAt: number;
    }
  | {
      status: 'pruned';
    }
  | {
      status: 'corrupt';
    }
  | {
      status: 'missing';
    };

interface ReceiptEntry {
  status: 'reserved' | 'completed';
  fingerprint: string;
  requestId: string;
  surface: SurfaceId;
  tool: string;
  reservedAt: number;
  turnKey?: string;
  turnStartedAt?: number;
  inputId?: string;
  owner?: string;
  completedAt?: number;
  result?: ToolResult;
}

interface ReceiptsLedger {
  version: number;
  prunedBefore?: number;
  entries: Record<string, ReceiptEntry>;
}

export class ReceiptLedgerCorruptError extends Error {
  constructor(message = 'Provider tool receipt ledger is unreadable or malformed.') {
    super(message);
    this.name = 'ReceiptLedgerCorruptError';
  }
}

let cache: ReceiptsLedger | null = null;
let loadPromise: Promise<ReceiptsLedger> | null = null;
let ledgerLock: Promise<void> = Promise.resolve();
const keyLocks = new Map<string, Promise<void>>();

export function resetProviderToolReceiptsForTests(): void {
  cache = null;
  loadPromise = null;
  ledgerLock = Promise.resolve();
  keyLocks.clear();
}

async function withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = keyLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const tail = prev.then(() => gate, () => gate);
  keyLocks.set(key, tail);
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (keyLocks.get(key) === tail) keyLocks.delete(key);
  }
}

function turnScopeKey(authority: Pick<ProviderToolAuthority, 'sessionId' | 'conversationId' | 'turnId'>): string {
  return `${authority.sessionId}:${authority.conversationId}:${authority.turnId}`;
}

function receiptKey(authority: Pick<ProviderToolAuthority, 'sessionId' | 'conversationId' | 'turnId'>, callId: string): string {
  return `${turnScopeKey(authority)}:${callId}`;
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(',')}}`;
}

function requestFingerprint(surface: SurfaceId, tool: string, args: unknown): string {
  return createHash('sha256').update(`${surface}\0${tool}\0${stableJson(args)}`).digest('hex');
}

function isValidSurface(value: unknown): value is SurfaceId {
  return value === 'core' || value === 'desktop' || value === 'plugins';
}

function isValidReceiptEntry(raw: unknown): raw is ReceiptEntry {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const entry = raw as Record<string, unknown>;
  if (entry.status !== 'reserved' && entry.status !== 'completed') return false;
  if (typeof entry.fingerprint !== 'string' || !entry.fingerprint) return false;
  if (typeof entry.requestId !== 'string' || !entry.requestId) return false;
  if (!isValidSurface(entry.surface)) return false;
  if (typeof entry.tool !== 'string' || !entry.tool) return false;
  if (typeof entry.reservedAt !== 'number' || !Number.isFinite(entry.reservedAt)) return false;
  if (entry.turnKey !== undefined && typeof entry.turnKey !== 'string') return false;
  if (entry.turnStartedAt !== undefined && (typeof entry.turnStartedAt !== 'number' || !Number.isFinite(entry.turnStartedAt))) return false;
  if (entry.inputId !== undefined && typeof entry.inputId !== 'string') return false;
  if (entry.owner !== undefined && typeof entry.owner !== 'string') return false;
  if (entry.status === 'completed') {
    if (typeof entry.completedAt !== 'number' || !Number.isFinite(entry.completedAt)) return false;
    if (!entry.result || typeof entry.result !== 'object' || !Array.isArray((entry.result as ToolResult).content)) return false;
  }
  return true;
}

function validateLedger(raw: unknown): ReceiptsLedger {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ReceiptLedgerCorruptError('Provider tool receipt ledger root is not an object.');
  }
  const doc = raw as Record<string, unknown>;
  if (doc.version !== RECEIPTS_VERSION) {
    throw new ReceiptLedgerCorruptError(`Unsupported receipt ledger version: ${String(doc.version)}`);
  }
  if (doc.prunedBefore !== undefined && (typeof doc.prunedBefore !== 'number' || !Number.isFinite(doc.prunedBefore) || doc.prunedBefore < 0)) {
    throw new ReceiptLedgerCorruptError('Receipt ledger prunedBefore watermark is invalid.');
  }
  if (!doc.entries || typeof doc.entries !== 'object' || Array.isArray(doc.entries)) {
    throw new ReceiptLedgerCorruptError('Receipt ledger entries map is missing or invalid.');
  }
  const entries: Record<string, ReceiptEntry> = {};
  for (const [key, value] of Object.entries(doc.entries as Record<string, unknown>)) {
    if (!isValidReceiptEntry(value)) {
      throw new ReceiptLedgerCorruptError(`Receipt ledger entry "${key}" is malformed.`);
    }
    entries[key] = value;
  }
  return {
    version: RECEIPTS_VERSION,
    ...(doc.prunedBefore !== undefined ? { prunedBefore: doc.prunedBefore as number } : {}),
    entries
  };
}

function cloneLedger(ledger: ReceiptsLedger): ReceiptsLedger {
  return {
    version: ledger.version,
    ...(ledger.prunedBefore !== undefined ? { prunedBefore: ledger.prunedBefore } : {}),
    entries: { ...ledger.entries }
  };
}

/**
 * Single-flight strict load. Genuine ENOENT yields `null` from `readDurable(..., { strict: true })`
 * and initializes an empty ledger. Any corrupt/unreadable/invalid ledger throws
 * `ReceiptLedgerCorruptError` and never overwrites disk.
 */
async function ensureLoaded(): Promise<ReceiptsLedger> {
  if (cache) return cache;
  if (!loadPromise) {
    const current = (async () => {
      let raw: unknown;
      try {
        raw = await readDurable<unknown>(RECEIPTS_LEDGER, { strict: true });
      } catch (err) {
        throw new ReceiptLedgerCorruptError(err instanceof Error ? err.message : 'Could not read receipt ledger.');
      }
      const loaded = raw === null ? { version: RECEIPTS_VERSION, entries: {} } : validateLedger(raw);
      cache = loaded;
      return loaded;
    })();
    loadPromise = current;
    current.catch(() => {
      if (loadPromise === current) loadPromise = null;
    });
  }
  return loadPromise;
}

/** Serializes every ledger mutation + durable write so concurrent callers never clobber each other. */
async function withLedgerLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = ledgerLock;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  ledgerLock = prev.then(() => gate, () => gate);
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
  }
}

/** Collects every currently active turn across all COS sessions so pruning never evicts a live peer. */
async function collectProtectedTurns(
  callerTurnKey: string,
  callerTurnStartedAt: number,
  extraProtected?: ReadonlySet<string>
): Promise<{ keys: Set<string>; earliestAt: number }> {
  const keys = new Set<string>([callerTurnKey]);
  let earliestAt = callerTurnStartedAt;
  if (extraProtected) {
    for (const k of extraProtected) keys.add(k);
  }
  try {
    const sessions = await indexedSessions();
    for (const s of sessions) {
      if (s.conversationId && s.activeTurnId) {
        keys.add(turnScopeKey({ sessionId: s.id, conversationId: s.conversationId, turnId: s.activeTurnId }));
        const started = s.finishTurn?.turnId === s.activeTurnId ? s.finishTurn.startedAt : undefined;
        if (started !== undefined && Number.isFinite(started)) {
          earliestAt = Math.min(earliestAt, started);
        }
      }
    }
  } catch {
    // Best-effort: caller + reserved + existing extraProtected remain strictly protected.
  }
  return { keys, earliestAt };
}

function entryTurnTime(entry: ReceiptEntry): number {
  return entry.turnStartedAt ?? entry.reservedAt;
}

function entryTurnScope(key: string, entry: ReceiptEntry): string {
  if (entry.turnKey) return entry.turnKey;
  const idx = key.lastIndexOf(':');
  return idx > 0 ? key.slice(0, idx) : key;
}

/**
 * Prunes oldest completed inactive turns monotonically inside a cloned ledger.
 * - Never evicts `reserved` entries.
 * - Never evicts entries belonging to ANY protected turn (caller or competing active session).
 * - Never evicts a turn partially.
 * - Advances `prunedBefore` strictly below all protected/reserved/active turn timestamps.
 */
function pruneLedgerForRoom(
  ledger: ReceiptsLedger,
  maxReceipts: number,
  protectedKeys: ReadonlySet<string>,
  earliestProtectedHint: number
): boolean {
  const keys = Object.keys(ledger.entries);
  if (keys.length < maxReceipts) return true;

  const groups = new Map<string, { keys: string[]; time: number; evictable: boolean }>();
  for (const key of keys) {
    const entry = ledger.entries[key]!;
    const scope = entryTurnScope(key, entry);
    let group = groups.get(scope);
    if (!group) {
      group = { keys: [], time: entryTurnTime(entry), evictable: !protectedKeys.has(scope) };
      groups.set(scope, group);
    }
    group.keys.push(key);
    group.time = Math.min(group.time, entryTurnTime(entry));
    if (entry.status !== 'completed') group.evictable = false;
  }

  let earliestProtected = earliestProtectedHint;
  for (const group of groups.values()) {
    if (!group.evictable) earliestProtected = Math.min(earliestProtected, group.time);
  }

  const candidates = [...groups.values()]
    .filter(g => g.evictable && g.time < earliestProtected)
    .sort((a, b) => a.time - b.time);

  let count = keys.length;
  let prunedBefore = ledger.prunedBefore;
  for (const candidate of candidates) {
    if (count < maxReceipts) break;
    for (const key of candidate.keys) {
      delete ledger.entries[key];
      count -= 1;
    }
    prunedBefore = prunedBefore === undefined ? candidate.time : Math.max(prunedBefore, candidate.time);
  }
  if (prunedBefore !== undefined) ledger.prunedBefore = prunedBefore;
  return count < maxReceipts;
}

function isInPrunedZone(ledger: ReceiptsLedger, turnStartedAt: number | undefined): boolean {
  if (ledger.prunedBefore === undefined) return false;
  if (turnStartedAt === undefined) return true;
  return turnStartedAt <= ledger.prunedBefore;
}

function liveToolContext(setupProfileId: string | null): ToolContext {
  const live = getConfig();
  return {
    ...(setupProfileId ? { setupProfileId } : {}),
    roots: live.roots,
    caps: effectiveCapabilities(live),
    readOnly: live.readOnly,
    privacyScreenshots: live.ui.privacyScreenshots
  };
}

async function buildSurfaceRegistrar(surface: 'core' | 'desktop', contextFactory: () => ToolContext) {
  const base = contextFactory();
  const ctx = surface === 'core' ? withManagedSkills(base) : base;
  const reg = createRegistrar(null, ctx, surface);
  const desktopMod = surface === 'desktop' ? await import('./tools-desktop.js') : null;
  if (surface === 'core') registerCoreTools(reg);
  else desktopMod!.registerDesktopTools(reg);
  registerCodeMode(
    reg,
    async (name, args, parent) => {
      const live = contextFactory();
      const nested = createRegistrar(null, surface === 'core' ? withManagedSkills(live) : live, surface);
      if (surface === 'core') registerCoreTools(nested);
      else (desktopMod ?? await import('./tools-desktop.js')).registerDesktopTools(nested);
      return nested.invokeNested(name, args, parent);
    },
    { windowsDesktop: surface === 'desktop' && process.platform === 'win32', surface }
  );
  return reg;
}

async function verifyAuthority(authority: ProviderToolAuthority): Promise<ProviderToolOutcome | null> {
  if (authority.provider !== 'gemini' || !isGeminiConversationId(authority.conversationId)) {
    return { ok: false, code: 'provider_unsupported', message: 'In-process provider dispatch is only available for non-tunnel Gemini Web sessions.' };
  }
  if (authority.isDecisionChat || authority.isTemporaryPlanner) {
    return { ok: false, code: 'provider_tool_helper_forbidden', message: 'Helper and temporary-planner chats are never permitted to call local tools.' };
  }
  if (authority.isBlocked) {
    return { ok: false, code: 'chat_blocked', message: 'This chat is blocked from running local tools.' };
  }
  if (!authority.isCurrent() || authority.signal?.aborted) {
    return { ok: false, code: 'turn_stopped', message: 'This turn is no longer active or has been stopped.' };
  }
  const session = await getSession(authority.sessionId);
  if (!session || session.conversationId !== authority.conversationId) {
    return { ok: false, code: 'identity_mismatch', message: 'Session binding no longer matches the authorized conversation.' };
  }
  if (authority.requireActiveTurn) {
    if (!session.activeTurnId) {
      return { ok: false, code: 'turn_not_active', message: 'No active turn is recorded for this session.' };
    }
    if (session.activeTurnId !== authority.turnId) {
      return { ok: false, code: 'turn_mismatch', message: 'Requested turnId does not match the active turn.' };
    }
  }
  return null;
}

/** Rejects reusing an existing turn under a different inputId or tab owner. */
function turnBindingMismatch(ledger: ReceiptsLedger, tKey: string, authority: ProviderToolAuthority): boolean {
  for (const [key, entry] of Object.entries(ledger.entries)) {
    if (entryTurnScope(key, entry) !== tKey) continue;
    if ((entry.inputId !== undefined && entry.inputId !== authority.inputId) ||
        (entry.owner !== undefined && entry.owner !== authority.owner)) {
      return true;
    }
  }
  return false;
}

export async function recoverProviderToolResult(
  authority: ProviderToolAuthority,
  callId: string
): Promise<ProviderToolRecovery> {
  if (!CALL_ID_RE.test(callId)) return { status: 'missing' };
  const session = await getSession(authority.sessionId);
  if (!session || session.conversationId !== authority.conversationId) return { status: 'missing' };
  let ledger: ReceiptsLedger;
  try {
    ledger = await ensureLoaded();
  } catch {
    return { status: 'corrupt' };
  }
  const entry = ledger.entries[receiptKey(authority, callId)];
  if (!entry) {
    return isInPrunedZone(ledger, authority.turnStartedAt) ? { status: 'pruned' } : { status: 'missing' };
  }
  if ((entry.inputId !== undefined && entry.inputId !== authority.inputId) ||
      (entry.owner !== undefined && entry.owner !== authority.owner)) {
    return { status: 'missing' };
  }
  if (entry.status === 'completed' && entry.result) {
    return {
      status: 'completed',
      requestId: entry.requestId,
      surface: entry.surface,
      tool: entry.tool,
      result: entry.result,
      completedAt: entry.completedAt ?? entry.reservedAt
    };
  }
  return {
    status: 'uncertain',
    requestId: entry.requestId,
    surface: entry.surface,
    tool: entry.tool,
    reservedAt: entry.reservedAt
  };
}

export async function dispatchProviderTool(
  authority: ProviderToolAuthority,
  request: ProviderToolRequest,
  options: {
    contextFactory?: () => ToolContext;
    maxReceipts?: number;
    persistFn?: (name: string, value: ReceiptsLedger) => Promise<void>;
    protectedTurnKeys?: ReadonlySet<string>;
  } = {}
): Promise<ProviderToolOutcome> {
  const surface: SurfaceId = request.surface ?? 'core';
  if (!isValidSurface(surface)) {
    return { ok: false, code: 'invalid_surface', message: `Unsupported MCP surface: ${String(surface)}` };
  }
  if (typeof request.callId !== 'string' || !CALL_ID_RE.test(request.callId)) {
    return { ok: false, code: 'invalid_call_id', message: 'Tool callId must be 4-128 alphanumeric, underscore, or hyphen characters.' };
  }
  if (typeof request.tool !== 'string' || !request.tool.trim()) {
    return { ok: false, code: 'unknown_tool', message: 'Tool name is required.' };
  }

  const gateError = await verifyAuthority(authority);
  if (gateError) return gateError;

  const tKey = turnScopeKey(authority);
  const key = receiptKey(authority, request.callId);
  const fingerprint = requestFingerprint(surface, request.tool, request.args);
  const setupProfileId = authority.setupProfileId ?? null;
  const contextFactory = options.contextFactory ?? (() => liveToolContext(setupProfileId));
  const maxReceipts = options.maxReceipts ?? MAX_RECEIPTS;
  const writeLedger = options.persistFn ?? ((name, value) => writeDurableNow(name, value));

  // Per-key lock serializes concurrent duplicate callIds across reserve -> execute -> complete,
  // while `withLedgerLock` serializes CoW ledger mutations across different keys/sessions.
  return withKeyLock(key, async () => {
  type ReserveResult =
    | { kind: 'outcome'; outcome: ProviderToolOutcome }
    | { kind: 'run'; requestId: string; registrar: Awaited<ReturnType<typeof buildSurfaceRegistrar>> | null };

  const reserved = await withLedgerLock<ReserveResult>(async () => {
    let current: ReceiptsLedger;
    try {
      current = await ensureLoaded();
    } catch {
      return {
        kind: 'outcome',
        outcome: {
          ok: false,
          code: 'receipt_ledger_corrupt',
          message: 'Provider tool receipt ledger is unreadable or corrupt; refusing execution to prevent duplicate mutations.'
        }
      };
    }

    const existing = current.entries[key];
    if (existing) {
      if ((existing.inputId !== undefined && existing.inputId !== authority.inputId) ||
          (existing.owner !== undefined && existing.owner !== authority.owner)) {
        return {
          kind: 'outcome',
          outcome: { ok: false, code: 'input_mismatch', message: 'This turn/callId is already bound to a different input or tab owner.' }
        };
      }
      if (existing.status === 'reserved') {
        if (existing.fingerprint !== fingerprint) {
          return {
            kind: 'outcome',
            outcome: { ok: false, code: 'call_id_reused_mismatch', message: 'callId was already reserved for a different tool or arguments.' }
          };
        }
        return {
          kind: 'outcome',
          outcome: { ok: false, code: 'operation_uncertain', message: 'Previous execution of this callId has no confirmed completion; refusing to re-run.' }
        };
      }
      if (existing.fingerprint !== fingerprint) {
        return {
          kind: 'outcome',
          outcome: { ok: false, code: 'call_id_reused_mismatch', message: 'callId was already completed for a different tool or arguments.' }
        };
      }
      return {
        kind: 'outcome',
        outcome: {
          ok: true,
          replayed: true,
          requestId: existing.requestId,
          surface: existing.surface,
          tool: existing.tool,
          result: existing.result!,
          completedAt: existing.completedAt ?? existing.reservedAt
        }
      };
    }

    if (turnBindingMismatch(current, tKey, authority)) {
      return {
        kind: 'outcome',
        outcome: { ok: false, code: 'input_mismatch', message: 'This active turn is already bound to a different inputId or tab owner.' }
      };
    }

    // Fail closed if this turn falls within the pruned watermark (missing callId may have already executed).
    if (isInPrunedZone(current, authority.turnStartedAt)) {
      return {
        kind: 'outcome',
        outcome: {
          ok: false,
          code: 'receipt_pruned',
          message: 'Receipts for this turn generation were already pruned; refusing execution to prevent replay.'
        }
      };
    }

    // Validate tool existence BEFORE creating correlation or durable reservation.
    // An unavailable tool is a terminal, non-executed refusal, not a missing
    // receipt. Mixed batches need to recover and stage it alongside real results.
    const registrar = surface === 'plugins' ? null : await buildSurfaceRegistrar(surface, contextFactory);
    const unavailable = registrar !== null && !registrar.registered().includes(request.tool);

    // Re-check live authority right before committing reservation & executing.
    const recheck = await verifyAuthority(authority);
    if (recheck) return { kind: 'outcome', outcome: recheck };

    const observedAt = Date.now();
    const effectiveTurnStart = authority.turnStartedAt ?? observedAt;
    const protectedTurns = await collectProtectedTurns(tKey, effectiveTurnStart, options.protectedTurnKeys);

    // Copy-on-write snapshot: never mutate `cache` until disk write succeeds.
    const next = cloneLedger(current);
    if (!pruneLedgerForRoom(next, maxReceipts, protectedTurns.keys, protectedTurns.earliestAt)) {
      return {
        kind: 'outcome',
        outcome: {
          ok: false,
          code: 'receipt_ledger_full',
          message: 'Provider tool receipt ledger is full of active or reserved entries; refusing execution.'
        }
      };
    }

    const requestId = `gw_${randomUUID()}`;
    if (unavailable) {
      const result: ToolResult = { isError: true, content: [{ type: 'text', text: `UNKNOWN_TOOL: Tool "${request.tool}" is not available on surface "${surface}". No tool was executed.` }] };
      next.entries[key] = {
        status: 'completed', fingerprint, requestId, surface, tool: request.tool,
        reservedAt: observedAt, turnKey: tKey, turnStartedAt: effectiveTurnStart,
        inputId: authority.inputId, owner: authority.owner, completedAt: observedAt, result
      };
      try { await writeLedger(RECEIPTS_LEDGER, next); }
      catch { return { kind: 'outcome', outcome: { ok: false, code: 'receipt_persist_failed', message: 'Could not persist the non-executed tool refusal.' } }; }
      cache = next;
      return { kind: 'outcome', outcome: { ok: true, replayed: false, requestId, surface, tool: request.tool, result, completedAt: observedAt } };
    }
    next.entries[key] = {
      status: 'reserved',
      fingerprint,
      requestId,
      surface,
      tool: request.tool,
      reservedAt: observedAt,
      turnKey: tKey,
      turnStartedAt: effectiveTurnStart,
      inputId: authority.inputId,
      owner: authority.owner
    };

    try {
      await writeLedger(RECEIPTS_LEDGER, next);
    } catch {
      // `cache` was NEVER modified — zero rollback needed, zero impact on concurrent callers.
      return {
        kind: 'outcome',
        outcome: { ok: false, code: 'receipt_persist_failed', message: 'Could not persist durable tool reservation before execution.' }
      };
    }
    cache = next;

    const correlation = observeRequestCorrelation({
      requestId,
      conversationId: authority.conversationId,
      sessionId: authority.sessionId,
      messageId: authority.turnId,
      tool: request.tool,
      observedAt
    });
    if (correlation === 'refused') {
      return {
        kind: 'outcome',
        outcome: { ok: false, code: 'correlation_refused', message: 'Could not bind trusted request correlation.' }
      };
    }
    recordRequestPageTurn(requestId, authority.sessionId, authority.conversationId, authority.turnId);

    return { kind: 'run', requestId, registrar };
  });

  if (reserved.kind === 'outcome') return reserved.outcome;

  // The durable reservation involved asynchronous disk writes. The exact
  // session/turn may have ended or rebound while those writes were pending.
  // Revalidate the owner again before the first possible tool side effect;
  // the synchronous Stop/abort fence still closes the final admission edge.
  const finalAuthorityError = await verifyAuthority(authority);
  if (finalAuthorityError || !authority.isCurrent() || authority.signal?.aborted) {
    await withLedgerLock(async () => {
      if (!cache) return;
      const entry = cache.entries[key];
      if (!entry || entry.status !== 'reserved' || entry.requestId !== reserved.requestId) return;
      const next = cloneLedger(cache);
      delete next.entries[key];
      try {
        await writeLedger(RECEIPTS_LEDGER, next);
        cache = next;
      } catch {
        // Keep reserved entry intact if disk write fails.
      }
    });
    return finalAuthorityError ?? { ok: false, code: 'turn_stopped', message: 'Turn stopped before tool execution started.' };
  }

  let result: ToolResult | null;
  if (surface === 'plugins') {
    result = await invokePluginTool(request.tool, request.args, authority.owner, reserved.requestId, setupProfileId, authority.signal);
    if (result === null) {
      // null is the plugin registry's definitive unavailable result. Finish
      // the existing reservation with an error, never erase its custody.
      result = { isError: true, content: [{ type: 'text', text: `UNKNOWN_TOOL: Plugin tool "${request.tool}" is not available. No tool was executed.` }] };
    }
  } else {
    result = await reserved.registrar!.invoke(request.tool, request.args, authority.owner, reserved.requestId, setupProfileId, authority.signal);
  }

  const completedAt = Date.now();
  // Phase 2 (under global ledger lock): persist completion using CoW snapshot.
  return withLedgerLock<ProviderToolOutcome>(async () => {
    const current = cache;
    const entry = current?.entries[key];
    if (!current || !entry || entry.requestId !== reserved.requestId) {
      return { ok: false, code: 'receipt_persist_failed', message: 'Reservation disappeared before completion could be persisted.' };
    }
    const next = cloneLedger(current);
    next.entries[key] = {
      ...entry,
      status: 'completed',
      completedAt,
      result
    };
    try {
      await writeLedger(RECEIPTS_LEDGER, next);
    } catch {
      // `cache` keeps the already-persisted `reserved` entry — never rolls back other callers.
      return { ok: false, code: 'receipt_persist_failed', message: 'Tool ran, but saving its durable receipt failed; refusing automatic retry.' };
    }
    cache = next;
    return {
      ok: true,
      replayed: false,
      requestId: reserved.requestId,
      surface,
      tool: request.tool,
      result,
      completedAt
    };
  });
  });
}
