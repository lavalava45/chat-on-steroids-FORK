// Narrow operation, not a generic CDP proxy. The only file is a verified
// completed-receipt or claimed-prompt artifact supplied by the authenticated COS bridge.
export async function uploadGeminiResult(chrome, tabId, file, send, guard, cleanupChooser, probe, sleep = ms => new Promise(r => setTimeout(r, ms))) {
  let chooser = null;
  let chooserMode = null;
  let armed = false;
  const onEvent = (source, method, params) => {
    if (armed && source?.tabId === tabId && !source.sessionId && method === 'Page.fileChooserOpened' &&
        Number.isInteger(params?.backendNodeId)) { chooser = params.backendNodeId; chooserMode = params.mode; }
  };
  const click = async (point) => {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !(await guard()))
      throw new Error('gemini_upload_control_unavailable');
    armed = true;
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
  };
  const activateFileMenu = async () => {
    const menu = await probe('file');
    if (menu?.safe && menu.point) { await click(menu.point); return true; }
    // A background renderer can have a zero-sized viewport. Its exact native
    // menu item still accepts focus and keyboard activation without coordinates.
    if (!(await guard())) throw new Error('gemini_upload_ownership_changed');
    const focused = await probe('file-focus');
    if (!focused?.safe || focused.focused !== true) return false;
    armed = true;
    const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
    await send('Input.dispatchKeyEvent', { ...key, type: 'keyDown', text: '\r' });
    await send('Input.dispatchKeyEvent', { ...key, type: 'keyUp' });
    return true;
  };
  chrome.debugger.onEvent.addListener(onEvent);
  try {
    await send('Page.enable', {});
    await send('Page.setInterceptFileChooserDialog', { enabled: true });
    // A pre-Send recovery may find the exact native menu already open. Never
    // toggle that menu closed before trying its exposed file-upload control.
    let activated = await activateFileMenu();
    if (!activated) {
      if (!(await guard())) throw new Error('gemini_upload_ownership_changed');
      armed = true;
      const opened = await probe('open-dom');
      if (!opened?.safe || opened.clicked !== true) throw new Error('gemini_upload_control_unavailable');
    }
    // Never choose an arbitrary pre-existing input[type=file]. A fresh file
    // chooser event is the authority, including when the menu inserts inputs.
    for (let i = 0; i < 20 && !chooser && !activated; i++) {
      if (!(await guard())) throw new Error('gemini_upload_ownership_changed');
      activated = await activateFileMenu();
      if (activated) break;
      await sleep(100);
    }
    for (let i = 0; i < 30 && !chooser; i++) {
      if (!(await guard())) throw new Error('gemini_upload_ownership_changed');
      await sleep(100);
    }
    if (!chooser) throw new Error('gemini_file_chooser_unconfirmed');
    const files = Array.isArray(file) ? file : [file];
    if (files.length > 1 && chooserMode !== 'selectMultiple') throw new Error('gemini_attachment_multiple_unavailable');
    await send('DOM.setFileInputFiles', { backendNodeId: chooser, files });
  } finally {
    chrome.debugger.onEvent.removeListener(onEvent);
    await cleanupChooser();
  }
}
