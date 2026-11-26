const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { createAgentService, testConnection } = require("./agents.cjs");

async function fixture(t, fast = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "onelink-agent-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const bin = path.join(root, "bin");
  await fs.mkdir(bin);
  for (const name of [
    "claude",
    "claude-desktop",
    "codex",
    "gemini",
    "grok",
    "opencode",
    "openclaw",
    "pi",
    "minimax",
    "dsh",
    "zed",
    "code",
    "zcode",
    "workbuddy",
    "hermes",
  ])
    await fs.writeFile(
      path.join(bin, name),
      '#!/bin/sh\nprintf "1.122.0\\n"\n',
      { mode: 0o700 },
    );
  await fs.mkdir(path.join(root, "Applications/DeepSeek Harness.app"), { recursive: true });
  const secrets = new Map();
  const credentials = {
    get: async (url) => secrets.get(url) ?? null,
    set: async (url, key) => {
      if (key === null) secrets.delete(url);
      else secrets.set(url, key);
    },
    encrypt: (text) => Buffer.from(text),
    decrypt: (buf) => buf.toString(),
  };
  const service = createAgentService({
    home: root,
    dataDir: path.join(root, "state"),
    platform: "darwin",
    env: { PATH: bin },
    credentials,
    ...(fast ? { command: async () => ({ stdout: "1.122.0\n" }) } : {}),
    applicationDirs: [path.join(root, "Applications")],
  });
  return { root, bin, service, secrets };
}
function input(client, protocol = "openai") {
  return {
    client,
    protocol,
    model: "test-model",
    apiKey: "sk-test-private-secret",
    baseURL: "https://api.example.com/v1",
  };
}

test('Zed automatically writes, redacts and restores credentials with its settings', async t => {
  const { service, secrets } = await fixture(t, true);
  const url = 'https://api.example.com/v1';
  secrets.set(url, 'old-private-key');
  const plan = await service.preview(input('zed'));
  assert.equal(plan.requiresManualCredential, false);
  assert.equal(JSON.stringify(plan).includes('old-private-key'), false);
  assert.equal(JSON.stringify(plan).includes(input('zed').apiKey), false);
  assert.match(plan.credential, /macOS 钥匙串/);
  const entry = await service.apply(plan.token);
  assert.equal(entry.requiresManualCredential, false);
  assert.equal(secrets.get(url), input('zed').apiKey);
  assert.match(entry.notice, /API Key 已写入/);
  await service.restore(entry.id);
  assert.equal(secrets.get(url), 'old-private-key');
});

test('Zed model capabilities include every required settings field and repair an older configuration', async t => {
  const { service } = await fixture(t, true);
  const initial = await service.preview(input('zed'));
  const file = initial.files.find(file => file.path.endsWith('settings.json'));
  const settings = JSON.parse(file.content);
  const capabilities = settings.language_models.openai_compatible.OneLinkAI.available_models[0].capabilities;
  // Required booleans in Zed's OpenAiCompatibleModelCapabilities (settings_content).
  for (const field of ['tools', 'images', 'parallel_tool_calls', 'prompt_cache_key'])
    assert.equal(typeof capabilities[field], 'boolean', field);
  assert.equal(capabilities.prompt_cache_key, false);
  delete capabilities.prompt_cache_key;
  settings.unrelated = { keep: true };
  const original = '// existing user settings\n' + JSON.stringify(settings, null, 2) + '\n';
  await fs.mkdir(path.dirname(file.path), { recursive: true });
  await fs.writeFile(file.path, original);
  const result = await service.apply((await service.preview(input('zed'))).token);
  const repairedText = await fs.readFile(file.path, 'utf8');
  const repaired = require('jsonc-parser').parse(repairedText);
  assert.equal(repaired.language_models.openai_compatible.OneLinkAI.available_models[0].capabilities.prompt_cache_key, false);
  assert.deepEqual(repaired.unrelated, { keep: true });
  assert.ok(repairedText.includes('// existing user settings'));
  await service.restore(result.id);
  assert.equal(await fs.readFile(file.path, 'utf8'), original);
});

test("detect executable evidence without treating leftover directories as installed", async (t) => {
  const { root, bin, service } = await fixture(t);
  const found = await service.detect();
  for (const id of ["claude", "codex", "opencode", "pi", "zed", "vscode", "zcode", "workbuddy", "hermes"])
    assert.equal(found.find((c) => c.id === id).installed, true);
  assert.equal(found.find((c) => c.id === "claude").version, "1.122.0");
  await fs.rm(path.join(bin, "workbuddy"));
  await fs.mkdir(path.join(root, ".workbuddy"));
  const client = (await service.detect()).find((c) => c.id === "workbuddy");
  assert.equal(client.installed, false);
  assert.equal(client.configExists, true);
});

test("detect DeepSeek Harness desktop without the CLI in either Applications directory", async (t) => {
  const { root, bin } = await fixture(t);
  await fs.rm(path.join(bin, "dsh"));
  const applicationDirs = [path.join(root, "Applications"), path.join(root, "user/Applications")];
  const service = createAgentService({
    home: root,
    dataDir: path.join(root, "state"),
    platform: "darwin",
    env: { PATH: bin },
    applicationDirs,
  });
  for (const base of applicationDirs) {
    const bundle = path.join(base, "DeepSeek Harness.app");
    await fs.mkdir(path.join(bundle, "Contents"), { recursive: true });
    await fs.writeFile(path.join(bundle, "Contents/Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>0.2.1-rc.3</string></dict></plist>`);
    const client = (await service.detect()).find((c) => c.id === "deepseek-harness-desktop");
    assert.equal(client.installed, true);
    assert.equal(client.executable, null);
    assert.equal(client.bundle, bundle);
    assert.equal(client.evidence, bundle);
    assert.equal(client.version, "0.2.1-rc.3");
    await fs.rm(bundle, { recursive: true });
  }
  await fs.mkdir(path.join(root, ".dsh"));
  const missing = (await service.detect()).find((c) => c.id === "deepseek-harness-desktop");
  assert.equal(missing.installed, false);
  assert.equal(missing.configExists, true);
});

for (const client of [
  "claude",
  "codex",
  "opencode",
  "openclaw",
  "pi",
  "minimax",
  "deepseek-harness",
  "deepseek-harness-desktop",
  "zed",
  "zcode",
  "workbuddy",
  "hermes",
])
  test(`${client}: preview, real writes, readback and byte-for-byte restore`, async (t) => {
    const { root, service, secrets } = await fixture(t);
    const dir =
      client === "claude"
        ? path.join(root, ".claude")
        : ["deepseek-harness", "deepseek-harness-desktop"].includes(client)
          ? path.join(root, ".dsh")
        : client === "vscode"
          ? path.join(root, "Library/Application Support/Code/User")
          : null;
    let original;
    if (dir) {
      await fs.mkdir(dir, { recursive: true });
      original =
        '// existing user comment\n{ "unrelated": { "keep": true } }\n';
      await fs.writeFile(path.join(dir, "settings.json"), original);
    }
    const plan = await service.preview(
      input(
        client,
        client === "claude"
          ? "anthropic"
          : client === "codex"
            ? "responses"
            : "openai",
      ),
    );
    assert.ok(plan.files.length);
    assert.ok(!JSON.stringify(plan).includes("sk-test-private-secret"));
    const result = await service.apply(plan.token);
    assert.equal(result.verified, true);
    for (const file of plan.files) {
      const value = await fs.readFile(file.path, "utf8");
      assert.ok(value.includes(["deepseek-harness", "deepseek-harness-desktop"].includes(client) && file.path.endsWith(".credentials.yaml") ? "sk-test-private-secret" : "test-model"));
      assert.equal((await fs.stat(file.path)).mode & 0o777, 0o600);
    }
    if (client === "zed") assert.equal(secrets.size, 1);
    await service.restore(result.id);
    for (const file of plan.files)
      if (!file.existed) await assert.rejects(fs.access(file.path));
    if (original)
      assert.equal(
        await fs.readFile(path.join(dir, "settings.json"), "utf8"),
        original,
      );
    if (client === "zed") assert.equal(secrets.size, 0);
    assert.equal((await service.history())[0].restored, true);
  });

test("preview refuses invalid existing config and malformed keys", async (t) => {
  const { root, service } = await fixture(t);
  await fs.mkdir(path.join(root, ".claude"));
  await fs.writeFile(path.join(root, ".claude/settings.json"), "{broken");
  await assert.rejects(service.preview(input("claude", "anthropic")), /JSON/);
  await assert.rejects(
    service.preview({
      ...input("codex", "responses"),
      apiKey: "sk-invalid\ncredential",
    }),
    /API Key 格式无效/,
  );
});

test("Gemini refuses mismatched protocols before touching files", async (t) => {
  const { root, service } = await fixture(t);
  await assert.rejects(service.preview(input('gemini')), /原生协议/);
  await assert.rejects(service.preview(input('codex', 'gemini')), /不支持 Google Gemini/);
  await assert.rejects(fs.access(path.join(root, '.gemini')));
  assert.deepEqual(await service.history(), []);
});

test("Claude Desktop writes a direct 3P profile and restores all files byte-for-byte", async (t) => {
  const { root, bin } = await fixture(t);
  const applications = path.join(root, "Applications");
  const bundle = path.join(applications, "Claude.app");
  await fs.mkdir(path.join(bundle, "Contents"), { recursive: true });
  await fs.writeFile(path.join(bundle, "Contents/Info.plist"), "test bundle");
  const service = createAgentService({
    home: root,
    dataDir: path.join(root, "state"),
    platform: "darwin",
    env: { PATH: bin },
    command: async () => ({ stdout: "1.0.0\n" }),
    applicationDirs: [applications],
  });
  const support = path.join(root, "Library/Application Support");
  const normal = path.join(support, "Claude/claude_desktop_config.json");
  const threep = path.join(support, "Claude-3p/claude_desktop_config.json");
  const profile = path.join(support, "Claude-3p/configLibrary/7c35be79-0924-49ad-9f82-5b07e5c2904a.json");
  const meta = path.join(support, "Claude-3p/configLibrary/_meta.json");
  const originals = new Map([
    [normal, '{"deploymentMode":"1p","keep":"normal"}\n'],
    [threep, '{"deploymentMode":"1p","keep":"third-party"}\n'],
    [profile, '{"userAutoMode":true}\n'],
    [meta, '{"entries":[{"id":"other","name":"Other"}],"appliedId":"other"}\n'],
  ]);
  for (const [file, contents] of originals) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, contents);
  }

  const plan = await service.preview({ ...input("claude-desktop", "anthropic"), model: "claude-sonnet-4-6" });
  assert.equal(plan.files.length, 4);
  assert.ok(!JSON.stringify(plan).includes("sk-test-private-secret"));
  const result = await service.apply(plan.token);
  const normalConfig = JSON.parse(await fs.readFile(normal, "utf8"));
  const threepConfig = JSON.parse(await fs.readFile(threep, "utf8"));
  const profileConfig = JSON.parse(await fs.readFile(profile, "utf8"));
  const metaConfig = JSON.parse(await fs.readFile(meta, "utf8"));
  assert.equal(normalConfig.deploymentMode, "3p");
  assert.equal(normalConfig.keep, "normal");
  assert.equal(threepConfig.deploymentMode, "3p");
  assert.equal(profileConfig.inferenceProvider, "gateway");
  assert.equal(profileConfig.inferenceGatewayBaseUrl, "https://api.example.com");
  assert.equal(profileConfig.inferenceGatewayAuthScheme, "bearer");
  assert.equal(profileConfig.inferenceGatewayApiKey, "sk-test-private-secret");
  assert.deepEqual(profileConfig.inferenceModels, ["claude-sonnet-4-6"]);
  assert.deepEqual(profileConfig.coworkEgressAllowedHosts, ["api.example.com"]);
  assert.equal(profileConfig.userAutoMode, true);
  assert.equal(metaConfig.appliedId, "7c35be79-0924-49ad-9f82-5b07e5c2904a");
  assert.equal(metaConfig.entries[0].id, "other");
  assert.equal(metaConfig.entries[1].name, "OneLinkAI");
  assert.equal(result.verified, true);

  await service.restore(result.id);
  for (const [file, contents] of originals)
    assert.equal(await fs.readFile(file, "utf8"), contents);
  assert.equal((await service.history())[0].restored, true);
});

