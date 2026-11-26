const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createAgentService } = require('./agents.cjs');
const { installedLocations, locateDesktop } = require('./windows-detection.cjs');
const { createAgentLauncher } = require('./agent-launcher.cjs');
async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'onekey-win-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const env = { Path: path.join(home, 'empty'), LOCALAPPDATA: path.join(home, 'Local'), APPDATA: path.join(home, 'Roaming'), ProgramFiles: path.join(home, 'Program Files') };
  const put = async file => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, 'fixture'); return file; };
  return { home, env, put };
}
test('Windows detects user/system desktop apps, versioned installs and npm CLIs outside PATH', async t => {
  const { home, env, put } = await fixture(t);
  const expected = {
    workbuddy: await put(path.join(env.LOCALAPPDATA, 'Programs/WorkBuddy/WorkBuddy.exe')),
    vscode: await put(path.join(env.ProgramFiles, 'Microsoft VS Code/Code.exe')),
    'claude-desktop': await put(path.join(env.LOCALAPPDATA, 'Claude/app-2.10.0/Claude.exe')),
    codex: await put(path.join(env.APPDATA, 'npm/codex.cmd')),
    gemini: await put(path.join(home, 'extra/gemini.cmd')),
  };
  env.Path = '"' + path.join(home, 'extra') + '";' + env.Path;
  await fs.mkdir(path.join(home, '.zcode/v2'), { recursive: true });
  let queries = 0;
  const service = createAgentService({ home, env, platform: 'win32', dataDir: path.join(home, 'state'), command: async file => {
    assert.equal(file, 'powershell.exe'); queries++; return { stdout: '[]' };
  } });
  const clients = await service.detect();
  assert.equal(queries, 1);
  for (const [id, file] of Object.entries(expected)) {
    const found = clients.find(item => item.id === id);
    assert.equal(found.installed, true, id); assert.equal(found.executable, file, id);
  }
  assert.equal(clients.find(item => item.id === 'zcode').installed, false);
  const wb = clients.find(item => item.id === 'workbuddy');
  assert.deepEqual(wb.launchChoices, [{ kind: 'desktop', label: '客户端' }]);
  let started;
  const launcher = createAgentLauncher({ platform: 'win32', home, env, detect: async () => [wb], start: async file => { started = file; } });
  await launcher.launch({ client: 'workbuddy', target: 'desktop' });
  assert.equal(started, expected.workbuddy);
});
test('Windows registry supports custom installs and rejects stale installation records', async t => {
  const { home, env, put } = await fixture(t);
  const executable = await put(path.join(home, 'custom location/WorkBuddy.exe'));
  const command = async () => ({ stdout: '\uFEFF' + JSON.stringify([{ DisplayName: 'WorkBuddy', DisplayIcon: '"' + executable + '",0' }]) });
  const records = await installedLocations(command);
  assert.equal(await locateDesktop('workbuddy', home, env, records), executable);
  await fs.rm(executable);
  assert.equal(await locateDesktop('workbuddy', home, env, records), null);
  assert.deepEqual(await installedLocations(async () => { throw new Error('PowerShell unavailable'); }), []);
});

test('Windows desktop detection ignores leftover command wrappers and resolves the real editor', async t => {
  const { home, env, put } = await fixture(t);
  const bin = path.join(home, 'portable editor/bin');
  env.Path = bin;
  await put(path.join(bin, 'code.cmd'));
  await put(path.join(bin, 'workbuddy.cmd'));
  await fs.mkdir(path.join(home, '.workbuddy'), { recursive: true });
  const service = createAgentService({ home, env, platform: 'win32', dataDir: path.join(home, 'state'), command: async () => ({ stdout: '[]' }) });
  let clients = await service.detect();
  assert.equal(clients.find(item => item.id === 'vscode').installed, false);
  assert.equal(clients.find(item => item.id === 'workbuddy').installed, false);
  const executable = await put(path.join(home, 'portable editor/Code.exe'));
  clients = await service.detect();
  assert.equal(clients.find(item => item.id === 'vscode').executable, executable);
  await fs.rm(executable);
  clients = await service.detect();
  assert.equal(clients.find(item => item.id === 'vscode').installed, false);
  assert.equal(clients.find(item => item.id === 'workbuddy').configExists, true);
});

