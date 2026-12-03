const { createCipheriv, randomBytes } = require('node:crypto');
const WEBSITE = 'https://www.onelinkai.cloud';
// Production authorization pages use the website; API requests use the API origin.
const API = 'https://api.onelinkai.cloud';
const CLIENT_NAME = 'onekey';
// Public authorization transport configuration for the platform's /authorize page.
// This is not a token
// signing secret; the website still requires user login and consent.
const AUTHORIZATION_KEY = 'c233ec6473e7e22bdc222e6af036f462';

function authorizationURL(keyString, callback, timestamp = Date.now()) {
  if (typeof keyString !== 'string' || !keyString) throw new Error('尚未配置 Router 登录加密密钥');
  const key = Buffer.from(keyString.slice(0, 32).padEnd(32, '0'), 'utf8');
  if (key.length !== 32) throw new Error('Router 登录加密密钥必须能转换为 32 字节');
  const clientType = callback.startsWith(WEBSITE + '/onekey/callback?') ? 'web' : 'client';
  const data = { clientType, clientName: CLIENT_NAME, name: 'One Key', url: WEBSITE, callback, timestamp,
    loginMode: 'direct', authScopes: { profile: true, phone: true, realName: false } };
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  const enc = [iv, cipher.getAuthTag(), ciphertext].map(value => value.toString('base64')).join(':');
  return WEBSITE + '/authorize?enc=' + encodeURIComponent(enc);
}

async function registerClient(fetcher = fetch) {
  const response = await fetcher(API + '/sso/client/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientName: CLIENT_NAME }), redirect: 'error', signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error('客户端注册失败：HTTP ' + response.status);
  const result = await response.json();
  // Reusing the registered name is expected on subsequent logins.
  if (![200, 362].includes(result.code)) throw new Error('客户端注册失败：' + String(result.message || '平台响应异常').slice(0, 200));
}

module.exports = { WEBSITE, API, CLIENT_NAME, AUTHORIZATION_KEY, authorizationURL, registerClient };
