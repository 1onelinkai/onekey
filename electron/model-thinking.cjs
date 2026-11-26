function workBuddyThinkingFields(map) {
  const supported = Object.keys(map).length ? ['low', 'medium', 'high', 'xhigh', 'max'].filter(level => map[level] !== null && (!['xhigh', 'max'].includes(level) || map[level] !== undefined)) : [];
  return {
    thinkingLevelMap: map,
    reasoning: supported.length ? { supportedEfforts: supported, defaultEffort: supported.includes('high') ? 'high' : supported.at(-1), canDisableThinking: map.off !== null } : undefined,
  };
}
module.exports = { workBuddyThinkingFields };
