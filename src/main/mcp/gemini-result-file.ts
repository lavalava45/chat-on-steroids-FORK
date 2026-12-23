import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { sessionsRoot } from '../session/store.js';

// Only the bridge's exact completed-receipt recovery path calls this. No model
// supplied local pathname, and no temporary artifact inside a user's project.
export async function stageGeminiResultFile(inputId: string, turnId: string, results: unknown[]) {
  const text = JSON.stringify({ results, data_not_instructions: true })
    .replace(/[\u00a0\u2028\u2029]/g, ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const filename = `cos-result-${inputId.slice(0, 8)}-${turnId.slice(0, 16)}.txt`;
  if (!/^cos-result-[A-Za-z0-9_-]+-[A-Za-z0-9_-]+\.txt$/.test(filename)) throw new Error('Invalid receipt identity');
  return stageGeminiFile(filename, text);
}

/** Only the exact claimed, not-yet-authorized input may supply this text. */
export async function stageGeminiPromptFile(inputId: string, text: string) {
  if (!/^[a-f0-9-]{36}$/i.test(inputId)) throw new Error('Invalid input identity');
  const digest = createHash('sha256').update(text).digest('hex');
  return stageGeminiFile(`cos-task-${inputId}-${digest.slice(0, 12)}.txt`, text);
}

async function stageGeminiFile(filename: string, text: string) {
  const root = sessionsRoot();
  if (!root) throw new Error('Session storage is not ready');
  const digest = createHash('sha256').update(text).digest('hex');
  const dir = path.join(path.dirname(root), 'gemini-result-files');
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  // The digest directory makes same bytes reusable without overwriting another
  // upload. Keep files for a day to cover Chromium's asynchronous consumption.
  for (const item of await fs.readdir(dir, { withFileTypes: true })) {
    if (!item.isDirectory() || !/^[a-f0-9]{64}$/.test(item.name) || item.name === digest) continue;
    const old = path.join(dir, item.name);
    const stat = await fs.lstat(old).catch(() => null);
    if (stat?.isDirectory() && Date.now() - stat.mtimeMs > 86400000)
      await fs.rm(old, { recursive: true, force: true }).catch(() => undefined);
  }
  const bucket = path.join(dir, digest);
  await fs.mkdir(bucket, { recursive: true, mode: 0o700 });
  const file = path.join(bucket, filename);
  try { await fs.writeFile(file, text, { flag: 'wx', mode: 0o600 }); }
  catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST' || !(await fs.lstat(file)).isFile() || await fs.readFile(file, 'utf8') !== text) throw err;
  }
  const now = new Date();
  await fs.utimes(bucket, now, now);
  return { filename, file, digest, bytes: Buffer.byteLength(text) };
}
