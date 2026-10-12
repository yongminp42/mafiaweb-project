import { access, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ensureNativeVideoBundle } from './ensure-native-video.mjs';

const isExecutable = async file => {
  try { return (await stat(file)).isFile() && await access(file, constants.X_OK).then(() => true); }
  catch { return false; }
};

export function platformCommands(platform = process.platform) {
  if (!['win32', 'linux'].includes(platform)) throw new Error('QA supports Windows and Linux only.');
  const windows = platform === 'win32';
  return {
    platform: windows ? 'windows' : 'linux', windows,
    gradleWrapper: windows ? 'gradlew.bat' : 'gradlew',
    gradleLauncher: windows ? 'cmd.exe' : 'bash',
    npm: windows ? 'npm.cmd' : 'npm',
    powershell: windows ? ['powershell.exe', 'pwsh.exe'] : ['pwsh'],
    databaseClients: windows ? ['mariadb.exe', 'mysql.exe'] : ['mariadb', 'mysql'],
    minimumPowerShell: windows ? '5.1' : '7.0',
    processInventory: windows ? 'Win32_Process' : '/proc',
    portInventory: windows ? 'Get-NetTCPConnection/netstat.exe' : '/proc/net/tcp,/proc/net/tcp6'
  };
}

function queryVersion(executable, args, windows) {
  return new Promise(resolve => {
    let command = executable, commandArgs = args;
    if (windows && /\.cmd$/i.test(executable)) {
      if (executable.includes('"')) return resolve(null);
      command = process.env.ComSpec || 'cmd.exe';
      commandArgs = ['/d', '/s', '/c', `""${executable}" ${args.join(' ')}"`];
    }
    execFile(command, commandArgs, { timeout: 10_000, windowsHide: true }, (error, stdout, stderr) => {
      resolve(error ? null : (stdout + stderr).trim());
    });
  });
}

async function inspectNativeVideo() {
  try {
    const inventory = await ensureNativeVideoBundle({ allowInstall: false });
    return { status: 'AVAILABLE', cachePath: inventory.browserCachePath, executablePath: inventory.browserExecutablePath,
      bundlePaths: inventory.paths, reason: '' };
  } catch (error) {
    return { status: 'BLOCKED', cachePath: error.evidence?.browserCachePath ?? null,
      executablePath: error.evidence?.browserExecutablePath ?? null, bundlePaths: error.evidence?.paths ?? [], reason: error.message };
  }
}

