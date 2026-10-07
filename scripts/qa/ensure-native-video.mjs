import { spawn } from 'node:child_process';
import { access, mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cli = path.join(project, 'node_modules/playwright/cli.js');

function safeDiagnostic(value = '') {
  let text = String(value);
  for (const [key, secret] of Object.entries(process.env)) {
    if (!/(password|passwd|token|secret|authorization|cookie|api[_-]?key)/i.test(key) || !secret) continue;
    for (const literal of [secret, encodeURIComponent(secret)]) text = text.split(literal).join('[REDACTED]');
  }
  return text.replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(/(https?:\/\/[^\s?]+)\?[^\s]+/gi, '$1?[REDACTED]')
    .replace(/((?:password|passwd|token|secret|authorization|cookie|api[_-]?key)\s*[:=]\s*)[^\r\n]+/gi, '$1[REDACTED]');
}

function runCLI(args, browserCachePath) {
  return new Promise(resolve => {
    // Invoke the project's installed Playwright CLI, never an encoder executable or npx download.
    const env = { ...process.env };
    if (browserCachePath === '0') env.PLAYWRIGHT_BROWSERS_PATH = '0';
    else if (browserCachePath) env.PLAYWRIGHT_BROWSERS_PATH = browserCachePath;
    else delete env.PLAYWRIGHT_BROWSERS_PATH;
    const child = spawn(process.execPath, [cli, ...args], { cwd: project, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false, settled = false, cleanupTimer;
    const startedAt = new Date().toISOString();
    const finish = (code, signal, cleanupConfirmed, spawnError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(cleanupTimer);
      resolve({ code, signal, timedOut, pid: child.pid ?? null, startedAt,
        endedAt: new Date().toISOString(), cleanupConfirmed,
        stdout: safeDiagnostic(stdout), stderr: safeDiagnostic(stderr), spawnError: safeDiagnostic(spawnError ?? '') });
    };
    child.stdout.on('data', data => { stdout = (stdout + data).slice(-131072); });
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-131072); });
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch (error) { stderr += '\n' + error.message; }
      cleanupTimer = setTimeout(() => {
        finish(null, null, false);
        child.stdout.destroy(); child.stderr.destroy(); child.unref();
      }, 5000);
    }, 120_000);
    child.once('error', error => { finish(null, null, false, error.message); });
    child.once('close', (code, signal) => { finish(code, signal, true); });
  });
}

function normalizeBrowserCachePath(value) {
  const selected = String(value ?? '').trim();
  if (!selected) return undefined;
  if (selected === '0') return '0';
  return path.resolve(project, selected);
}

function browserCacheCandidates() {
  const configured = normalizeBrowserCachePath(process.env.PLAYWRIGHT_BROWSERS_PATH);
  if (configured) return [configured];

  const candidates = [];
  if (process.platform === 'win32') {
    // Prefer the user's normal Playwright cache over an AppContainer's virtualized
    // LOCALAPPDATA. Both roots are derived from the current process environment.
    if (process.env.USERPROFILE) {
      candidates.push(path.join(process.env.USERPROFILE, 'AppData', 'Local', 'ms-playwright'));
    }
    if (process.env.LOCALAPPDATA) {
      candidates.push(path.join(process.env.LOCALAPPDATA, 'ms-playwright'));
    }
  } else if (process.platform === 'darwin') {
    if (process.env.HOME) candidates.push(path.join(process.env.HOME, 'Library', 'Caches', 'ms-playwright'));
  } else {
    const cacheHome = process.env.XDG_CACHE_HOME
      || (process.env.HOME ? path.join(process.env.HOME, '.cache') : '');
    if (cacheHome) candidates.push(path.join(cacheHome, 'ms-playwright'));
  }

  const unique = [];
  const seen = new Set();
  for (const candidate of candidates) {
    const normalized = path.resolve(candidate);
    const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(normalized);
    }
  }
  return unique.length ? unique : [undefined];
}

