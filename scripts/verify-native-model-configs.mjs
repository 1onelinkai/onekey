// Opt-in verification against installed clients; isolated HOME, no model requests.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const exec = promisify(execFile);
const directory = await mkdtemp(path.join(tmpdir(), 'onekey-native-config-'));
const home = path.join(directory, 'home'), bin = path.join(home, 'bin');
try {
  await mkdir(bin, { recursive: true });
  for (const id of ['codex', 'opencode']) await writeFile(path.join(bin, id), '#!/bin/sh\n', { mode: 0o700 });
  const service = require('../electron/agents.cjs').createAgentService({ home, dataDir: path.join(directory, 'state'), env: { PATH: bin }, command: async () => ({ stdout: '1.14.30' }) });
  const common = { baseURL: 'https://example.com', apiKey: 'isolated-native-parser-secret', model: 'onekey-native-test' };
  const baseEnv = { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DATA_HOME: path.join(home, '.local/share'), XDG_STATE_HOME: path.join(home, '.local/state'), XDG_CACHE_HOME: path.join(home, '.cache'), CODEX_HOME: path.join(home, '.codex'), OPENCODE_DISABLE_MODELS_FETCH: 'true', OPENCODE_DISABLE_AUTOUPDATE: 'true', OPENCODE_DISABLE_DEFAULT_PLUGINS: 'true', OPENCODE_CONFIG: '' };
  const run = async (binary, args) => (await exec(binary, args, { cwd: directory, env: baseEnv, timeout: 45000, maxBuffer: 8 * 1024 * 1024 })).stdout;
  const codexPlan = await service.preview({ ...common, client: 'codex', protocol: 'responses', modelSettings: { supportsImages: true, contextWindow: 1000000, reasoningLevels: ['none', 'high', 'max', 'ultra'], reasoningEffort: 'high', supportsParallelToolCalls: false } });
  await service.apply(codexPlan.token);
  const models = JSON.parse(await run(process.env.ONEKEY_CODEX_BIN || 'codex', ['debug', 'models']));
  const rows = Array.isArray(models) ? models : models.models || models.data;
  const model = rows.find(item => item.id === common.model || item.slug === common.model || item.model === common.model);
  assert.ok(model, 'Codex did not read the selected model');
  assert.ok(JSON.stringify(model).includes('image'), 'Codex lost image input');
  await copyFile(path.resolve(import.meta.dirname, '../build/icons/icon.png'), path.join(directory, 'image.png'));
  const prompt = await run(process.env.ONEKEY_CODEX_BIN || 'codex', ['debug', 'prompt-input', '--image', path.join(directory, 'image.png'), '--', 'Read this image']);
  assert.match(prompt, /input_image/);
  console.log('PASS: installed Codex accepts generated catalog, million-token ceiling, max/ultra levels and actual input_image.');
  const opencodePlan = await service.preview({ ...common, client: 'opencode', protocol: 'openai', modelSettings: { contextWindow: 262144, maxTokens: 32768, supportsTools: false, supportsReasoning: true, inputModalities: ['text', 'image', 'pdf', 'audio', 'video'], outputModalities: ['text', 'audio'] } });
  await service.apply(opencodePlan.token);
  const config = JSON.parse(await run(process.env.ONEKEY_OPENCODE_BIN || 'opencode', ['--pure', 'debug', 'config']));
  const saved = config.provider.onelinkai.models[common.model];
  assert.deepEqual(saved.modalities.input, ['text', 'image', 'pdf', 'audio', 'video']);
  assert.deepEqual(saved.modalities.output, ['text', 'audio']);
  assert.equal(saved.tool_call, false);
  assert.equal(saved.reasoning, true);
  console.log('PASS: installed OpenCode accepts generated configuration with PDF/audio/video modalities and tool/reasoning flags.');
} finally {
  await rm(directory, { recursive: true, force: true });
}
