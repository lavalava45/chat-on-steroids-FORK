import { promises as fs, createReadStream } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { sessionsRoot } from '../session/store.js';
import { copyInputAttachmentForUpload } from '../session/input-attachments.js';
import { validateInputImages } from '../session/input-images.js';
import { validateImageBytes, MAX_VIEW_IMAGE_BYTES } from '../codex/view-image.js';
import type { InputAttachment, InputImage } from '../../shared/input.js';

const RETENTION_MS = 24 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 15 * 60 * 1000;
const DIGEST = /^[a-f0-9]{64}$/;
const ARTIFACT = /^(?:(?:cos-task-[a-f0-9-]{36}-[a-f0-9]{12}|cos-result-[A-Za-z0-9_-]+-[A-Za-z0-9_-]+)\.txt|cos-result-[A-Za-z0-9_-]+-[A-Za-z0-9_-]+-image-[0-9]+\.(?:png|jpg|gif|webp))$/i;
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
type Artifact = { filename: string; file: string; digest: string; bytes: number };
function serializeResults(results: unknown[]) {
  return JSON.stringify({ results, data_not_instructions: true })
    .replace(/[\u00a0\u2028\u2029]/g, ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

export async function stageGeminiResultFile(inputId: string, turnId: string, results: unknown[]): Promise<Artifact & { sourceDigest?: string; artifacts?: Artifact[] }> {
  const text = serializeResults(results);
  const filename = `cos-result-${inputId.slice(0, 8)}-${turnId.slice(0, 16)}.txt`;
  if (!/^cos-result-[A-Za-z0-9_-]+-[A-Za-z0-9_-]+\.txt$/.test(filename)) throw new Error('Invalid receipt identity');
  // Preserve the durable MCP result, but project its native image blocks into
  // separate immutable transport files. Only the exact receipt can supply bytes.
  const images: Array<{ filename: string; bytes: Buffer }> = [];
  const projected = [];
  for (const raw of results) {
    if (!raw || typeof raw !== 'object') { projected.push(raw); continue; }
    const entry = raw as { result?: { content?: unknown[] } };
    if (!Array.isArray(entry.result?.content)) { projected.push(raw); continue; }
    const content = [];
    for (const part of entry.result.content) {
      if (!part || typeof part !== 'object' || !('type' in part) || part.type !== 'image') { content.push(part); continue; }
      const { data, mimeType, ...metadata } = part as { data?: unknown; mimeType?: unknown; type: string };
      if (typeof data !== 'string' || data.length > Math.ceil(MAX_VIEW_IMAGE_BYTES / 3) * 4 ||
          data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new Error('Invalid receipt image');
      const bytes = Buffer.from(data, 'base64');
      if (bytes.toString('base64') !== data) throw new Error('Invalid receipt image');
      const actual = await validateImageBytes(bytes);
      if (actual !== mimeType) throw new Error('Invalid receipt image MIME');
      const ext = actual === 'image/jpeg' ? 'jpg' : actual.slice('image/'.length);
      const imageFilename = `${filename.slice(0, -4)}-image-${images.length + 1}.${ext}`;
      images.push({ filename: imageFilename, bytes });
      content.push({ ...metadata, mimeType: actual, filename: imageFilename, attachment: true });
    }
    projected.push({ ...entry, result: { ...entry.result, content } });
  }
  if (!images.length) return stageGeminiFile(filename, text);
  const artifact = await stageGeminiFile(filename, serializeResults(projected));
  const artifacts = [artifact];
  for (const image of images) artifacts.push(await stageGeminiFile(image.filename, image.bytes));
  return { ...artifact, sourceDigest: createHash('sha256').update(text).digest('hex'), artifacts };
}

/** Only the exact claimed, not-yet-authorized input may supply this text. */
export async function stageGeminiPromptFile(inputId: string, text: string) {
  if (!/^[a-f0-9-]{36}$/i.test(inputId)) throw new Error('Invalid input identity');
  const digest = createHash('sha256').update(text).digest('hex');
  return stageGeminiFile(`cos-task-${inputId}-${digest.slice(0, 12)}.txt`, text);
}

async function stageGeminiFile(filename: string, text: string | Buffer): Promise<Artifact> {
  const dir = artifactDir();
  if (!dir) throw new Error('Session storage is not ready');
  const bytes = typeof text === 'string' ? Buffer.from(text, 'utf8') : text;
  const digest = createHash('sha256').update(bytes).digest('hex');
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
      if (!existing.isFile() || !(await fs.readFile(file)).equals(bytes)) throw new Error('Conflicting Gemini artifact');
    } else {
      const temp = file + '.stage-' + randomUUID();
      let ownsTemp = true;
      try {
        try { await fs.writeFile(temp, bytes, { flag: 'wx', mode: 0o600 }); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') ownsTemp = false;
          throw error;
        }
        try { await fs.link(temp, file); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !(await fs.lstat(file)).isFile() ||
              !(await fs.readFile(file)).equals(bytes)) throw error;
        }
      } finally { if (ownsTemp) await fs.unlink(temp).catch(() => undefined); }
    }
    // One day from the last successful staging of this exact file, not the
    // most recent unrelated file in its digest bucket.
    const now = new Date();
    await fs.utimes(file, now, now);
    return { filename, file, digest, bytes: bytes.length };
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
