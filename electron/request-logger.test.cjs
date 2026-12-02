const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequestLogger, safeText } = require('./request-logger.cjs');
function fixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onekey-http-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'requests.log');
  const logger = createRequestLogger(file, options);
  return { logger, file };
}
test('logs a real response without leaking headers, queries, body values or tokens', async t => {
  const published = []; const { logger, file } = fixture(t, { publish: entry => published.push(entry) });
  const payload = { code: 200, data: { access_token: 'RESPONSE_SECRET' } };
  const response = new Response(JSON.stringify(payload), { status: 200 });
  const fetcher = logger.wrap(async () => response);
  const result = await fetcher('https://u:URL_PASSWORD@example.com/sso?access_token=QUERY_SECRET&clientType=onekey', {
    method: 'POST', headers: { Authorization: 'Bearer HEADER_SECRET' },
    body: JSON.stringify({ password: 'BODY_SECRET', token: 'TOKEN_SECRET', page: 2, phone: 'PHONE_SECRET' }),
  });
  assert.equal(result, response); assert.deepEqual(await result.json(), payload);
  const log = fs.readFileSync(file, 'utf8');
  for (const secret of ['URL_PASSWORD', 'QUERY_SECRET', 'HEADER_SECRET', 'BODY_SECRET', 'TOKEN_SECRET', 'RESPONSE_SECRET', 'PHONE_SECRET']) assert.ok(!log.includes(secret), secret);
  assert.match(log, /businessCode":200/); assert.match(log, /durationMs/); assert.equal(published.length, 3);
  assert.equal(published[0].id, published[2].id);
});
test('network errors remain unchanged and arbitrary error messages are not logged', async t => {
  const { logger, file } = fixture(t); const error = new TypeError('arbitrary credential SENSITIVE');
  await assert.rejects(logger.wrap(async () => { throw error; })('https://example.com'), candidate => candidate === error);
  assert.ok(!fs.readFileSync(file, 'utf8').includes('SENSITIVE'));
  assert.equal(logger.recent().at(-1).phase, 'error');
});
test('binary streams are neither read nor cloned', async t => {
  const { logger } = fixture(t); const response = new Response('binary');
  const returned = await logger.wrap(async () => response)('https://example.com/app.dmg');
  assert.equal(response.bodyUsed, false); assert.equal(await returned.text(), 'binary');
});
test('log rotation is bounded and broken destinations do not break requests', async t => {
  const { logger, file } = fixture(t, { maxBytes: 80, publish: () => { throw new Error('window closed'); } });
  for (let i = 0; i < 205; i++) logger.record({ phase: 'test', i });
  assert.equal(logger.recent().length, 200); assert.ok(fs.existsSync(file + '.2'));
  assert.ok(!fs.existsSync(file + '.3'));
  const broken = createRequestLogger('/dev/null/requests.log');
  assert.equal((await broken.wrap(async () => new Response('ok'))('https://example.com')).status, 200);
});
test('update diagnostic strings redact JSON credentials and signed URLs', () => {
  const value = safeText('https://example.com/file?signature=SIGNED_SECRET {"access_token":"JSON_SECRET"} Bearer BEARER_SECRET apiKey=KEY_SECRET');
  for (const secret of ['SIGNED_SECRET', 'JSON_SECRET', 'BEARER_SECRET', 'KEY_SECRET']) assert.ok(!value.includes(secret));
});
test('login session observation installs once and records safe metadata', t => {
  const { logger } = fixture(t); const listeners = {}; let registrations = 0;
  const session = { webRequest: Object.fromEntries(['onBeforeRequest', 'onCompleted', 'onErrorOccurred'].map(name => [name, (_filter, listener) => { registrations++; listeners[name] = listener; }])) };
  logger.observeSession(session); logger.observeSession(session); assert.equal(registrations, 3);
  let allowed = false;
  listeners.onBeforeRequest({ id: 1, method: 'GET', url: 'https://example.com/callback?access_token=SECRET' }, () => { allowed = true; });
  listeners.onCompleted({ id: 1, url: 'https://example.com/callback?access_token=SECRET', statusCode: 200 });
  assert.equal(allowed, true); assert.equal(logger.recent().at(-1).status, 200);
  assert.ok(!JSON.stringify(logger.recent()).includes('=SECRET'));
});