test('Windows resolves current-user package, App Paths and shortcut targets, and checks their files again', async t => {
  const { home, env, put } = await fixture(t);
  const cases = [
    ['claude-desktop', 'appx', 'Anthropic.Claude', 'store package/app/Claude.exe'],
    ['zcode', 'shortcut', 'ZCode', 'other drive/ZCode.exe'],
    ['zed', 'app-path', 'Zed.exe', 'custom/Zed.exe'],
    ['workbuddy', 'shortcut', 'WorkBuddy', '工作目录/WorkBuddy.exe'],
  ];
  for (const [id, Source, DisplayName, relative] of cases) {
    const executable = await put(path.join(home, relative));
    const records = [{ Source, DisplayName, TargetPath: executable }];
    assert.equal(await locateDesktop(id, home, env, records), executable, id);
    await fs.rm(executable);
    assert.equal(await locateDesktop(id, home, env, records), null, id);
  }
  const unrelated = await put(path.join(home, 'custom/uninstall.exe'));
  assert.equal(await locateDesktop('workbuddy', home, env, [{ DisplayName: 'WorkBuddy', Source: 'shortcut', TargetPath: unrelated, DisplayIcon: unrelated }]), null);
});

test('Windows expands quoted registry/environment paths and falls back when a candidate is stale', async t => {
  const { home, env, put } = await fixture(t);
  const executable = await put(path.join(home, '自定义目录/WorkBuddy.exe'));
  env.CUSTOM_APPS = path.dirname(executable);
  assert.equal(await locateDesktop('workbuddy', home, env, [{ DisplayName: 'WorkBuddy', DisplayIcon: '"%custom_apps%/WorkBuddy.exe",-2' }]), executable);
  assert.equal(await locateDesktop('workbuddy', home, env, [{ DisplayName: 'WorkBuddy', InstallLocation: '"%CUSTOM_APPS%"' }]), executable);
  env.Path = '"%CUSTOM_APPS%";;relative-directory';
  assert.equal(await locateDesktop('workbuddy', home, env), executable);
});

test('Windows detects installation and removal in one process even with stale registry/config data', async t => {
  const { home, env, put } = await fixture(t);
  const executable = path.join(home, 'registered/WorkBuddy.exe');
  let queries = 0;
  const service = createAgentService({ home, env, platform: 'win32', dataDir: path.join(home, 'state'), command: async () => {
    queries++;
    return { stdout: JSON.stringify([{ DisplayName: 'WorkBuddy', DisplayIcon: executable }]) };
  } });
  const find = async () => (await service.detect()).find(item => item.id === 'workbuddy');
  assert.equal((await find()).installed, false);
  await put(executable);
  assert.equal((await find()).installed, true);
  await fs.mkdir(path.join(home, '.workbuddy'), { recursive: true });
  await fs.rm(executable);
  const removed = await find();
  assert.equal(removed.installed, false);
  assert.equal(removed.configExists, true);
  assert.deepEqual(removed.launchChoices, []);
  assert.equal(queries, 3);
});

test('Windows Codex desktop and CLI are detected and launched independently', async t => {
  const { home, env, put } = await fixture(t);
  const desktop = await put(path.join(home, 'store/app/Codex.exe'));
  const cli = await put(path.join(env.APPDATA, 'npm/codex.cmd'));
  const records = [{ Source: 'appx', DisplayName: 'OpenAI.Codex', TargetPath: desktop }];
  const service = createAgentService({ home, env, platform: 'win32', dataDir: path.join(home, 'state'), command: async () => ({ stdout: JSON.stringify(records) }) });
  const find = async () => (await service.detect()).find(item => item.id === 'codex');
  const both = await find();
  assert.equal(both.bundle, desktop);
  assert.equal(both.executable, cli);
  assert.deepEqual(both.launchChoices.map(choice => choice.kind), ['desktop', 'cli']);
  let opened;
  const launcher = createAgentLauncher({ platform: 'win32', home, env, detect: service.detect, openPath: async file => { opened = file; return ''; } });
  await launcher.launch({ client: 'codex', target: 'desktop' });
  assert.equal(opened, desktop);
  await fs.rm(cli);
  assert.deepEqual((await find()).launchChoices.map(choice => choice.kind), ['desktop']);
  await fs.rm(desktop);
  assert.equal((await find()).installed, false);
});

