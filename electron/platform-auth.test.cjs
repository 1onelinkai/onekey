const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createDecipheriv, webcrypto } = require('node:crypto');
const { WEBSITE, API, CLIENT_NAME, authorizationURL, registerClient } = require('./platform-auth.cjs');

test('production authorization website and API use their respective origins', () => {
  assert.equal(WEBSITE, 'https://www.onelinkai.cloud');
  assert.equal(API, 'https://api.onelinkai.cloud');
  assert.notEqual(API, WEBSITE);
});

test('authorization URL carries desktop identity in the documented AES-GCM format', async () => {
  const keyString = 'test-router-key';
  const callback = 'onekey-login-test-state';
  const url = new URL(authorizationURL(keyString, callback, 12345));
  assert.equal(url.origin, WEBSITE); assert.equal(url.pathname, '/authorize');
  const [iv, tag, ciphertext] = url.searchParams.get('enc').split(':').map(value => Buffer.from(value, 'base64'));
  assert.equal(iv.length, 12); assert.equal(tag.length, 16);
  const keyBytes = Buffer.from(keyString.padEnd(32, '0'));
  const decipher = createDecipheriv('aes-256-gcm', keyBytes, iv); decipher.setAuthTag(tag);
  const text = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  assert.deepEqual(JSON.parse(text), { clientType: 'client', clientName: 'onekey', name: 'One Key', url: WEBSITE, callback, timestamp: 12345,
    loginMode: 'direct', authScopes: { profile: true, phone: true, realName: false } });
  const browserKey = await webcrypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
  const browserText = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv }, browserKey, Buffer.concat([ciphertext, tag]));
  assert.equal(Buffer.from(browserText).toString('utf8'), text);
  assert.notEqual(authorizationURL(keyString, callback, 12345), url.href);
});

test('missing authorization key fails explicitly', () => {
  for (const key of [undefined, '', null]) assert.throws(() => authorizationURL(key, WEBSITE), /密钥/);
});

for (const code of [200, 362, 363, 364]) test('client registration handles status ' + code, async () => {
  const action = registerClient(async (url, options) => {
    assert.equal(url, API + '/sso/client/register'); assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), { clientName: CLIENT_NAME });
    assert.equal(options.redirect, 'error');
    return { ok: true, json: async () => ({ code, message: 'test-message' }) };
  });
  if ([200, 362].includes(code)) await action;
  else await assert.rejects(action, /客户端注册失败/);
});

test('client registration reports HTTP errors', async () => {
  await assert.rejects(registerClient(async () => ({ ok: false, status: 503 })), /HTTP 503/);
});


test('HTTPS direct login returns the onekey token through a bound web callback', () => {
  const callback = WEBSITE + '/onekey/callback?state=attempt-state';
  const keyString = 'test-router-key';
  const url = new URL(authorizationURL(keyString, callback, 12345));
  const [iv, tag, ciphertext] = url.searchParams.get('enc').split(':').map(value => Buffer.from(value, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(keyString.padEnd(32, '0')), iv);
  decipher.setAuthTag(tag);
  const data = JSON.parse(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString());
  assert.equal(data.clientType, 'web');
  assert.equal(data.clientName, 'onekey');
  assert.equal(data.loginMode, 'direct');
  assert.equal(data.callback, callback);
  assert.deepEqual(data.authScopes, { profile: true, phone: true, realName: false });
});
