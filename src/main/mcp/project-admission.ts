import { WINDOWS_COMPUTER_READ_METHODS } from '../../shared/windows-computer.js';
import { BROWSER_READ_TOOLS } from '../../shared/browser-control.js';
import { hasRestrictedProjectPermissions, projectPermissionMode } from '../projects.js';
import { getSession } from '../session/store.js';
import type { SurfaceId } from './surfaces.js';
import type { CallCaller } from './call-context.js';

/**
 * The project-local read-plus-plugins profile is intentionally a deny layer, not a second
 * capability system. Plugins stay available; Core/Desktop operations that can mutate the
 * computer are refused before their handler runs.
 *
 * Keep this conservative: an unknown Core/Desktop tool is treated as potentially mutating
 * until it is explicitly classified read-only here.
 */
const PROJECT_SAFE_CORE_TOOLS = new Set([
  'read',
  'view_image',
  'find',
  'update_plan',
  'agents',
  'session_finish'
]);
const PROJECT_SAFE_DESKTOP_TOOLS = new Set([
  ...WINDOWS_COMPUTER_READ_METHODS,
  ...BROWSER_READ_TOOLS.filter(name => name !== 'browser_tabs'),
  'read_clipboard',
  'observe'
]);

function projectToolMayMutate(surface: SurfaceId, name: string, args: unknown): boolean {
  if (surface === 'plugins') return false;
  if (surface === 'core') return !PROJECT_SAFE_CORE_TOOLS.has(name);
  if (name === 'browser_tabs') {
    return !args || typeof args !== 'object' || Array.isArray(args) ||
      (args as { action?: unknown }).action !== 'list';
  }
  return !PROJECT_SAFE_DESKTOP_TOOLS.has(name);
}

export async function projectPolicyNeedsIdentity(surface: SurfaceId, name: string, args: unknown): Promise<boolean> {
  return projectToolMayMutate(surface, name, args) && await hasRestrictedProjectPermissions().catch(() => true);
}

export async function projectAdmission(surface: SurfaceId, name: string, args: unknown, caller: CallCaller): Promise<{ projectIdentityRefusal: string | null; projectPolicyRefusal: string | null }> {
  // Recheck project policy at the final admission fence. The user may have changed a
  // project's mode while this call was waiting on browser/session evidence.
  const projectMutation = projectToolMayMutate(surface, name, args);
  const projectRestrictionsLive = projectMutation
    ? await hasRestrictedProjectPermissions().catch(() => true)
    : false;
  const projectSession = projectMutation && caller.sessionId
    ? await getSession(caller.sessionId).catch(() => null)
    : null;
  const projectMode = projectMutation && projectSession?.projectId
    ? await projectPermissionMode(projectSession.projectId).catch(() => 'read-plus-plugins' as const)
    : 'inherit' as const;
  // This layer only restricts the upstream admission policy. Missing session
  // metadata fails closed when a restriction exists or the catalog is unreadable.
  // A positively conflicting conversation is never a valid project identity.
  const projectIdentityRefusal = projectMutation && (
    (projectRestrictionsLive && (!caller.sessionId || !projectSession || !caller.conversationId)) ||
    (!!projectSession && !!caller.conversationId && projectSession.conversationId !== caller.conversationId))
    ? 'PROJECT_IDENTITY_REQUIRED: a local project has restricted permissions, so this potentially mutating tool requires exact chat/project identity. No local mutation ran. Restore the browser companion connection and retry.'
    : null;
  const projectPolicyRefusal = projectMode === 'read-plus-plugins'
    ? 'PROJECT_PERMISSION_DENIED: ' + name + ' is blocked because this local project is restricted to Read + Plugins. Reading and external Plugins remain available, but local file changes, commands and Desktop input are disabled for this project.'
    : null;
  return { projectIdentityRefusal, projectPolicyRefusal };
}
