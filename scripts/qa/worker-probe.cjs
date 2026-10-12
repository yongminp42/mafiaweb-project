'use strict';

const { fork } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function appendEvent(eventFile, event) {
  if (!eventFile) return null;
  try {
    fs.appendFileSync(eventFile, `${JSON.stringify(event)}\n`, 'utf8');
    return null;
  } catch (error) {
    return error;
  }
}

function getExitStatus({ timedOut, interrupted, spawnError, exitCode, readyReceived, cleanupStatus }) {
  if (cleanupStatus === 'FAILED') return 'CLEANUP_FAILED';
  if (interrupted) return 'INTERRUPTED';
  if (timedOut) return 'TIMEOUT';
  if (spawnError) return 'SPAWN_ERROR';
  if (exitCode !== 0) return 'CHILD_EXIT_NONZERO';
  if (!readyReceived) return 'READY_RESPONSE_MISSING';
  return 'PASS';
}

function runWorkerProbe({
  modulePath,
  args = [],
  cwd = process.cwd(),
  runId,
  timeoutMs = 5000,
  eventFile,
  execPath,
  forkWorker = fork
}) {
  if (typeof modulePath !== 'string' || !modulePath.trim()) {
    return Promise.resolve({ status: 'INVALID_MODULE_PATH', exitCode: null, readyReceived: false });
  }

  const resolvedModulePath = path.resolve(modulePath);
  const resolvedCwd = path.resolve(cwd);
  const effectiveRunId = String(runId || `probe-${process.pid}-${Date.now()}`);
  const effectiveTimeoutMs = Number.isFinite(Number(timeoutMs))
    ? Math.max(1, Number(timeoutMs))
    : 5000;
  const startedAt = new Date().toISOString();
  const baseResult = {
    runId: effectiveRunId,
    modulePath: resolvedModulePath,
    cwd: resolvedCwd,
    launcherPid: process.pid,
    launcherParentPid: process.ppid,
    workerPid: null,
    workerParentPid: null,
    workerStartedAt: null,
    readyReceived: false,
    readyResponse: null,
    exitCode: null,
    signal: null,
    timeoutMs: effectiveTimeoutMs,
    timedOut: false,
    interrupted: false,
    spawnError: null,
    cleanupStatus: 'NOT_STARTED',
    startedAt,
    eventFile: eventFile || null
  };

  const eventError = appendEvent(eventFile, { type: 'launcher-started', ...baseResult });
  if (eventError) {
    return Promise.resolve({
      ...baseResult,
      status: 'EVENT_LOG_FAILED',
      cleanupStatus: 'NOT_STARTED',
      spawnError: { code: eventError.code || 'EVENT_LOG_FAILED', message: eventError.message }
    });
  }

  return new Promise(resolve => {
    let child;
    let timeoutHandle;
    let killEscalationHandle;
    let finalCleanupHandle;
    let isClosed = false;
    let finalised = false;
    let cleanupRequested = false;
    let cleanupStatus = 'RUNNING';
    let readyResponse = null;
    let spawnError = null;
    let exitCode = null;
    let signal = null;
    let timedOut = false;
    let interrupted = false;
    let workerPid = null;
    let workerStartedAt = null;
    let eventWriteError = null;

    const emit = event => {
      const writeError = appendEvent(eventFile, {
        runId: effectiveRunId,
        at: new Date().toISOString(),
        ...event
      });
      if (writeError && !eventWriteError) eventWriteError = writeError;
    };

    const removeSignalHandlers = () => {
      process.removeListener('SIGINT', onInterrupt);
      process.removeListener('SIGTERM', onInterrupt);
    };

    const finish = () => {
      if (finalised) return;
      finalised = true;
      clearTimeout(timeoutHandle);
      clearTimeout(killEscalationHandle);
      clearTimeout(finalCleanupHandle);
      removeSignalHandlers();
      const finalCleanupStatus = eventWriteError ? 'FAILED' : cleanupStatus;
      const status = getExitStatus({
        timedOut,
        interrupted,
        spawnError,
        exitCode,
        readyReceived: Boolean(readyResponse),
        cleanupStatus: finalCleanupStatus
      });
      const result = {
        ...baseResult,
        workerPid,
        workerParentPid: workerPid ? process.pid : null,
        workerStartedAt,
        readyReceived: Boolean(readyResponse),
        readyResponse,
        exitCode,
        signal,
        timedOut,
        interrupted,
        spawnError: spawnError && {
          code: spawnError.code || null,
          message: spawnError.message || String(spawnError)
        },
        cleanupStatus: finalCleanupStatus,
        status,
        eventLogError: eventWriteError && {
          code: eventWriteError.code || null,
          message: eventWriteError.message
        },
        finishedAt: new Date().toISOString()
      };
      appendEvent(eventFile, { type: 'probe-result', ...result });
      resolve(result);
    };

    const requestCleanup = reason => {
      if (!child || isClosed || cleanupRequested) return;
      cleanupRequested = true;
      cleanupStatus = 'KILL_REQUESTED';
      emit({ type: 'worker-kill-requested', workerPid, parentPid: process.pid, reason });
      try {
        if (!child.kill('SIGTERM')) {
          cleanupStatus = 'FAILED';
          emit({ type: 'worker-kill-failed', workerPid, reason, message: 'child.kill returned false' });
          finish();
          return;
        }
      } catch (error) {
        cleanupStatus = 'FAILED';
        emit({ type: 'worker-kill-failed', workerPid, reason, code: error.code || null, message: error.message });
        finish();
        return;
      }
      killEscalationHandle = setTimeout(() => {
        if (isClosed) return;
        try {
          child.kill('SIGKILL');
          emit({ type: 'worker-kill-escalated', workerPid, parentPid: process.pid, reason });
        } catch (error) {
          cleanupStatus = 'FAILED';
          emit({ type: 'worker-kill-failed', workerPid, reason, code: error.code || null, message: error.message });
        }
      }, 500);
      finalCleanupHandle = setTimeout(() => {
        if (isClosed) return;
        cleanupStatus = 'FAILED';
        emit({ type: 'worker-cleanup-timeout', workerPid, parentPid: process.pid, reason });
        finish();
      }, 1500);
    };

    function onInterrupt(signalName) {
      interrupted = true;
      emit({ type: 'launcher-interrupted', signal: signalName, workerPid, parentPid: process.pid });
      requestCleanup(signalName);
      if (!child || !child.pid) {
        cleanupStatus = 'NOT_CREATED';
        finish();
      }
    }

    process.once('SIGINT', onInterrupt);
    process.once('SIGTERM', onInterrupt);

    try {
      const childEnvironment = { ...process.env };
      delete childEnvironment.NODE_OPTIONS;
      const forkOptions = {
        cwd: resolvedCwd,
        execArgv: [],
        env: childEnvironment,
        silent: true
      };
      if (execPath) forkOptions.execPath = execPath;
      child = forkWorker(resolvedModulePath, args.map(String), forkOptions);
    } catch (error) {
      spawnError = error;
      cleanupStatus = 'NOT_CREATED';
      emit({ type: 'worker-spawn-error', code: error.code || null, message: error.message });
      finish();
      return;
    }

    workerPid = child.pid || null;
    child.stdout?.resume();
    child.stderr?.resume();
    child.once('spawn', () => {
      workerStartedAt = new Date().toISOString();
      emit({
        type: 'worker-started',
        workerPid,
        parentPid: process.pid,
        modulePath: resolvedModulePath,
        cwd: resolvedCwd,
        execArgv: []
      });
    });
    child.on('message', message => {
      if (readyResponse || !message || message.type !== 'qa-worker-ready'
          || message.runId !== effectiveRunId) {
        emit({ type: 'worker-message-unexpected', workerPid, message });
        return;
      }
      readyResponse = message;
      emit({ type: 'worker-ready', workerPid, response: message });
    });
    child.once('error', error => {
      spawnError = error;
      emit({ type: 'worker-spawn-error', workerPid, code: error.code || null, message: error.message });
      if (child.pid) requestCleanup('spawn-error');
      else {
        cleanupStatus = 'NOT_CREATED';
        finish();
      }
    });
    child.once('close', (code, childSignal) => {
      isClosed = true;
      exitCode = code;
      signal = childSignal;
      cleanupStatus = cleanupRequested ? 'EXITED_AFTER_KILL' : 'EXITED';
      emit({ type: 'worker-exited', workerPid, parentPid: process.pid, exitCode, signal, cleanupStatus });
      finish();
    });

    timeoutHandle = setTimeout(() => {
      timedOut = true;
      emit({ type: 'worker-timeout', workerPid, parentPid: process.pid, timeoutMs: effectiveTimeoutMs });
      requestCleanup('timeout');
    }, effectiveTimeoutMs);
  });
}

