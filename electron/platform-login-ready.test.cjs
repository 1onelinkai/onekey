const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { directLoginReadyScript } = require('./platform-login-ready.cjs');
const origin = 'https://scenic.wanlian.cloud';
const callback = origin + '/onekey/callback?state=test';
function page(overrides = {}) {
  const local = new Map(), session = new Map(), events = [];
  let poll, cleanup, cleared = false;
  const location = { origin, pathname: '/quickLogin', ...overrides };
  const context = { location, Event: class { constructor(type) { this.type = type; } },
    localStorage: { getItem: key => local.get(key) }, sessionStorage: { getItem: key => session.get(key) },
    window: { dispatchEvent: event => events.push(event.type), addEventListener: (_name, fn) => { cleanup = fn; } },
    setInterval: fn => { poll = fn; return 1; }, clearInterval: () => { cleared = true; } };
  vm.runInNewContext(directLoginReadyScript(origin, callback), context);
  const put = (store, key, value) => store.set(key, JSON.stringify(value));
  put(local, 'quickLoginContext', { clientName: 'onekey', loginMode: 'direct', callback });
  return { local, session, events, put, context, location, tick: () => poll?.(), cleanup: () => cleanup?.(), get cleared() { return cleared; } };
}
test('direct OAuth completion restores loading UI without consuming tokens or authorizing', () => {
  const p = page(); p.tick(); assert.deepEqual(p.events, []);
  p.put(p.session, 'quickLoginDirectToken', { access_token: 'onekey-token' });
  p.tick(); assert.deepEqual(p.events, [], 'wait for successful user info too');
  p.put(p.local, 'user', { userId: 7 }); p.tick(); p.tick();
  assert.deepEqual(p.events, ['user-login-success']);
  assert.ok(p.session.has('quickLoginDirectToken'), 'website retains token until user consent');
  assert.equal(p.location.pathname, '/quickLogin');
  p.cleanup(); assert.equal(p.cleared, true);
});
for (const invalid of ['origin', 'callback', 'client', 'mode', 'route', 'router-token', 'malformed']) test('ready event ignores ' + invalid, () => {
  const p = page(invalid === 'origin' ? { origin: 'https://evil.example' } : {});
  p.put(p.session, 'quickLoginDirectToken', { access_token: 'onekey-token' });
  p.put(p.local, 'user', { userId: 7 });
  const c = JSON.parse(p.local.get('quickLoginContext'));
  if (invalid === 'callback') c.callback += 'old';
  if (invalid === 'client') c.clientName = 'router';
  if (invalid === 'mode') c.loginMode = 'swap';
  p.put(p.local, 'quickLoginContext', c);
  if (invalid === 'route') p.location.pathname = '/Login';
  if (invalid === 'router-token') { p.session.clear(); p.local.set('access_token', 'router-token'); }
  if (invalid === 'malformed') p.session.set('quickLoginDirectToken', '{');
  p.tick(); assert.deepEqual(p.events, []);
});