export async function inspectEnvironment({
  platform = process.platform, env = process.env, projectPath = process.cwd(),
  exists = isExecutable, version = queryVersion,
  fileExists = file => stat(file).then(info => info.isFile(), () => false),
  readText = file => readFile(file, 'utf8').catch(() => ''),
  browserCheck = inspectNativeVideo
} = {}) {
  const commands = platformCommands(platform);
  const paths = commands.windows ? path.win32 : path.posix;
  const directories = String(env.PATH || '').split(commands.windows ? ';' : ':').filter(Boolean);
  const find = async (names, explicit) => {
    if (explicit) return await exists(explicit) ? explicit : null;
    for (const directory of directories) {
      for (const name of names) {
        const candidate = paths.join(directory, name);
        if (await exists(candidate)) return candidate;
      }
    }
    return null;
  };
  const explicitDatabaseSelector = String(env.QA_MARIADB_CLIENT_PATH || '').trim();
  let databaseClient = null;
  let explicitDatabaseSelectorInvalid = false;
  if (explicitDatabaseSelector) {
    const selectedName = paths.basename(explicitDatabaseSelector).toLowerCase();
    explicitDatabaseSelectorInvalid = !commands.databaseClients.some(name => name.toLowerCase() === selectedName)
      || !await exists(explicitDatabaseSelector);
    if (!explicitDatabaseSelectorInvalid) databaseClient = explicitDatabaseSelector;
  } else {
    databaseClient = await find(commands.databaseClients);
    if (!databaseClient) {
      const projectClientRoot = paths.join(projectPath, 'output', 'qa-tools', 'mariadb-client', 'bin');
      for (const name of commands.databaseClients) {
        const candidate = paths.join(projectClientRoot, name);
        if (await exists(candidate)) { databaseClient = candidate; break; }
      }
    }
    if (!databaseClient && commands.windows) {
      for (const programRoot of [env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean)) {
        let entries = [];
        try { entries = await readdir(programRoot, { withFileTypes: true }); } catch { /* inaccessible roots are not candidates */ }
        const mariaDbRoots = entries.filter(entry => entry.isDirectory() && /^MariaDB/i.test(entry.name))
          .map(entry => paths.join(programRoot, entry.name)).sort((left, right) => right.localeCompare(left));
        for (const root of mariaDbRoots) {
          for (const name of commands.databaseClients) {
            const candidate = paths.join(root, 'bin', name);
            if (await exists(candidate)) { databaseClient = candidate; break; }
          }
          if (databaseClient) break;
        }
        if (databaseClient) break;
      }
    }
  }
  const h2SchemaPath = paths.join(projectPath, 'src', 'test', 'resources', 'schema.sql');
  const h2BuildText = await readText(paths.join(projectPath, 'build.gradle'));
  const h2Declared = /^\s*developmentOnly\s+.*com\.h2database:h2/m.test(h2BuildText);
  const h2SchemaAvailable = await fileExists(h2SchemaPath);
  const h2FallbackAvailable = h2Declared && h2SchemaAvailable;
  const databaseMode = databaseClient ? 'mariadb' : !explicitDatabaseSelectorInvalid && h2FallbackAvailable
    ? 'isolated-h2' : 'BLOCKED';
  const javaHome = env.QA_JAVA_HOME || env.JDK17_HOME || env.JAVA_HOME;
  const java = await find([commands.windows ? 'java.exe' : 'java'],
    javaHome ? paths.join(javaHome, 'bin', commands.windows ? 'java.exe' : 'java') : null);
  const tools = {
    node: await find([commands.windows ? 'node.exe' : 'node']),
    npm: await find([commands.npm]),
    java,
    powershell: await find(commands.powershell, env.QA_POWERSHELL_PATH),
    database: databaseClient,
    gradleLauncher: commands.windows ? await find(['cmd.exe'], env.ComSpec) : await find(['bash'])
  };
  const versions = Object.fromEntries(await Promise.all(Object.entries(tools)
    .filter(([name, file]) => file && ['node', 'npm', 'java', 'powershell'].includes(name))
    .map(async ([name, file]) => [name, await version(file,
      name === 'java' ? ['-version'] : name === 'powershell'
        ? ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.ToString()'] : ['--version'], commands.windows)])));
  const nodeMajor = Number(versions.node?.match(/^v?(\d+)/)?.[1]);
  const nodeHelp = tools.node ? await version(tools.node, ['--help'], commands.windows) : null;
  const javaMajor = Number(versions.java?.match(/version\s+"(\d+)/)?.[1]);
  // This is the JVM that launches Gradle. The project's Java 17 compile/test
  // toolchain is resolved by Gradle from build.gradle and gradle.properties.
  const gradleLauncherJavaReady = Boolean(java) && Number.isInteger(javaMajor) && javaMajor >= 17;
  const psVersion = versions.powershell?.match(/^(\d+)\.(\d+)/);
  const powerShellReady = psVersion && (commands.windows
    ? Number(psVersion[1]) > 5 || Number(psVersion[1]) === 5 && Number(psVersion[2]) >= 1
    : Number(psVersion[1]) >= 7);
  const wrapperPath = paths.join(projectPath, commands.gradleWrapper);
  // Linux runs the wrapper through bash, so the wrapper itself need not have +x.
  const wrapperReady = await fileExists(wrapperPath);
  const dependencies = await Promise.all(['jsdom', '@playwright/test'].map(async name => ({
    name, available: await fileExists(paths.join(projectPath, 'node_modules', name, 'package.json'))
  })));
  const unitBlocked = [];
  if (!tools.node || !(nodeMajor >= 22) || !nodeHelp?.includes('--test-isolation')) unitBlocked.push('Node.js with --test-isolation support is required.');
  if (!tools.npm) unitBlocked.push('npm is unavailable on PATH.');
  if (dependencies.some(item => !item.available)) unitBlocked.push('Project-local locked Node dependencies are missing; provision them before QA.');
  const qaBlocked = [...unitBlocked];
  if (!powerShellReady) qaBlocked.push(`PowerShell ${commands.minimumPowerShell}+ is required on ${commands.platform}.`);
  if (!gradleLauncherJavaReady) {
    qaBlocked.push('A supported JDK 17+ runtime is required to launch Gradle; Gradle resolves the project Java 17 toolchain separately.');
  }
  if (!wrapperReady || !tools.gradleLauncher) qaBlocked.push('The platform Gradle wrapper or launcher is unavailable.');
  if (databaseMode === 'BLOCKED') {
    qaBlocked.push(explicitDatabaseSelectorInvalid
      ? 'QA_MARIADB_CLIENT_PATH is invalid; explicit database-tool selections do not fall back to H2.'
      : 'No MariaDB/MySQL client or usable isolated H2 runtime and schema are available.');
  }
  const nativeVideo = await browserCheck();
  if (nativeVideo.status !== 'AVAILABLE') qaBlocked.push(nativeVideo.reason || 'Installed Chromium and native recording bundles are unavailable.');
  return {
    observedAt: new Date().toISOString(), platform: commands.platform, commands, tools, versions,
    javaHome: javaHome || null,
    javaToolchain: { languageVersion: 17, status: 'DEFERRED_TO_GRADLE' },
    wrapperPath, wrapperReady, dependencies, nativeVideo,
    databaseMode,
    h2Fallback: {
      available: h2FallbackAvailable,
      runtimeDeclared: h2Declared,
      schemaAvailable: h2SchemaAvailable,
      schemaPath: h2SchemaAvailable ? h2SchemaPath : null
    },
    unitTests: { status: unitBlocked.length ? 'BLOCKED' : 'PASS', reasons: unitBlocked },
    fullQa: { status: qaBlocked.length ? 'BLOCKED' : 'PASS', reasons: qaBlocked },
    databaseConnection: 'NOT RUN (inspection only)',
    browserRecording: 'NOT RUN (the existing native-video gate verifies installed Chromium and bundles before E2E)',
    secrets: 'NOT COLLECTED'
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const result = await inspectEnvironment();
    if (process.argv[2]) {
      const destination = path.resolve(process.argv[2]);
      const relative = path.relative(path.resolve('output/test_output'), destination);
      if (!/^\d{4}-\d{2}-\d{2}[\\/][^\\/]+[\\/]/.test(relative) || relative.split(/[\\/]/).includes('..')) {
        throw new Error('Environment reports must use output/test_output/YYYY-MM-DD/<test-name>/.');
      }
      await writeFile(destination, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    }
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    process.exitCode = result.fullQa.status === 'PASS' ? 0 : 2;
  } catch (error) {
    process.stderr.write(`QA environment inspection failed: ${error.message}\n`);
    process.exitCode = 2;
  }
}
