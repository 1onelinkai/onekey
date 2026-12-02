// Diagnostic regression against the current public website bundle; uses synthetic OAuth API responses.
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { directLoginReadyScript } = require('../electron/platform-login-ready.cjs');
(async () => {
  const html = await (await fetch('https://scenic.wanlian.cloud')).text();
  const mainPath = html.match(/src="([^\"]*\/assets\/main-[^\"]+\.js)"/)?.[1];
  assert.ok(mainPath, 'find deployed main bundle');
  const main = await (await fetch(new URL(mainPath, 'https://scenic.wanlian.cloud'))).text();
  const quickPath = main.match(/QuickLogin-[\w-]+\.js/)?.[0];
  assert.ok(quickPath, 'find deployed QuickLogin');
  const quick = await (await fetch('https://scenic.wanlian.cloud/assets/' + quickPath)).text();
  const start = quick.indexOf('fe=async()=>{');
  const end = quick.indexOf(',ne=()=>', start);
  assert.ok(start >= 0 && end > start, 'identify deployed OAuth callback function');
  const body = quick.slice(start + 3, end);
  const local = new Map(), session = new Map();
  const callback = 'https://scenic.wanlian.cloud/onekey/callback?state=regression';
  local.set('quickLoginContext', JSON.stringify({ clientName: 'onekey', loginMode: 'direct', callback }));
  let state = 'loading', poll;
  const ctx = {
    N: () => 1, b: { current: true },
    u: new URLSearchParams({state:'state', githubParams:JSON.stringify({authRequestId:'id',clientType:'onekey'})}),
    W:null,R:'oauth-code',y:'github', c: msg => assert.fail(msg), s: x => x,
    d: value => { state = value; }, me() {}, pe() {}, he() {},
    P:{get:async()=>({data:{code:200,data:{userId:7}}})},
    // Simulate the actual Ud direct-success storage side effects, which omit
    // user-login-success. No real OAuth codes, credentials or tokens are used.
    Te: async () => { session.set('quickLoginDirectToken',JSON.stringify({access_token:'synthetic'})); local.set('user',JSON.stringify({userId:7}));return true; },
    location:{origin:'https://scenic.wanlian.cloud',pathname:'/quickLogin'},
    localStorage:{getItem:key=>local.get(key)},sessionStorage:{getItem:key=>session.get(key)},
    Event:class {constructor(type){this.type=type;}},
    window:{dispatchEvent:event=>{if(event.type==='user-login-success') state='auth';},addEventListener(){}},
    setInterval: fn => {poll=fn;return 1;},clearInterval(){}
  };
  vm.createContext(ctx);
  await vm.runInContext('(' + body + ')()',ctx);
  assert.equal(state,'loading');
  console.log('CURRENT deployed OAuth success handler reproduced: stays loading after successful direct login');
  vm.runInContext(directLoginReadyScript(ctx.location.origin,callback),ctx);
  poll(); assert.equal(state,'auth');
  assert.ok(session.has('quickLoginDirectToken'));
  console.log('Desktop compatibility event restores authorization UI; token stays in website until consent: PASS');
})().catch(e=>{console.error(e);process.exitCode=1;});
