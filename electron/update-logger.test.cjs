const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createUpdateLogger } = require('./update-logger.cjs');

test('update logs go to a file without using the console', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onekey-logger-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'nested/updates.log');
  const logger = createUpdateLogger(file);
  logger.debug('Closing proxy server');
  logger.error(new Error('download failed'));
  assert.match(fs.readFileSync(file, 'utf8'), /\[debug\] Closing proxy server/);
  assert.match(fs.readFileSync(file, 'utf8'), /\[error\] Error: download failed/);
});
test('a broken or unwritable log destination cannot throw into the updater', () => {
  const logger = createUpdateLogger('/dev/null/updates.log', { append() { throw Object.assign(new Error('broken pipe'), { code: 'EPIPE' }); } });
  for (const method of ['info', 'warn', 'error', 'debug']) assert.doesNotThrow(() => logger[method]('update'));
});
