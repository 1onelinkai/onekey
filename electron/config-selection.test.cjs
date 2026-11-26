const { test } = require('node:test');
const assert = require('node:assert/strict');

test('configuration inherits provider protocols while respecting explicit model and client restrictions', async () => {
  const { compatibleModelProtocols } = await import('../src/config-selection.mjs');
  const provider = { protocol: 'openai', protocols: ['openai', 'responses', 'anthropic'] };
  assert.deepEqual(compatibleModelProtocols(provider, {}, ['responses']), ['responses']);
  assert.deepEqual(compatibleModelProtocols(provider, {}, ['openai', 'responses']), ['openai', 'responses']);
  assert.deepEqual(compatibleModelProtocols(provider, { protocols: ['openai'] }, ['responses']), []);
  assert.deepEqual(compatibleModelProtocols(provider, { protocols: ['gemini'] }, ['gemini']), []);
  assert.deepEqual(compatibleModelProtocols({ protocol: 'openai' }, {}, ['openai']), ['openai']);
  assert.deepEqual(compatibleModelProtocols({ protocol: 'openai' }, {}, ['gemini']), []);
});

test('VS Code and ZCode cards show a single configured model or the number of multiple models', async () => {
  const { configModelPresentation } = await import('../src/config-selection.mjs');
  for (const client of ['vscode', 'zcode']) {
    const single = configModelPresentation({ count: 1, models: ['example-model'], model: '' }, client);
    assert.equal(single.text, 'example-model');
    assert.equal(single.label, '已配置模型');
    assert.equal(single.title, 'example-model');
    const multiple = configModelPresentation({ count: 2, models: ['first', 'second'], model: 'first' }, client);
    assert.equal(multiple.text, '已配置 2 个模型');
    assert.equal(multiple.title, 'first、second');
    assert.equal(configModelPresentation({ models: ['only'] }, client).text, 'only');
    assert.equal(configModelPresentation({ count: 1, models: [], model: '' }, client).text, '已配置 1 个模型');
    assert.equal(configModelPresentation({ count: 0, models: [] }, client).text, '已配置 0 个模型');
  }
  assert.equal(configModelPresentation({ count: 2, models: ['first', 'second'], model: 'first' }, 'codex').text, 'first');
});

test('configuration source preserves full personal and organization key IDs', async () => {
  const { parseConfigSource } = await import('../src/config-selection.mjs');
  assert.deepEqual(parseConfigSource('key:personal:123'), { kind: 'key', id: 'personal:123' });
  assert.deepEqual(parseConfigSource('key:88:456'), { kind: 'key', id: '88:456' });
  assert.deepEqual(parseConfigSource('provider:local-id'), { kind: 'provider', id: 'local-id' });
});

test('configuration keeps the visible current model and leaves missing or hidden models unselected', async () => {
  const { selectAvailableModel } = await import('../src/config-selection.mjs');
  const list = [{ id: 'music' }, { id: 'default', isDefault: true }, { id: 'glm-5.3' }];
  assert.equal(selectAvailableModel(list, 'glm-5.3'), 'glm-5.3');
  assert.equal(selectAvailableModel(list, 'not-authorized'), '');
  assert.equal(selectAvailableModel([{ id: 'first' }], 'old'), '');
  assert.equal(selectAvailableModel([], 'old'), '');
  const hidden = { id: 'hidden', isDefault: true, showInSquare: false };
  assert.equal(selectAvailableModel([hidden, ...list], 'hidden'), '');
  assert.equal(selectAvailableModel([hidden, ...list]), 'default');
  assert.equal(selectAvailableModel([hidden]), '');
  assert.equal(selectAvailableModel([{ id: 'first' }]), 'first');
});
