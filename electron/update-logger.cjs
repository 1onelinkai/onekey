const fs = require('node:fs');
const path = require('node:path');
const { format } = require('node:util');

// Update diagnostics must never depend on a terminal or the launcher's pipes.
function createUpdateLogger(file, { append = fs.appendFileSync } = {}) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch { /* Logging cannot block updates. */ }
  const logger = {};
  for (const level of ['info', 'warn', 'error', 'debug']) {
    logger[level] = (...args) => {
      try {
        append(file, `${new Date().toISOString()} [${level}] ${format(...args).slice(0, 16384)}\n`, { mode: 0o600 });
      } catch { /* A missing/unwritable log file must not crash the main process. */ }
    };
  }
  return logger;
}
module.exports = { createUpdateLogger };
