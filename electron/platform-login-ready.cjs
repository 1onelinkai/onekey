// Runs in the website's main world with no Node or Electron privileges.
function restoreDirectLoginReady(origin, callback) {
  if (location.origin !== origin || window.__onekeyDirectLoginReady) return;
  window.__onekeyDirectLoginReady = true;
  let notifiedToken;
  const timer = setInterval(() => {
    try {
      if (location.pathname.toLowerCase() !== '/quicklogin') return;
      const context = JSON.parse(localStorage.getItem('quickLoginContext') || 'null');
      if (context?.loginMode !== 'direct' || context.clientName !== 'onekey' || context.callback !== callback) return;
      const token = JSON.parse(sessionStorage.getItem('quickLoginDirectToken') || 'null');
      const user = JSON.parse(localStorage.getItem('user') || 'null');
      // Both values are written by the site's successful onekey login branch.
      // Never substitute a router/studio token or skip the consent button.
      if (!token?.access_token || !user?.userId || notifiedToken === token.access_token) return;
      notifiedToken = token.access_token;
      window.dispatchEvent(new Event('user-login-success'));
    } catch { /* Storage can be empty or mid-update during navigation. */ }
  }, 250);
  window.addEventListener('pagehide', () => clearInterval(timer), { once: true });
}
function directLoginReadyScript(origin, callback) {
  return `(${restoreDirectLoginReady.toString()})(${JSON.stringify(origin)}, ${JSON.stringify(callback)})`;
}
module.exports = { directLoginReadyScript };
