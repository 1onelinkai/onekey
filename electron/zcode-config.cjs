// ZCode 4 personal provider configuration (schemaVersion 1).
function configureZCode(old, { routeId, routeName, model, apiKey, baseURL, protocol, settings }) {
  const fresh = old === null;
  if (!fresh && old.schemaVersion !== 1)
    throw new Error('ZCode provider_config.json 的 schemaVersion 不受支持，请先在 ZCode 中检查配置');
  const config = fresh ? {
    providerConfigRules: { providerRules: [] },
    modelConfigRules: { providerModelRules: [], manualProviderModelRules: [] },
  } : old.config;
  if (!config || !Array.isArray(config.providerConfigRules?.providerRules) ||
      !Array.isArray(config.modelConfigRules?.providerModelRules) ||
      !Array.isArray(config.modelConfigRules?.manualProviderModelRules))
    throw new Error('ZCode provider_config.json 配置结构无效，请先在 ZCode 中修复');
  const providers = config.providerConfigRules.providerRules;
  if (providers.filter(p => p.providerId === routeId).length > 1)
    throw new Error('ZCode 存在重复服务商配置，请先在客户端处理冲突');
  const previous = providers.find(p => p.providerId === routeId) || {};
  const provider = {
    ...previous, providerId: routeId, providerName: routeName, enabled: true,
    config: {
      ...previous.config, group: 'standard-personal', visibility: 'visible',
      access: { ...(['api-key', 'zhipu-coding-plan-api-key'].includes(previous.config?.access?.type) ? previous.config.access : {}), type: 'api-key', apiKey },
      api: { ...previous.config?.api, type: { openai: 'openai-chat-completions', responses: 'openai-responses', anthropic: 'anthropic-messages' }[protocol], baseUrl: baseURL + (protocol === 'anthropic' ? '' : '/v1') },
      personalModelIds: [...new Set([...(previous.config?.personalModelIds || []), model])],
    },
  };
  const rules = config.modelConfigRules;
  const matches = rule => rule.providerId === routeId && rule.modelId === model;
  const existing = [...rules.providerModelRules, ...rules.manualProviderModelRules].filter(matches);
  if (existing.length > 1) throw new Error('ZCode 存在重复模型规则，请先在客户端处理冲突');
  const before = existing[0]?.config || {};
  const properties = { ...before.properties };
  const optionSpecs = { ...before.optionSpecs };
  if (settings.contextWindow !== undefined) properties.contextWindow = settings.contextWindow;
  if (settings.maxTokens !== undefined) optionSpecs.maxOutputTokens = { ...optionSpecs.maxOutputTokens, max: settings.maxTokens };
  if (properties.contextWindow && optionSpecs.maxOutputTokens?.max > properties.contextWindow)
    throw new Error('最大输出 Token 不能大于上下文窗口；请同时调整已有模型规格');
  if (settings.supportsTools !== undefined) properties.supportsToolCall = settings.supportsTools;
  if (settings.inputModalities) properties.inputFormat = {
    ...properties.inputFormat,
    ...Object.fromEntries(Object.entries({ text: 'supportsText', image: 'supportsImage', video: 'supportsVideo', audio: 'supportsAudio', pdf: 'supportsPdf' }).map(([modality, field]) => [field, settings.inputModalities.includes(modality)])),
  };
  if (settings.supportsImages !== undefined) properties.inputFormat = { ...properties.inputFormat, supportsImage: settings.supportsImages };
  const updated = { ...before, enabled: true,
    ...(Object.keys(properties).length ? { properties } : {}),
    ...(Object.keys(optionSpecs).length ? { optionSpecs } : {}),
  };
  const rule = { providerId: routeId, modelId: model, config: updated };
  // Manual mode exposes fewer leaves than smart overlays. Move to a smart
  // overlay when explicitly editing system capabilities, retaining its values.
  const wasManual = rules.manualProviderModelRules.some(matches);
  const manual = wasManual && settings.supportsTools === undefined && !settings.inputModalities;
  return {
    ...(fresh ? {} : old), schemaVersion: 1,
    config: {
      ...config,
      providerConfigRules: { ...config.providerConfigRules, providerRules: previous.providerId ? providers.map(p => p.providerId === routeId ? provider : p) : [...providers, provider] },
      modelConfigRules: {
        ...rules,
        providerModelRules: manual ? rules.providerModelRules : [...rules.providerModelRules.filter(r => !matches(r)), rule],
        manualProviderModelRules: manual ? rules.manualProviderModelRules.map(r => matches(r) ? rule : r) : rules.manualProviderModelRules.filter(r => !matches(r)),
      },
      // Selection options belong to the previous model and must not follow a switch.
      defaultModelSelection: { ...(config.defaultModelSelection?.providerId === routeId && config.defaultModelSelection?.modelId === model ? config.defaultModelSelection : {}), providerId: routeId, modelId: model },
    },
  };
}
module.exports = { configureZCode };
