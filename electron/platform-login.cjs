const { directLoginReadyScript } = require('./platform-login-ready.cjs');
const { randomBytes } = require('node:crypto');
const { WEBSITE, CLIENT_NAME, authorizationURL, registerClient, AUTHORIZATION_KEY } = require('./platform-auth.cjs');

function createPlatformLogin({ BrowserWindow, session, platform, fetcher = fetch, authorizationKey = AUTHORIZATION_KEY, requestLogger }) {
  let loginWindow;
  let pending;
  const allowedHosts = new Set([new URL(WEBSITE).hostname, 'open.weixin.qq.com', 'open.work.weixin.qq.com', 'graph.qq.com', 'github.com', 'accounts.google.com']);
  function allowed(url) { try { const parsed = new URL(url); return parsed.protocol === 'https:' && allowedHosts.has(parsed.hostname); } catch { return false; } }
  async function login(parent) {
    if (pending) { loginWindow?.show(); return pending; }
    pending = new Promise((resolve, reject) => {
      const authSession = session.fromPartition('onelink-login');
      requestLogger?.observeSession(authSession);
      authSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      authSession.setPermissionCheckHandler(() => false);
      const window = new BrowserWindow({ width: 1000, height: 780, parent, title: '登录 OneLinkAI', webPreferences: {
        session: authSession, nodeIntegration: false, contextIsolation: true, sandbox: true,
      } });
      loginWindow = window;
      // Direct login supports an HTTPS return URL. Capture its navigation before it
      // leaves the window, avoiding SPA success-page and custom-protocol handoffs.
      const callbackState = randomBytes(32).toString('hex');
      const callback = WEBSITE + '/onekey/callback?state=' + callbackState;
      let settled = false;
      let importing = false;
      const fail = error => {
        if (settled) return;
        settled = true;
        reject(error);
        window.close();
      };
      async function complete(params) {
        if (settled || importing) return;
        if (params.get('unauthorized') === 'true') { fail(new Error('已取消登录授权')); return; }
        if (!params.get('access_token')) {
          if (params.has('openId') || params.has('secret')) fail(new Error('onekey 尚未配置为平台内部客户端，请联系平台管理员检查客户端注册信息'));
          else fail(new Error('登录回调未返回 access_token，请重新登录'));
          return;
        }
        importing = true;
        try {
          const result = await platform.acceptSession({ accessToken: params.get('access_token'), refreshToken: params.get('refresh_token') || '', clientType: CLIENT_NAME });
          if (settled) return;
          settled = true;
          resolve(result);
          window.close();
          if (parent && !parent.isDestroyed()) {
            if (parent.isMinimized()) parent.restore();
            parent.show();
            parent.focus();
          }
        } catch (error) { fail(new Error('登录会话接入失败：' + error.message)); }
      }
      function receive(url) {
        let parsed;
        try { parsed = new URL(url); } catch { return false; }
        const params = parsed.searchParams;
        const localCallback = parsed.origin === WEBSITE && parsed.pathname === '/onekey/callback' && params.get('state') === callbackState;
        const successPage = parsed.origin === WEBSITE && parsed.pathname === '/studio/login/success' && params.get('callback') === callback;
        const cancelPage = parsed.origin === WEBSITE && parsed.pathname === '/studio/login/cancel' && params.get('callback') === callback;
        if (!localCallback && !successPage && !cancelPage) return false;
        if (cancelPage) { fail(new Error('已取消登录授权')); return true; }
        if (successPage && params.get('inOrOutClient') !== '0') {
          fail(new Error('onekey 尚未配置为平台内部客户端，请联系平台管理员检查客户端注册信息'));
          return true;
        }
        void complete(params);
        return true;
      }
      const isCallbackRoute = url => {
        try { const parsed = new URL(url); return parsed.origin === WEBSITE && parsed.pathname === '/onekey/callback'; } catch { return false; }
      };
      const navigate = (event, url) => {
        if (receive(url) || isCallbackRoute(url) || !allowed(url)) event.preventDefault();
      };
      window.webContents.setWindowOpenHandler(({ url }) => {
        if (!receive(url) && !isCallbackRoute(url) && allowed(url)) window.loadURL(url).catch(() => {});
        return { action: 'deny' };
      });
      window.webContents.on('will-navigate', navigate);
      window.webContents.on('will-redirect', navigate);
      window.webContents.on('will-frame-navigate', (event, details) => {
        const url = typeof details === 'string' ? details : (details?.url || event.url);
        if (receive(url) || isCallbackRoute(url)) event.preventDefault();
      });
      // React Router can change the success URL without a network navigation.
      window.webContents.on('did-navigate', (_event, url) => receive(url));
      window.webContents.on('did-navigate-in-page', (_event, url, isMainFrame) => { if (isMainFrame !== false) receive(url); });
      // The deployed direct OAuth branch saves the user and token but omits
      // user-login-success, leaving QuickLogin in its loading state. Restore
      // that UI event only; the user still confirms consent on the website.
      window.webContents.on('dom-ready', () => {
        if (settled || !allowed(window.webContents.getURL())) return;
        void window.webContents.executeJavaScript(directLoginReadyScript(WEBSITE, callback))
          .catch(() => {}); // Navigation can destroy the old execution context.
      });
      window.webContents.on('will-attach-webview', event => event.preventDefault());
      window.on('closed', () => {
        if (loginWindow === window) loginWindow = null;
        if (!settled) { settled = true; reject(new Error('已取消登录')); }
      });
      // Import only the attempt-bound callback after the website completes consent.
      // Ordinary website login URLs and intermediate router tokens are ignored.
      Promise.resolve().then(async () => {
        const url = authorizationURL(authorizationKey, callback);
        // A cached router login has no direct onekey token. Start a fresh direct
        // authorization rather than sending that stale session to quickLogin.
        await authSession.clearStorageData();
        if (settled) return;
        await registerClient(fetcher);
        if (!settled) await window.loadURL(url);
      }).catch(error => fail(new Error('登录授权初始化失败：' + error.message)));
    }).finally(() => { pending = null; });
    return pending;
  }
  async function logout() {
    loginWindow?.close();
    await platform.logout();
    await session.fromPartition('onelink-login').clearStorageData();
    return platform.status();
  }
  return { login, logout };
}
module.exports = { createPlatformLogin };
