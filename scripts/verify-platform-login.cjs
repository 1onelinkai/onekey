// Offline Electron integration check: real HTTPS navigations, synthetic tokens only.
const assert = require('node:assert/strict');
const { createDecipheriv } = require('node:crypto');
const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');
const root = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, '..');
const { createPlatformLogin } = require(path.join(root, 'electron/platform-login.cjs'));
const { WEBSITE, API, AUTHORIZATION_KEY } = require(path.join(root, 'electron/platform-auth.cjs'));

app.whenReady().then(async () => {
  const authSession = session.fromPartition('onelink-login');
  let callbackRequests = 0;
  await authSession.protocol.handle('https', request => {
    const url = new URL(request.url);
    if (url.pathname !== '/authorize') {
      callbackRequests++;
      return new Response('Callback must be captured before a network request', { status: 500 });
    }
    const [iv, tag, ciphertext] = url.searchParams.get('enc').split(':').map(value => Buffer.from(value, 'base64'));
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(AUTHORIZATION_KEY), iv);
    decipher.setAuthTag(tag);
    const data = JSON.parse(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString());
    assert.equal(data.clientType, 'web');
    assert.equal(data.loginMode, 'direct');
    assert.equal(data.clientName, 'onekey');
    // Mirrors QuickLogin's deployed web return branch after explicit consent.
    const html = `<div id="loading">Loading</div><button id="consent" hidden>Authorize</button><script>
      // Reproduce the deployed direct OAuth branch: token + user are saved,
      // but user-login-success is omitted and QuickLogin stays in loading.
      history.replaceState(null, '', '/quickLogin?oauthType=github');
      localStorage.setItem('quickLoginContext', JSON.stringify(${JSON.stringify(data)}));
      sessionStorage.setItem('quickLoginDirectToken', JSON.stringify({ access_token: 'offline-onekey-token' }));
      localStorage.setItem('user', JSON.stringify({ userId: 7 }));
      window.addEventListener('user-login-success', () => {
        document.querySelector('#loading').hidden = true;
        document.querySelector('#consent').hidden = false;
      });
      window.returnToClient = (cancel = false, wrongState = false) => {
        const target = new URL(${JSON.stringify(data.callback)});
        if (wrongState) target.searchParams.set('state', 'wrong-attempt');
        if (cancel) target.searchParams.set('unauthorized', 'true');
        else {
          target.searchParams.set('access_token', 'offline-onekey-token');
          target.searchParams.set('refresh_token', 'offline-onekey-refresh');
        }
        location.href = target.toString();
      };
      document.querySelector('#consent').onclick = () => window.returnToClient();
    </script>`;
    return new Response(html, { headers: { 'content-type': 'text/html' } });
  });
  for (const scenario of ['success', 'cancel', 'wrong-state']) {
    let loginWindow;
    let loaded;
    const ready = new Promise(resolve => { loaded = resolve; });
    class TestWindow extends BrowserWindow {
      constructor(options) {
        super({ ...options, show: false });
        loginWindow = this;
        this.webContents.once('did-finish-load', loaded);
      }
    }
    const candidates = [];
    const login = createPlatformLogin({ BrowserWindow: TestWindow, session,
      fetcher: async (url, options) => {
        assert.equal(url, API + '/sso/client/register');
        assert.equal(options.method, 'POST');
        return { ok: true, json: async () => ({ code: 362 }) };
      },
      platform: { acceptSession: async candidate => { candidates.push(candidate); return { authenticated: true }; } },
    });
    const pending = login.login();
    pending.catch(() => {});
    const result = scenario === 'cancel' ? assert.rejects(pending, /取消/) : pending;
    await ready;
    // Logging in to the website alone must not import anything before consent.
    assert.equal(candidates.length, 0);
    await loginWindow.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      let checks = 0;
      const timer = setInterval(() => {
        if (!document.querySelector('#consent').hidden) { clearInterval(timer); resolve(); }
        else if (++checks > 40) { clearInterval(timer); reject(new Error('Direct OAuth skeleton never resolved')); }
      }, 50);
    })`);
    assert.equal(candidates.length, 0, 'ready event must still wait for consent');
    if (scenario === 'cancel') await loginWindow.webContents.executeJavaScript('window.returnToClient(true)');
    else {
      if (scenario === 'wrong-state') {
        const rejectedNavigation = new Promise(resolve => loginWindow.webContents.once('will-frame-navigate', resolve));
        await loginWindow.webContents.executeJavaScript('window.returnToClient(false, true)');
        await rejectedNavigation;
        assert.equal(candidates.length, 0);
      }
      await loginWindow.webContents.executeJavaScript('document.querySelector("#consent").click()');
    }
    await result;
    if (scenario !== 'cancel') assert.deepEqual(candidates, [{ accessToken: 'offline-onekey-token', refreshToken: 'offline-onekey-refresh', clientType: 'onekey' }]);
    assert.equal(callbackRequests, 0);
    console.log(`Direct login ${scenario}: PASS`);
  }
  authSession.protocol.unhandle('https');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
app.on('window-all-closed', () => {});
setTimeout(() => { console.error('Login integration check timed out'); app.exit(1); }, 20000).unref();