test('Windows skips stale npm and managed wrappers and continues to another valid installation', async t => {
  const { home, env, put } = await fixture(t);
  const managed = path.join(home, '.onelinkai/managed/bin/codex.cmd');
  const target = path.join(home, '.onelinkai/managed/clients/codex.cmd');
  await put(managed);
  await fs.writeFile(managed, `@echo off\r\ncall "${target}" %*\r\n`);
  const npm = await put(path.join(env.APPDATA, 'npm/codex.cmd'));
  await fs.writeFile(npm, '@echo off\r\n"%dp0%\\node.exe" "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n');
  const service = createAgentService({ home, env, platform: 'win32', dataDir: path.join(home, 'state'), command: async () => ({ stdout: '[]' }) });
  const find = async () => (await service.detect()).find(item => item.id === 'codex');
  assert.equal((await find()).installed, false);
  const entry = await put(path.join(env.APPDATA, 'npm/node_modules/@openai/codex/bin/codex.js'));
  assert.equal((await find()).executable, npm);
  await put(target);
  assert.equal((await find()).executable, managed);
  await fs.rm(target);
  await fs.rm(entry);
  assert.equal((await find()).installed, false);
});

test('Windows default locations still work when PowerShell discovery is unavailable', async t => {
  const { home, env, put } = await fixture(t);
  const executable = await put(path.join(env.LOCALAPPDATA, 'Programs/WorkBuddy/WorkBuddy.exe'));
  const service = createAgentService({ home, env, platform: 'win32', dataDir: path.join(home, 'state'), command: async () => { throw new Error('blocked'); } });
  assert.equal((await service.detect()).find(item => item.id === 'workbuddy').executable, executable);
});

test('Windows native PowerShell discovery emits valid JSON without launching clients', { skip: process.platform !== 'win32' }, async () => {
  const { promisify } = require('node:util');
  const execute = promisify(require('node:child_process').execFile);
  let payload;
  await installedLocations(async (file, args, options) => {
    const result = await execute(file, args, options);
    payload = JSON.parse(result.stdout.replace(/^\uFEFF/, ''));
    return result;
  });
  assert.ok(Array.isArray(payload), 'PowerShell must complete and produce its discovery records');
  assert.ok(payload.every(record => record && typeof record.DisplayName === 'string' || record?.DisplayName === null));
});

for (const source of ['registry', 'app-path', 'shortcut', 'appx', 'default']) test(`Windows recognizes ChatGPT-named Codex desktop via ${source} and launches it beside CLI`, async t => {
  const { home, env, put } = await fixture(t);
  const desktop = await put(source === 'default' ? path.join(env.LOCALAPPDATA, 'Programs/ChatGPT/app-26.11.0/ChatGPT.exe') : path.join(home, 'custom ChatGPT/app/ChatGPT.exe'));
  const cli = await put(path.join(env.APPDATA, 'npm/codex.cmd'));
  const records = source === 'default' ? [] : source === 'registry'
    ? [{ DisplayName: 'ChatGPT', DisplayIcon: `"${desktop}",0` }]
    : [{ Source: source, DisplayName: source === 'appx' ? 'OpenAI.ChatGPT-Desktop' : 'ChatGPT', TargetPath: desktop }];
  const service = createAgentService({ home, env, platform: 'win32', dataDir: path.join(home, 'state'), command: async () => ({ stdout: JSON.stringify(records) }) });
  const find = async () => (await service.detect()).find(item => item.id === 'codex');
  const client = await find();
  assert.equal(client.bundle, desktop);
  assert.equal(client.executable, cli);
  assert.deepEqual(client.launchChoices.map(choice => choice.kind), ['desktop', 'cli']);
  let opened;
  const launcher = createAgentLauncher({ home, env, platform: 'win32', detect: service.detect, openPath: async file => { opened = file; return ''; }, execute: async () => assert.fail('desktop selection must not start a terminal') });
  await launcher.launch({ client: 'codex', target: 'desktop' });
  assert.equal(opened, desktop);
  await fs.rm(desktop);
  const removed = await find();
  assert.equal(removed.bundle, undefined);
  assert.deepEqual(removed.launchChoices.map(choice => choice.kind), ['cli']);
});
