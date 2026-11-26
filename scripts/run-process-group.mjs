import { spawn } from 'node:child_process';

// The macOS app launcher creates a runtime child. Terminate the entire test group
// before closing capture pipes or removing its temporary application directory.
export async function runProcessGroup(file, args, { timeout = 30000, maxBuffer = 1024 * 1024, ...options } = {}) {
  if (process.platform === 'win32') throw new Error('Process-group verification requires POSIX');
  const child = spawn(file, args, { ...options, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const stop = () => {
    if (!child.pid) return;
    try { process.kill(-child.pid, 'SIGKILL'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  };
  let stdout = '', stderr = '', timedOut = false, overflow = false;
  for (const [stream, name] of [[child.stdout, 'stdout'], [child.stderr, 'stderr']]) {
    stream.setEncoding('utf8');
    stream.on('data', chunk => {
      if (name === 'stdout') stdout += chunk; else stderr += chunk;
      if (Buffer.byteLength(stdout) + Buffer.byteLength(stderr) > maxBuffer) { overflow = true; stop(); }
    });
  }
  const timer = setTimeout(() => { timedOut = true; stop(); }, timeout);
  try {
    return await new Promise((resolve, reject) => {
      child.once('error', reject);
      // Close inherited pipes held by descendants even if the launcher exits first.
      child.once('exit', stop);
      child.once('close', (code, signal) => {
        if (code === 0 && !timedOut && !overflow) resolve({ stdout, stderr });
        else reject(Object.assign(new Error(timedOut ? `Application verification timed out after ${timeout} ms: ${file}` : `Application verification failed: ${file}\n${stderr}`), {
          code: timedOut ? 'ETIMEDOUT' : overflow ? 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' : code,
          signal, stdout, stderr,
        }));
      });
    });
  } finally { clearTimeout(timer); stop(); }
}
