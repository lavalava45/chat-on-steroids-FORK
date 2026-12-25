import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let tmp: string;
vi.mock('../src/main/session/store.js', () => ({ sessionsRoot: () => path.join(tmp, 'sessions') }));
const { stageGeminiPromptFile, stageGeminiResultFile, maintainGeminiFiles } = await import('../src/main/mcp/gemini-result-file.js');

beforeEach(async () => { tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cos-gemini-artifact-')); });
afterEach(async () => { await fs.rm(tmp, { recursive: true, force: true }); });

it('renews the lifetime of the exact staged file when recovering the same bytes', async () => {
  const id = randomUUID();
  const first = await stageGeminiPromptFile(id, 'original frozen task');
  const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
  await fs.utimes(first.file, old, old);
  const restored = await stageGeminiPromptFile(id, 'original frozen task');
  expect(restored).toEqual(first);
  expect((await fs.stat(restored.file)).mtimeMs).toBeGreaterThan(Date.now() - 60_000);
  expect(await fs.readFile(restored.file, 'utf8')).toBe('original frozen task');
});

const DAY = 24 * 60 * 60 * 1000;
it('stages receipt images as original native files, not base64 text, and recreates exact bytes', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const inputId = randomUUID();
  const results = [{ callId: 'call_image', tool: 'view_image', surface: 'core', result: {
    content: [{ type: 'text', text: 'observation' }, { type: 'image', mimeType: 'image/png', data: png },
      { type: 'image', mimeType: 'image/png', data: png }]
  } }];
  const staged = await stageGeminiResultFile(inputId, 'turn_image', results);
  expect(staged.artifacts).toHaveLength(3);
  const [receipt, ...images] = staged.artifacts!;
  expect(new Set(images.map(a => a.filename)).size).toBe(2);
  for (const image of images) expect(await fs.readFile(image.file)).toEqual(Buffer.from(png, 'base64'));
  const modelText = await fs.readFile(receipt!.file, 'utf8');
  expect(modelText).not.toContain(png);
  expect(modelText).toContain('observation');
  for (const image of images) expect(modelText).toContain(image.filename);
  expect(staged.sourceDigest).toMatch(/^[a-f0-9]{64}$/);
  const now = Date.now();
  for (const artifact of staged.artifacts!) await age(artifact.file, now - DAY - 1000);
  await maintainGeminiFiles(now);
  for (const artifact of staged.artifacts!) await expect(fs.lstat(artifact.file)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await stageGeminiResultFile(inputId, 'turn_image', results)).toEqual(staged);
  expect(await fs.readFile(images[0]!.file)).toEqual(Buffer.from(png, 'base64'));
});

it('rejects malformed or mislabeled receipt images rather than claiming visual delivery', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  for (const image of [{ type: 'image', mimeType: 'image/png', data: 'bad' }, { type: 'image', mimeType: 'image/jpeg', data: png }]) {
    await expect(stageGeminiResultFile(randomUUID(), 'turn_image', [{ result: { content: [image] } }])).rejects.toThrow();
  }
});
const age = async (file: string, time: number) => {
  const date = new Date(time);
  await fs.utimes(file, date, date);
};