test("Claude Desktop rejects non-Anthropic protocol before creating files", async (t) => {
  const { root, bin } = await fixture(t);
  const applications = path.join(root, "Applications");
  const bundle = path.join(applications, "Claude.app");
  await fs.mkdir(path.join(bundle, "Contents"), { recursive: true });
  await fs.writeFile(path.join(bundle, "Contents/Info.plist"), "test bundle");
  const service = createAgentService({ home: root, dataDir: path.join(root, "state"), platform: "darwin", env: { PATH: bin }, command: async () => ({ stdout: "1.0.0" }), applicationDirs: [applications] });
  await assert.rejects(service.preview(input("claude-desktop", "openai")), /Anthropic Messages/);
  await assert.rejects(fs.access(path.join(root, "Library/Application Support/Claude-3p")));
});

test("Grok Build writes a Responses profile, preserves other tables and restores exact TOML", async (t) => {
  const { root, service } = await fixture(t);
  const dir = path.join(root, ".grok");
  const file = path.join(dir, "config.toml");
  const original = '# user settings\n[ui]\ntheme = "dark"\n\n[models]\ndefault = "existing"\nweb_search = "grok-4.7"\n\n[model.existing]\nmodel = "grok-4.7"\nbase_url = "https://old.example.com/v1"\nname = "Existing"\napi_key = "sk-existing-secret"\napi_backend = "responses"\ncontext_window = 500000\n\n[mcp_servers.local]\ncommand = "my-tool"\n';
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(file, original);
  const plan = await service.preview(input("grok", "responses"));
  assert.equal(plan.files.length, 1);
  assert.ok(!JSON.stringify(plan).includes("sk-test-private-secret"));
  const result = await service.apply(plan.token);
  const parsed = require("@iarna/toml").parse(await fs.readFile(file, "utf8"));
  assert.equal(parsed.models.default, "onelinkai");
  assert.equal(parsed.models.web_search, "grok-4.7");
  assert.equal(parsed.model.onelinkai.model, "test-model");
  assert.equal(parsed.model.onelinkai.base_url, "https://api.example.com/v1");
  assert.equal(parsed.model.onelinkai.name, "OneLinkAI");
  assert.equal(parsed.model.onelinkai.api_key, "sk-test-private-secret");
  assert.equal(parsed.model.onelinkai.api_backend, "responses");
  assert.equal(parsed.model.onelinkai.context_window, 500000);
  assert.equal(parsed.model.existing.model, "grok-4.7");
  assert.equal(parsed.mcp_servers.local.command, "my-tool");
  assert.equal(result.verified, true);
  await service.restore(result.id);
  assert.equal(await fs.readFile(file, "utf8"), original);
  assert.equal((await service.history())[0].restored, true);
});

test("Grok Build rejects unsupported protocol and invalid TOML without writing", async (t) => {
  const { root, service } = await fixture(t);
  await assert.rejects(service.preview(input("grok", "openai")), /Responses/);
  const file = path.join(root, ".grok/config.toml");
  await fs.mkdir(path.dirname(file), { recursive: true });
  const invalid = "[models\ndefault = broken\n";
  await fs.writeFile(file, invalid);
  await assert.rejects(service.preview(input("grok", "responses")), /config\.toml 格式无效/);
  assert.equal(await fs.readFile(file, "utf8"), invalid);
});

test("Claude Desktop rejects invalid metadata and unsupported model IDs without changing deployment", async (t) => {
  const { root, service } = await fixture(t);
  await assert.rejects(service.preview(input("claude-desktop", "anthropic")), /模型映射代理/);
  const meta = path.join(root, "Library/Application Support/Claude-3p/configLibrary/_meta.json");
  await fs.mkdir(path.dirname(meta), { recursive: true });
  await fs.writeFile(meta, '{"entries":{}}');
  await assert.rejects(service.preview({ ...input("claude-desktop", "anthropic"), model: "claude-sonnet-4-6" }), /entries 必须是数组/);
  await assert.rejects(fs.access(path.join(root, "Library/Application Support/Claude/claude_desktop_config.json")));
  assert.equal(await fs.readFile(meta, "utf8"), '{"entries":{}}');
});

test("WorkBuddy refuses a same-ID model owned by another vendor", async (t) => {
  const { root, service } = await fixture(t);
  const dir = path.join(root, ".workbuddy");
  await fs.mkdir(dir, { recursive: true });
  const original = JSON.stringify({ models: [{ id: "test-model", vendor: "OtherVendor" }] });
  await fs.writeFile(path.join(dir, "models.json"), original);
  await assert.rejects(service.preview(input("workbuddy")), /相同模型 ID/);
  assert.equal(await fs.readFile(path.join(dir, "models.json"), "utf8"), original);
});
test("write and restore reject drift instead of overwriting changes", async (t) => {
  const { service } = await fixture(t);
  const p = await service.preview(input("opencode"));
  await fs.mkdir(path.dirname(p.files[0].path), { recursive: true });
  await fs.writeFile(p.files[0].path, "{}");
  await assert.rejects(service.apply(p.token), /其他程序修改/);
  const p2 = await service.preview(input("opencode"));
  const r = await service.apply(p2.token);
  await fs.appendFile(p2.files[0].path, "\n// new user comment");
  await assert.rejects(service.restore(r.id), /已变化/);
});
test("forced restore preserves changed files before restoring the original", async t => {
  const { root, service } = await fixture(t, true);
  const config = (await service.preview(input("opencode"))).files[0].path;
  await fs.mkdir(path.dirname(config), { recursive: true });
  const original = '{"theme":"original"}\n';
  await fs.writeFile(config, original);
  const plan = await service.preview(input("opencode"));
  const entry = await service.apply(plan.token);
  const file = entry.files.find(file => file.existed);
  const changed = '{"theme":"changed-by-user"}\n';
  await fs.writeFile(file.path, changed);
  await assert.rejects(service.restore(entry.id), /已变化/);
  const result = await service.restore(entry.id, { force: true });
  assert.equal(await fs.readFile(file.path, "utf8"), original);
  assert.equal(await fs.readFile(path.join(result.recoveryDir, file.index + ".bak"), "utf8"), changed);
  assert.equal(JSON.parse(await fs.readFile(path.join(result.recoveryDir, "manifest.json"))).files.find(item => item.index === file.index).existed, true);
  assert.equal((await service.history())[0].restored, true);
});

test("forced restore tolerates deleted new files and still requires original backups", async t => {
  const { root, service } = await fixture(t, true);
  const plan = await service.preview(input("codex", "responses"));
  const entry = await service.apply(plan.token);
  await fs.rm(entry.files[0].path);
  const result = await service.restore(entry.id, { force: true });
  for (const file of entry.files) await assert.rejects(fs.access(file.path), { code: "ENOENT" });
  const manifest = JSON.parse(await fs.readFile(path.join(result.recoveryDir, "manifest.json")));
  assert.equal(manifest.files[0].existed, false);

  const next = await service.apply((await service.preview(input("codex", "responses"))).token);
  const latest = await service.apply((await service.preview(input("codex", "responses"))).token);
  const file = latest.files.find(file => file.existed);
  await fs.rm(path.join(root, "state/backups", latest.id, file.index + ".bak"));
  const current = await fs.readFile(file.path, "utf8");
  await assert.rejects(service.restore(latest.id, { force: true }), /备份文件缺失/);
  assert.equal(await fs.readFile(file.path, "utf8"), current);
  assert.equal((await service.history()).find(item => item.id === next.id).restored, false);
});

test("manual restore exposes only the selected backup's file locations", async t => {
  const { service } = await fixture(t, true);
  const entry = await service.apply((await service.preview(input("codex", "responses"))).token);
  const files = await service.restoreFiles(entry.id);
  assert.deepEqual(files.map(file => file.path), entry.files.map(file => file.path));
  assert.ok(files.every(file => file.exists && file.backupPath === null));
  await assert.rejects(service.restoreFiles("unknown"), /备份不存在/);
  await service.restore(entry.id);
  await assert.rejects(service.restoreFiles(entry.id), /已恢复/);
});

