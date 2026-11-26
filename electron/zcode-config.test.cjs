const { test } = require('node:test');
const assert = require('node:assert/strict');
const { configureZCode } = require('./zcode-config.cjs');
const input = { routeId: 'onekey-example', routeName: 'OneKey example', model: 'custom-model', apiKey: 'private-test-key', baseURL: 'https://example.com', protocol: 'openai', settings: {} };

test('ZCode maps all supported protocols to the versioned personal provider schema', () => {
  for (const [protocol, type, baseUrl] of [
    ['openai', 'openai-chat-completions', 'https://example.com/v1'],
    ['responses', 'openai-responses', 'https://example.com/v1'],
    ['anthropic', 'anthropic-messages', 'https://example.com'],
  ]) {
    const data = configureZCode(null, { ...input, protocol });
    assert.equal(data.schemaVersion, 1);
    const rule = data.config.providerConfigRules.providerRules[0];
    assert.deepEqual(rule.config.api, { type, baseUrl });
    assert.deepEqual(rule.config.access, { type: 'api-key', apiKey: input.apiKey });
    assert.deepEqual(rule.config.personalModelIds, ['custom-model']);
    assert.deepEqual(data.config.defaultModelSelection, { providerId: input.routeId, modelId: input.model });
  }
});

function manualConfig() {
  const data = configureZCode(null, input);
  data.config.modelConfigRules = { providerModelRules: [], manualProviderModelRules: [{
    providerId: input.routeId, modelId: input.model, config: {
      properties: { contextWindow: 128000, supportsJsonSchemaOutput: true, supportsNativeWebSearch: false, supportsMidConversationSystem: true, inputFormat: { supportsImage: false, supportsVideo: false, supportsPdf: true } },
      optionSpecs: { reasoningLevel: { values: ['low', 'high'], map: 'preserved-existing-map' }, maxOutputTokens: { max: 8192 } },
    },
  }] };
  return data;
}

test('manual models retain their complete config without conflicting smart rules', () => {
  const data = configureZCode(manualConfig(), { ...input, settings: { supportsImages: true, maxTokens: 16000 } });
  assert.equal(data.config.modelConfigRules.providerModelRules.length, 0);
  const manual = data.config.modelConfigRules.manualProviderModelRules;
  assert.equal(manual.length, 1);
  assert.equal(manual[0].config.properties.inputFormat.supportsImage, true);
  assert.equal(manual[0].config.optionSpecs.maxOutputTokens.max, 16000);
  assert.equal(manual[0].config.optionSpecs.reasoningLevel.map, 'preserved-existing-map');
});

test('editing capabilities outside manual schema promotes model to one smart overlay', () => {
  const data = configureZCode(manualConfig(), { ...input, settings: { supportsTools: false, inputModalities: ['text', 'audio'] } });
  assert.deepEqual(data.config.modelConfigRules.manualProviderModelRules, []);
  const smart = data.config.modelConfigRules.providerModelRules;
  assert.equal(smart.length, 1);
  assert.equal(smart[0].config.properties.supportsToolCall, false);
  assert.equal(smart[0].config.properties.inputFormat.supportsAudio, true);
  assert.equal(smart[0].config.properties.contextWindow, 128000);
});

test('switching models clears previous model options and duplicate rules fail closed', () => {
  const data = configureZCode(null, input);
  data.config.defaultModelSelection.options = { reasoningLevel: 'high' };
  const next = configureZCode(data, { ...input, model: 'another' });
  assert.deepEqual(next.config.defaultModelSelection, { providerId: input.routeId, modelId: 'another' });
  assert.ok(data.config.defaultModelSelection.options);
  data.config.modelConfigRules.manualProviderModelRules.push(data.config.modelConfigRules.providerModelRules[0]);
  assert.throws(() => configureZCode(data, input), /重复模型/);
});
