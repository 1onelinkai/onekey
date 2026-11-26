const fs = require('node:fs/promises');
const path = require('node:path');

const desktopSpecs = {
  workbuddy: { folders: ['WorkBuddy', 'workbuddy'], files: ['WorkBuddy.exe'], display: /^workbuddy(?:\s|$)/i },
  vscode: { folders: ['Microsoft VS Code', 'VS Code'], files: ['Code.exe'], display: /^(?:Microsoft Visual Studio Code|Visual Studio Code)(?:\s|$)/i },
  zcode: { folders: ['ZCode', 'zcode'], files: ['ZCode.exe'], display: /^zcode(?:\s|$)/i },
  zed: { folders: ['Zed'], files: ['Zed.exe', 'bin/zed.exe'], display: /^zed(?:\s|$)/i },
  'claude-desktop': { folders: ['Claude'], files: ['Claude.exe'], display: /^claude(?:\s|$)/i },
  'deepseek-harness-desktop': { folders: ['DeepSeek Harness', 'DeepSeekHarness', 'DSH'], files: ['DeepSeek Harness.exe', 'DeepSeekHarness.exe', 'dsh.exe'], display: /^(?:DeepSeek Harness|DeepSeekHarness|DSH)(?:\s|$)/i },
  codex: { folders: ['ChatGPT', 'Codex'], files: ['ChatGPT.exe', 'app/ChatGPT.exe', 'Codex.exe', 'app/Codex.exe'], display: /^(?:OpenAI[.\s-])?(?:ChatGPT|codex)(?:\s|$)/i },
};
function envValue(env, name) {
  return Object.entries(env).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
}
function expandPath(value, env) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/^"(.*)"$/, '$1').replace(/%([^%]+)%/g, (match, name) => envValue(env, name) || match);
}
function searchDirectories(home, env) {
  const local = envValue(env, 'LOCALAPPDATA') || path.join(home, 'AppData/Local');
  const roaming = envValue(env, 'APPDATA') || path.join(home, 'AppData/Roaming');
  return [...new Set([
    ...(envValue(env, 'PATH') || '').split(';'),
    path.join(roaming, 'npm'), path.join(home, '.npm-global'), path.join(home, '.npm-global/bin'),
    envValue(env, 'NPM_CONFIG_PREFIX'), envValue(env, 'NVM_SYMLINK'),
    envValue(env, 'VOLTA_HOME') && path.join(envValue(env, 'VOLTA_HOME'), 'bin'),
    path.join(home, '.volta/bin'), path.join(home, 'scoop/shims'),
    path.join(local, 'Microsoft/WinGet/Links'), path.join(local, 'Programs/nodejs'),
    path.join(local, 'hermes/bin'), path.join(home, '.hermes/venv/Scripts'),
  ].map(value => expandPath(value, env)).filter(value => value && path.isAbsolute(value)))];
}
async function installedLocations(command) {
  // All sources are candidates only. Check files in JS, including shortcut targets.
  // Get-AppxPackage intentionally queries only packages registered to this user.
  const script = `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$ErrorActionPreference = 'SilentlyContinue'
$records = @()
$roots = @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKCU:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')
$records += @(Get-ItemProperty -Path $roots | Select-Object DisplayName,InstallLocation,DisplayIcon)
$appRoots = @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\*', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\*', 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\*')
$exeNames = @('WorkBuddy.exe','Code.exe','ZCode.exe','Zed.exe','Claude.exe','DeepSeek Harness.exe','DeepSeekHarness.exe','dsh.exe','ChatGPT.exe','Codex.exe')
foreach ($entry in @(Get-ItemProperty -Path $appRoots)) {
  if ($exeNames -contains $entry.PSChildName) { $records += [pscustomobject]@{ DisplayName = $entry.PSChildName; TargetPath = $entry.'(default)'; Source = 'app-path' } }
}
try {
  $shell = New-Object -ComObject WScript.Shell
  $menus = @([Environment]::GetFolderPath('StartMenu'), [Environment]::GetFolderPath('CommonStartMenu'), [Environment]::GetFolderPath('DesktopDirectory'), [Environment]::GetFolderPath('CommonDesktopDirectory')) | Where-Object { $_ }
  foreach ($link in @(Get-ChildItem -LiteralPath $menus -Filter '*.lnk' -Recurse -File | Where-Object { $_.BaseName -match '^(WorkBuddy|(?:Microsoft )?Visual Studio Code|ZCode|Zed|Claude|DeepSeek[ -]?Harness|DSH|ChatGPT|Codex)( |$)' })) {
    $records += [pscustomobject]@{ DisplayName = $link.BaseName; TargetPath = $shell.CreateShortcut($link.FullName).TargetPath; Source = 'shortcut' }
  }
} catch {}
foreach ($package in @(Get-AppxPackage | Where-Object { $_.Name -match '(Claude|ChatGPT|Codex|WorkBuddy|ZCode|DeepSeek|^Zed)' })) {
  try {
    $manifest = Get-AppxPackageManifest -Package $package.PackageFullName
    foreach ($app in @($manifest.Package.Applications.Application)) {
      if ($app.Executable) { $records += [pscustomobject]@{ DisplayName = $package.Name; TargetPath = (Join-Path $package.InstallLocation $app.Executable); Source = 'appx' } }
    }
  } catch {}
}
ConvertTo-Json -InputObject @($records) -Compress`;
  try {
    const { stdout } = await command('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { timeout: 12000, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
    const result = JSON.parse(stdout.replace(/^\uFEFF/, ''));
    return (Array.isArray(result) ? result : [result]).filter(item => item && typeof item.DisplayName === 'string');
  } catch { return []; }
}
async function isFile(file) {
  try { return (await fs.stat(file)).isFile(); } catch { return false; }
}
async function locateDesktop(id, home, env, records = []) {
  const spec = desktopSpecs[id];
  if (!spec) return null;
  const local = envValue(env, 'LOCALAPPDATA') || path.join(home, 'AppData/Local');
  const bases = [path.join(local, 'Programs'), local, envValue(env, 'ProgramFiles'), envValue(env, 'ProgramFiles(x86)'), envValue(env, 'ProgramW6432')].filter(Boolean);
  const roots = bases.flatMap(base => spec.folders.map(folder => path.join(base, folder)));
  const candidates = [];
  const matchesExecutable = file => spec.files.some(name => path.basename(name).toLowerCase() === path.basename(file).toLowerCase());
  for (const record of records) {
    // App Paths, shortcuts and manifests supply explicit executable names;
    // a generic DisplayName alone must never identify an unrelated executable.
    const target = expandPath(record.TargetPath, env);
    if (path.isAbsolute(target) && matchesExecutable(target) && ['app-path', 'shortcut', 'appx'].includes(record.Source)) candidates.push(target);
    if (!spec.display.test(record.DisplayName)) continue;
    const location = expandPath(record.InstallLocation, env);
    if (path.isAbsolute(location)) roots.push(location);
    const icon = expandPath(typeof record.DisplayIcon === 'string' ? record.DisplayIcon.replace(/,\s*-?\d+$/, '') : '', env);
    if (path.isAbsolute(icon) && matchesExecutable(icon)) candidates.push(icon);
  }
  // Editors often expose bin/code.cmd on PATH. A leftover shim is not proof:
  // resolve the actual GUI executable without executing the script.
  if (id !== 'codex') for (const dir of searchDirectories(home, env)) {
    candidates.push(...spec.files.map(file => path.join(dir, file)));
    if (/^(?:bin|cmd)$/i.test(path.basename(dir))) roots.push(path.dirname(dir));
    if (/^shims$/i.test(path.basename(dir))) for (const folder of spec.folders) roots.push(path.join(path.dirname(dir), 'apps', folder, 'current'));
  }
  for (const root of new Set(roots)) {
    candidates.push(...spec.files.map(file => path.join(root, file)));
    const children = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
    for (const child of children.filter(item => item.isDirectory() && /^app-\d[\w.-]*$/.test(item.name)).sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true })))
      candidates.push(...spec.files.map(file => path.join(root, child.name, file)));
  }
  for (const file of new Set(candidates)) if (path.isAbsolute(file) && await isFile(file)) return file;
  return null;
}
// Validate the known target of npm/One Key wrappers, without running client code.
// Unknown third-party wrappers retain their existing behavior.
async function validCommand(file, seen = new Set()) {
  if (!await isFile(file) || seen.has(file)) return false;
  if (!/\.(?:cmd|bat)$/i.test(file)) return true;
  seen.add(file);
  const text = await fs.readFile(file, 'utf8').catch(() => '');
  if (!text.trim()) return false;
  const dir = path.dirname(file);
  const normalize = value => value.replaceAll('\\', path.sep).replaceAll('/', path.sep);
  const target = text.match(/(?:%dp0%|%~dp0)[\\/]?(node_modules[\\/][^"\r\n]+?)"/i)?.[1];
  if (target) return isFile(path.resolve(dir, normalize(target)));
  const call = text.match(/^\s*call\s+"([^"\r\n]+)"\s+%\*/im)?.[1];
  if (call) {
    const resolved = call.replace(/%~dp0[\\/]?/gi, dir + path.sep).replace(/%dp0%[\\/]?/gi, dir + path.sep);
    return path.isAbsolute(resolved) && validCommand(resolved, seen);
  }
  return true;
}
module.exports = { desktopSpecs, searchDirectories, installedLocations, locateDesktop, validCommand };