test("failed forced restore rolls back missing files and the actual current credential", async t => {
  const { root, service, secrets } = await fixture(t, true);
  const entry = await service.apply((await service.preview(input("zed"))).token);
  const url = [...secrets.keys()][0];
  secrets.set(url, "user-updated-secret");
  await fs.rm(entry.files[0].path);
  const rename = fs.rename;
  // Discover the journal path from the service's data directory, independent of its filename.
  const journals = (await fs.readdir(path.join(root, "state"))).filter(name => name.endsWith(".json"));
  fs.rename = async (...args) => {
    if (journals.some(name => args[1] === path.join(root, "state", name))) throw new Error("injected journal failure");
    return rename(...args);
  };
  try {
    await assert.rejects(service.restore(entry.id, { force: true }), /injected journal failure/);
    await assert.rejects(fs.access(entry.files[0].path), { code: "ENOENT" });
    assert.equal(secrets.get(url), "user-updated-secret");
    assert.equal((await service.history())[0].restored, false);
  } finally { fs.rename = rename; }
});

test("write failure rolls earlier files back", async (t) => {
  const { service, root } = await fixture(t);
  const p = await service.preview(input("pi"));
  const folder = path.join(root, ".pi/agent");
  await fs.mkdir(folder, { recursive: true });
  await fs.mkdir(path.join(folder, "settings.json.onelink-obstacle")); // no effect on output paths
  // Force the second rename to fail after the first file was written.
  const rename = fs.rename;
  let count = 0;
  fs.rename = async (...args) => {
    if (args[1] === path.join(folder, "settings.json") && ++count === 1)
      throw new Error("injected write failure");
    return rename(...args);
  };
  try {
    await assert.rejects(service.apply(p.token), /已回滚/);
  } finally {
    fs.rename = rename;
  }
  await assert.rejects(fs.access(path.join(folder, "models.json")));
});
test("protocol connection test accepts valid responses and rejects 200 error payloads", async (t) => {
  let valid = true;
  const server = http.createServer((req, res) => {
    assert.equal(req.headers.authorization, "Bearer sk-test-private-secret");
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify(
        valid
          ? { choices: [{ message: { content: "OK" } }] }
          : { error: "invalid key" },
      ),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const params = {
    ...input("opencode"),
    baseURL: "http://127.0.0.1:" + server.address().port,
  };
  assert.equal((await testConnection(params)).ok, true);
  valid = false;
  await assert.rejects(testConnection(params), /预期的模型响应/);
});

 test("DSH migrates forbidden dotenv keys and preserves other routes and credentials", async t => {
  const { root, service } = await fixture(t);
  const dir = path.join(root, ".dsh");
  await fs.mkdir(path.join(dir, "profiles/desktop"), { recursive: true });
  const originals = {
    ".env": "# keep\nOTHER=value\nDSH_API_KEY=old-secret\nDSH_MODEL=old\nDSH_PROVIDER=onelinkai\nDSH_BASE_URL=https://old.example\n",
    "config.yaml": "- id: onelinkai-model\n  config: { api_key: old-secret }\n- id: unrelated\n",
    ".credentials.yaml": "version: 1\nrefs:\n  OTHER_KEY: another-private-key\nrecords: {}\n",
    "profiles/desktop/cordis.patch.yml": "# keep patch\n- id: llm-pi-ai\n  config:\n    providers:\n      existing: { api: openai-completions, baseURL: 'https://existing/v1', models: [{ id: old }] }\n- id: ui-chat\n  config: { transcriptView: standard }\n"
  };
  for (const [name, value] of Object.entries(originals)) await fs.writeFile(path.join(dir, name), value);
  const plan = await service.preview(input("deepseek-harness-desktop"));
  assert.ok(!JSON.stringify(plan).includes("another-private-key"));
  const result = await service.apply(plan.token);
  const YAML = require("yaml");
  const patches = YAML.parse(await fs.readFile(path.join(dir, "profiles/desktop/cordis.patch.yml"), "utf8"));
  const providers = patches.find(p => p.id === "llm-pi-ai").config.providers;
  assert.equal(providers.onelinkai.api, "openai-completions");
  assert.equal(providers.onelinkai.apiKeyEnv, "ONELINKAI_API_KEY");
  assert.equal(providers.onelinkai.baseURL, "https://api.example.com/v1");
  assert.ok(providers.existing);
  assert.deepEqual(patches.find(p => p.id === "agent-default-model").config, {provider:"onelinkai", model:"test-model"});
  assert.equal(await fs.readFile(path.join(dir, ".env"), "utf8"), "# keep\nOTHER=value\n");
  assert.deepEqual(YAML.parse(await fs.readFile(path.join(dir, "config.yaml"), "utf8")), [{ id: "unrelated" }]);
  const creds = YAML.parse(await fs.readFile(path.join(dir, ".credentials.yaml"), "utf8"));
  assert.equal(creds.refs.OTHER_KEY, "another-private-key");
  assert.equal(creds.refs.ONELINKAI_API_KEY, "sk-test-private-secret");
  await service.restore(result.id);
  for (const [name,value] of Object.entries(originals)) assert.equal(await fs.readFile(path.join(dir,name),"utf8"),value);
});

test('所有应用共用模型规格，按能力写入并明确说明忽略项', async t => {
  const { service } = await fixture(t, true);
  const capabilities = require('../src/client-capabilities.json');
  const toml = require('@iarna/toml');
  const yaml = require('yaml');
  for (const [client, fields] of Object.entries(capabilities)) {
    const protocol = client === 'gemini' ? 'gemini' : ['claude', 'claude-desktop'].includes(client) ? 'anthropic' : ['codex', 'grok'].includes(client) ? 'responses' : 'openai';
    const data = { ...input(client, protocol), modelSettings: { name: 'Shared display name', contextWindow: 256000, maxTokens: 16000 } };
    if (client === 'claude-desktop') data.model = 'claude-sonnet-test';
    const plan = await service.preview(data);
    const contents = plan.files.map(file => file.content).join('\n');
    assert.equal(contents.includes('Shared display name'), fields.includes('name'), client + ': display name capability');
    assert.equal(plan.notice.includes('上下文窗口'), !fields.includes('contextWindow'), client + ': context capability notice');
    assert.equal(plan.notice.includes('最大输出 Token'), !fields.includes('maxTokens'), client + ': output capability notice');
    assert.equal(contents.replaceAll('_', '').includes('256000'), fields.includes('contextWindow'), client + ': context value');
    assert.equal(contents.replaceAll('_', '').includes('16000'), fields.includes('maxTokens'), client + ': output value');
    assert.equal(contents.includes('sk-test-private-secret'), false);
    assert.equal(plan.model, data.model);
    if (client === 'codex') assert.equal(toml.parse(plan.files[0].content).model_context_window, 256000);
    if (client === 'grok') assert.equal(toml.parse(plan.files[0].content).model.onelinkai.context_window, 256000);
    if (client === 'pi') assert.equal(JSON.parse(plan.files[0].content).providers.onelinkai.models[0].maxTokens, 16000);
    if (client === 'zed') assert.equal(JSON.parse(plan.files[0].content).language_models.openai_compatible.OneLinkAI.available_models[0].max_tokens, 256000);
    if (client === 'workbuddy') assert.equal(JSON.parse(plan.files[0].content)[0].maxOutputTokens, 16000);
    if (client === 'minimax') assert.equal(yaml.parse(plan.files[0].content).custom_provider.onelinkai.models['test-model'].name, 'Shared display name');
  }
});

test('模型参数真实写入与恢复，并验证小上下文默认输出和非法组合', async t => {
  const { service, root } = await fixture(t);
  const data = { ...input('pi'), modelSettings: { name: 'Short context', contextWindow: 4096 } };
  const plan = await service.preview(data);
  const result = await service.apply(plan.token);
  const file = path.join(root, '.pi/agent/models.json');
  const model = JSON.parse(await fs.readFile(file, 'utf8')).providers.onelinkai.models[0];
  assert.equal(model.id, 'test-model'); assert.equal(model.name, 'Short context');
  assert.equal(model.contextWindow, 4096); assert.equal(model.maxTokens, 4096);
  await service.restore(result.id);
  await assert.rejects(fs.access(file));
  for (const modelSettings of [{ contextWindow: 'bad' }, { contextWindow: 4096, maxTokens: 8192 }, { maxTokens: 200000 }, { maxTokens: true }])
    await assert.rejects(service.preview({ ...input('pi'), modelSettings }));
});

test('15 个应用的高级配置实际写入、保留原文件并逐字恢复', async t => {
  const { service } = await fixture(t, true);
  const capabilities = require('../src/client-capabilities.json');
  const toml = require('@iarna/toml'); const YAML = require('yaml');
  const protocolFor = client => client === 'gemini' ? 'gemini' : ['claude', 'claude-desktop'].includes(client) ? 'anthropic' : ['codex', 'grok'].includes(client) ? 'responses' : 'openai';
  for (const client of Object.keys(capabilities)) {
    const settings = { name: 'Shared model', contextWindow: 256000, maxTokens: 16000, supportsImages: true, supportsTools: false, supportsReasoning: true };
    if (['claude', 'claude-desktop', 'codex', 'openclaw', 'pi', 'hermes'].includes(client)) settings.reasoningEffort = 'high';
    if (['claude', 'openclaw'].includes(client)) settings.subagentModel = client === 'claude' ? 'helper-model' : 'onelinkai/helper-model';
    if (client === 'codex') { settings.compactThreshold = 200000; settings.reviewModel = 'review-model'; }
    if (client === 'gemini') settings.thinkingBudget = 4096;
    if (client === 'claude-desktop') settings.supports1m = true;
    const data = { ...input(client, protocolFor(client)), model: client === 'claude-desktop' ? 'claude-sonnet-test' : client === 'gemini' ? 'gemini-test' : 'test-model', modelSettings: settings };
    const preview = await service.preview(data);
    const originals = new Map();
    for (const file of preview.files) {
      let original;
      if (file.path.endsWith('.env')) original = '# existing env\nOTHER_SECRET=keep-private\nGEMINI_API_KEY="old-key-123"\n';
      else if (file.path.endsWith('.toml')) original = 'unrelated = "keep"\n';
      else if (file.path.endsWith('onekey-model-catalog.json')) original = '{"unrelated":"keep","models":[]}\n';
      else if (file.path.endsWith('.yaml') || file.path.endsWith('.yml')) original = file.path.endsWith('cordis.patch.yml') ? '- id: unrelated\n  config: { keep: true }\n' : file.path.endsWith('.credentials.yaml') ? 'version: 1\nrefs: { OLD_KEY: keep-private }\n' : 'unrelated: keep\n';
      else if (client === 'vscode') original = '[{"vendor":"other","name":"Keep","models":[]}]\n';
      else if (client === 'zcode') original = JSON.stringify({ schemaVersion: 1, config: { providerConfigRules: { providerRules: [{ providerId: 'keep', config: {} }] }, modelConfigRules: { providerModelRules: [], manualProviderModelRules: [] } } });
      else if (client === 'workbuddy') original = '[{"id":"other","vendor":"Other","name":"keep"}]\n';
      else original = '// existing comment\n{"unrelated":"keep"}\n';
      await fs.mkdir(path.dirname(file.path), { recursive: true }); await fs.writeFile(file.path, original); originals.set(file.path, original);
    }
    const plan = await service.preview(data);
    assert.equal(JSON.stringify(plan).includes('keep-private'), false, client + ' must redact credentials');
    const result = await service.apply(plan.token);
    const contents = new Map();
    for (const file of plan.files) { const value = await fs.readFile(file.path, 'utf8'); assert.ok(value.toLowerCase().includes('keep'), client + ': preserve unrelated data'); contents.set(path.basename(file.path), value); }
    const readJSON = name => require('jsonc-parser').parse(contents.get(name));
    if (client === 'claude') { const v = readJSON('settings.json'); assert.equal(v.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS, '16000'); assert.equal(v.effortLevel, 'high'); assert.equal(v.env.CLAUDE_CODE_SUBAGENT_MODEL, 'helper-model'); }
    if (client === 'claude-desktop') { const v = readJSON('7c35be79-0924-49ad-9f82-5b07e5c2904a.json').inferenceModels[0]; assert.deepEqual(v, { name: 'claude-sonnet-test', labelOverride: 'Shared model', supports1m: true, maxEffort: 'high' }); }
    if (client === 'codex') { const v = toml.parse(contents.get('config.toml')); assert.equal(v.model_reasoning_effort, 'high'); assert.equal(v.model_auto_compact_token_limit, 200000); assert.equal(v.review_model, 'review-model'); }
    if (client === 'grok') assert.equal(toml.parse(contents.get('config.toml')).model.onelinkai.context_window, 256000);
    if (client === 'opencode') assert.deepEqual(readJSON('opencode.json').provider.onelinkai.models['test-model'].limit, { context: 256000, output: 16000 });
    if (client === 'openclaw') { const v = readJSON('openclaw.json'); const m = v.models.providers.onelinkai.models[0]; assert.equal(m.contextWindow, 256000); assert.equal(m.maxTokens, 16000); assert.deepEqual(m.input, ['text', 'image']); assert.equal(m.reasoning, true); assert.equal(v.agents.defaults.thinkingDefault, 'high'); assert.equal(v.agents.defaults.subagents.model, 'onelinkai/helper-model'); }
    if (client === 'pi') { const m = readJSON('models.json').providers.onelinkai.models[0]; assert.equal(m.reasoning, true); assert.deepEqual(m.input, ['text', 'image']); assert.equal(readJSON('settings.json').defaultThinkingLevel, 'high'); }
    if (client === 'minimax') { const m = YAML.parse(contents.get('config.yaml')).custom_provider.onelinkai.models['test-model']; assert.deepEqual(m.limit, { context: 256000, output: 16000 }); assert.equal(m.capabilities.support_image, true); }
    if (['deepseek-harness', 'deepseek-harness-desktop'].includes(client)) { const v = YAML.parse(contents.get('cordis.patch.yml')).find(item => item.id === 'llm-pi-ai').config.providers.onelinkai.models[0]; assert.equal(v.contextWindow, 256000); assert.equal(v.maxTokens, 16000); assert.deepEqual(v.input, ['text', 'image']); }
    if (client === 'zcode') { const m = readJSON('provider_config.json').config.modelConfigRules.providerModelRules[0].config; assert.equal(m.properties.contextWindow, 256000); assert.equal(m.optionSpecs.maxOutputTokens.max, 16000); assert.equal(m.properties.inputFormat.supportsImage, true); }
    if (client === 'hermes') { const v = YAML.parse(contents.get('config.yaml')); assert.equal(v.custom_providers.find(p => p.name === 'onelinkai').models['test-model'].context_length, 256000); assert.equal(v.model.context_length, 256000); assert.equal(v.agent.reasoning_effort, 'high'); assert.ok(!contents.get('config.yaml').includes('max_tokens')); }
    if (client === 'zed') { const m = readJSON('settings.json').language_models.openai_compatible.OneLinkAI.available_models[0]; assert.equal(m.capabilities.images, true); assert.equal(m.capabilities.tools, false); }
    if (client === 'workbuddy') { const m = readJSON('models.json').find(item => item.vendor === 'OneLinkAI'); assert.equal(m.supportsImages, true); assert.equal(m.supportsToolCall, false); assert.equal(m.supportsReasoning, true); }
    if (client === 'gemini') { const v = readJSON('settings.json'); assert.equal(v.security.auth.selectedType, 'gemini-api-key'); assert.equal(v.model.name, 'gemini-test'); assert.equal(v.modelConfigs.modelDefinitions['gemini-test'].displayName, 'Shared model'); const config = v.modelConfigs.customOverrides.at(-1).modelConfig.generateContentConfig; assert.equal(config.maxOutputTokens, 16000); assert.equal(config.thinkingConfig.thinkingBudget, 4096); assert.match(contents.get('.env'), /GOOGLE_GEMINI_BASE_URL="https:\/\/api.example.com"/); }
    if (client === 'vscode') { const groups = readJSON('chatLanguageModels.json'); assert.equal(groups[0].name, 'Keep'); const m = groups.find(g => g.name === 'OneLinkAI').models[0]; assert.equal(m.contextWindow, 256000); assert.equal(m.maxOutputTokens, 16000); assert.equal(m.vision, true); assert.equal(m.toolCalling, false); assert.equal(m.thinking, true); assert.equal(m.apiType, 'chat-completions'); assert.equal(contents.get('chatLanguageModels.json').includes(data.apiKey), false); assert.equal(plan.requiresManualCredential, true); assert.equal(result.requiresManualCredential, true); assert.match(result.notice, /密钥尚未写入/); }
    await service.restore(result.id);
    for (const [file, original] of originals) { assert.equal(await fs.readFile(file, 'utf8'), original, client + ': exact restore'); await fs.rm(file); }
  }
});

test('Gemini native connection verifies endpoint, header authentication and response shape', async t => {
  let received;
  const server = http.createServer(async (req, res) => { let body = ''; for await (const part of req) body += part; received = { url: req.url, headers: req.headers, body: JSON.parse(body) }; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] })); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close());
  await testConnection({ ...input('gemini', 'gemini'), model: 'gemini-test', baseURL: 'http://127.0.0.1:' + server.address().port + '/v1beta' });
  assert.equal(received.url, '/v1beta/models/gemini-test:generateContent'); assert.equal(received.headers['x-goog-api-key'], 'sk-test-private-secret'); assert.equal(received.headers.authorization, undefined); assert.equal(received.body.contents[0].parts[0].text, 'Reply OK'); assert.equal(received.body.generationConfig.maxOutputTokens, 16);
});