function parseCliArguments(values) {
  const parsed = {};
  for (let index = 0; index < values.length; index += 1) {
    const key = values[index];
    if (!key.startsWith('--')) continue;
    parsed[key.slice(2)] = values[index + 1];
    index += 1;
  }
  return parsed;
}

function exitCodeForResult(result) {
  if (result.status === 'PASS') return 0;
  if (result.status === 'SPAWN_ERROR' && result.spawnError?.code === 'EPERM') return 23;
  if (result.status === 'TIMEOUT') return 25;
  if (result.status === 'CLEANUP_FAILED' || result.cleanupStatus === 'FAILED') return 26;
  if (result.status === 'INTERRUPTED') return 130;
  return 24;
}

if (require.main === module) {
  const cli = parseCliArguments(process.argv.slice(2));
  const workerModulePath = cli['module-path']
    || path.join(__dirname, 'worker-probe-child.cjs');
  const runId = cli['run-id'] || `probe-${process.pid}-${Date.now()}`;
  runWorkerProbe({
    modulePath: workerModulePath,
    args: [runId],
    cwd: cli.cwd || process.cwd(),
    runId,
    timeoutMs: Number(cli['timeout-ms']) || 5000,
    eventFile: cli['event-file'] || null
  }).then(result => {
    process.stdout.write(`${JSON.stringify(result)}\n`);
    process.exitCode = exitCodeForResult(result);
  }).catch(error => {
    process.stderr.write(`${error.stack || error.message || String(error)}\n`);
    process.exitCode = 24;
  });
}

module.exports = { runWorkerProbe, exitCodeForResult };
