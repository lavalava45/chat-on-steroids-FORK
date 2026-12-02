/**
 * Trusted completion evidence at a Goal decision boundary.
 *
 * Only FIRST-PARTY, explicitly registered adapters may interpret exact MCP
 * results. Tool text, arguments, assistant prose and nested summaries never
 * register an adapter or become helper instructions. A tool's success is not
 * itself proof that the user's WHOLE task is complete.
 */
import type { SessionEvent } from '../shared/session.js';
import { parsePatchText } from './codex/apply-patch/parser.js';

export type GoalCompletionState = 'work_remaining' | 'blocked' | null;
type ToolEvent = Extract<SessionEvent, { kind: 'tool_call' }>;
type ReceiptOutcome = 'ok' | 'tool_rejected';

export interface GoalCompletionEvidenceAdapter {
  /** Exact, first-party configured MCP tool IDs, including any transport prefix. */
  readonly tools: readonly string[];
  /** Interpret one complete, JSON-object receipt; null means no authoritative claim. */
  interpret(receipt: Readonly<Record<string, unknown>>, outcome: ReceiptOutcome): Exclude<GoalCompletionState, null> | null;
}

/** Bounded JSON envelope decoding; never recursively search arbitrary tool output. */
function receiptObject(raw: string): Readonly<Record<string, unknown>> | null {
  if (!raw.trim() || raw.length > 65_536) return null;
  let value: unknown = raw;
  for (let depth = 0; depth < 3; depth++) {
    if (typeof value === 'string') {
      try { value = JSON.parse(value); } catch { return null; }
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const row = value as Record<string, unknown>;
    if (Array.isArray(row.content) && row.content.length === 1) {
      const item = row.content[0];
      if (!item || typeof item !== 'object' || item.type !== 'text' || typeof item.text !== 'string') return null;
      value = item.text;
    } else if (typeof row.text === 'string' && Object.keys(row).length === 1) value = row.text;
    else return row;
  }
  return null;
}

/** No state is inferred when ownership or the receipt cannot be verified. */
export function goalCompletionEvidence(
  events: readonly ToolEvent[], conversationId: string, turnId: string,
  adapters: readonly GoalCompletionEvidenceAdapter[]
): GoalCompletionState {
  if (!conversationId || !turnId || !adapters.length) return null;
  let state: GoalCompletionState = null;
  for (const event of [...events].sort((a, b) => a.seq - b.seq)) {
    const call = event.call;
    if (event.source !== 'mcp' || event.turnId !== turnId || call.conversationId !== conversationId ||
        call.attribution !== 'request_id' || call.attributionMethod !== 'request_id' ||
        typeof call.requestId !== 'string' || !call.requestId ||
        (call.outcome !== 'ok' && call.outcome !== 'tool_rejected') ||
        call.result.truncated || typeof call.result.text !== 'string') continue;
    const matching = adapters.filter(adapter => adapter.tools.includes(call.tool));
    if (!matching.length) continue;
    const receipt = receiptObject(call.result.text);
    if (!receipt) continue;
    for (const adapter of matching) {
      let interpreted: GoalCompletionState;
      try { interpreted = adapter.interpret(receipt, call.outcome); } catch { continue; }
      if (interpreted === 'blocked') state = 'blocked';
      else if (interpreted === 'work_remaining' && state === null) state = 'work_remaining';
    }
  }
  // A successful tool call, saved checkpoint or neutral receipt cannot clear an
  // earlier whole-task debt. Only the Goal's separate trusted completion contract can.
  return state;
}

/**
 * An intentionally narrow, built-in Goal check. Unlike the extension-point
 * adapters, these observations come from the recorder's own *Core* execution
 * outcomes, not from text supplied by an MCP server or the model.
 *
 * A complete non-zero test command is evidence that verification failed, NOT
 * evidence that the user's whole objective is incomplete. The gate only asks
 * Goal to reconsider STOP. A later successful run of the exact same test
 * command supersedes its earlier failure within this one source turn.
 */
function nativeTestCommand(args: ToolEvent['call']['args']): { command: string; directory: string | null } | null {
  if (args.truncated || args.text.length > 2048) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(args.text); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const entry = parsed as Record<string, unknown>;
  if (typeof entry.cmd !== 'string' || entry.cmds !== undefined || entry.cmd.length > 512) return null;
  const command = entry.cmd.trim().replace(/\s+/g, ' ');
  // No shell pipelines, redirections, command substitution, chained commands,
  // arbitrary scripts or guessed test intent. This is classification only; the
  // authoritative status is the Core tool's recorded process exit.
  if (!/^[\w./:\\= +@-]+$/.test(command)) return null;
  if (!/^(?:npm(?:\.cmd)? (?:test|run (?:test(?::[\w-]+)?|verify(?::[\w-]+)?|typecheck|lint))(?: |$)|(?:npx |npm exec -- )?(?:vitest run|jest|pytest)(?: |$)|python(?:3)? -m pytest(?: |$)|cargo test(?: |$)|go test(?: |$)|dotnet test(?: |$))/.test(command)) return null;
  return { command: entry.cmd.trim(), directory: typeof entry.workdir === 'string' && /^(?:[a-zA-Z]:[\\/]|\/)/.test(entry.workdir) ? entry.workdir : null };
}

function coreExecutionStatus(call: ToolEvent['call']): 'failed' | 'passed' | null {
  // Detached processes are not done until their exact completion event is
  // durably filed. In particular, an initial 'ok' with a session id is NOT a
  // passed test. A null exit code is never a success receipt.
  if (call.process) {
    const process = call.process;
    if (call.outcome !== 'ok' || process.completedAt === undefined || process.exitCode === null || process.exitCode === undefined) return null;
    return process.exitCode === 0 || process.benignExit === true ? 'passed' : 'failed';
  }
  if (call.outcome === 'process_exit_nonzero') return 'failed';
  if (call.outcome === 'ok') return 'passed';
  return null;
}

/** A changed context can repair a rejected preflight without changing the intended
 * edit. Keep every changed line, operation, absolute path, move destination and
 * explicit hunk anchor; never equate two arbitrary patches to the same file. */
function nativePatchIdentity(args: ToolEvent['call']['args']): { exact: string; edit: string } | null {
  if (args.truncated) return null;
  try {
    const { patch } = JSON.parse(args.text);
    if (typeof patch !== 'string') return null;
    const parsed = parsePatchText(patch, 'strict');
    const absolute = (target: string) => /^(?:[a-zA-Z]:[\\/]|\/)/.test(target);
    if (parsed.environmentId !== null || !parsed.hunks.length || parsed.hunks.some(hunk =>
      !absolute(hunk.path) || (hunk.kind === 'update_file' && hunk.movePath !== null && !absolute(hunk.movePath)))) return null;
    const edit = parsed.hunks.map(hunk => hunk.kind !== 'update_file' ? hunk : {
      ...hunk, chunks: hunk.chunks.map(chunk => {
        const oldContext = new Set(chunk.contextLineIndices.map(([old]) => old));
        const newContext = new Set(chunk.contextLineIndices.map(([, next]) => next));
        return { anchor: chunk.changeContext, eof: chunk.isEndOfFile,
          old: chunk.oldLines.filter((_, index) => !oldContext.has(index)),
          next: chunk.newLines.filter((_, index) => !newContext.has(index)) };
      })
    });
    return { exact: patch, edit: JSON.stringify(edit) };
  } catch { return null; }
}

export function nativeGoalCompletionEvidence(
  events: readonly ToolEvent[], conversationId: string, turnId: string
): GoalCompletionState {
  if (!conversationId || !turnId) return null;
  const tests = new Map<string, 'failed' | 'passed'>();
  const patches = new Map<string, { preflightEdit: string | null }>();
  for (const event of [...events].sort((a, b) => a.seq - b.seq)) {
    const call = event.call;
    if (event.source !== 'mcp' || event.turnId !== turnId || call.conversationId !== conversationId ||
        call.attribution !== 'request_id' || call.attributionMethod !== 'request_id' ||
        typeof call.requestId !== 'string' || !call.requestId) continue;

    if (call.tool === 'exec_command') {
      const command = nativeTestCommand(call.args);
      if (!command) continue;
      const status = coreExecutionStatus(call);
      // A missing/relative directory cannot prove that a later pass tested the same repository.
      if (status) tests.set(JSON.stringify([command.command, command.directory ?? event.seq]), status);
    } else if (call.tool === 'apply_patch') {
      const identity = nativePatchIdentity(call.args);
      const key = identity?.exact ?? 'unknown:' + event.seq;
      if (call.outcome === 'tool_rejected' || call.outcome === 'tool_execution_error' || call.outcome === 'tool_internal_error') {
        // Only the Core handler's complete pre-execution verification refusal
        // permits changed-context reconciliation. Other failures may have mutated
        // files, and retain the exact-patch-only rule.
        const preflight = call.outcome === 'tool_rejected' && !call.result.truncated &&
          call.result.text.startsWith('apply_patch verification failed:');
        const previous = patches.get(key);
        patches.set(key, { preflightEdit: preflight && (!previous || previous.preflightEdit !== null) ? identity?.edit ?? null : null });
      } else if (call.outcome === 'ok' && identity) {
        patches.delete(key);
        for (const [failedKey, failure] of patches) {
          if (failure.preflightEdit === identity.edit) patches.delete(failedKey);
        }
      }
    }
  }
  if (patches.size) return 'blocked';
  return [...tests.values()].includes('failed') ? 'work_remaining' : null;
}

/** Data-only, host-authored instructions. Raw receipts are never sent to the helper. */
export function goalCompletionConstraint(state: GoalCompletionState): string | null {
  if (state === 'work_remaining') return 'Verified evidence from a trusted tool in this exact turn shows unfinished work. A successful tool call or an assistant statement is not proof that the entire user objective is complete. Request one specific, safe next step within the existing objective. If none is safe, report the blocker instead of repeating work. Do not call tools in this decision helper.';
  if (state === 'blocked') return 'Verified evidence from a trusted tool in this exact turn reports a blocked or uncertain operation. Do not replay mutations or claim the task is complete. Request only safe reconciliation or a concrete actionable blocker, preserving the user Stop and operation ownership. Do not call tools in this decision helper.';
  return null;
}

export function goalCompletionContradictsStop(state: GoalCompletionState, action: string): boolean {
  return state !== null && action === 'stop';
}