it('cleans both kinds of expired artifacts on startup even if nothing new is staged, then cleans again on the maintenance cadence', async () => {
  const now = Date.now();
  const prompt = await stageGeminiPromptFile(randomUUID(), 'old task');
  const results = await stageGeminiResultFile(randomUUID(), 'turn_1', [{ result: 'old receipts' }]);
  const recent = await stageGeminiPromptFile(randomUUID(), 'recent task');
  await age(prompt.file, now - DAY - 1000);
  await age(results.file, now - DAY - 1000);
  await age(recent.file, now - DAY + 60_000);
  await maintainGeminiFiles(now);
  await expect(fs.lstat(prompt.file)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(fs.lstat(path.dirname(results.file))).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await fs.readFile(recent.file, 'utf8')).toBe('recent task');
  await maintainGeminiFiles(now + 2 * 60_000);
  // Calls on the shared 30s maintenance tick do not rescan the disk.
  expect(await fs.readFile(recent.file, 'utf8')).toBe('recent task');
  await maintainGeminiFiles(now + 15 * 60_000);
  await expect(fs.lstat(recent.file)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('expires old files independently even when another task uses the same digest, and never removes foreign files', async () => {
  const now = Date.now();
  const old = await stageGeminiPromptFile(randomUUID(), 'identical bytes');
  const fresh = await stageGeminiPromptFile(randomUUID(), 'identical bytes');
  const bucket = path.dirname(old.file);
  expect(bucket).toBe(path.dirname(fresh.file));
  const foreign = path.join(bucket, 'keep-me.txt');
  await fs.writeFile(foreign, 'not a COS artifact');
  const outside = path.join(tmp, 'outside');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, old.filename), 'not owned by the cache');
  await fs.symlink(outside, path.join(path.dirname(bucket), 'a'.repeat(64)), 'junction');
  await age(old.file, now - DAY - 1000);
  await age(foreign, now - DAY - 1000);
  await age(path.join(outside, old.filename), now - DAY - 1000);
  await maintainGeminiFiles(now);
  await expect(fs.lstat(old.file)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await fs.readFile(fresh.file, 'utf8')).toBe('identical bytes');
  expect(await fs.readFile(foreign, 'utf8')).toBe('not a COS artifact');
  expect(await fs.readFile(path.join(outside, old.filename), 'utf8')).toBe('not owned by the cache');
});

it('serializes cleanup with staging and recreates an expired transport copy from the same source bytes', async () => {
  const now = Date.now();
  const id = randomUUID();
  const old = await stageGeminiResultFile(id, 'turn_2', [{ result: 'durable receipt' }]);
  const original = await fs.readFile(old.file);
  await age(old.file, now - DAY - 1000);
  // Recovery began before the sweep. Its renewed grace must win.
  const [restaged] = await Promise.all([
    stageGeminiResultFile(id, 'turn_2', [{ result: 'durable receipt' }]),
    maintainGeminiFiles(now)
  ]);
  expect(restaged).toEqual(old);
  expect(await fs.readFile(old.file)).toEqual(original);
  await maintainGeminiFiles(now + DAY + 60_000);
  await expect(fs.lstat(old.file)).rejects.toMatchObject({ code: 'ENOENT' });
  const recreated = await stageGeminiResultFile(id, 'turn_2', [{ result: 'durable receipt' }]);
  expect(recreated).toEqual(old);
  expect(await fs.readFile(recreated.file)).toEqual(original);
});

it('does not create a cache directory during maintenance on a fresh profile', async () => {
  await maintainGeminiFiles();
  await expect(fs.lstat(path.join(tmp, 'gemini-result-files'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('can recover the same prompt after an interrupted partial cache write', async () => {
  const id = randomUUID();
  const write = fs.writeFile.bind(fs);
  const interrupted = vi.spyOn(fs, 'writeFile').mockImplementationOnce(async (file, _data, options) => {
    await write(file, 'partial', options);
    throw Object.assign(new Error('interrupted write'), { code: 'EIO' });
  });
  try {
    await expect(stageGeminiPromptFile(id, 'complete original task')).rejects.toThrow('interrupted write');
  } finally { interrupted.mockRestore(); }
  const restored = await stageGeminiPromptFile(id, 'complete original task');
  expect(await fs.readFile(restored.file, 'utf8')).toBe('complete original task');
  expect(await fs.readdir(path.dirname(restored.file))).toEqual([restored.filename]);
});

it('cleans abandoned transport stages without touching unknown or conflicting files', async () => {
  const now = Date.now();
  const id = randomUUID();
  const prompt = await stageGeminiPromptFile(id, 'complete original task');
  const receipt = await stageGeminiResultFile(id, 'turn_3', [{ result: 'complete receipt' }]);
  const abandoned = [prompt.file, receipt.file].map(file => file + '.stage-' + randomUUID());
  for (const file of abandoned) {
    await fs.writeFile(file, 'partial');
    await age(file, now - DAY - 1000);
  }
  const foreign = prompt.file + '.stage-not-owned';
  await fs.writeFile(foreign, 'foreign');
  await age(foreign, now - DAY - 1000);
  await maintainGeminiFiles(now);
  for (const file of abandoned) await expect(fs.lstat(file)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await fs.readFile(foreign, 'utf8')).toBe('foreign');
  await fs.writeFile(prompt.file, 'conflict');
  await expect(stageGeminiPromptFile(id, 'complete original task')).rejects.toThrow('Conflicting Gemini artifact');
  expect(await fs.readFile(prompt.file, 'utf8')).toBe('conflict');
  expect(await fs.readFile(receipt.file, 'utf8')).toContain('complete receipt');
});
