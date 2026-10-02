'use strict';

const runId = process.argv[2];

if (!process.send || !runId) {
  process.exitCode = 2;
} else {
  process.send({ type: 'qa-worker-ready', runId }, error => {
    if (error) process.exitCode = 3;
    if (process.connected) process.disconnect();
  });
}
