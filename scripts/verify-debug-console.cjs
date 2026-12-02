// Run with Electron. An optional app.asar path checks the packaged main process.
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { app, Menu } = require('electron');
const { setTimeout: delay } = require('node:timers/promises');
const packagedMain = process.argv[2];
const profile = mkdtempSync(path.join(tmpdir(), 'onekey-console-check-'));
app.setPath('userData', profile);
process.argv.push(`--user-data-dir=${profile}`);
let window;
app.once('browser-window-created', (_event, created) => { window = created; });
const deadline = setTimeout(() => { console.error('Console check timed out'); app.exit(1); }, 30000);
app.on('quit', () => { clearTimeout(deadline); rmSync(profile, { recursive: true, force: true }); });
async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await delay(50);
  }
  throw new Error('Console state did not become ready');
}
async function check() {
  await until(() => window && !window.webContents.isLoading());
  const contents = window.webContents;
  const item = Menu.getApplicationMenu()?.getMenuItemById('open-debug-console');
  assert.equal(item?.accelerator, 'Control+H');
  window.show(); window.focus(); contents.focus();
  await delay(300);
  // An ordinary H must not open the debugger.
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'H' });
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'H' });
  await delay(100);
  assert.equal(contents.isDevToolsOpened(), false);
  const key = () => {
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'H', modifiers: ['control'] });
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'H', modifiers: ['control'] });
  };
  key();
  await until(() => contents.isDevToolsOpened());
  await until(() => contents.devToolsWebContents?.executeJavaScript(`(() => {
    function selected(root) {
      if ([...root.querySelectorAll('[role="tab"][aria-selected="true"]')].some(tab => /console|控制台/i.test(tab.textContent + tab.id))) return true;
      return [...root.querySelectorAll('*')].some(node => node.shadowRoot && selected(node.shadowRoot));
    }
    return selected(document);
  })()`).catch(() => false));
  console.log('PASS: Ctrl+H opens the Console panel');
  contents.closeDevTools();
  await until(() => !contents.isDevToolsOpened());
  item.click(item, window);
  await until(() => contents.isDevToolsOpened());
  console.log('PASS: native menu reopens DevTools');
  const messages = [];
  const listener = details => messages.push(details.message);
  contents.on('console-message', listener);
  const server = require('node:http').createServer((_request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ code: 200, data: { access_token: 'synthetic-secret' } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/diagnostic?token=synthetic-secret`);
    await response.json();
    await until(() => messages.some(message => message?.includes('[HTTP]')));
    assert.ok(!messages.some(message => message?.includes('synthetic-secret')));
    console.log('PASS: main-process request reaches renderer Console with credentials removed');
  } finally {
    contents.removeListener('console-message', listener);
    await new Promise(resolve => server.close(resolve));
  }

  contents.closeDevTools();
  await until(() => !contents.isDevToolsOpened());
  window.focus(); contents.focus(); key();
  await until(() => contents.isDevToolsOpened());
  console.log('PASS: Ctrl+H reopens DevTools after closing');
}
try { require(packagedMain ? path.resolve(packagedMain, 'electron/main.cjs') : '../electron/main.cjs'); }
catch (error) { console.error(error); app.exit(1); }
app.whenReady().then(check).then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1); });
