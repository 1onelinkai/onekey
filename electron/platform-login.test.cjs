const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createDecipheriv } = require('node:crypto');
const { createPlatformLogin } = require('./platform-login.cjs');
const { WEBSITE, API, AUTHORIZATION_KEY } = require('./platform-auth.cjs');
const tick = () => new Promise(resolve => setImmediate(resolve));

function harness({ registerCode = 362, accept, fetcher } = {}) {
  const windows = [], candidates = [], actions = [], requests = [];
  let callback;
  let storageClears = 0;
  class Window extends EventEmitter {
    constructor() {
      super(); windows.push(this);
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = handler => { this.openHandler = handler; };
      this.webContents.getURL = () => this.url || 'about:blank';
    }
    async loadURL(url) {
      this.url = url;
      const parsed = new URL(url);
      if (parsed.pathname !== '/authorize') return;
      assert.equal(requests.length, windows.length, 'register before opening each authorization');
      assert.equal(storageClears, windows.length, 'discard old router sessions before each direct authorization');
      const [iv, tag, bytes] = parsed.searchParams.get('enc').split(':').map(value => Buffer.from(value, 'base64'));
      const decipher = createDecipheriv('aes-256-gcm', Buffer.from(AUTHORIZATION_KEY), iv); decipher.setAuthTag(tag);
      const data = JSON.parse(Buffer.concat([decipher.update(bytes), decipher.final()]).toString());
      assert.equal(data.clientType, 'web'); assert.equal(data.clientName, 'onekey'); assert.equal(data.name, 'One Key');
      assert.equal(data.loginMode, 'direct');
      assert.deepEqual(data.authScopes, { profile: true, phone: true, realName: false });
      assert.equal(data.url, WEBSITE); assert.ok(Math.abs(Date.now() - data.timestamp) < 5000);
      callback = data.callback;
    }
    close() { if (this.closed) return; this.closed = true; this.emit('closed'); }
    show() { this.shown = true; }
  }
  const parent = {
    isDestroyed: () => false, isMinimized: () => true,
    restore: () => actions.push('restore'), show: () => actions.push('show'), focus: () => actions.push('focus'),
    close: () => assert.fail('must not close main app'), destroy: () => assert.fail('must not destroy main app'),
  };
  const service = createPlatformLogin({ BrowserWindow: Window,
    session: { fromPartition: () => ({ setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, async clearStorageData() { storageClears++; } }) },
    fetcher: fetcher || (async (url, options) => {
      requests.push(url); assert.equal(url, API + '/sso/client/register');
      assert.deepEqual(JSON.parse(options.body), { clientName: 'onekey' });
      return { ok: true, json: async () => ({ code: registerCode, message: 'registration result' }) };
    }),
    platform: { acceptSession: async candidate => { candidates.push(candidate); return accept ? accept(candidate) : { authenticated: true }; }, async logout() {}, async status() { return { authenticated: false }; } },
  });
  function success(extra = {}) {
    return WEBSITE + '/studio/login/success?' + new URLSearchParams({ callback, inOrOutClient: '0', access_token: 'onekey-token', refresh_token: 'onekey-refresh', ...extra });
  }
  function navigate(url, event = 'will-navigate') {
    let prevented = false;
    windows.at(-1).webContents.emit(event, { preventDefault() { prevented = true; } }, url);
    return prevented;
  }
  return { service, parent, windows, candidates, actions, success, navigate, get callback() { return callback; } };
}

for (const registerCode of [200, 362]) test('registered desktop authorization completes after consent: ' + registerCode, async () => {
  const h = harness({ registerCode }); const login = h.service.login(h.parent); await tick();
  // Ordinary router login is an intermediate website session, never the desktop session.
  h.navigate(WEBSITE + '/Login?access_token=router-token');
  h.windows[0].webContents.emit('did-navigate-in-page', {}, WEBSITE + '/quickLogin', true);
  assert.equal(h.windows[0].closed, undefined); assert.deepEqual(h.candidates, []);
  h.navigate(h.success());
  assert.deepEqual(await login, { authenticated: true });
  assert.deepEqual(h.candidates, [{ accessToken: 'onekey-token', refreshToken: 'onekey-refresh', clientType: 'onekey' }]);
  assert.equal(h.windows[0].closed, true); assert.deepEqual(h.actions, ['restore', 'show', 'focus']);
});

for (const event of ['will-redirect', 'did-navigate', 'did-navigate-in-page']) test('desktop result is received through ' + event, async () => {
  const h = harness(); const login = h.service.login(h.parent); await tick();
  h.navigate(h.success(), event); await login; assert.equal(h.candidates.length, 1);
});