test('Codex rejects preserved compaction threshold above a new smaller window', async t => {
  const { service, root } = await fixture(t, true);
  const dir = path.join(root, '.codex'); await fs.mkdir(dir);
  const original = 'model_auto_compact_token_limit = 200000\n'; await fs.writeFile(path.join(dir, 'config.toml'), original);
  await assert.rejects(service.preview({ ...input('codex', 'responses'), modelSettings: { contextWindow: 128000 } }), /阈值/);
  assert.equal(await fs.readFile(path.join(dir, 'config.toml'), 'utf8'), original);
});

test('DSH detects CLI and Desktop independently, with independent versions and evidence', async t => {
  const { root, bin } = await fixture(t, true);
  const appDir = path.join(root, 'Applications');
  const bundle = path.join(appDir, 'DeepSeek Harness.app');
  const service = createAgentService({ home: root, dataDir: path.join(root, 'state'), platform: 'darwin',
    env: { PATH: bin }, applicationDirs: [appDir],
    command: async (file, args) => ({ stdout: file === path.join(bin, 'dsh') ? '0.2.1-rc.2' : args.some(arg => arg.includes('CFBundleShortVersionString')) ? '0.2.1-rc.3' : '' }),
  });
  await fs.rm(bundle, { recursive: true });
  let all = await service.detect();
  assert.equal(all.find(c => c.id === 'deepseek-harness').installed, true);
  assert.equal(all.find(c => c.id === 'deepseek-harness-desktop').installed, false);
  await fs.mkdir(bundle, { recursive: true });
  all = await service.detect();
  const cli = all.find(c => c.id === 'deepseek-harness');
  const desktop = all.find(c => c.id === 'deepseek-harness-desktop');
  assert.equal(cli.version, '0.2.1-rc.2');
  assert.equal(cli.executable, path.join(bin, 'dsh')); assert.equal(cli.bundle, undefined);
  assert.equal(desktop.version, '0.2.1-rc.3');
  assert.equal(desktop.bundle, bundle); assert.equal(desktop.executable, null);
  await fs.rm(path.join(bin, 'dsh'));
  all = await service.detect();
  assert.equal(all.find(c => c.id === 'deepseek-harness').installed, false);
  assert.equal(all.find(c => c.id === 'deepseek-harness-desktop').installed, true);
});

