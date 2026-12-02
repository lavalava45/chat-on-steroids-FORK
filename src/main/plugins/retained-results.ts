import type { CallToolResult } from '@modelcontextprotocol/client';

/** An oversized producer response is a tool error, not a broken MCP transport.
 * Keep the original diagnostic/metadata intact and advertise only validated
 * producer-owned recovery handles. Never execute or infer follow-up arguments. */
export function withRetainedResultGuidance(result: CallToolResult): CallToolResult {
  if (result.isError !== true) return result;
  const blocks = result.content.filter(block => block.type === 'text');
  if (blocks.length !== 1 || blocks[0]!.type !== 'text' || blocks[0]!.text.length > 250_000) return result;
  let diagnostic: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(blocks[0]!.text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return result;
    diagnostic = parsed as Record<string, unknown>;
  } catch { return result; }
  const error = diagnostic.error;
  if (!error || typeof error !== 'object' || Array.isArray(error)) return result;
  const row = error as Record<string, unknown>;
  const details = row.details;
  if (row.code !== 'resource_constraint' || !details || typeof details !== 'object' || Array.isArray(details)) return result;
  const limits = (details as Record<string, unknown>).reported_limits;
  if (!limits || typeof limits !== 'object' || Array.isArray(limits)) return result;
  const retained = limits as Record<string, unknown>;
  const reference = retained.evidence_reference;
  const continuation = retained.continuation;
  const lines = ['PLUGIN_RETAINED_RESULT: The provider retained the result but it exceeded its own transport budget.',
    'Do not restart the plugin or repeat the original operation. Use this SAME MCP connection to inspect retained evidence.',
  ];
  if (typeof reference === 'string' && reference.length <= 500)
    lines.push('Retained evidence reference: ' + reference);
  if (continuation && typeof continuation === 'object' && !Array.isArray(continuation)) {
    const next = continuation as Record<string, unknown>;
    if (next.name === 'inspect_analysis_view' && next.arguments
      && typeof next.arguments === 'object' && !Array.isArray(next.arguments))
      lines.push('Producer continuation: inspect_analysis_view with the supplied details.reported_limits.continuation.arguments, followed by next_offset pages.');
  }
  lines.push('Alternatives if available: get_evidence_bundle(detail="summary") or export_evidence_bundle. Never infer that transport truncation erased the provider session.');
  return { ...result, content: [...result.content, { type: 'text', text: lines.join('\n') }] };
}
