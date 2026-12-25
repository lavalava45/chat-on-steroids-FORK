import { promises as fs, createReadStream } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { sessionsRoot } from '../session/store.js';
import { copyInputAttachmentForUpload } from '../session/input-attachments.js';
import { validateInputImages } from '../session/input-images.js';
import type { InputAttachment, InputImage } from '../../shared/input.js';

const RETENTION_MS = 24 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 15 * 60 * 1000;
const DIGEST = /^[a-f0-9]{64}$/;
const ARTIFACT = /^(?:cos-task-[a-f0-9-]{36}-[a-f0-9]{12}|cos-result-[A-Za-z0-9_-]+-[A-Za-z0-9_-]+)\.txt$/i;
const TRANSPORT_STAGE = /\.stage-[a-f0-9-]{36}$/i;

// Staging and maintenance share one filesystem owner. A sweep must not unlink
// the file between validating a reused artifact and renewing its upload grace.
let filesTail: Promise<unknown> = Promise.resolve();
function withFiles<T>(operation: () => Promise<T>): Promise<T> {
  const next = filesTail.then(operation);
  filesTail = next.catch(() => undefined);
  return next;
}

function artifactDir(): string | null {
  const root = sessionsRoot();
  return root ? path.join(path.dirname(root), 'gemini-result-files') : null;
}

async function statIfPresent(file: string) {
  try { return await fs.lstat(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

let scheduledDir: string | null = null;
let nextSweepAt = 0;
/** Called on app startup, the existing maintenance tick and system resume.
 * The files are disposable transport copies, not the durable input/receipt
 * store. Every native upload stages the exact bytes again, so a recovered
 * request can recreate an expired copy without re-executing a tool. */
export function maintainGeminiFiles(now = Date.now()): Promise<void> {
  const dir = artifactDir();
  if (!dir) return Promise.resolve();
  if (dir === scheduledDir && now < nextSweepAt) return Promise.resolve();
  scheduledDir = dir;
  nextSweepAt = now + SWEEP_INTERVAL_MS;
  return withFiles(async () => {
    if (!(await statIfPresent(dir))?.isDirectory()) return;
    let failed = false;
    for (const item of await fs.readdir(dir, { withFileTypes: true })) {
      if (!item.isDirectory() || !DIGEST.test(item.name)) continue;
      const bucket = path.join(dir, item.name);
      try {
        if (!(await statIfPresent(bucket))?.isDirectory()) continue;
        for (const entry of await fs.readdir(bucket, { withFileTypes: true })) {
          if (!entry.isFile() || !(ARTIFACT.test(entry.name.replace(TRANSPORT_STAGE, '')) || /^cos-user-[a-f0-9-]{36}-[0-9]+-[^\/\\]+$/i.test(entry.name))) continue;
          const file = path.join(bucket, entry.name);
          try {
            const stat = await statIfPresent(file);
            if (stat?.isFile() && now - stat.mtimeMs >= RETENTION_MS) await fs.unlink(file);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') failed = true;
          }
        }
        // Never recursively remove a bucket: unknown files and links are not ours.
        await fs.rmdir(bucket).catch(error => {
          if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? '')) failed = true;
        });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') failed = true;
      }
    }
    if (failed) throw new Error('Gemini attachment cleanup incomplete');
  });
}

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
  const dir = artifactDir();
  if (!dir) throw new Error('Session storage is not ready');
  const digest = createHash('sha256').update(text).digest('hex');
  return withFiles(async () => {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    if (!(await fs.lstat(dir)).isDirectory()) throw new Error('Invalid artifact directory');
    const bucket = path.join(dir, digest);
    await fs.mkdir(bucket, { recursive: true, mode: 0o700 });
    if (!(await fs.lstat(bucket)).isDirectory()) throw new Error('Invalid artifact bucket');
    const file = path.join(bucket, filename);
    // Publish only complete bytes. A failed write or process crash must not
    // poison the deterministic filename needed by exact receipt recovery.
    const existing = await statIfPresent(file);
    if (existing) {
      if (!existing.isFile() || await fs.readFile(file, 'utf8') !== text) throw new Error('Conflicting Gemini artifact');
    } else {
      const temp = file + '.stage-' + randomUUID();
      let ownsTemp = true;
      try {
        try { await fs.writeFile(temp, text, { flag: 'wx', mode: 0o600 }); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') ownsTemp = false;
          throw error;
        }
        try { await fs.link(temp, file); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !(await fs.lstat(file)).isFile() ||
              await fs.readFile(file, 'utf8') !== text) throw error;
        }
      } finally { if (ownsTemp) await fs.unlink(temp).catch(() => undefined); }
    }
    // One day from the last successful staging of this exact file, not the
    // most recent unrelated file in its digest bucket.
    const now = new Date();
    await fs.utimes(file, now, now);
    return { filename, file, digest, bytes: Buffer.byteLength(text) };
  });
}

/** Only claimed immutable outbox members are passed by the bridge. Distinct
 * IDs and indices avoid ambiguous identical display names at the provider. */
export async function stageGeminiUserFiles(inputId: string, attachments: InputAttachment[], images: InputImage[]) {
  if (!/^[a-f0-9-]{36}$/i.test(inputId)) throw new Error('Invalid input identity');
  await validateInputImages(images);
  const dir = artifactDir();
  if (!dir) throw new Error('Session storage is not ready');
  return withFiles(async () => {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    if (!(await fs.lstat(dir)).isDirectory()) throw new Error('Invalid artifact directory');
    const bucket = path.join(dir, createHash('sha256').update('input:' + inputId).digest('hex'));
    await fs.mkdir(bucket, { recursive: true, mode: 0o700 });
    if (!(await fs.lstat(bucket)).isDirectory()) throw new Error('Invalid artifact bucket');
    const artifacts = [];
    for (const [index, item] of [...attachments, ...images].entries()) {
      const original = 'id' in item ? item.name : item.name.replace(/\.[^.]*$/, '') + '.webp';
      const cleaned = original.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || 'attachment';
      const extension = path.extname(cleaned);
      const suffix = Array.from(extension).length <= 20 ? extension : '';
      const stem = suffix ? cleaned.slice(0, -suffix.length) : cleaned;
      const safe = Array.from(stem).slice(0, 110 - Array.from(suffix).length).join('') + suffix;
      const filename = 'cos-user-' + inputId + '-' + index + '-' + safe;
      const file = path.join(bucket, filename);
      // An old cache copy is never proof of bytes. Stage fresh, then compare
      // any existing immutable file before reusing it.
      const temp = file + '.stage-' + Date.now() + '-' + Math.random().toString(36).slice(2);
      try {
        if ('id' in item) await copyInputAttachmentForUpload(item, temp);
        else await fs.writeFile(temp, Buffer.from(item.dataUrl.split(',')[1]!, 'base64'), { flag: 'wx', mode: 0o600 });
        const hashFile = async (name: string) => {
          const hash = createHash('sha256');
          for await (const chunk of createReadStream(name)) hash.update(chunk);
          return hash.digest('hex');
        };
        const digest = await hashFile(temp);
        // link is atomic no-replace; a recovered input must not overwrite an
        // unrelated or altered file. Both paths are inside the same bucket.
        try { await fs.link(temp, file); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !(await fs.lstat(file)).isFile() ||
              await hashFile(file) !== digest) throw error;
        }
        const now = new Date();
        await fs.utimes(file, now, now);
        artifacts.push({ filename, file, digest, bytes: (await fs.stat(file)).size });
      } finally { await fs.unlink(temp).catch(() => undefined); }
    }
    return artifacts;
  });
}
