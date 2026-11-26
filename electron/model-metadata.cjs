const { validateModelSettings } = require('./model-settings.cjs');
const { declaredImageSupport } = require('./model-image-capability.cjs');
// Only explicit, valid declarations are imported. An ID alone proves no capability.
function declaredModelSettings(model) {
  const aliases = {
    contextWindow: model.contextWindow ?? model.context_window ?? model.inputTokenLimit ?? model.limit?.context,
    maxTokens: model.maxTokens ?? model.max_output_tokens ?? model.maxOutputTokens ?? model.outputTokenLimit ?? model.limit?.output,
    supportsReasoning: model.supportsReasoning ?? model.reasoning ?? model.thinking,
    supportsTools: model.supportsTools ?? model.tool_call ?? model.toolCalling ?? model.capabilities?.tools,
    supportsParallelToolCalls: model.supportsParallelToolCalls ?? model.supports_parallel_tool_calls,
    inputModalities: model.inputModalities ?? model.input_modalities ?? model.modalities?.input ?? model.capabilities?.input ?? model.input,
    outputModalities: model.outputModalities ?? model.output_modalities ?? model.modalities?.output ?? model.capabilities?.output,
    reasoningLevels: model.reasoningLevels ?? model.reasoningEfforts ?? model.supported_reasoning_levels?.map?.(item => typeof item === 'string' ? item : item?.effort),
    thinkingLevelMap: model.thinkingLevelMap,
    cost: model.cost && {
      input: model.cost.input, output: model.cost.output,
      ...(model.cost.cacheRead !== undefined || model.cost.cache_read !== undefined || model.cost.cache?.read !== undefined ? { cacheRead: model.cost.cacheRead ?? model.cost.cache_read ?? model.cost.cache.read } : {}),
      ...(model.cost.cacheWrite !== undefined || model.cost.cache_write !== undefined || model.cost.cache?.write !== undefined ? { cacheWrite: model.cost.cacheWrite ?? model.cost.cache_write ?? model.cost.cache.write } : {}),
    },
    ...declaredImageSupport(model),
  };
  const result = {};
  for (const [key, value] of Object.entries(aliases)) {
    if (value === undefined || value === null) continue;
    try { Object.assign(result, validateModelSettings({ [key]: value })); } catch { /* One bad remote field must not erase valid metadata. */ }
  }
  if (result.contextWindow && result.maxTokens > result.contextWindow) delete result.maxTokens;
  return result;
}
module.exports = { declaredModelSettings };
