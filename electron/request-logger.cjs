const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const SAFE_QUERY = new Set(['platform', 'arch', 'currentVersion', 'page', 'pageSize', 'clientType']);
function safeURL(value) {
  try {
    const url = new URL(value);
    url.username = ''; url.password = ''; url.hash = '';
    for (const key of new Set(url.searchParams.keys())) if (!SAFE_QUERY.has(key)) url.searchParams.set(key, '[REDACTED]');
    return url.href.replace(/sk-[\w-]+/gi, '[REDACTED]');
  } catch { return '[invalid URL]'; }
}
function safeText(value) {
  return String(value).replace(/https?:\/\/[^\s<>"']+/g, safeURL)
    .replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/sk-[\w-]+/gi, '[REDACTED]')
    .replace(/((?:access[_-]?token|refresh[_-]?token|api[_-]?key|password|secret|authorization)["']?\s*[=:]\s*["']?)[^\s,;"'&}]+/gi, '$1[REDACTED]').slice(0, 2048);
}
function requestShape(body) {
  if (typeof body !== 'string') return body == null ? undefined : '[body omitted]';
  try {
    const parsed = JSON.parse(body);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '[body omitted]';
    return Object.fromEntries(Object.keys(parsed).slice(0, 40).map(key => [key,
      SAFE_QUERY.has(key) && ['string', 'number', 'boolean'].includes(typeof parsed[key]) ? safeText(parsed[key]) : '[REDACTED]']));
  } catch { return '[body omitted]'; }
}
function createRequestLogger(file, { publish = () => {}, maxBytes = 2 * 1024 * 1024 } = {}) {
  const recent = [];
  function record(entry) {
    const item = { time: new Date().toISOString(), ...entry };
    recent.push(item); if (recent.length > 200) recent.shift();
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (fs.existsSync(file) && fs.statSync(file).size >= maxBytes) {
        fs.rmSync(file + '.2', { force: true });
        if (fs.existsSync(file + '.1')) fs.renameSync(file + '.1', file + '.2');
        fs.renameSync(file, file + '.1');
      }
      fs.appendFileSync(file, JSON.stringify(item) + '\n', { mode: 0o600 });
    } catch { /* Diagnostics must not break requests. */ }
    try { publish(item); } catch { /* Window may have closed. */ }
  }
  function wrap(fetcher) {
    return async (input, options = {}) => {
      const id = randomUUID(); const started = performance.now();
      const url = safeURL(typeof input === 'string' || input instanceof URL ? input : input.url);
      record({ id, phase: 'request', method: options.method || input?.method || 'GET', url, params: requestShape(options.body) });
      try {
        const response = await fetcher(input, options);
        record({ id, phase: 'response', url, status: response.status, durationMs: Math.round(performance.now() - started) });
        // Observe JSON only when the caller reads it; never clone/buffer downloads.
        const json = response.json.bind(response);
        response.json = async () => {
          try {
            const data = await json();
            record({ id, phase: 'result', url, businessCode: typeof data?.code === 'number' ? data.code : undefined,
              dataType: Array.isArray(data?.data) ? 'array' : typeof data?.data });
            return data;
          } catch (error) {
            record({ id, phase: 'parse-error', url, error: safeText(error.name) }); throw error;
          }
        };
        return response;
      } catch (error) {
        record({ id, phase: 'error', url, durationMs: Math.round(performance.now() - started),
          error: safeText(error.name || 'Error'), code: safeText(error.cause?.code || error.code || '') });
        throw error;
      }
    };
  }
  const observed = new WeakSet();
  function observeSession(session) {
    if (!session?.webRequest || observed.has(session)) return;
    observed.add(session);
    const requests = new Map();
    const filter = { urls: ['https://*/*', 'http://*/*'] };
    session.webRequest.onBeforeRequest(filter, (details, done) => {
      const id = 'browser-' + details.id;
      requests.set(details.id, performance.now());
      record({ id, phase: 'request', method: details.method, url: safeURL(details.url), source: 'login-window' });
      done({});
    });
    const finish = details => {
      const started = requests.get(details.id); requests.delete(details.id);
      record({ id: 'browser-' + details.id, phase: details.error ? 'error' : 'response',
        url: safeURL(details.url), status: details.statusCode, error: details.error ? safeText(details.error) : undefined,
        durationMs: started == null ? undefined : Math.round(performance.now() - started), source: 'login-window' });
    };
    session.webRequest.onCompleted(filter, finish);
    session.webRequest.onErrorOccurred(filter, finish);
  }
  return { wrap, record, observeSession, recent: () => recent.slice() };
}
module.exports = { createRequestLogger, safeURL, safeText };
