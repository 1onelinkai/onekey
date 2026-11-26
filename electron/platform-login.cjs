const { randomBytes } = require('node:crypto');
const { WEBSITE, CLIENT_NAME, authorizationURL, registerClient, AUTHORIZATION_KEY } = require('./platform-auth.cjs');

function createPlatformLogin({ BrowserWindow, session, platform, fetcher = fetch, authorizationKey = AUTHORIZATION_KEY }) {
  let loginWindow;
  let pending;
  const allowedHosts = new Set([new URL(WEBSITE).hostname, 'open.weixin.qq.com', 'open.work.weixin.qq.com', 'graph.qq.com', 'github.com', 'accounts.google.com']);
  function allowed(url) { try { const parsed = new URL(url); return parsed.protocol === 'https:' && allowedHosts.has(parsed.hostname); } catch { return false; } }
  async function login(parent) {
    if (pending) { loginWindow?.show(); return pending; }
    pending = new Promise((resolve, reject) => {
      const authSession = session.fromPartition('onelink-login');
      authSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      authSession.setPermissionCheckHandler(() => false);
      const window = new BrowserWindow({ width: 1000, height: 780, parent, title: '登录 OneLinkAI', webPreferences: {
        session: authSession, nodeIntegration: false, contextIsolation: true, sandbox: true,
      } });
      loginWindow = window;
      // The deployed client flow treats callback as a protocol name. A fresh name binds
      // both the success page and any iframe callback to this particular login attempt.
      const callback = 'onekey-login-' + randomBytes(16).toString('hex');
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
        const localCallback = parsed.protocol === callback + ':' && parsed.hostname === 'open';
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
      const navigate = (event, url) => {
        if (receive(url) || !allowed(url)) event.preventDefault();
      };
      window.webContents.setWindowOpenHandler(({ url }) => {
        if (!receive(url) && allowed(url)) window.loadURL(url).catch(() => {});
        return { action: 'deny' };
      });
      window.webContents.on('will-navigate', navigate);
      window.webContents.on('will-redirect', navigate);
      window.webContents.on('will-frame-navigate', (event, details) => {
        const url = typeof details === 'string' ? details : (details?.url || event.url);
        if (receive(url)) event.preventDefault();
      });
      // React Router can change the success URL without a network navigation.
      window.webContents.on('did-navigate', (_event, url) => receive(url));
      window.webContents.on('did-navigate-in-page', (_event, url, isMainFrame) => { if (isMainFrame !== false) receive(url); });
      window.webContents.on('will-attach-webview', event => event.preventDefault());
      window.on('closed', () => {
        if (loginWindow === window) loginWindow = null;
        if (!settled) { settled = true; reject(new Error('已取消登录')); }
      });
      // Never import the intermediate router token; the authorization page swaps it
      // for the registered onekey client only after the user approves access.
      Promise.resolve().then(async () => {
        const url = authorizationURL(authorizationKey, callback);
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
