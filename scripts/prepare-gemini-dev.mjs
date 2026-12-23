/**
 * Prepares an isolated Gemini Web dev COS workspace on bridge port 3115.
 *
 * - Never reads, modifies, or connects to production COS (port 8765) or its %APPDATA%.
 * - Creates ONE persistent dev add-on folder (`dev-gemini-3115/extension-gemini`) derived
 *   from `checkout/extension-gemini` with ONLY `PORTS = [3115]` and a distinct display name so
 *   it cannot collide with the production Companion.
 * - Creates a clean synthetic fixture repository with one real reproducible bug (`node --test`).
 * - Writes an isolated PowerShell launcher (`LAUNCH-DEV-3115.ps1`).
 *
 * Usage (from checkout/):
 *   node scripts/prepare-gemini-dev.mjs [targetDir]
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extensionStamp } from './write-extension-stamp.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const checkoutDir = path.resolve(__dirname, '..');
const extensionOnly = process.argv.includes('--extension-only');
const positionalTarget = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const targetDir = path.resolve(positionalTarget ?? path.join(checkoutDir, '..', 'dev-gemini-3115'));
const extSrc = path.join(checkoutDir, 'extension-gemini');
const extDest = path.join(targetDir, 'extension-gemini');
const fixtureDir = path.join(targetDir, 'fixture-repo');
const userDataDir = path.join(targetDir, 'user-data');
const chromeProfileDir = path.join(targetDir, 'chrome-profile');
const DEV_PORT = 3115;

async function copyDir(src, dest) {
  await fs.mkdir(dest, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyDir(s, d);
    else await fs.copyFile(s, d);
  }
}

async function prepareExtension() {
  // Stage a complete immutable candidate. The already-loaded Chrome directory
  // does not change until COS's native idle/update handshake publishes it.
  const candidateRoot = path.join(targetDir, 'gemini-addon-candidates');
  await fs.mkdir(candidateRoot, { recursive: true });
  const stage = await fs.mkdtemp(path.join(candidateRoot, '.stage-'));
  await copyDir(extSrc, stage);
  await fs.rm(path.join(stage, 'build-stamp.txt'), {force:true});

  const manifestPath = path.join(stage, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  manifest.name = 'Chat On Steroids (Gemini Addon)';
  manifest.description = 'Isolated dev build for Gemini Web integration testing on bridge port 3115.';
  const hostPerms = new Set(manifest.host_permissions ?? []);
  hostPerms.add(`http://127.0.0.1:${DEV_PORT}/*`);
  manifest.host_permissions = [...hostPerms];
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  const bgPath = path.join(stage, 'background.js');
  const bg = await fs.readFile(bgPath, 'utf8');
  const patched = bg.replace(/^const PORTS = \[[0-9, ]+\];$/m, `const PORTS = [${DEV_PORT}];`);
  if (patched === bg) throw new Error('Could not patch PORTS in dev extension background.js');
  await fs.writeFile(bgPath, patched, 'utf8');
  const build = extensionStamp(stage);
  await fs.writeFile(path.join(stage, 'build-stamp.txt'), build + '\n', 'utf8');
  const candidate = path.join(candidateRoot, build);
  if (await fs.stat(candidate).then(s => s.isDirectory(), () => false)) {
    if (extensionStamp(candidate) !== build ||
        (await fs.readFile(path.join(candidate,'build-stamp.txt'),'utf8')).trim() !== build)
      throw new Error('Existing dev candidate does not match its stamp');
    await fs.rm(stage,{recursive:true,force:true});
  } else await fs.rename(stage,candidate);
  // Bootstrap an unstamped legacy installation once. From the first stamped
  // reload onward, only the app may publish into the stable extension path.
  const installedStamp = await fs.readFile(path.join(extDest,'build-stamp.txt'),'utf8').catch(e => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
  if (installedStamp === null) {
    await fs.mkdir(extDest,{recursive:true});
    for (const entry of await fs.readdir(candidate,{withFileTypes:true})) {
      if (entry.name === 'build-stamp.txt') continue;
      await fs.cp(path.join(candidate,entry.name),path.join(extDest,entry.name),{recursive:true,force:true});
    }
    if (extensionStamp(extDest) !== build) throw new Error('Legacy dev folder has extra or mismatching files; bootstrap refused');
    await fs.writeFile(path.join(extDest,'build-stamp.txt'),build + '\n','utf8');
  } else if (!/^[0-9a-f]{12}$/.test(installedStamp.trim())) {
    throw new Error('Invalid installed stamp; refusing dev extension update');
  }
  // Publish only a pointer once the candidate and any first bootstrap are complete.
  const pointer = path.join(targetDir,'gemini-addon-candidate.json');
  const temp = pointer + '.' + process.pid + '.tmp';
  await fs.writeFile(temp,JSON.stringify({build})+'\n','utf8');
  await fs.rename(temp,pointer);
  return build;
}

async function prepareFixtureRepo() {
  await fs.mkdir(path.join(fixtureDir, 'src'), { recursive: true });
  await fs.mkdir(path.join(fixtureDir, 'test'), { recursive: true });
  await fs.writeFile(path.join(fixtureDir, 'package.json'), '{"name":"fixture-repo","private":true,"type":"commonjs"}\n', 'utf8');

  await fs.writeFile(
    path.join(fixtureDir, 'README.md'),
    '# Synthetic Stats Fixture\n\nRun tests with: `node --test`\n\nKnown task: find and fix one proven bug in this copy; run a relevant test.\n',
    'utf8'
  );

  // Deliberate, real, reproducible bug: median of even-length arrays forgets to divide by 2
  // (returns sum of the two middle elements instead of their average).
  await fs.writeFile(
    path.join(fixtureDir, 'src', 'stats.cjs'),
    `'use strict';

function mean(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  let total = 0;
  for (const v of values) total += v;
  return total / values.length;
}

function median(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  // BUG: missing division by 2 for even-length inputs.
  return sorted[mid - 1] + sorted[mid];
}

module.exports = { mean, median };
`,
    'utf8'
  );

  await fs.writeFile(
    path.join(fixtureDir, 'test', 'stats.test.cjs'),
    `'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { mean, median } = require('../src/stats.cjs');

describe('stats', () => {
  it('computes mean', () => {
    assert.equal(mean([2, 4, 6]), 4);
    assert.equal(mean([]), null);
  });

  it('computes median for odd-length arrays', () => {
    assert.equal(median([9, 1, 5]), 5);
  });

  it('computes median for even-length arrays', () => {
    assert.equal(median([10, 2, 8, 4]), 6);
    assert.equal(median([1, 2]), 1.5);
  });
});
`,
    'utf8'
  );
}

async function prepareConfig() {
  await fs.mkdir(userDataDir, { recursive: true });
  await fs.mkdir(chromeProfileDir, { recursive: true });
  const config = {
    roots: [{ name: 'fixture-repo', path: fixtureDir }],
    readOnly: false,
    capabilities: {
      read: true,
      search: true,
      edit: true,
      create: true,
      move: false,
      deleteFile: false,
      command: true,
      screen: false,
      control: false,
      clipboardRead: false,
      clipboardWrite: false
    },
    goal: {
      enabled: false,
      mode: 'goal',
      backend: 'gemini',
      loopBackend: 'gemini',
      impulseMinutes: 0,
      includeToolCalls: false
    },
    ui: {
      chatBrowser: 'system'
    }
  };
  await fs.writeFile(path.join(userDataDir, 'config.json'), JSON.stringify(config, null, 2) + '\n', 'utf8');
}

async function writeLauncher() {
  const launcher = `# Isolated dev COS launcher (port ${DEV_PORT}) — does NOT touch production COS (8765).
$ErrorActionPreference = 'Stop'
$env:CLF_BRIDGE_PORTS = '${DEV_PORT}'
$env:CLF_GEMINI_DEV_ADDON_ROOT = '${targetDir.replaceAll("'", "''")}'
$checkout = '${checkoutDir.replaceAll("'", "''")}'
$electron = Join-Path $checkout 'node_modules\\.bin\\electron.cmd'
$userData = '${userDataDir.replaceAll("'", "''")}'
Write-Host "Starting isolated COS dev on bridge port ${DEV_PORT}..."
Write-Host "UserData: $userData"
Write-Host "Single dev Companion dir: ${extDest}"
Write-Host "Fixture repo: ${fixtureDir}"
Write-Host "Optional isolated Chrome profile: ${chromeProfileDir}; the Gemini-only add-on can coexist with the original Companion."
& $electron $checkout --user-data-dir="$userData"
`;
  await fs.writeFile(path.join(targetDir, 'LAUNCH-DEV-3115.ps1'), launcher, 'utf8');

  const checklist = `# Isolated Gemini Web Live Acceptance (Port ${DEV_PORT})

1. Keep production COS (8765) and its Companion untouched.
2. Start dev COS with: \`pwsh -File "${path.join(targetDir, 'LAUNCH-DEV-3115.ps1')}"\`
3. Open a SEPARATE Chrome profile (never the production profile with the 8765 Companion):
   \`chrome.exe --user-data-dir="${chromeProfileDir}" --load-extension="${extDest}" https://gemini.google.com/app\`
4. Sign in to Gemini Web once in that dedicated Chrome profile and pair the dev Companion popup with port ${DEV_PORT} (approve inside dev COS).
5. In dev COS, select provider **Gemini Web**, project/root \`fixture-repo\`, enable **Goal** (backend is pre-set to \`gemini\`), and send:
   \`find and fix one proven bug in this copy; run a relevant test\`
6. Confirm without manual Run/Insert/refresh:
   - Turn 1: Gemini reads \`/fixture-repo/src/stats.cjs\` and \`/fixture-repo/test/stats.test.cjs\`, applies patch fixing \`(sorted[mid - 1] + sorted[mid]) / 2\`, runs \`node --test\`, emits \`COS-FINISH\`.
   - Separate ordinary Gemini helper chat opens via \`?cos-input=...\` (NO \`?temporary-chat=true\`, NO ChatGPT calls), returns Goal decision (\`continue\` or \`stop\`).
   - Stop mid-turn halts generation and cancels further tool dispatch.
   - Reloading the Gemini tab mid-delivery recovers the saved result without re-running \`apply_patch\`.
   - Production COS (8765), ChatGPT, and PaintPilot remain unaffected.
`;
  await fs.writeFile(path.join(targetDir, 'LIVE-TEST-CHECKLIST.md'), checklist, 'utf8');
}

await fs.mkdir(targetDir, { recursive: true });
const build = await prepareExtension();
if (!extensionOnly) {
  await prepareFixtureRepo();
  await prepareConfig();
  await writeLauncher();
}
console.log(JSON.stringify({ ok: true, extensionOnly, targetDir, port: DEV_PORT, extension: extDest, build, fixtureDir, userDataDir }, null, 2));
