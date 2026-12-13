// Isolated Chromium layout probe using the production extension status styles.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
app.setPath('userData', fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cos-goal-layout-')));

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1100, height: 800,
    webPreferences: { sandbox: true, backgroundThrottling: false } });
  const css = fs.readFileSync(path.join(__dirname, '../extension/overlay.css'), 'utf8');
  const errors = fs.readFileSync(path.join(__dirname, '../src/shared/goal-errors.ts'), 'utf8');
  const reason = errors.match(/loop_mcp_call_missing: '([^']+)'/)[1];
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<style>${css}
    body { background: #171717; color: #eee; font-family: sans-serif; }
    .fixture-transcript { position: absolute; inset: 0; z-index: 0; pointer-events: none; }
    .fixture-footer { position: relative; z-index: 1; }
    .fixture-composer { position: relative; height: 100px; }
    </style>
    <div class="fixture-transcript">Transcript text that must not show through the status panel</div>
    <div class="fixture-footer"><div class="clf-stage" data-clf-stage="1" data-clf-stage-kind="goal-error"><div class="clf-stage-head">
    <span class="clf-stage-title">Loop continuation paused</span>
    <span class="clf-stage-detail">${reason}</span><button class="clf-stage-close">×</button>
    </div><div class="clf-stage-steps">Answer settling · Reading the chat · Writing the reply · Sending</div></div><div class="fixture-composer"></div></div>`));
  const results = [];
  for (const theme of ['dark', 'light']) for (const nativeSurface of ['', 'rgba(128, 128, 128, 0.1)']) for (const width of [380, 800]) {
    const result = await win.webContents.executeJavaScript(`(() => {
      document.documentElement.dataset.clfTheme = '${theme}';
      document.documentElement.style.setProperty('--main-surface-secondary', ${JSON.stringify(nativeSurface)});
      const root = document.querySelector('.clf-stage'); root.style.width = '${width}px';
      const detail = document.querySelector('.clf-stage-detail');
      const head = document.querySelector('.clf-stage-head');
      const box = root.getBoundingClientRect(), text = detail.getBoundingClientRect();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = getComputedStyle(root).backgroundColor;
      ctx.fillRect(0, 0, 1, 1);
      const alpha = ctx.getImageData(0, 0, 1, 1).data[3];
      return { width: ${width}, theme: '${theme}', nativeSurface: ${JSON.stringify(nativeSurface)}, alpha,
        text: detail.textContent, lines: text.height / parseFloat(getComputedStyle(detail).lineHeight),
        clipped: detail.scrollHeight > detail.clientHeight || detail.scrollWidth > detail.clientWidth,
        contained: text.left >= box.left && text.right <= box.right && text.bottom <= head.getBoundingClientRect().bottom,
        documentOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth };
    })()`);
    assert.equal(result.text, reason);
    assert.equal(result.clipped, false);
    assert.equal(result.contained, true);
    assert.equal(result.documentOverflow, false);
    assert.equal(result.alpha, 255, 'The status card must be opaque over scrolling transcript text: ' + JSON.stringify(result));
    assert.ok(result.lines > 1);
    results.push(result);
  }
  console.log(JSON.stringify(results, null, 2));
  win.destroy(); app.quit();
}).catch(error => { console.error(error); app.exit(1); });