test('DSH CLI profiles and Desktop keep separate patches and credential references', async t => {
  const { root, service } = await fixture(t, true);
  const YAML = require('yaml');
  const desktop = await service.apply((await service.preview({ ...input('deepseek-harness-desktop'), apiKey: 'sk-desktop-secret' })).token);
  const desktopFile = path.join(root, '.dsh/profiles/desktop/cordis.patch.yml');
  const before = await fs.readFile(desktopFile, 'utf8');
  for (const profile of ['web', 'headless', 'custom-Web']) {
    const request = { ...input('deepseek-harness'), apiKey: 'sk-cli-secret-' + profile, ...(profile === 'web' ? {} : { dshProfile: profile }) };
    const plan = await service.preview(request);
    assert.match(plan.notice, new RegExp('dsh --profile ' + profile));
    assert.ok(plan.files.some(f => f.path.endsWith('/profiles/' + profile + '/cordis.patch.yml')));
    assert.ok(!JSON.stringify(plan).includes('sk-desktop-secret'));
    const result = await service.apply(plan.token);
    assert.equal(result.dshProfile, profile); assert.equal(result.client, 'deepseek-harness');
    const patch = YAML.parse(await fs.readFile(path.join(root, '.dsh/profiles', profile, 'cordis.patch.yml'), 'utf8'));
    const ref = patch.find(p => p.id === 'llm-pi-ai').config.providers.onelinkai.apiKeyEnv;
    assert.notEqual(ref, 'ONELINKAI_API_KEY');
    const creds = YAML.parse(await fs.readFile(path.join(root, '.dsh/.credentials.yaml'), 'utf8'));
    assert.equal(creds.refs.ONELINKAI_API_KEY, 'sk-desktop-secret');
    assert.equal(creds.refs[ref], request.apiKey);
    assert.equal(await fs.readFile(desktopFile, 'utf8'), before);
    // Restore the last operation to exercise shared-file hash protection and exact recovery.
    await service.restore(result.id);
  }
  await service.restore(desktop.id);
});

test('DSH profile validation blocks desktop, traversal and invalid names before writes', async t => {
  const { root, service } = await fixture(t, true);
  for (const dshProfile of ['desktop', 'Desktop', '../desktop', '', '/tmp/config', 'a/b', 'a\\b', '.', 12])
    await assert.rejects(service.preview({ ...input('deepseek-harness'), dshProfile }), /profile 无效/);
  await assert.rejects(fs.access(path.join(root, '.dsh')), { code: 'ENOENT' });
});

test('DSH legacy desktop history is attributed to Desktop and remains restorable', async t => {
  const { root, service } = await fixture(t, true);
  const result = await service.apply((await service.preview(input('deepseek-harness-desktop'))).token);
  const journal = path.join(root, 'state/history.json');
  const entries = JSON.parse(await fs.readFile(journal, 'utf8'));
  entries[0].client = 'deepseek-harness'; delete entries[0].dshProfile;
  await fs.writeFile(journal, JSON.stringify(entries));
  const [entry] = await service.history();
  assert.equal(entry.client, 'deepseek-harness-desktop'); assert.equal(entry.dshProfile, 'desktop');
  assert.equal(entry.id, result.id);
  await service.restore(entry.id);
  assert.equal((await service.history())[0].restored, true);
});

test('fresh installation recovers on-disk models without its configuration journal', async t => {
  const { root, bin, service } = await fixture(t, true);
  const clients = ['claude', 'claude-desktop', 'codex', 'gemini', 'grok', 'opencode', 'openclaw', 'pi', 'minimax', 'deepseek-harness', 'deepseek-harness-desktop', 'zed', 'vscode', 'zcode', 'workbuddy', 'hermes'];
  for (const client of clients) {
    const protocol = ['claude', 'claude-desktop'].includes(client) ? 'anthropic' : client === 'gemini' ? 'gemini' : ['codex', 'grok'].includes(client) ? 'responses' : 'openai';
    const preview = await service.preview({ ...input(client, protocol), model: 'claude-sonnet-recovery' });
    await service.apply(preview.token);
  }
  // Simulate a fresh OneLinkAI data directory while keeping installed clients and their settings.
  const fresh = createAgentService({ home: root, dataDir: path.join(root, 'fresh-state'), platform: 'darwin', env: { PATH: bin }, applicationDirs: [path.join(root, 'Applications')], command: async () => ({ stdout: '1.0.0' }) });
  assert.deepEqual(await fresh.history(), []);
  const detected = await fresh.detect();
  for (const client of clients) {
    const configuration = detected.find(item => item.id === client).configuration;
    assert.equal(configuration.state, 'configured', client);
    assert.ok(configuration.models.includes('claude-sonnet-recovery'), client);
    assert.equal(configuration.count, 1, client);
    if (!['workbuddy', 'vscode'].includes(client)) assert.equal(configuration.model, 'claude-sonnet-recovery', client);
    assert.equal(JSON.stringify(configuration).includes('sk-test-private-secret'), false, client);
  }
  assert.deepEqual(await fresh.history(), []);
  await fs.writeFile(path.join(root, '.codex/config.toml'), 'model="externally-changed"\n');
  assert.equal((await fresh.detect()).find(item => item.id === 'codex').configuration.model, 'externally-changed');
  await fs.writeFile(path.join(root, '.codex/config.toml'), 'invalid = [');
  assert.equal((await fresh.detect()).find(item => item.id === 'codex').configuration.state, 'unreadable');
  await fs.rm(path.join(root, '.codex/config.toml'));
  assert.equal((await fresh.detect()).find(item => item.id === 'codex').configuration.state, 'none');
});

test('selection readers recover client choices without a journal or model registry', async t => {
  const { root, bin } = await fixture(t, true);
  const service = createAgentService({
    home: root, env: { PATH: bin }, platform: 'darwin', dataDir: path.join(root, 'fresh-state'),
    applicationDirs: [path.join(root, 'Applications')], command: async () => ({ stdout: '1.0.0' }),
    readClientSelection: async id => id === 'vscode' ? { model: 'chosen-in-client', selectionSource: 'last-selection' } : null,
  });
  const config = (await service.detect()).find(item => item.id === 'vscode').configuration;
  assert.equal(config.model, 'chosen-in-client');
  assert.equal(config.state, 'configured');
  assert.equal(config.count, 1);
  assert.deepEqual(config.models, ['chosen-in-client']);
  assert.equal(config.selectionSource, 'last-selection');
  assert.equal(config.selectionStatus, undefined);
});

test('edited preview writes selected content, keeps secret and restores exact original', async t => {
 const {root,service}=await fixture(t,true);
 const original='// retained original\n{"env":{"CUSTOM":"keep"}}\n';
 await fs.mkdir(path.join(root,'.claude'),{recursive:true});
 const file=path.join(root,'.claude/settings.json');await fs.writeFile(file,original);
 const plan=await service.preview(input('claude','anthropic'));
 const draft=plan.files[0];assert.equal(draft.editable,true);assert.ok(!draft.editContent.includes('sk-test-private-secret'));
 await assert.rejects(service.apply({token:plan.token,edits:[{index:0,content:'{'}]}),/格式/);
 assert.equal(await fs.readFile(file,'utf8'),original);
 const value=JSON.parse(draft.editContent);value.customSetting='manual';
 const result=await service.apply({token:plan.token,edits:[{index:0,content:JSON.stringify(value)}]});
 const written=JSON.parse(await fs.readFile(file,'utf8'));assert.equal(written.customSetting,'manual');assert.equal(written.env.ANTHROPIC_AUTH_TOKEN,'sk-test-private-secret');
 await service.restore(result.id);assert.equal(await fs.readFile(file,'utf8'),original);
});


