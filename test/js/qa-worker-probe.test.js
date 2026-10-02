import assert from 'node:assert/strict';
import { mkdtemp, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import workerProbe from '../../scripts/qa/worker-probe.cjs';

const { runWorkerProbe } = workerProbe;
const fixturePath = new URL('../qa/worker-probe-fixture.cjs', import.meta.url);

async function createFixtureDirectory() {
  const directory = await mkdtemp(path.join(tmpdir(), 'mafia QA probe 한글 '));
  const modulePath = path.join(directory, 'worker fixture 한글.cjs');
  await copyFile(fixturePath, modulePath);
  return { directory, modulePath };
}

test('worker probe requires the expected ready response and a clean zero exit', async () => {
  const { directory, modulePath } = await createFixtureDirectory();
  try {
    const runId = 'qa-probe-ready';
    const result = await runWorkerProbe({
      modulePath,
      args: [runId, 'ready'],
      cwd: directory,
      runId,
      timeoutMs: 1500
    });

    assert.equal(result.status, 'PASS');
    assert.equal(result.readyReceived, true);
    assert.deepEqual(result.readyResponse, { type: 'qa-worker-ready', runId });
    assert.equal(result.exitCode, 0);
    assert.equal(result.cleanupStatus, 'EXITED');
    assert.equal(result.cwd, directory);
    assert.equal(result.modulePath, modulePath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('worker probe rejects a zero exit without a ready response', async () => {
  const { directory, modulePath } = await createFixtureDirectory();
  try {
    const result = await runWorkerProbe({
      modulePath,
      args: ['qa-probe-no-ready', 'missing-response'],
      cwd: directory,
      runId: 'qa-probe-no-ready',
      timeoutMs: 1500
    });

    assert.equal(result.status, 'READY_RESPONSE_MISSING');
    assert.equal(result.readyReceived, false);
    assert.equal(result.exitCode, 0);
    assert.equal(result.cleanupStatus, 'EXITED');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('worker probe rejects a ready response followed by a nonzero exit', async () => {
  const { directory, modulePath } = await createFixtureDirectory();
  try {
    const result = await runWorkerProbe({
      modulePath,
      args: ['qa-probe-nonzero', 'nonzero-exit'],
      cwd: directory,
      runId: 'qa-probe-nonzero',
      timeoutMs: 1500
    });

    assert.equal(result.status, 'CHILD_EXIT_NONZERO');
    assert.equal(result.readyReceived, true);
    assert.equal(result.exitCode, 7);
    assert.equal(result.cleanupStatus, 'EXITED');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('worker probe identifies an invalid module path as child execution failure', async () => {
  const { directory } = await createFixtureDirectory();
  try {
    const missingModulePath = path.join(directory, 'missing worker module.cjs');
    const result = await runWorkerProbe({
      modulePath: missingModulePath,
      args: ['qa-probe-missing-module'],
      cwd: directory,
      runId: 'qa-probe-missing-module',
      timeoutMs: 1500
    });

    assert.equal(result.status, 'CHILD_EXIT_NONZERO');
    assert.equal(result.readyReceived, false);
    assert.notEqual(result.exitCode, 0);
    assert.equal(result.cleanupStatus, 'EXITED');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('worker probe distinguishes a process spawn error and does not report it as ready', async () => {
  const { directory, modulePath } = await createFixtureDirectory();
  try {
    const result = await runWorkerProbe({
      modulePath,
      args: ['qa-probe-spawn-error'],
      cwd: directory,
      runId: 'qa-probe-spawn-error',
      timeoutMs: 1500,
      execPath: path.join(directory, 'missing-node.exe')
    });

    assert.equal(result.status, 'SPAWN_ERROR');
    assert.equal(result.readyReceived, false);
    assert.ok(result.spawnError);
    assert.equal(result.cleanupStatus, 'NOT_CREATED');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('worker probe kills and confirms cleanup of a child that exceeds its timeout', async () => {
  const { directory, modulePath } = await createFixtureDirectory();
  try {
    const result = await runWorkerProbe({
      modulePath,
      args: ['qa-probe-timeout', 'hang'],
      cwd: directory,
      runId: 'qa-probe-timeout',
      timeoutMs: 150
    });

    assert.equal(result.status, 'TIMEOUT');
    assert.equal(result.readyReceived, true);
    assert.ok(result.workerPid > 0);
    assert.equal(result.cleanupStatus, 'EXITED_AFTER_KILL');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
