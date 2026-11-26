const { test } = require('node:test');
const assert = require('node:assert/strict');
const { defaultImageSupport, imageModalities } = require('./model-image-capability.cjs');
test('CC Switch exact text-only registry never blocks new vision suffixes', () => {
  for (const model of ['deepseek/deepseek-chat', 'GLM-5.2[1M]', 'Qwen/Qwen3-Coder-480B-A35B-Instruct']) assert.equal(defaultImageSupport(model), false, model);
  for (const model of ['custom-alias', 'glm-5.2v', 'qwen3-coder-plus-vision', 'deepseek-v4-flash', 'deepseek-v4-pro']) assert.equal(defaultImageSupport(model), true, model);
  assert.deepEqual(imageModalities(['text', 'image', 'pdf'], false), ['text', 'pdf']);
  assert.deepEqual(imageModalities(['text', 'pdf'], true), ['text', 'pdf', 'image']);
});
