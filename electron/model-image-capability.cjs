// Mirrors CC Switch model_capabilities.rs: explicit declarations win; exact
// text-only IDs close the image picker, unknown aliases keep it available.
const textOnly = new Set([
  "ark-code-latest",
  "deepseek-chat",
  "deepseek-reasoner",
  "deepseek-v4-flash-0731",
  "glm-5.1",
  "glm-5.2",
  "glm-5.3",
  "kat-coder",
  "kat-coder-pro",
  "kat-coder-pro v1",
  "kat-coder-pro v2",
  "kat-coder-pro-v1",
  "kat-coder-pro-v2",
  "ling-2.5-1t",
  "ling-2.6-1t",
  "longcat-2.0",
  "longcat-flash-chat",
  "minimax-m2.7",
  "minimax-m2.7-highspeed",
  "mimo-v2.5-pro",
  "qwen3-coder-480b",
  "qwen3-coder-480b-a35b-instruct",
  "qwen3-coder-flash",
  "qwen3-coder-next",
  "qwen3-coder-plus",
  "step-3.5-flash",
  "step-3.5-flash-2603",
  "us.deepseek.r1-v1"
]);
function defaultImageSupport(model) {
  const normalized = model.trim().replace(/^models\//, '').trim().toLowerCase().replace(/\[1m\]$/, '').trim();
  return !textOnly.has(normalized.split('/').at(-1));
}
function imageModalities(input, supported) {
  if (supported && Array.isArray(input) && input.includes('image')) return [...input];
  const rest = (Array.isArray(input) ? input : ['text']).filter(value => value !== 'image');
  return supported ? [...rest, 'image'] : rest;
}
// Read only explicit metadata. A plain /models ID is not proof of vision support.
function declaredImageSupport(model) {
  for (const value of [model.supportsImages, model.supportsImage, model.supports_image, model.vision, model.supports_vision, model.capabilities?.images]) {
    if (typeof value === 'boolean') return { supportsImages: value };
  }
  for (const value of [model.input, model.modalities?.input, model.input_modalities, model.inputModalities, model.capabilities?.input]) {
    if (Array.isArray(value) && value.length && value.every(item => typeof item === 'string'))
      return { supportsImages: value.some(item => item.trim().toLowerCase() === 'image') };
  }
  return {};
}
module.exports = { defaultImageSupport, imageModalities, declaredImageSupport };
