import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultConfig, getConfig, initConfigPath, saveConfig } from '../src/main/config.js';
import { initDurableStore } from '../src/main/durable.js';
import { createSession, initSessionStore, resetSessionStoreForTests } from '../src/main/session/store.js';
import { goalBackendFor, goalProgressFor, resetGoalStateForTests, startGoalDraft } from '../src/main/goal.js';
import { resetInputForTests } from '../src/main/session/input.js';

const GEMINI_CID = 'gemini-c8e5214e85ee3824';
const CHATGPT_CID = '6761f1a2-0c5e-4d3b-9a77-2f6c1d0e8b44';

let tmpDir = '';

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cos-gemini-goal-'));
  initConfigPath(path.join(tmpDir, 'config.json'));
  const cfg = defaultConfig();
  cfg.goal.backend = 'chatgpt';
  cfg.goal.loopBackend = 'chatgpt';
  await saveConfig(cfg);
  initDurableStore(tmpDir);
  resetSessionStoreForTests();
  resetGoalStateForTests();
  resetInputForTests();
  initSessionStore(tmpDir);
});

afterEach(async () => {
  resetGoalStateForTests();
  resetInputForTests();
  resetSessionStoreForTests();
  await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
});

describe('Gemini Goal/Loop backend isolation', () => {
  it('routes Gemini executor sessions to Gemini helper instead of silently calling ChatGPT', async () => {
    expect(goalBackendFor('goal', GEMINI_CID)).toBe('gemini');
    expect(goalBackendFor('loop', GEMINI_CID)).toBe('gemini');
    expect(goalBackendFor('goal', CHATGPT_CID)).toBe('chatgpt');
    expect(goalBackendFor('loop', CHATGPT_CID)).toBe('chatgpt');

    const progress = goalProgressFor('goal', null, GEMINI_CID);
    expect(progress.backend).toBe('gemini');
    expect(progress.model).toBe('Gemini Web');

    // Explicit API or offline templates stay honored even on Gemini sessions.
    const cfg = getConfig();
    await saveConfig({ ...cfg, goal: { ...cfg.goal, backend: 'api', loopBackend: 'api' } });
    expect(goalBackendFor('goal', GEMINI_CID)).toBe('api');
    expect(goalBackendFor('loop', GEMINI_CID)).toBe('api');
  });

  it('starts a Gemini Goal draft without touching ChatGPT helper selection', async () => {
    const session = await createSession({
      reservedId: 'gemini-goal-s1',
      conversationId: GEMINI_CID,
      provider: 'gemini',
      origin: { kind: 'desktop', fromSessionId: null, agentId: null, task: '' }
    });
    const draft = startGoalDraft({
      sessionId: session.id,
      conversationId: GEMINI_CID,
      turnId: 'r_goal_turn_1',
      clientId: 'tab-gemini-1',
      deferStart: true
    });
    expect(draft.backend).toBe('gemini');
    expect(draft.model).toBe('Gemini Web');
  });

  it('allows explicit global gemini backend in config persistence', async () => {
    const cfg = getConfig();
    await saveConfig({ ...cfg, goal: { ...cfg.goal, backend: 'gemini', loopBackend: 'gemini' } });
    expect(goalBackendFor('goal')).toBe('gemini');
    expect(goalBackendFor('loop')).toBe('gemini');
  });
});
