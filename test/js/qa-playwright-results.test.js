import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  evaluatePlaywrightResults,
  expectedPlaywrightCases
} from '../../scripts/qa/playwright-result-contract.mjs';

function reportFor(expectedCases, statuses = {}) {
  const fileSuites = new Map();
  for (const expected of expectedCases) {
    const parts = expected.id.split(' › ');
    const specTitle = parts.pop();
    const parentTitle = parts.length ? parts.at(-1) : null;
    const file = expected.id.startsWith('MVP ')
      || expected.id.startsWith('closing ')
      || expected.id.startsWith('browser deadline')
      ? 'mafia-mvp.spec.js'
      : expected.id.startsWith('waiting room omits')
        ? 'chat-scroll.spec.js'
        : 'room-layout.spec.js';
    let suite = fileSuites.get(file);
    if (!suite) {
      suite = { title: file, file, specs: [], suites: [] };
      fileSuites.set(file, suite);
    }
    const spec = {
      title: specTitle,
      tests: [{
        expectedStatus: 'passed',
        projectName: '',
        results: [{ status: statuses[expected.id] ?? 'passed' }]
      }]
    };
    if (parentTitle) {
      let parent = suite.suites.find(child => child.title === parentTitle);
      if (!parent) {
        parent = { title: parentTitle, specs: [], suites: [] };
        suite.suites.push(parent);
      }
      parent.specs.push(spec);
    } else {
      suite.specs.push(spec);
    }
  }
  return { suites: [...fileSuites.values()], errors: [] };
}

test('required Playwright case inventory matches the default Smoke, Regression and Full scope', () => {
  const smoke = expectedPlaywrightCases({ profile: 'smoke', stage: 'core' }).concat(
    expectedPlaywrightCases({ profile: 'smoke', stage: 'ui' })
  );
  const regression = expectedPlaywrightCases({ profile: 'regression', stage: 'core' }).concat(
    expectedPlaywrightCases({ profile: 'regression', stage: 'ui' })
  );
  const full = expectedPlaywrightCases({ profile: 'full', stage: 'core' }).concat(
    expectedPlaywrightCases({ profile: 'full', stage: 'ui' })
  );
  assert.equal(smoke.length, 2);
  assert.equal(regression.length, 5);
  assert.equal(full.length, 9);
  assert.equal(expectedPlaywrightCases({ profile: 'smoke', stage: 'ui' })
    .some(item => item.id.includes('chat scroll')), false);
});

test('registered-only or missing required cases cannot pass with a zero suite exit code', () => {
  const expected = expectedPlaywrightCases({ profile: 'smoke', stage: 'core' });
  const result = evaluatePlaywrightResults({
    report: { suites: [], errors: [] }, profile: 'smoke', stage: 'core', suiteExitCode: 0
  });
  assert.equal(result.status, 'BLOCKED');
  assert.deepEqual(result.missing, expected.map(item => item.id));
});

test('Smoke does not require the registered chat-scroll case to run', () => {
  const coreCases = expectedPlaywrightCases({ profile: 'smoke', stage: 'core' });
  const core = evaluatePlaywrightResults({
    report: reportFor(coreCases), profile: 'smoke', stage: 'core', suiteExitCode: 0
  });
  const uiCases = expectedPlaywrightCases({ profile: 'smoke', stage: 'ui' });
  const uiReport = reportFor(uiCases);
  uiReport.suites.push({
    title: 'chat-scroll.spec.js',
    file: 'chat-scroll.spec.js',
    specs: [{ title: 'waiting room omits the standalone game panel and chat scrolls without growing the page',
      tests: [{ expectedStatus: 'skipped', results: [{ status: 'skipped' }] }] }]
  });
  const ui = evaluatePlaywrightResults({
    report: uiReport, profile: 'smoke', stage: 'ui', suiteExitCode: 0
  });
  assert.equal(core.status, 'PASS');
  assert.equal(ui.status, 'PASS');
});

test('missing, skipped, interrupted, and failed required cases remain distinct', () => {
  const expected = expectedPlaywrightCases({ profile: 'regression', stage: 'ui' });
  const skippedId = expected[0].id;
  const interruptedId = expected[1].id;
  const skipped = evaluatePlaywrightResults({
    report: reportFor(expected, { [skippedId]: 'skipped' }),
    profile: 'regression', stage: 'ui', suiteExitCode: 0
  });
  const interrupted = evaluatePlaywrightResults({
    report: reportFor(expected, { [interruptedId]: 'interrupted' }),
    profile: 'regression', stage: 'ui', suiteExitCode: 0
  });
  const failed = evaluatePlaywrightResults({
    report: reportFor(expected, { [skippedId]: 'failed' }),
    profile: 'regression', stage: 'ui', suiteExitCode: 1
  });
  assert.equal(skipped.status, 'BLOCKED');
  assert.equal(skipped.skipped[0].id, skippedId);
  assert.equal(interrupted.status, 'BLOCKED');
  assert.equal(interrupted.interrupted[0].id, interruptedId);
  assert.equal(failed.status, 'FAIL');
  assert.equal(failed.failed[0].id, skippedId);
});

test('a passing Full subset is reported as PARTIAL and never as complete Full QA', () => {
  const expected = expectedPlaywrightCases({ profile: 'full', stage: 'core', playerCounts: [6] });
  const result = evaluatePlaywrightResults({
    report: reportFor(expected),
    profile: 'full',
    stage: 'core',
    playerCounts: [6],
    suiteExitCode: 0
  });
  assert.equal(expected.length, 3);
  assert.equal(result.status, 'PARTIAL');
  assert.equal(result.completeScope, false);
});

test('all six profiles preserve initial failures and reject retries or expected-failure overrides', () => {
  for (const profile of ['smoke', 'regression', 'full', 'smoke-self-healing', 'regression-self-healing', 'full-self-healing']) {
    const expected = expectedPlaywrightCases({ profile, stage: 'ui' });
    for (const outcomes of [['failed', 'passed'], ['timedOut', 'passed'], ['passed', 'passed']]) {
      const report = reportFor(expected);
      const current = report.suites[0].specs[0].tests[0];
      current.results = outcomes.map(status => ({ status }));
      const result = evaluatePlaywrightResults({ report, profile, stage: 'ui', suiteExitCode: 0 });
      assert.equal(result.status, outcomes[0] === 'passed' ? 'BLOCKED' : 'FAIL');
      assert.equal(result.retried.length, 1);
    }
    const report = reportFor(expected);
    report.suites[0].specs[0].tests[0].expectedStatus = 'failed';
    assert.equal(evaluatePlaywrightResults({ report, profile, stage: 'ui', suiteExitCode: 0 }).status, 'BLOCKED');
  }
});
