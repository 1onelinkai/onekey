const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createAgentService } = require('./agents.cjs');
const { createAgentLauncher } = require('./agent-launcher.cjs');

async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'onekey-mac-codex-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const applicationDirs = [path.join(home, 'Applications'), path.join(home, 'user/Applications')];
  const metadata = new Map();
  const put = async file => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, '#!/bin/sh\nexit 0\n', { mode: 0o700 }); return file; };
  const app = async (base, name, identity = 'com.openai.codex', executable = 'ChatGPT') => {
    const bundle = path.join(base, name);
    const plist = path.join(bundle, 'Contents/Info.plist');
    await fs.mkdir(path.dirname(plist), { recursive: true });
    await fs.writeFile(plist, `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${identity}</string><key>CFBundleExecutable</key><string>${executable}</string></dict></plist>`);
    metadata.set(plist, { CFBundleIdentifier: identity, CFBundleExecutable: executable, CFBundleShortVersionString: '26.11.0' });
    await put(path.join(bundle, 'Contents/MacOS', executable));
    return bundle;
  };
  const cli = await put(path.join(home, 'bin/codex'));
  const service = createAgentService({ home, platform: 'darwin', env: { PATH: path.dirname(cli) }, dataDir: path.join(home, 'state'), applicationDirs,
    command: async (file, args) => {
      if (file === '/usr/libexec/PlistBuddy') {
        const property = args[1].replace('Print :', '');
        const value = metadata.get(args[2])?.[property];
        if (!value) throw new Error('missing bundle property');
        return { stdout: value };
      }
      return { stdout: '1.0.0' };
    },
  });
  const find = async () => (await service.detect()).find(item => item.id === 'codex');
  return { home, applicationDirs, app, put, cli, service, find };
}

for (const name of ['ChatGPT.app', 'Codex.app', 'My Coding.app']) test(`macOS detects and launches ${name} in the user Applications folder`, async t => {
  const { applicationDirs, app, cli, service, find } = await fixture(t);
  const bundle = await app(applicationDirs[1], name);
  const found = await find();
  assert.equal(found.bundle, bundle);
  assert.equal(found.executable, cli);
  assert.deepEqual(found.launchChoices.map(choice => choice.kind), ['desktop', 'cli']);
  let opened;
  const launcher = createAgentLauncher({ platform: 'darwin', detect: service.detect, openPath: async file => { opened = file; return ''; }, execute: async () => assert.fail('desktop must not invoke terminal') });
  await launcher.launch({ client: 'codex', target: 'desktop' });
  assert.equal(opened, bundle);
  await fs.rm(path.join(bundle, 'Contents/MacOS/ChatGPT'));
  const removed = await find();
  assert.equal(removed.bundle, undefined);
  assert.deepEqual(removed.launchChoices.map(choice => choice.kind), ['cli']);
  await assert.rejects(launcher.launch({ client: 'codex', target: 'desktop' }), /启动方式/);
});

test('macOS rejects stale Codex folders and a different application with the same filename', async t => {
  const { applicationDirs, app, find } = await fixture(t);
  await fs.mkdir(path.join(applicationDirs[0], 'Codex.app'), { recursive: true });
  await app(applicationDirs[0], 'ChatGPT.app', 'com.openai.chat');
  assert.equal((await find()).bundle, undefined);
  await app(applicationDirs[0], 'Codex.app', 'example.unrelated', 'Codex');
  assert.equal((await find()).bundle, undefined);
  const valid = await app(applicationDirs[1], 'ChatGPT.app');
  assert.equal((await find()).bundle, valid);
});

test('macOS resolves embedded Codex CLI relative to a renamed/user-installed ChatGPT bundle', async t => {
  const { applicationDirs, app, put, cli, find } = await fixture(t);
  const bundle = await app(applicationDirs[1], 'Renamed ChatGPT.app');
  await fs.rm(cli);
  const embedded = await put(path.join(bundle, 'Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'));
  const found = await find();
  assert.equal(found.bundle, bundle);
  assert.equal(found.executable, embedded);
  await fs.rm(embedded);
  assert.equal((await find()).bundle, bundle);
});
