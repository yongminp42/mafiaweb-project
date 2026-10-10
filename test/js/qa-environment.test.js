import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { inspectEnvironment, platformCommands } from '../../scripts/qa/inspect-environment.mjs';

test('Windows and Linux select their native commands before QA starts', () => {
  const windows = platformCommands('win32'), linux = platformCommands('linux');
  assert.equal(windows.gradleWrapper, 'gradlew.bat');
  assert.equal(windows.npm, 'npm.cmd');
  assert.equal(windows.processInventory, 'Win32_Process');
  assert.equal(linux.gradleWrapper, 'gradlew');
  assert.equal(linux.gradleLauncher, 'bash');
  assert.equal(linux.npm, 'npm');
  assert.equal(linux.processInventory, '/proc');
  assert.throws(() => platformCommands('darwin'), /Windows and Linux only/);
});

function fixture(platform, overrides = {}) {
  const windows = platform === 'win32';
  const paths = windows ? path.win32 : path.posix;
  const directory = windows ? 'C:\\qa tools' : '/qa tools';
  const projectPath = windows ? 'C:\\project' : '/project';
  return {
    platform, projectPath, env: { PATH: directory },
    exists: async file => file.startsWith(directory),
    fileExists: async () => true,
    readText: async file => file.endsWith('build.gradle') ? "developmentOnly 'com.h2database:h2'\n" : '',
    browserCheck: async () => ({ status: 'AVAILABLE', reason: '' }),
    version: async (file, args) => file.endsWith(windows ? 'java.exe' : 'java')
      ? 'openjdk version "17.0.18"' : file.includes('powershell') || file.endsWith('pwsh')
        ? windows ? '5.1.19041' : '7.6.6' : args.includes('--help') ? '--test-isolation'
          : file.includes('npm') ? '11.9.0' : 'v24.19.0',
    ...overrides
  };
}

test('both platform inventories resolve installed tools without running SQL, builds or tests', async () => {
  for (const platform of ['win32', 'linux']) {
    const inventory = await inspectEnvironment(fixture(platform));
    assert.equal(inventory.unitTests.status, 'PASS');
    assert.equal(inventory.fullQa.status, 'PASS');
    assert.equal(inventory.databaseMode, 'mariadb');
    assert.match(inventory.databaseConnection, /^NOT RUN/);
    assert.match(inventory.browserRecording, /^NOT RUN/);
    assert.equal(inventory.secrets, 'NOT COLLECTED');
  }
});

test('a project-local MariaDB client is discovered before considering the H2 fallback', async () => {
  const clientPath = '/project/output/qa-tools/mariadb-client/bin/mariadb';
  const inventory = await inspectEnvironment(fixture('linux', {
    exists: async file => file === clientPath
  }));
  assert.equal(inventory.tools.database, clientPath);
  assert.equal(inventory.databaseMode, 'mariadb');
});

test('an absent DB client selects isolated H2 when its runtime dependency and schema are available', async () => {
  const inventory = await inspectEnvironment(fixture('linux', {
    exists: async file => !file.endsWith('mariadb') && !file.endsWith('mysql')
  }));
  assert.equal(inventory.unitTests.status, 'PASS');
  assert.equal(inventory.databaseMode, 'isolated-h2');
  assert.equal(inventory.h2Fallback.available, true);
  assert.equal(inventory.fullQa.status, 'PASS');
  assert.match(inventory.databaseConnection, /^NOT RUN/);
});

test('an absent DB client remains blocked when isolated H2 is not configured', async () => {
  const inventory = await inspectEnvironment(fixture('linux', {
    exists: async file => !file.endsWith('mariadb') && !file.endsWith('mysql'),
    readText: async () => '',
    fileExists: async file => !file.endsWith('schema.sql')
  }));
  assert.equal(inventory.databaseMode, 'BLOCKED');
  assert.equal(inventory.h2Fallback.available, false);
  assert.equal(inventory.fullQa.status, 'BLOCKED');
  assert.match(inventory.fullQa.reasons.join(' '), /H2/);
});

test('explicit unavailable tool selectors cannot silently fall back to another installation', async () => {
  const config = fixture('linux');
  config.env.QA_JAVA_HOME = '/missing-jdk';
  config.env.QA_POWERSHELL_PATH = '/missing/pwsh';
  config.env.QA_MARIADB_CLIENT_PATH = '/missing/mariadb';
  const inventory = await inspectEnvironment(config);
  assert.equal(inventory.tools.java, null);
  assert.equal(inventory.tools.powershell, null);
  assert.equal(inventory.tools.database, null);
  assert.equal(inventory.databaseMode, 'BLOCKED');
  assert.equal(inventory.fullQa.status, 'BLOCKED');

  const wrongName = await inspectEnvironment(fixture('linux', {
    env: { PATH: '/qa tools', QA_MARIADB_CLIENT_PATH: '/qa tools/custom-client' },
    exists: async () => true
  }));
  assert.equal(wrongName.tools.database, null);
  assert.equal(wrongName.databaseMode, 'BLOCKED');
  assert.match(wrongName.fullQa.reasons.join(' '), /QA_MARIADB_CLIENT_PATH is invalid/);
});

test('missing browser or recording bundles block QA without installing anything', async () => {
  const inventory = await inspectEnvironment(fixture('linux', {
    browserCheck: async () => ({ status: 'BLOCKED', reason: 'Installed Chromium is missing.' })
  }));
  assert.equal(inventory.unitTests.status, 'PASS');
  assert.equal(inventory.fullQa.status, 'BLOCKED');
  assert.match(inventory.fullQa.reasons.join(' '), /Chromium/);
});

test('all six profiles use dynamic commands and Gradle has no machine-specific JDK path', async () => {
  const properties = await readFile('gradle.properties', 'utf8');
  const runbook = await readFile('docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md', 'utf8');
  assert.match(properties, /org\.gradle\.java\.installations\.auto-detect=true/);
  assert.match(properties, /fromEnv=JAVA_HOME,JDK17_HOME,QA_JAVA_HOME/);
  assert.doesNotMatch(properties, /[A-Za-z]:\/|\/usr\/lib\/jvm/);
  assert.match(runbook, /inspect-environment\.mjs/);
  assert.match(runbook, /& \$qaNpmCommand/);
  assert.match(runbook, /Get-QAGradleLaunch/);
  assert.match(runbook, /All six profiles use the same dynamic selection/);
});
