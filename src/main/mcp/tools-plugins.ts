import type { McpServer } from '@modelcontextprotocol/server';
import type { PluginToolSchema } from '../../shared/plugin-refresh.js';
import { pluginManager, type PluginCallProgress } from '../plugins/manager.js';
import { getConfig } from '../config.js';
import { noteOutcome, currentCaller, currentCall, noteReviewResponseContent } from './call-context.js';
import { inboundRequestId, inboundProviderRequest } from './inbound.js';
import { pluginSchemaFingerprint } from '../plugin-refresh.js';
import { logInfo } from '../logger.js';
import { dispatch, fail, reviewerRefusal, type ToolResult } from './kernel.js';
import { canAddCodeMode, codeModeDeclaration, codeModeHandler } from './code-mode-tool.js';
import { toolSchemaJson } from './tool-declarations.js';
import { codeModeSchema } from './code-mode-runtime.js';

/** Shared by direct and nested plugin calls; the manager remains schema/admission authority. */
async function runPluginTool(name: string, args: unknown,
  onProgress?: (progress: PluginCallProgress) => void): Promise<ToolResult> {
  if (getConfig().readOnly) return pluginManager.redactResult(fail('TOOL_DISABLED: external plugins are unavailable while CoS read-only mode is on.')) as ToolResult;
  // The Goal step reviewer only reads (#1832): a plugin tool its plugin did not mark read-only is refused.
  const refused = reviewerRefusal(name, pluginManager.tools().find(tool => tool.name === name)?.annotations?.readOnlyHint === true);
  if (refused) return refused;
  if (!args || typeof args !== 'object' || Array.isArray(args)) return fail('INVALID_ARGUMENTS: plugin arguments must be an object.');
  const call = currentCall();
  return await pluginManager.call(name, args as Record<string, unknown>, noteOutcome, progress => {
    // The live COS activity feed uses the *reported* phase, never inferred
    // percentage completion. The closure retains the call context even when
    // the SDK invokes onprogress from its transport's own async context.
    if (call?.activity && progress.message)
      call.activity.title = `${name}: ${progress.message.slice(0, 160)}`;
    onProgress?.(progress);
  },
    currentCaller().conversationId, currentCaller().requestId) as ToolResult;
}

/**
 * Invokes an external plugin tool (or plugins code-mode `exec`) through the canonical
 * `dispatch()` kernel without an HTTP MCP socket, for non-tunnel providers like Gemini Web.
 */
export async function invokePluginTool(
  name: string,
  args: unknown,
  transportKey: string | null,
  requestId: string | null,
  setupProfileId: string | null = null,
  signal?: AbortSignal
): Promise<ToolResult | null> {
  const tools = pluginManager.tools();
  const codeMode = canAddCodeMode(tools);
  // A real upstream exec disables synthetic code mode, not the upstream tool.
  if (!(name === 'exec' && codeMode) && !tools.some(item => item.name === name)) return null;
  const runCode = codeMode
    ? codeModeHandler(
      () => tools.map(tool => ({ name: tool.name, description: tool.description ?? '' })),
      (childName, childArgs, parent) => dispatch(childName, childArgs, parent.caller.transportKey, parent.caller.requestId, 'plugins', () => runPluginTool(childName, childArgs), parent),
      { surface: 'plugins' }
    )
    : null;
  return dispatch(name, args ?? {}, transportKey, requestId, 'plugins', async () => {
    if (name === 'exec' && runCode) {
      const refused = reviewerRefusal('exec', false);
      if (refused) return refused;
      const parsed = codeModeSchema.safeParse(args);
      return pluginManager.redactResult(parsed.success ? await runCode(parsed.data) : fail('INVALID_ARGUMENTS: exec requires a code string.')) as ToolResult;
    }
    return runPluginTool(name, args ?? {});
  }, undefined, setupProfileId, signal);
}

/** Raw SDK handlers keep external JSON Schema intact (including refs and output schemas).
 * Only the new surface uses them; Core/Desktop retain their existing registrar unchanged.
 * Admission is checked by the manager on every call, including stale cached tool names.
 */
export function registerPluginTools(server: McpServer, setupProfileId: string | null = null): PluginToolSchema[] {
  const tools = pluginManager.tools();
  const codeMode = canAddCodeMode(tools);
  const declaration = codeModeDeclaration();
  const runCode = codeModeHandler(() => tools.map(tool => ({ name: tool.name, description: tool.description ?? '' })),
    (name, args, parent) => dispatch(name, args, parent.caller.transportKey, parent.caller.requestId, 'plugins', () => runPluginTool(name, args), parent),
    { surface: 'plugins' });
  if (codeMode) tools.push({ name: 'exec', title: declaration.title, description: declaration.description,
    inputSchema: toolSchemaJson(codeModeSchema) as (typeof tools)[number]['inputSchema'], annotations: declaration.annotations });
  const declarations = tools.map(tool => ({ ...tool, description: tool.description ?? '' }));
  server.server.setRequestHandler('tools/list', async () => {
    // The handler's actual response, not a publication preview or proof of
    // provider registration. No schema contents, names or credentials in logs.
    if (inboundProviderRequest()) logInfo(`plugin tools/list served schema=${pluginSchemaFingerprint(declarations).slice(0, 12)} tools=${tools.length} catalogBytes=${Buffer.byteLength(JSON.stringify(tools))}`);
    return { tools };
  });
  server.server.setRequestHandler('tools/call', async (request, context) => {
    const tool = tools.find(item => item.name === request.params.name);
    const result = await dispatch(request.params.name, request.params.arguments ?? {}, context.sessionId ?? null,
      inboundRequestId(), 'plugins', async () => {
        if (request.params.name === 'exec' && codeMode) {
          const refused = reviewerRefusal('exec', false);
          if (refused) return refused;
          const parsed = codeModeSchema.safeParse(request.params.arguments);
          return pluginManager.redactResult(parsed.success ? await runCode(parsed.data) : fail('INVALID_ARGUMENTS: exec requires a code string.')) as ToolResult;
        }
        const token = request.params._meta?.progressToken;
        return runPluginTool(request.params.name, request.params.arguments ?? {},
          typeof token === 'string' || typeof token === 'number'
            ? progress => { void server.server.notification({ method: 'notifications/progress',
              params: { progressToken: token, progress: progress.progress,
                ...(progress.total === undefined ? {} : { total: progress.total }),
                ...(progress.message === undefined ? {} : { message: progress.message }),
              } }).catch(() => undefined); }
            : undefined);
      }, undefined, setupProfileId);
    const projected = server.server.projectCallToolResult(result, tool?.outputSchema);
    if (request.params.name.startsWith('photoshop_guard_'))
      noteReviewResponseContent(result, projected.content);
    return projected;
  });
  return declarations;
}
