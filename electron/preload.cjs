const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("onelinkDesktop", {
  getAppInfo: () => ipcRenderer.invoke("onelink:app-info"),
  softwareUpdateStatus: () => ipcRenderer.invoke("onelink:software-update-status"),
  checkSoftwareUpdate: () => ipcRenderer.invoke("onelink:software-update-check"),
  authStatus: () => ipcRenderer.invoke("onelink:auth-status"),
  login: () => ipcRenderer.invoke("onelink:login"),
  logout: () => ipcRenderer.invoke("onelink:logout"),
  organizations: () => ipcRenderer.invoke("onelink:organizations"),
  detect: () => ipcRenderer.invoke("onelink:detect"),
  launchAgent: client => ipcRenderer.invoke("onelink:launch-agent", client),
  inspectConfig: client => ipcRenderer.invoke("onelink:inspect-config", client),
  installPlan: (client) => ipcRenderer.invoke("onelink:install-plan", client),
  install: (client) => ipcRenderer.invoke("onelink:install", client),
  installStatus: () => ipcRenderer.invoke("onelink:install-status"),
  checkUpdates: client => ipcRenderer.invoke("onelink:check-updates", client),
  updatePlan: client => ipcRenderer.invoke("onelink:update-plan", client),
  upgradeAgent: client => ipcRenderer.invoke("onelink:upgrade-agent", client),
  uninstallPlan: client => ipcRenderer.invoke("onelink:uninstall-plan", client),
  uninstall: input => ipcRenderer.invoke("onelink:uninstall", input),
  preview: (input) => ipcRenderer.invoke("onelink:preview", input),
  apply: (token) => ipcRenderer.invoke("onelink:apply", token),
  restore: (id) => ipcRenderer.invoke("onelink:restore", id),
  restorePreview: id => ipcRenderer.invoke("onelink:restore-preview", id),
  restoreFiles: id => ipcRenderer.invoke("onelink:restore-files", id),
  revealRestoreFile: input => ipcRenderer.invoke("onelink:reveal-restore-file", input),
  history: () => ipcRenderer.invoke("onelink:history"),
  test: (input) => ipcRenderer.invoke("onelink:test", input),
  keys: (org) => ipcRenderer.invoke("onelink:keys", org),
  wallet: (org) => ipcRenderer.invoke("onelink:wallet", org),
  searchModels: input => ipcRenderer.invoke("onelink:search-models", input),
  models: (id) => ipcRenderer.invoke("onelink:models", id),
  localProviders: () => ipcRenderer.invoke("onelink:localProviders"),
  openLocalProviderWebsite: input => ipcRenderer.invoke("onelink:openLocalProviderWebsite", input),
  createLocalProvider: input => ipcRenderer.invoke("onelink:createLocalProvider", input),
  updateLocalProvider: input => ipcRenderer.invoke("onelink:updateLocalProvider", input),
  deleteLocalProvider: input => ipcRenderer.invoke("onelink:deleteLocalProvider", input),
  localModels: () => ipcRenderer.invoke("onelink:localModels"),
  selectLocalModels: input => ipcRenderer.invoke("onelink:selectLocalModels", input),
  fetchLocalModels: input => ipcRenderer.invoke("onelink:fetchLocalModels", input),
  createLocalModel: input => ipcRenderer.invoke("onelink:createLocalModel", input),
  updateLocalModel: input => ipcRenderer.invoke("onelink:updateLocalModel", input),
  deleteLocalModel: input => ipcRenderer.invoke("onelink:deleteLocalModel", input),
  setDefaultLocalModel: input => ipcRenderer.invoke("onelink:setDefaultLocalModel", input),
  requests: (query) => ipcRenderer.invoke("onelink:requests", query),
  requestOptions: (query) => ipcRenderer.invoke("onelink:request-options", query),
  requestDetail: (query) => ipcRenderer.invoke("onelink:request-detail", query),
  onAuthStatus: callback => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('onelink:auth-status-changed', listener);
    return () => ipcRenderer.removeListener('onelink:auth-status-changed', listener);
  },
  onScan: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("onelink:scan", listener);
    return () => ipcRenderer.removeListener("onelink:scan", listener);
  },
});

// Print in the renderer Console so Ctrl+H exposes main-process diagnostics.
ipcRenderer.on('onelink:request-log', (_event, entry) => console.info('[HTTP]', entry));
ipcRenderer.on('onelink:request-log-history', (_event, entries) => {
  console.info('[HTTP] 最近的接口日志');
  for (const entry of entries) console.info('[HTTP]', entry);
});
