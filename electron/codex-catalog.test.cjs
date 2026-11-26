const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const toml = require('@iarna/toml');
const { createAgentService } = require('./agents.cjs');
const { updateCatalog } = require('./codex-catalog.cjs');

test('Codex picker receives selected custom model and retains other managed models', () => {
  const first = updateCatalog(null, 'old-model', 'Old model');
  const next = JSON.parse(updateCatalog(first, 'kimi-k3', 'Kimi K3', { contextWindow: 256000, reasoningEffort: 'none', supportsImages: true }));
  assert.deepEqual(next.models.map(m => m.slug), ['kimi-k3', 'old-model']);
  assert.equal(next.models[0].priority, 0);
  assert.ok(next.models[1].priority > 0);
  assert.equal(next.models[0].context_window, 256000);
  assert.equal(next.models[0].default_reasoning_level, 'none');
  assert.ok(next.models[0].supported_reasoning_levels.some(m => m.effort === 'none'));
  assert.deepEqual(next.models[0].input_modalities, ['text', 'image']);
  assert.equal(JSON.parse(updateCatalog(JSON.stringify(next), 'kimi-k3', 'Updated')).models.length, 2);
  assert.throws(() => updateCatalog('{"models":{}}', 'kimi-k3'), /目录格式/);
});

test('Codex switches legacy catalog and active profile together, preserving and restoring originals', async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'onekey-catalog-test-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const dir = path.join(home, '.codex');
  await fs.mkdir(dir);
  const config = 'model="gpt-old"\nmodel_provider="custom"\nmodel_catalog_json="cc-switch-model-catalog.json"\nprofile="work"\n[profiles.work]\nmodel="gpt-profile"\nmodel_provider="custom"\nmodel_catalog_json="cc-switch-model-catalog.json"\n';
  const legacy = '{"models":[{"slug":"gpt-old"}]}\n';
  await fs.writeFile(path.join(dir, 'config.toml'), config);
  await fs.writeFile(path.join(dir, 'cc-switch-model-catalog.json'), legacy);
  const apps = path.join(home, 'Applications');
  await fs.mkdir(path.join(apps, 'Codex.app/Contents/MacOS'), { recursive: true });
  await fs.writeFile(path.join(apps, 'Codex.app/Contents/Info.plist'), 'fixture');
  await fs.writeFile(path.join(apps, 'Codex.app/Contents/MacOS/Codex'), 'fixture', { mode: 0o700 });
  const service = createAgentService({ home, dataDir: path.join(home, 'state'), platform: 'darwin',
    applicationDirs: [apps], env: { PATH: '' }, command: async (_file, args) => ({ stdout: args[1] === 'Print :CFBundleIdentifier' ? 'com.openai.codex' : args[1] === 'Print :CFBundleExecutable' ? 'Codex' : '1.0.0' }) });
  const plan = await service.preview({ client: 'codex', model: 'kimi-k3', protocol: 'responses', baseURL: 'https://api.example.com/v1', apiKey: 'sk-catalog-test-secret' });
  assert.equal(plan.files.length, 2);
  assert.ok(!JSON.stringify(plan).includes('sk-catalog-test-secret'));
  const result = await service.apply(plan.token);
  const after = toml.parse(await fs.readFile(path.join(dir, 'config.toml'), 'utf8'));
  assert.equal(after.model, 'kimi-k3');
  assert.equal(after.model_provider, 'onelinkai');
  assert.equal(after.profiles.work.model, 'kimi-k3');
  assert.equal(after.profiles.work.model_provider, 'onelinkai');
  assert.equal(after.model_catalog_json, path.join(dir, 'onekey-model-catalog.json'));
  assert.equal(after.profiles.work.model_catalog_json, after.model_catalog_json);
  assert.equal(JSON.parse(await fs.readFile(after.model_catalog_json)).models[0].slug, 'kimi-k3');
  assert.equal(await fs.readFile(path.join(dir, 'cc-switch-model-catalog.json'), 'utf8'), legacy);
  await service.restore(result.id);
  assert.equal(await fs.readFile(path.join(dir, 'config.toml'), 'utf8'), config);
  await assert.rejects(fs.access(path.join(dir, 'onekey-model-catalog.json')), { code: 'ENOENT' });
});


test('Codex repairs every legacy model row while retaining explicit per-model image choices', () => {
  const legacy = JSON.stringify({ models: [{ slug: 'vision-alias', input_modalities: ['text'] }, { slug: 'qwen3-coder-plus', input_modalities: ['text'] }] });
  const fixed = JSON.parse(updateCatalog(legacy, 'another-model'));
  assert.deepEqual(fixed.models.find(m => m.slug === 'vision-alias').input_modalities, ['text', 'image']);
  assert.deepEqual(fixed.models.find(m => m.slug === 'qwen3-coder-plus').input_modalities, ['text']);
  const explicit = updateCatalog(JSON.stringify(fixed), 'vision-alias', undefined, { supportsImages: false });
  assert.deepEqual(JSON.parse(updateCatalog(explicit, 'another-model')).models.find(m => m.slug === 'vision-alias').input_modalities, ['text']);
});