for (const event of ['will-navigate', 'will-redirect', 'did-navigate', 'did-navigate-in-page']) test('direct HTTPS callback is received through ' + event, async () => {
  const h = harness(); const login = h.service.login(h.parent); await tick();
  const callback = new URL(h.callback);
  callback.searchParams.set('access_token', 'direct-onekey-token');
  callback.searchParams.set('refresh_token', 'direct-onekey-refresh');
  h.navigate(callback.href, event);
  assert.deepEqual(await login, { authenticated: true });
  assert.deepEqual(h.candidates, [{ accessToken: 'direct-onekey-token', refreshToken: 'direct-onekey-refresh', clientType: 'onekey' }]);
});

test('direct callback state and website origin must match the current attempt', async () => {
  const h = harness(); const login = h.service.login(h.parent); await tick();
  const callback = new URL(h.callback);
  callback.searchParams.set('access_token', 'direct-onekey-token');
  const wrongState = new URL(callback); wrongState.searchParams.set('state', 'different-attempt');
  assert.equal(h.navigate(wrongState.href), true);
  h.navigate(callback.href.replace(WEBSITE, 'https://untrusted.example'));
  h.navigate(callback.href.replace('https:', 'http:'));
  h.navigate(callback.href.replace('/onekey/callback', '/different/callback'));
  assert.deepEqual(h.candidates, []);
  h.navigate(callback.href); await login;
});

test('direct callback cancellation closes the window without importing a token', async () => {
  const h = harness(); const login = h.service.login(h.parent);
  const rejected = assert.rejects(login, /取消/); await tick();
  const callback = new URL(h.callback); callback.searchParams.set('unauthorized', 'true');
  h.navigate(callback.href); await rejected;
  assert.deepEqual(h.candidates, []);
});

test('foreign origin, callback mismatch and ordinary tokens cannot complete desktop login', async () => {
  const h = harness(); const login = h.service.login(h.parent); await tick();
  assert.equal(h.navigate(h.success().replace(WEBSITE, 'https://untrusted.example')), true);
  h.navigate(h.success({ callback: 'different-attempt' }));
  h.navigate(WEBSITE + '/callback?access_token=router-token');
  h.windows[0].webContents.emit('did-navigate-in-page', {}, h.success(), false);
  assert.deepEqual(h.candidates, []);
  h.navigate(h.success()); await login;
});

test('duplicate callbacks import only once', async () => {
  let finish;
  const h = harness({ accept: () => new Promise(resolve => { finish = resolve; }) });
  const login = h.service.login(h.parent); await tick();
  h.navigate(h.success()); h.navigate(h.success(), 'did-navigate-in-page');
  assert.equal(h.candidates.length, 1); finish({ authenticated: true }); await login;
});

for (const mode of ['close', 'cancel', 'external', 'validation', 'register']) test('login failure is explicit: ' + mode, async () => {
  const h = harness({ registerCode: mode === 'register' ? 364 : 362, accept: mode === 'validation' ? async () => { throw new Error('invalid token'); } : undefined });
  const login = h.service.login(h.parent);
  const rejected = assert.rejects(login, mode === 'register' ? /注册失败/ : mode === 'validation' ? /invalid token/ : mode === 'external' ? /内部客户端/ : /取消/);
  await tick();
  if (mode === 'close') h.windows[0].close();
  if (mode === 'cancel') h.navigate(WEBSITE + '/studio/login/cancel?' + new URLSearchParams({ callback: h.callback }));
  if (mode === 'external') h.navigate(h.success({ inOrOutClient: '1', access_token: '', openId: 'external', secret: 'secret' }));
  if (mode === 'validation') h.navigate(h.success());
  await rejected; assert.equal(h.windows[0].closed, true); assert.deepEqual(h.actions, []);
});

test('concurrent login reuses the window and a later login gets a fresh callback', async () => {
  const h = harness(); const login = h.service.login(h.parent); await tick(); const old = h.callback;
  const second = h.service.login(h.parent); assert.equal(h.windows.length, 1); assert.equal(h.windows[0].shown, true);
  h.navigate(h.success()); await Promise.all([login, second]);
  const next = h.service.login(h.parent); await tick(); assert.notEqual(h.callback, old);
  h.navigate(h.success()); await next;
});

test('closing during token validation does not refocus the app afterward', async () => {
  let finish;
  const h = harness({ accept: () => new Promise(resolve => { finish = resolve; }) });
  const login = h.service.login(h.parent); const rejected = assert.rejects(login, /取消/); await tick();
  h.navigate(h.success()); h.windows[0].close(); await rejected;
  finish({ authenticated: true }); await tick(); assert.deepEqual(h.actions, []);
});


test('a terminal direct callback without a token fails explicitly instead of hanging', async () => {
  const h = harness(); const login = h.service.login(h.parent);
  const rejected = assert.rejects(login, /未返回 access_token/); await tick();
  h.navigate(h.callback); await rejected;
  assert.deepEqual(h.candidates, []);
  assert.equal(h.windows[0].closed, true);
});
