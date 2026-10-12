import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import workerProbe from '../../scripts/qa/worker-probe.cjs';

const { runWorkerProbe } = workerProbe;

function forkFixture({ ready = true, exitCode = 0, spawnError = null, hangs = false } = {}) {
  return (_modulePath, args) => {
    const child = new EventEmitter();
    child.pid = spawnError ? null : 42424;
    child.kill = signal => {
      if (hangs) setImmediate(() => child.emit('close', null, signal));
      return true;
    };
    setImmediate(() => {
      if (spawnError) {
        child.emit('error', Object.assign(new Error('fixture spawn failure'), { code: spawnError }));
        return;
      }
      child.emit('spawn');
      if (ready) child.emit('message', { type: 'qa-worker-ready', runId: args[0] });
      if (!hangs) child.emit('close', exitCode, null);
    });
    return child;
  };
}

test('worker probe requires the expected ready response and a clean zero exit', async () => {
  const runId = 'qa-probe-ready';
  const result = await runWorkerProbe({
    modulePath: 'worker-fixture.cjs', args: [runId], runId, forkWorker: forkFixture()
  });

  assert.equal(result.status, 'PASS');
  assert.equal(result.readyReceived, true);
  assert.deepEqual(result.readyResponse, { type: 'qa-worker-ready', runId });
  assert.equal(result.exitCode, 0);
  assert.equal(result.cleanupStatus, 'EXITED');
  assert.equal(result.modulePath.endsWith('worker-fixture.cjs'), true);
});

test('worker probe rejects a zero exit without a ready response', async () => {
  const runId = 'qa-probe-no-ready';
  const result = await runWorkerProbe({
    modulePath: 'worker-fixture.cjs', args: [runId], runId,
    forkWorker: forkFixture({ ready: false })
  });

  assert.equal(result.status, 'READY_RESPONSE_MISSING');
  assert.equal(result.readyReceived, false);
  assert.equal(result.exitCode, 0);
  assert.equal(result.cleanupStatus, 'EXITED');
});

test('worker probe rejects a ready response followed by a nonzero exit', async () => {
  const runId = 'qa-probe-nonzero';
  const result = await runWorkerProbe({
    modulePath: 'worker-fixture.cjs', args: [runId], runId,
    forkWorker: forkFixture({ exitCode: 7 })
  });

  assert.equal(result.status, 'CHILD_EXIT_NONZERO');
  assert.equal(result.readyReceived, true);
  assert.equal(result.exitCode, 7);
  assert.equal(result.cleanupStatus, 'EXITED');
});

test('worker probe identifies a child module load failure as a nonzero exit', async () => {
  const runId = 'qa-probe-missing-module';
  const result = await runWorkerProbe({
    modulePath: 'missing-worker-module.cjs', args: [runId], runId,
    forkWorker: forkFixture({ ready: false, exitCode: 1 })
  });

  assert.equal(result.status, 'CHILD_EXIT_NONZERO');
  assert.equal(result.readyReceived, false);
  assert.equal(result.exitCode, 1);
  assert.equal(result.cleanupStatus, 'EXITED');
});

test('worker probe distinguishes a process spawn error and does not report it as ready', async () => {
  const runId = 'qa-probe-spawn-error';
  const result = await runWorkerProbe({
    modulePath: 'worker-fixture.cjs', args: [runId], runId,
    forkWorker: forkFixture({ spawnError: 'ENOENT' })
  });

  assert.equal(result.status, 'SPAWN_ERROR');
  assert.equal(result.readyReceived, false);
  assert.equal(result.spawnError.code, 'ENOENT');
  assert.equal(result.cleanupStatus, 'NOT_CREATED');
});

test('worker probe kills and confirms cleanup of a child that exceeds its timeout', async () => {
  const runId = 'qa-probe-timeout';
  const result = await runWorkerProbe({
    modulePath: 'worker-fixture.cjs', args: [runId], runId,
    timeoutMs: 10, forkWorker: forkFixture({ hangs: true })
  });

  assert.equal(result.status, 'TIMEOUT');
  assert.equal(result.readyReceived, true);
  assert.ok(result.workerPid > 0);
  assert.equal(result.cleanupStatus, 'EXITED_AFTER_KILL');
});