test("detect Codex desktop by bundle id under legacy and renamed filenames", async t => {
  const { root, bin } = await fixture(t);
  const applicationDirs = [path.join(root, "system-apps"), path.join(root, "user-apps")];
  for (const base of applicationDirs) await fs.mkdir(base);
  const service = createAgentService({ home: root, dataDir: path.join(root, "state"),
    platform: "darwin", env: { PATH: bin }, applicationDirs });
  async function bundle(base, name, id) {
    const app = path.join(base, name);
    await fs.mkdir(path.join(app, "Contents/MacOS"), { recursive: true });
    await fs.writeFile(path.join(app, 'Contents/MacOS/ChatGPT'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
    await fs.writeFile(path.join(app, "Contents/Info.plist"),
      `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleExecutable</key><string>ChatGPT</string><key>CFBundleShortVersionString</key><string>1.0.0</string></dict></plist>`);
    return app;
  }
  // A genuine ChatGPT app must not be offered as the Codex desktop client.
  await bundle(applicationDirs[0], "ChatGPT.app", "com.openai.chat");
  assert.equal((await service.detect()).find(c => c.id === "codex").bundle, undefined);
  for (const name of ["ChatGPT.app", "My Codex.app"]) {
    const app = await bundle(applicationDirs[1], name, "com.openai.codex");
    const found = (await service.detect()).find(c => c.id === "codex");
    assert.equal(found.bundle, app);
    assert.equal(found.executable, path.join(bin, "codex"));
    const { createAgentLauncher } = require("./agent-launcher.cjs");
    let opened;
    const launcher = createAgentLauncher({ detect: async () => [found],
      openPath: async file => { opened = file; return ""; },
      execute: async () => assert.fail("desktop selection must not open CLI") });
    assert.deepEqual((await launcher.launch("codex")).choices.map(c => c.kind), ["desktop", "cli"]);
    assert.equal((await launcher.launch({ client: "codex", target: "desktop" })).kind, "desktop");
    assert.equal(opened, app);
    await fs.rm(app, { recursive: true });
  }
});

test('concurrent scans share probes, unchanged executables reuse versions, and config remains fresh', async t => {
  const { root, bin } = await fixture(t, true);
  let calls = 0;
  const service = createAgentService({ home: root, dataDir: path.join(root, 'state'), platform: 'darwin', env: { PATH: bin },
    applicationDirs: [], command: async () => { calls++; await new Promise(resolve => setTimeout(resolve, 10)); return { stdout: '1.2.3' }; } });
  const [a, b] = await Promise.all([service.detect(), service.detect()]);
  assert.deepEqual(a, b);
  const firstCalls = calls;
  assert.ok(firstCalls > 0);
  await fs.mkdir(path.join(root, '.claude'), { recursive: true });
  await fs.writeFile(path.join(root, '.claude/settings.json'), JSON.stringify({ env: { ANTHROPIC_MODEL: 'changed-model' } }));
  const changed = await service.detect();
  assert.equal(calls, firstCalls);
  assert.equal(changed.find(item => item.id === 'claude').configuration.model, 'changed-model');
  await fs.appendFile(path.join(bin, 'claude'), '\n# updated executable\n');
  await service.detect();
  assert.equal(calls, firstCalls + 1);
  await fs.rm(path.join(bin, 'claude'));
  assert.notEqual((await service.detect()).find(item => item.id === 'claude').executable, path.join(bin, 'claude'));
});

test('failed version probes are reused briefly without losing installation evidence', async t => {
  const { root, bin } = await fixture(t, true);
  let calls = 0;
  const service = createAgentService({ home: root, dataDir: path.join(root, 'state'), platform: 'linux', env: { PATH: bin },
    command: async () => { calls++; throw new Error('version timeout'); } });
  await service.detect();
  const firstCalls = calls;
  const items = await service.detect();
  assert.equal(calls, firstCalls);
  assert.equal(items.find(item => item.id === 'claude').installed, true);
  assert.equal(items.find(item => item.id === 'claude').version, '');
});

test('Hermes reads the selected installation stamp and rechecks it after upgrades', async t => {
  const { root, bin } = await fixture(t, true);
  const source = path.join(root, '.hermes/hermes-agent');
  const launcher = path.join(source, '.hermes/bin/hermes');
  await fs.mkdir(path.dirname(launcher), { recursive: true });
  await fs.writeFile(launcher, '#!/bin/sh\n', { mode: 0o700 });
  await fs.writeFile(path.join(bin, 'hermes'), '#!/bin/sh\nexec ' + launcher + ' "$@"\n');
  const stamp = path.join(source, 'install-stamp.json');
  await fs.writeFile(stamp, JSON.stringify({ baseVersion: '0.22.5' }));
  let hermesProbes = 0;
  const service = createAgentService({ home: root, dataDir: path.join(root, 'state'), platform: 'linux', env: { PATH: bin },
    command: async file => { if (file === path.join(bin, 'hermes')) hermesProbes++; return { stdout: '1.2.3' }; } });
  assert.equal((await service.detect()).find(item => item.id === 'hermes').version, '0.22.5');
  await fs.writeFile(stamp, JSON.stringify({ baseVersion: '0.22.6' }));
  assert.equal((await service.detect()).find(item => item.id === 'hermes').version, '0.22.6');
  assert.equal(hermesProbes, 0);
  await fs.writeFile(path.join(bin, 'hermes'), '#!/bin/sh\n# unrelated installation\n');
  assert.equal((await service.detect()).find(item => item.id === 'hermes').version, '1.2.3');
  assert.equal(hermesProbes, 1);
});


test('ZCode 4 配置更新密钥、地址和规格并保留其他规则及旧文件', async t => {
  const { root, service } = await fixture(t, true);
  const config = path.join(root, '.zcode/v2/provider_config.json');
  const legacy = path.join(root, '.zcode/v2/config.json');
  const apply = async value => service.apply((await service.preview(value)).token);
  await apply({ ...input('zcode'), modelSettings: { contextWindow: 128000, maxTokens: 8192 } });
  await fs.writeFile(legacy, '{"provider":{"other":{}}}');
  const saved = JSON.parse(await fs.readFile(config, 'utf8'));
  saved.config.providerConfigRules.providerRules[0].config.api.headers = { 'X-Custom': 'keep' };
  saved.config.providerConfigRules.providerRules.push({ providerId: 'other', config: { personalModelIds: ['untouched'] } });
  saved.config.providerOrder = ['other', 'onelinkai'];
  saved.config.modelConfigRules.providerModelRules[0].config.properties.supportsNativeWebSearch = false;
  await fs.writeFile(config, JSON.stringify(saved));
  await apply({ ...input('zcode'), baseURL: 'https://second.example.com', apiKey: 'second-private-secret', modelSettings: { contextWindow: 256000, maxTokens: 16000, supportsImages: true } });
  let data = JSON.parse(await fs.readFile(config, 'utf8'));
  const provider = data.config.providerConfigRules.providerRules[0];
  assert.equal(data.schemaVersion, 1);
  assert.equal(provider.config.access.apiKey, 'second-private-secret');
  assert.equal(provider.config.api.baseUrl, 'https://second.example.com/v1');
  assert.deepEqual(provider.config.api.headers, { 'X-Custom': 'keep' });
  const m = data.config.modelConfigRules.providerModelRules[0].config;
  assert.equal(m.properties.contextWindow, 256000);
  assert.equal(m.optionSpecs.maxOutputTokens.max, 16000);
  assert.equal(m.properties.inputFormat.supportsImage, true);
  assert.equal(m.properties.supportsNativeWebSearch, false);
  await apply({ ...input('zcode'), model: 'second-model' });
  data = JSON.parse(await fs.readFile(config, 'utf8'));
  assert.deepEqual(data.config.providerConfigRules.providerRules[0].config.personalModelIds, ['test-model', 'second-model']);
  assert.deepEqual(data.config.providerConfigRules.providerRules[1], saved.config.providerConfigRules.providerRules[1]);
  assert.deepEqual(data.config.providerOrder, saved.config.providerOrder);
  assert.deepEqual(data.config.defaultModelSelection, { providerId: 'onelinkai', modelId: 'second-model' });
  assert.equal(await fs.readFile(legacy, 'utf8'), '{"provider":{"other":{}}}');
  await apply({ ...input('zcode'), model: 'second-model' });
  assert.deepEqual(JSON.parse(await fs.readFile(config, 'utf8')), data);
});

test('ZCode rejects unsupported versions and malformed configuration before writing', async t => {
  const { root, service } = await fixture(t, true);
  const file = path.join(root, '.zcode/v2/provider_config.json');
  await fs.mkdir(path.dirname(file), { recursive: true });
  for (const invalid of [{ schemaVersion: 2, config: {} }, { schemaVersion: 1, config: {} }]) {
    const original = JSON.stringify(invalid);
    await fs.writeFile(file, original);
    await assert.rejects(service.preview(input('zcode')), /schemaVersion|配置结构/);
    assert.equal(await fs.readFile(file, 'utf8'), original);
  }
});

// Exercise the public transaction path: a catalog-only unit test misses capability filtering.
test('image capability survives filtering, apply, reconfiguration and exact restore for every image adapter', async t => {
  const { service } = await fixture(t, true);
  const YAML = require('yaml');
  const clients = ['codex', 'opencode', 'openclaw', 'pi', 'minimax', 'deepseek-harness', 'deepseek-harness-desktop', 'zed', 'vscode', 'zcode', 'workbuddy', 'hermes'];
  function imageSupport(client, files) {
    const file = name => files.find(f => path.basename(f.path) === name).content;
    const json = name => require('jsonc-parser').parse(file(name));
    if (client === 'codex') return json('onekey-model-catalog.json').models.find(m => m.slug === 'test-model').input_modalities.includes('image');
    if (client === 'opencode') return json('opencode.json').provider.onelinkai.models['test-model'].modalities.input.includes('image');
    if (client === 'openclaw') return json('openclaw.json').models.providers.onelinkai.models[0].input.includes('image');
    if (client === 'pi') return json('models.json').providers.onelinkai.models[0].input.includes('image');
    if (client === 'hermes') return YAML.parse(file('config.yaml')).custom_providers.find(p => p.name === 'onelinkai').models['test-model'].supports_vision === true;
    if (client === 'minimax') return YAML.parse(file('config.yaml')).custom_provider.onelinkai.models['test-model'].capabilities.support_image;
    if (client.startsWith('deepseek-harness')) return YAML.parse(file('cordis.patch.yml')).find(p => p.id === 'llm-pi-ai').config.providers.onelinkai.models[0].input.includes('image');
    if (client === 'zed') return json('settings.json').language_models.openai_compatible.OneLinkAI.available_models[0].capabilities.images;
    if (client === 'vscode') return json('chatLanguageModels.json').find(g => g.name === 'OneLinkAI').models[0].vision;
    if (client === 'zcode') return json('provider_config.json').config.modelConfigRules.providerModelRules[0].config.properties.inputFormat.supportsImage;
    return json('models.json').find(m => m.vendor === 'OneLinkAI').supportsImages;
  }
  for (const client of clients) {
    const base = input(client, client === 'codex' ? 'responses' : 'openai');
    const records = [];
    for (const supportsImages of [true, undefined, false, undefined, true]) {
      const plan = await service.preview({ ...base, modelSettings: supportsImages === undefined ? {} : { supportsImages } });
      const expected = supportsImages ?? (records.length === 1);
      assert.equal(imageSupport(client, plan.files), expected, client + ': preview ' + supportsImages);
      const record = await service.apply(plan.token);
      records.push(record);
      const disk = await Promise.all(plan.files.map(async f => ({ ...f, content: await fs.readFile(f.path, 'utf8') })));
      assert.equal(imageSupport(client, disk), expected, client + ': persisted ' + supportsImages);
    }
    for (const record of records.reverse()) await service.restore(record.id);
  }
});

test('Codex default catalog repairs legacy text-only entries without blocking unknown vision models', async t => {
  const { service } = await fixture(t, true);
  for (const [model, expected] of [['gpt-5.4', true], ['custom-vision-alias', true], ['qwen/qwen3-coder-plus', false], ['qwen/qwen3-coder-plus-vision', true]]) {
    const plan = await service.preview({ ...input('codex', 'responses'), model });
    const file = plan.files.find(f => f.path.endsWith('onekey-model-catalog.json'));
    const legacy = JSON.parse(file.content);
    legacy.models[0].input_modalities = ['text'];
    delete legacy.onekey;
    await fs.mkdir(path.dirname(file.path), { recursive: true });
    await fs.writeFile(file.path, JSON.stringify(legacy));
    const next = await service.preview({ ...input('codex', 'responses'), model });
    assert.equal(JSON.parse(next.files.find(f => f.path === file.path).content).models[0].input_modalities.includes('image'), expected, model);
  }
});


test('full input modalities survive public configuration and image overrides', async t => {
  const { service } = await fixture(t, true);
  for (const client of ['opencode', 'zcode']) {
    const value = { ...input(client), modelSettings: { inputModalities: ['text', 'image', 'pdf', 'audio', 'video'], outputModalities: ['text', 'audio'], supportsImages: false } };
    const plan = await service.preview(value);
    const file = plan.files.find(f => f.path.endsWith(client === 'opencode' ? 'opencode.json' : 'provider_config.json'));
    if (client === 'zcode') {
      const item = JSON.parse(file.content).config.modelConfigRules.providerModelRules[0].config;
      assert.deepEqual(item.properties.inputFormat, { supportsText: true, supportsImage: false, supportsPdf: true, supportsAudio: true, supportsVideo: true });
      assert.equal(item.properties.outputFormat, undefined);
      const entry = await service.apply(plan.token);
      const again = await service.preview(input(client));
      assert.deepEqual(JSON.parse(again.files[0].content).config.modelConfigRules.providerModelRules[0].config, item);
      await service.restore(entry.id);
      continue;
    }
    const item = JSON.parse(file.content).provider.onelinkai.models['test-model'];
    assert.deepEqual(item.modalities.input, ['text', 'pdf', 'audio', 'video'], client);
    assert.deepEqual(item.modalities.output, ['text', 'audio'], client);
    const entry = await service.apply(plan.token);
    const again = await service.preview(input(client));
    assert.deepEqual(JSON.parse(again.files.find(f => f.path === file.path).content).provider.onelinkai.models['test-model'].modalities, item.modalities);
    await service.restore(entry.id);
  }
});

test('reconfiguration preserves model limits and Pi pricing rather than resetting defaults', async t => {
  const { service } = await fixture(t, true);
  function row(client, files) {
    const get = name => JSON.parse(files.find(f => path.basename(f.path) === name).content);
    if (client === 'pi') return get('models.json').providers.onelinkai.models[0];
    if (client === 'zed') return get('settings.json').language_models.openai_compatible.OneLinkAI.available_models[0];
    if (client === 'vscode') return get('chatLanguageModels.json')[0].models[0];
    return get('models.json')[0];
  }
  for (const client of ['pi', 'zed', 'vscode', 'workbuddy']) {
    const first = await service.preview({ ...input(client), modelSettings: { contextWindow: 256000, maxTokens: 32000 } });
    const record = await service.apply(first.token);
    const next = await service.preview(input(client));
    assert.deepEqual(row(client, next.files), row(client, first.files), client);
    await service.restore(record.id);
  }
});

test('native OpenCode provider is updated without being shadowed by legacy configuration', async t => {
  const { root, service } = await fixture(t, true);
  const file = path.join(root, '.config/opencode/opencode.jsonc');
  const old = { provider: { onelinkai: { options: { apiKey: 'old-shadowed' } } }, providers: { onelinkai: { package: '@opencode/ai/providers/openai', settings: { timeout: false }, body: { custom: true }, models: { 'test-model': { modelID: 'real-model', capabilities: { tools: false, input: ['text', 'pdf'], output: ['text'] }, variants: [{ id: 'high', settings: { reasoningEffort: 'high' } }] }, untouched: {} } } } };
  const original = '// preserve comment\n' + JSON.stringify(old);
  await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, original);
  const plan = await service.preview({ ...input('opencode', 'responses'), modelSettings: { supportsImages: true, inputModalities: ['text', 'pdf', 'video'], outputModalities: ['text', 'audio'], supportsReasoning: true } });
  const value = require('jsonc-parser').parse(plan.files[0].content);
  assert.deepEqual(value.provider, { onelinkai: { options: { apiKey: '<REDACTED>' } } });
  const native = value.providers.onelinkai;
  assert.equal(native.settings.baseURL, 'https://api.example.com/v1');
  assert.equal(native.settings.timeout, false);
  assert.equal(native.models['test-model'].modelID, 'real-model');
  assert.deepEqual(native.models['test-model'].capabilities, { tools: false, input: ['text', 'pdf', 'video', 'image'], output: ['text', 'audio'] });
  assert.deepEqual(native.models['test-model'].variants, old.providers.onelinkai.models['test-model'].variants);
  assert.ok(plan.notice.includes('V2'));
  const record = await service.apply(plan.token);
  assert.deepEqual(require('jsonc-parser').parse(await fs.readFile(file, 'utf8')).provider, old.provider);
  await service.restore(record.id);
  assert.equal(await fs.readFile(file, 'utf8'), original);
});

test('Hermes updates canonical list or existing v12 dict with runtime model and matching provider ID', async t => {
  const { root, service } = await fixture(t, true);
  const file = path.join(root, '.hermes/config.yaml');
  const YAML = require('yaml');
  await fs.mkdir(path.dirname(file), { recursive: true });
  for (const source of ['list', 'dict']) {
    const provider = { name: source === 'dict' ? 'OneLinkAI' : 'onelinkai', request_timeout_seconds: 900, models: { keep: { context_length: 10000 } } };
    const old = source === 'list' ? { custom_providers: [{ name: 'other' }, provider] } : { providers: { onelinkai: provider, other: {} } };
    await fs.writeFile(file, YAML.stringify(old));
    const plan = await service.preview({ ...input('hermes'), modelSettings: { supportsImages: true } });
    const next = YAML.parse(plan.files[0].content);
    const route = source === 'list' ? next.custom_providers.find(p => p.name === 'onelinkai') : next.providers.onelinkai;
    assert.equal(route.name, next.model.provider);
    assert.equal(route.model, next.model.default);
    assert.equal(route.request_timeout_seconds, 900);
    assert.ok(route.models.keep);
    assert.equal(route.models['test-model'].supports_vision, true);
  }
});

test('Pi preserves pricing and compatibility; WorkBuddy writes per-model thinking mappings', async t => {
  const { root, service } = await fixture(t, true);
  const file = path.join(root, '.pi/agent/models.json');
  await fs.mkdir(path.dirname(file), { recursive: true });
  const cost = { input: 2, output: 8, cacheRead: 0.1, cacheWrite: 1 };
  await fs.writeFile(file, JSON.stringify({ providers: { onelinkai: { models: [{ id: 'test-model', contextWindow: 300000, maxTokens: 60000, cost, compat: { supportsDeveloperRole: false } }] } } }));
  const map = { off: 'none', minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: 'max' };
  const pi = await service.preview({ ...input('pi'), modelSettings: { thinkingLevelMap: map } });
  const row = JSON.parse(pi.files[0].content).providers.onelinkai.models[0];
  assert.deepEqual(row.cost, cost); assert.equal(row.compat.supportsDeveloperRole, false); assert.deepEqual(row.thinkingLevelMap, map);
  const wb = await service.preview({ ...input('workbuddy'), modelSettings: { supportsReasoning: true, thinkingLevelMap: map } });
  const model = JSON.parse(wb.files[0].content)[0];
  assert.deepEqual(model.thinkingLevelMap, map);
  assert.deepEqual(model.reasoning, { supportedEfforts: ['low', 'high', 'max'], defaultEffort: 'high', canDisableThinking: true });
  await assert.rejects(service.preview({ ...input('pi'), modelSettings: { contextWindow: 20000 } }), /最大输出/);
});

test('model IDs containing @ configure successfully and Zed retains explicit tool capability flags', async t => {
  const { root, service } = await fixture(t, true);
  const plan = await service.preview({ ...input('zed'), model: 'model@v1', modelSettings: { supportsParallelToolCalls: false, contextWindow: 200000, maxTokens: 20000 } });
  const record = await service.apply(plan.token);
  const file = path.join(root, '.config/zed/settings.json');
  const old = JSON.parse(await fs.readFile(file, 'utf8'));
  old.language_models.openai_compatible.OneLinkAI.available_models[0].capabilities.prompt_cache_key = true;
  await fs.writeFile(file, JSON.stringify(old));
  const next = await service.preview({ ...input('zed'), model: 'model@v1' });
  const model = JSON.parse(next.files[0].content).language_models.openai_compatible.OneLinkAI.available_models[0];
  assert.equal(model.capabilities.parallel_tool_calls, false); assert.equal(model.capabilities.prompt_cache_key, true);
  // Restore protection remains in force after an external edit.
  await assert.rejects(service.restore(record.id), /变化|修改/);
});

test('Claude Desktop reconfiguration retains 1M, effort and other model choices; Claude Code preserves subagent', async t => {
  const { service } = await fixture(t, true);
  const first = await service.preview({ ...input('claude-desktop', 'anthropic'), model: 'claude-sonnet-test', modelSettings: { name: 'Saved', supports1m: true, reasoningEffort: 'high' } });
  await service.apply(first.token);
  await service.apply((await service.preview({ ...input('claude-desktop', 'anthropic'), model: 'claude-opus-test' })).token);
  const next = await service.preview({ ...input('claude-desktop', 'anthropic'), model: 'claude-sonnet-test' });
  const models = JSON.parse(next.files.find(f => path.basename(f.path) === '7c35be79-0924-49ad-9f82-5b07e5c2904a.json').content).inferenceModels;
  assert.deepEqual(models, [{ name: 'claude-sonnet-test', labelOverride: 'Saved', supports1m: true, maxEffort: 'high' }, 'claude-opus-test']);
  await service.apply((await service.preview({ ...input('claude', 'anthropic'), modelSettings: { subagentModel: 'my-subagent' } })).token);
  const claude = JSON.parse((await service.preview(input('claude', 'anthropic'))).files[0].content);
  assert.equal(claude.env.CLAUDE_CODE_SUBAGENT_MODEL, 'my-subagent');
  assert.equal(claude.env.ANTHROPIC_DEFAULT_FABLE_MODEL, 'test-model');
});

test('local provider routes coexist with identical model IDs and restore without overwriting each other', async t => {
  const { service } = await fixture(t, true);
  const YAML = require('yaml'), toml = require('@iarna/toml');
  const clients = ['codex', 'grok', 'opencode', 'pi', 'openclaw', 'minimax', 'deepseek-harness', 'deepseek-harness-desktop', 'hermes', 'zed', 'vscode', 'zcode', 'claude-desktop'];
  for (const client of clients) {
    const protocol = ['codex', 'grok'].includes(client) ? 'responses' : client === 'claude-desktop' ? 'anthropic' : 'openai';
    const firstInput = { ...input(client, protocol), ...(client === 'claude-desktop' ? { model: 'claude-sonnet-test' } : {}), providerId: 'provider-a', baseURL: 'https://a.example.com', apiKey: 'provider-a-private-secret' };
    const first = await service.preview(firstInput); const recordA = await service.apply(first.token);
    const savedA = await Promise.all(first.files.map(file => fs.readFile(file.path, 'utf8')));
    const second = await service.preview({ ...firstInput, providerId: 'provider-b', baseURL: 'https://b.example.com', apiKey: 'provider-b-private-secret' });
    const recordB = await service.apply(second.token);
    const allFiles = new Map([...first.files, ...second.files].map(f => [f.path, f]));
    const contents = await Promise.all([...allFiles.keys()].map(file => fs.readFile(file, 'utf8')));
    const data = contents.join('\n');
    assert.ok(data.includes('https://a.example.com'), client + ': first route lost');
    assert.ok(data.includes('https://b.example.com'), client + ': second route lost');
    if (!['zed', 'vscode'].includes(client)) {
      assert.ok(data.includes('provider-a-private-secret'), client + ': first key lost');
      assert.ok(data.includes('provider-b-private-secret'), client + ': second key lost');
    }
    if (client === 'codex') {
      assert.notEqual(first.files.find(f => f.path.endsWith('-model-catalog.json')).path, second.files.find(f => f.path.endsWith('-model-catalog.json')).path);
      const config = toml.parse(contents.find(text => text.includes('model_provider =')));
      assert.equal(Object.keys(config.model_providers).length, 2);
    }
    if (client.startsWith('deepseek-harness')) {
      const credential = YAML.parse(contents.find(text => text.includes('refs:')));
      assert.equal(Object.keys(credential.refs).length, 2);
    }
    await service.restore(recordB.id);
    for (let i = 0; i < first.files.length; i++) assert.equal(await fs.readFile(first.files[i].path, 'utf8'), savedA[i], client + ': exact restoration');
    // Reconfiguration of A must still find its own entry, independent of B.
    const again = await service.preview(firstInput);
    const recordAgain = await service.apply(again.token);
    await service.restore(recordAgain.id);
    await service.restore(recordA.id);
  }
});

test('declared provider pricing maps to native Pi, OpenClaw and both OpenCode dialects', async t => {
  const { root, service } = await fixture(t, true);
  const cost = { input: 1, output: 3, cacheRead: 0.1, cacheWrite: 1.5 };
  for (const client of ['pi', 'openclaw', 'opencode']) {
    const plan = await service.preview({ ...input(client), modelSettings: { cost } });
    const data = JSON.parse(plan.files[0].content);
    const row = client === 'pi' ? data.providers.onelinkai.models[0] : client === 'openclaw' ? data.models.providers.onelinkai.models[0] : data.provider.onelinkai.models['test-model'];
    assert.deepEqual(row.cost, client === 'opencode' ? { input: 1, output: 3, cache_read: 0.1, cache_write: 1.5 } : cost);
  }
  const nativeFile = path.join(root, '.config/opencode/opencode.json');
  await fs.mkdir(path.dirname(nativeFile), { recursive: true });
  await fs.writeFile(nativeFile, JSON.stringify({ providers: { onelinkai: { models: { 'test-model': { cost: { input: 2, output: 4, cache: { write: 2 }, extension: 'keep' } } } } } }));
  const native = await service.preview({ ...input('opencode'), modelSettings: { cost: { input: 1, output: 3, cacheRead: 0.1 } } });
  assert.deepEqual(JSON.parse(native.files[0].content).providers.onelinkai.models['test-model'].cost, { input: 1, output: 3, cache: { read: 0.1, write: 2 }, extension: 'keep' });
});

test('WorkBuddy same-ID providers fail explicitly rather than overwriting saved credentials', async t => {
  const { service } = await fixture(t, true);
  const a = { ...input('workbuddy'), providerId: 'a' };
  const first = await service.preview(a); const record = await service.apply(first.token);
  const original = await fs.readFile(first.files[0].path, 'utf8');
  await assert.rejects(service.preview({ ...a, providerId: 'b' }), /冲突/);
  assert.equal(await fs.readFile(first.files[0].path, 'utf8'), original);
  await service.restore(record.id);
});

test('partial configuration validates retained limits and Gemini thinking budget before any write', async t => {
  const { service } = await fixture(t, true);
  for (const client of ['opencode', 'zcode', 'minimax', 'openclaw', 'deepseek-harness', 'deepseek-harness-desktop']) {
    const first = await service.preview({ ...input(client), modelSettings: { contextWindow: 256000, maxTokens: 64000 } });
    const record = await service.apply(first.token);
    const original = await fs.readFile(first.files[0].path, 'utf8');
    await assert.rejects(service.preview({ ...input(client), modelSettings: { contextWindow: 32000 } }), /最大输出/, client);
    assert.equal(await fs.readFile(first.files[0].path, 'utf8'), original);
    await service.restore(record.id);
  }
  const first = await service.preview({ ...input('gemini', 'gemini'), modelSettings: { maxTokens: 32000, thinkingBudget: 16000 } });
  const record = await service.apply(first.token);
  await assert.rejects(service.preview({ ...input('gemini', 'gemini'), modelSettings: { maxTokens: 8000 } }), /思考预算/);
  await service.restore(record.id);
});

test('restore preview compares live files with sanitized original backups and stays readable after restore', async t => {
  const { service } = await fixture(t, true);
  const file = (await service.preview(input('opencode'))).files[0].path;
  await fs.mkdir(path.dirname(file), { recursive: true });
  const original = '{"theme":"original","apiKey":"original-private-key"}\n';
  await fs.writeFile(file, original);
  const entry = await service.apply((await service.preview(input('opencode'))).token);
  let preview = await service.restorePreview(entry.id);
  assert.equal(preview.blocked, false);
  assert.equal(preview.changed, false);
  assert.equal(preview.files[0].action, '覆盖文件');
  assert.match(preview.files[0].backupContent, /original/);
  assert.ok(!JSON.stringify(preview).includes('original-private-key'));
  assert.ok(!JSON.stringify(preview).includes(input('opencode').apiKey));
  await fs.writeFile(file, '{"theme":"later"}');
  preview = await service.restorePreview(entry.id);
  assert.equal(preview.changed, true);
  assert.match(preview.files[0].currentContent, /later/);
  assert.equal(await fs.readFile(file, 'utf8'), '{"theme":"later"}');
  await service.restore(entry.id, { force: true });
  assert.equal(await fs.readFile(file, 'utf8'), original);
  assert.match((await service.restorePreview(entry.id)).files[0].backupContent, /original/);
  await assert.rejects(service.restorePreview('../unknown'), /备份不存在/);
});

test('restore preview distinguishes absent originals, missing backups and malformed content', async t => {
  const { root, service } = await fixture(t, true);
  const first = await service.apply((await service.preview(input('codex', 'responses'))).token);
  const initial = await service.restorePreview(first.id);
  assert.ok(initial.files.every(file => file.action === '删除文件' && file.backupContent === null));
  const next = await service.apply((await service.preview(input('codex', 'responses'))).token);
  const file = next.files.find(file => file.existed);
  await fs.rm(path.join(root, 'state/backups', next.id, file.index + '.bak'));
  await fs.writeFile(file.path, 'invalid secret=do-not-display');
  const preview = await service.restorePreview(next.id);
  assert.equal(preview.blocked, true);
  assert.equal(preview.files.find(item => item.index === file.index).missingBackup, true);
  assert.ok(!JSON.stringify(preview).includes('do-not-display'));
});


test('restore preview protects opaque credentials in authentication files', async t => {
  const { root, service } = await fixture(t, true);
  const id = 'auth-preview';
  const file = path.join(root, '.pi/agent/auth.json');
  const backup = path.join(root, 'state/backups', id, '0.bak');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.mkdir(path.dirname(backup), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ customProvider: 'opaque-current-private-value' }));
  await fs.writeFile(backup, JSON.stringify({ customProvider: 'opaque-backup-private-value' }));
  await fs.writeFile(path.join(root, 'state/history.json'), JSON.stringify([{ id, client: 'pi', files: [{ path: file, index: 0, existed: true, hash: '' }] }]));
  const preview = await service.restorePreview(id);
  assert.equal(preview.blocked, false);
  assert.match(preview.files[0].currentContent, /认证文件/);
  assert.match(preview.files[0].backupContent, /认证文件/);
  assert.ok(!JSON.stringify(preview).includes('opaque-current-private-value'));
  assert.ok(!JSON.stringify(preview).includes('opaque-backup-private-value'));
});

test('ZCode 4 default selection takes precedence over obsolete global preferences', async t => {
  const { root, bin, service } = await fixture(t, true);
  await service.apply((await service.preview(input('zcode'))).token);
  let zcodeReads = 0;
  const reader = createAgentService({ home: root, dataDir: path.join(root, 'state'), platform: 'darwin', env: { PATH: bin }, applicationDirs: [], command: async () => ({ stdout: '4.0.0\n' }), readClientSelection: async client => {
    if (client === 'zcode') { zcodeReads++; return { model: 'obsolete-model', selectionSource: 'last-selection' }; }
    return null;
  } });
  const zcode = (await reader.detect()).find(c => c.id === 'zcode');
  assert.equal(zcode.configuration.model, 'test-model');
  assert.deepEqual(zcode.configuration.models, ['test-model']);
  assert.equal(zcodeReads, 0);
});