test('Codex explicit settings reach the active profile instead of being shadowed', async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'onekey-profile-settings-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  await fs.mkdir(path.join(home, '.codex'));
  await fs.writeFile(path.join(home, '.codex/config.toml'), 'profile="work"\n[profiles.work]\nmodel_reasoning_effort="low"\nmodel_context_window=128000\nmodel_auto_compact_token_limit=100000\n');
  const bin = path.join(home, 'bin'); await fs.mkdir(bin); await fs.writeFile(path.join(bin, 'codex'), 'fixture', { mode: 0o700 });
  const service = createAgentService({ home, dataDir: path.join(home, 'state'), env: { PATH: bin }, command: async () => ({ stdout: '1.0.0' }) });
  const plan = await service.preview({ client: 'codex', model: 'vision-alias', protocol: 'responses', baseURL: 'https://example.com', apiKey: 'test-profile-secret', modelSettings: { name: 'Visual Model', supportsImages: true, contextWindow: 256000, compactThreshold: 200000, reasoningEffort: 'high', reviewModel: 'review' } });
  const config = toml.parse(plan.files.find(f => f.path.endsWith('config.toml')).content);
  for (const key of ['model_context_window', 'model_auto_compact_token_limit', 'model_reasoning_effort', 'review_model']) assert.equal(config.profiles.work[key], config[key]);
  assert.equal(JSON.parse(plan.files.find(f => f.path.endsWith('onekey-model-catalog.json')).content).models[0].display_name, 'Visual Model');
});

test('Codex preserves native tool metadata, explicit effort lists and context ceilings', () => {
  const native = { slug: 'test', display_name: 'Saved', base_instructions: 'Preserve native instructions', apply_patch_tool_type: 'freeform', supports_parallel_tool_calls: true, experimental_supported_tools: ['web_search'], supported_reasoning_levels: [{ effort: 'none', description: 'Disabled' }, { effort: 'high', description: 'Deep' }], default_reasoning_level: 'high' };
  const next = JSON.parse(updateCatalog(JSON.stringify({ models: [native] }), 'test', 'test', { contextWindow: 1000000, reasoningLevels: ['none', 'max', 'ultra'], reasoningEffort: 'max', supportsParallelToolCalls: false })).models[0];
  for (const key of ['display_name', 'base_instructions', 'apply_patch_tool_type', 'experimental_supported_tools']) assert.deepEqual(next[key], native[key]);
  assert.equal(next.supports_parallel_tool_calls, false);
  assert.equal(next.max_context_window, 1000000);
  assert.deepEqual(next.supported_reasoning_levels.map(item => item.effort), ['none', 'max', 'ultra']);
  assert.equal(next.default_reasoning_level, 'max');
  assert.throws(() => updateCatalog(null, 'test', '', { reasoningLevels: ['none'], reasoningEffort: 'high' }), /默认推理档位/);
});

test('Codex imports exact native catalog metadata and keeps retained context from config', async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'onekey-native-catalog-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const dir = path.join(home, '.codex'); await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, 'config.toml'), 'model_context_window=1000000\nmodel_catalog_json="native.json"\n');
  await fs.writeFile(path.join(dir, 'native.json'), JSON.stringify({ models: [{ slug: 'gpt-native', base_instructions: 'Native model identity', supports_parallel_tool_calls: true, experimental_supported_tools: ['web_search'] }] }));
  const bin = path.join(home, 'bin');
  await fs.mkdir(bin);
  await fs.writeFile(path.join(bin, 'codex'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const service = createAgentService({ home, platform: 'darwin', applicationDirs: [], dataDir: path.join(home, 'state'), env: { PATH: bin }, command: async () => ({ stdout: '1.0.0' }) });
  const plan = await service.preview({ client: 'codex', model: 'gpt-native', protocol: 'responses', baseURL: 'https://example.com', apiKey: 'test-native-secret' });
  const model = JSON.parse(plan.files.find(f => f.path.endsWith('onekey-model-catalog.json')).content).models[0];
  assert.equal(model.base_instructions, 'Native model identity');
  assert.equal(model.supports_parallel_tool_calls, true);
  assert.equal(model.context_window, 1000000);
  assert.equal(model.max_context_window, 1000000);
});

test('legacy generated tool defaults no longer mask exact native metadata', () => {
  const legacy = { models: [{ slug: 'native', base_instructions: 'You are a coding assistant. Help the user complete their software development tasks.', apply_patch_tool_type: null, supports_reasoning_summaries: false, supports_parallel_tool_calls: false, experimental_supported_tools: [] }] };
  const native = { base_instructions: 'Native model identity', apply_patch_tool_type: 'freeform', supports_reasoning_summaries: true, supports_parallel_tool_calls: true, experimental_supported_tools: ['web_search'] };
  const first = JSON.parse(updateCatalog(JSON.stringify(legacy), 'native', 'native', {}, native));
  for (const [key, value] of Object.entries(native)) assert.deepEqual(first.models[0][key], value, key);
  const explicit = JSON.parse(updateCatalog(JSON.stringify(first), 'native', 'native', { supportsParallelToolCalls: false }, native));
  assert.equal(explicit.models[0].supports_parallel_tool_calls, false);
  assert.equal(JSON.parse(updateCatalog(JSON.stringify(explicit), 'native', 'native', {}, native)).models[0].supports_parallel_tool_calls, false);
});
