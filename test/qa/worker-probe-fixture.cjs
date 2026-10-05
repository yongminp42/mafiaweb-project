'use strict';

const runId = process.argv[2];
const mode = process.argv[3] || 'ready';

if (mode === 'missing-response') {
  process.exit(0);
} else if (mode === 'nonzero-exit') {
  process.send?.({ type: 'qa-worker-ready', runId }, () => process.exit(7));
} else if (mode === 'hang') {
  process.send?.({ type: 'qa-worker-ready', runId }, () => setInterval(() => {}, 1000));
} else {
  process.send?.({ type: 'qa-worker-ready', runId }, () => process.disconnect?.());
}