function resolvedBrowserCachePath(candidate, inventory) {
  if (candidate === '0') return '0';
  if (candidate) return candidate;
  // Playwright's dry-run output is authoritative when its default cache cannot
  // be derived from environment variables (for example, a minimal container).
  const chromiumInstall = inventory?.Chromium;
  return chromiumInstall ? path.dirname(chromiumInstall) : null;
}

function parseInventory(stdout) {
  const inventory = {};
  const lines = String(stdout).split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const heading = lines[index].trim();
    const location = lines[index + 1]?.match(/^\s*Install location:\s*([^\r\n]+)/)?.[1]?.trim();
    if (!location) continue;
    if (/\(playwright chromium v\d+\)/i.test(heading) || /^Chromium\s*\(/i.test(heading)) {
      inventory.Chromium = location;
    } else if (/\(playwright ffmpeg v\d+\)/i.test(heading) || /^FFmpeg\s*\(/i.test(heading)) {
      inventory.FFmpeg = location;
    } else if (/\(playwright winldd v\d+\)/i.test(heading) || /^Winldd\s*\(/i.test(heading)) {
      inventory.Winldd = location;
    }
  }
  return inventory;
}

function chromiumExecutables(installPath) {
  if (process.platform === 'win32') {
    return [
      path.join(installPath, 'chrome-win64', 'chrome.exe'),
      path.join(installPath, 'chrome-win', 'chrome.exe')
    ];
  }
  if (process.platform === 'darwin') {
    return [
      path.join(installPath, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
      path.join(installPath, 'chrome-mac-arm64', 'Chromium.app', 'Contents', 'MacOS', 'Chromium')
    ];
  }
  return [
    path.join(installPath, 'chrome-linux', 'chrome'),
    path.join(installPath, 'chrome-linux64', 'chrome')
  ];
}

async function inspectCache(cachePath, attempt, exists) {
  const result = await attempt(['install', '--dry-run', 'chromium', 'ffmpeg'], cachePath);
  if (result.code !== 0 || result.timedOut || result.signal || result.spawnError) {
    return { result, inventory: null, browserExecutablePath: null, files: [], missingPaths: [] };
  }
  const inventory = parseInventory(result.stdout);
  const browserRoot = inventory.Chromium;
  const files = Object.entries(inventory)
    .filter(([name]) => name === 'FFmpeg' || name === 'Winldd')
    .map(([name, location]) => path.join(
      location,
      name === 'Winldd'
        ? 'PrintDeps.exe'
        : process.platform === 'win32' ? 'ffmpeg-win64.exe' : process.platform === 'darwin' ? 'ffmpeg-mac' : 'ffmpeg-linux'
    ));
  const existingBrowser = browserRoot
    ? (await Promise.all(chromiumExecutables(browserRoot).map(async file => (await exists(file)) ? file : null))).find(Boolean) ?? null
    : null;
  const present = await Promise.all(files.map(exists));
  return {
    result,
    inventory,
    browserExecutablePath: existingBrowser,
    files,
    missingPaths: files.filter((_file, index) => !present[index])
  };
}

export async function ensureNativeVideoBundle({ execute = runCLI, exists = file => stat(file).then(info => info.isFile() && info.size > 0, () => false), allowInstall = true } = {}) {
  const evidence = {
    attempts: [],
    cacheCandidates: browserCacheCandidates().map(value => value ?? 'Playwright default'),
    browserCachePath: null,
    browserExecutablePath: null,
    components: [],
    paths: [],
    missingPaths: [],
    fallback: false
  };
  const attempt = async (args, browserCachePath) => {
    const result = await execute(args, browserCachePath);
    evidence.attempts.push({
      args,
      browserCachePath: browserCachePath ?? 'Playwright default',
      ...result,
      stdout: safeDiagnostic(result.stdout),
      stderr: safeDiagnostic(result.stderr)
    });
    return result;
  };
  try {
    let selectedCache = null;
    let selectedInventory = null;
    for (const candidate of browserCacheCandidates()) {
      const inspected = await inspectCache(candidate, attempt, exists);
      if (inspected.result.code !== 0 || inspected.result.timedOut || inspected.result.signal || inspected.result.spawnError) continue;
      if (!inspected.inventory?.Chromium || !inspected.inventory?.FFmpeg) continue;
      if (!inspected.browserExecutablePath) continue;
      selectedCache = resolvedBrowserCachePath(candidate, inspected.inventory);
      if (!selectedCache) continue;
      selectedInventory = inspected;
      break;
    }
    if (!selectedInventory) {
      throw new Error('No accessible Playwright cache contains an installed Chromium browser. Browser installation is outside the QA preflight scope.');
    }
    evidence.browserCachePath = selectedCache;
    evidence.browserExecutablePath = selectedInventory.browserExecutablePath;
    evidence.components = Object.keys(selectedInventory.inventory).filter(name => name === 'FFmpeg' || name === 'Winldd');
    evidence.paths = selectedInventory.files;
    evidence.missingPaths = selectedInventory.missingPaths;

    let installed = false;
    let installExitCode = null;
    if (evidence.missingPaths.length > 0) {
      if (!allowInstall) throw new Error('Playwright native recording bundles are missing; read-only environment inspection does not install them.');
      const result = await attempt(['install', 'ffmpeg', '--no-remove', '--no-progress'], selectedCache);
      installExitCode = result.code;
      if (result.code !== 0 || result.timedOut || result.signal || result.spawnError) {
        const afterFailure = await inspectCache(selectedCache, attempt, exists);
        // A failed inspection cannot establish that previously missing files appeared.
        if (afterFailure.inventory?.FFmpeg) evidence.missingPaths = afterFailure.missingPaths;
        throw new Error('Playwright native recording bundle installation failed. No recording fallback is permitted.');
      }
      installed = true;
      const afterInstall = await inspectCache(selectedCache, attempt, exists);
      if (afterInstall.result.code !== 0 || afterInstall.result.timedOut || afterInstall.result.signal ||
          afterInstall.result.spawnError || !afterInstall.inventory?.Chromium || !afterInstall.inventory?.FFmpeg ||
          !afterInstall.browserExecutablePath ||
          evidence.components.some(name => !afterInstall.inventory[name])) {
        throw new Error('Playwright recording bundle post-install inspection failed or returned incomplete inventory.');
      }
      evidence.components = Object.keys(afterInstall.inventory ?? {}).filter(name => name === 'FFmpeg' || name === 'Winldd');
      evidence.paths = afterInstall.files;
      evidence.missingPaths = afterInstall.missingPaths;
      if (evidence.missingPaths.length > 0) throw new Error('Playwright recording bundle is still unavailable after installation.');
    }
    return {
      status: 'PASS',
      installed,
      installExitCode,
      inventoryExitCode: selectedInventory.result.code,
      ...evidence
    };
  } catch (error) {
    error.evidence = evidence;
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = process.argv[2];
  if (!report) throw new Error('A run-specific JSON report path is required.');
  if (await access(report).then(() => true, () => false)) throw new Error('Refusing to overwrite bundle evidence.');
  await mkdir(path.dirname(path.resolve(report)), { recursive: true });
  try {
    const result = await ensureNativeVideoBundle();
    await writeFile(report, JSON.stringify(result, null, 2), { flag: 'wx' });
    console.log('Playwright native recording bundle: PASS; installed=' + result.installed);
  } catch (error) {
    await writeFile(report, JSON.stringify({ status: 'BLOCKED', error: safeDiagnostic(error.message), ...error.evidence, fallback: false }, null, 2), { flag: 'wx' });
    console.error(safeDiagnostic(error.message));
    process.exitCode = 1;
  }
}
