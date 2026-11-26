import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runProcessGroup } from './run-process-group.mjs';

test('a timed-out launcher and its runtime child both stop', async () => {
  let childPid;
  try {
    await runProcessGroup(process.execPath, ['-e', `const {spawn}=require('node:child_process'); const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'inherit'}); console.log(c.pid); setInterval(()=>{},1000);`], { timeout: 500 });
    assert.fail('must time out');
  } catch (error) {
    assert.equal(error.code, 'ETIMEDOUT');
    childPid = Number(error.stdout.trim());
    assert.ok(childPid > 0);
  }
  // A killed orphan may remain a zombie briefly while the OS reaps it.
  const { stdout } = await runProcessGroup('/bin/ps', ['-p', String(childPid), '-o', 'stat=']).catch(error => ({ stdout: error.stdout || '' }));
  assert.ok(!stdout.trim() || stdout.trim().startsWith('Z'), `runtime still running: ${stdout}`);
});

test('a launcher exiting normally cannot leave a runtime holding its pipes', async () => {
  const { stdout } = await runProcessGroup(process.execPath, ['-e', `const {spawn}=require('node:child_process'); const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'inherit'}); console.log(c.pid); c.unref(); process.exit(0);`], { timeout: 2000 });
  const pid = Number(stdout.trim());
  assert.ok(pid > 0);
  const result = await runProcessGroup('/bin/ps', ['-p', String(pid), '-o', 'stat=']).catch(error => ({ stdout: error.stdout || '' }));
  assert.ok(!result.stdout.trim() || result.stdout.trim().startsWith('Z'));
});
