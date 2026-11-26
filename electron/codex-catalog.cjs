const { defaultImageSupport } = require('./model-image-capability.cjs');
// Codex desktop's picker reads the model catalog separately from config.model.
// Keep this catalog independent of other configuration managers.
function updateCatalog(text, model, name, settings = {}, template = {}) {
  const value = text === null ? { models: [] } : JSON.parse(text);
  if (!value || !Array.isArray(value.models)) throw new Error('One Key 的 Codex 模型目录格式无效');
  const stored = { ...value.models.find(item => item.slug === model) };
  // Earlier generated defaults must not mask an exact native template forever.
  // Only remove the precise old generator values; retain actual customizations.
  if (!value.onekey?.nativeMetadataVersion?.[model] && stored.base_instructions === 'You are a coding assistant. Help the user complete their software development tasks.') {
    const oldDefaults = { apply_patch_tool_type: null, supports_reasoning_summaries: false, supports_reasoning_summary_parameter: false, supports_parallel_tool_calls: false, experimental_supported_tools: [] };
    for (const [key, old] of Object.entries(oldDefaults)) if (JSON.stringify(stored[key]) === JSON.stringify(old)) delete stored[key];
    if (template.base_instructions) delete stored.base_instructions;
  }
  const previous = { ...template, ...stored };
  const previousLevels = previous.supported_reasoning_levels?.map(item => item.effort).filter(level => require('../src/client-effort-levels.json').codex.includes(level));
  const levels = settings.reasoningLevels || (previousLevels?.length ? previousLevels : ['none', 'high']);
  if (settings.reasoningEffort && !levels.includes(settings.reasoningEffort) && settings.reasoningLevels) throw new Error('默认推理档位必须包含在可用推理档位中');
  const declaredLevels = [...new Set([...levels, ...(settings.reasoningEffort ? [settings.reasoningEffort] : [])])];
  const preferred = settings.reasoningEffort || previous.default_reasoning_level || 'high';
  const effort = declaredLevels.includes(preferred) ? preferred : declaredLevels.at(-1);
  // Old One Key catalogs unconditionally emitted text-only, so they cannot be
  // treated as user declarations. Track explicit choices outside ModelInfo.
  const imageOverrides = { ...value.onekey?.imageSupport };
  if (settings.supportsImages !== undefined) imageOverrides[model] = settings.supportsImages;
  const supportsImages = imageOverrides[model] ?? defaultImageSupport(model);
  const entry = {
    shell_type: 'shell_command', visibility: 'list', supported_in_api: true, priority: 0,
    availability_nux: null, upgrade: null,
    base_instructions: 'You are a coding assistant. Help the user complete their software development tasks.',
    support_verbosity: false, default_verbosity: null, apply_patch_tool_type: null,
    supports_reasoning_summaries: true, default_reasoning_summary: 'none', supports_reasoning_summary_parameter: false,
    supports_parallel_tool_calls: false,
    truncation_policy: { mode: 'bytes', limit: 10000 },
    context_window: 262144, max_context_window: 262144, effective_context_window_percent: 95,
    experimental_supported_tools: [],
    ...previous,
    slug: model, display_name: settings.name || previous.display_name || name || model,
    description: previous.description || 'One Key · ' + model, priority: 0,
    default_reasoning_level: effort,
    supported_reasoning_levels: declaredLevels.map(effort => previous.supported_reasoning_levels?.find(item => item.effort === effort) || { effort, description: effort }),
    ...(settings.contextWindow ? { context_window: settings.contextWindow, max_context_window: settings.contextWindow } : {}),
    ...(settings.supportsParallelToolCalls !== undefined ? { supports_parallel_tool_calls: settings.supportsParallelToolCalls } : {}),
    input_modalities: supportsImages ? ['text', 'image'] : ['text'],
  };
  return JSON.stringify({ ...value, onekey: { ...value.onekey, catalogVersion: 2, nativeMetadataVersion: { ...value.onekey?.nativeMetadataVersion, [model]: 2 }, imageSupport: imageOverrides }, models: [entry, ...value.models.filter(item => item.slug !== model).map(item => ({ ...item, priority: Math.max(1, item.priority || 0), input_modalities: (imageOverrides[item.slug] ?? defaultImageSupport(item.slug)) ? ['text', 'image'] : ['text'] }))] }, null, 2) + '\n';
}
module.exports = { updateCatalog };
