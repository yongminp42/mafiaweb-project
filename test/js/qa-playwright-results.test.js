import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  evaluatePlaywrightResults,
  expectedPlaywrightCases
} from '../../scripts/qa/playwright-result-contract.mjs';

function reportFor(expectedCases, statuses = {}) {
  const specs = expectedCases.map(({ id, title }) => {
    const parts = id.split(' › ');
    const specTitle = parts.pop();
    const parentTitle = parts.at(-1);
    const spec = {
      title: specTitle,
      tests: [{
        expectedStatus: 'passed',
        projectName: '',
        results: [{ status: statuses[id] ?? 'passed' }]
      }]
    };
    return parentTitle ? { parentTitle, spec } : { spec };
  });
  const root = { title: 'mafia-mvp.spec.js', file: 'mafia-mvp.spec.js', specs: [], suites: [] };
  for (const { parentTitle, spec } of specs) {
    if (!parentTitle) {
      root.specs.push(spec);
      continue;
    }
    let parent = root.suites.find(child => child.title === parentTitle);
    if (!parent) {
      parent = { title: parentTitle, specs: [], suites: [] };
      root.suites.push(parent);
    }
    parent.specs.push(spec);
  }
  return { suites: [root], errors: [] };
}

test('required Playwright inventory includes only functional core cases for all six profiles', () => {
  const lengths = { smoke: 1, regression: 3, full: 7 };
  for (const base of ['smoke', 'regression', 'full']) {
    const expected = expectedPlaywrightCases({ profile: base, stage: 'core' });
    assert.equal(expected.length, lengths[base]);
    assert.throws(() => expectedPlaywrightCases({ profile: base, stage: 'ui' }), /Unsupported Playwright stage/);
  }
  for (const [profile, base] of Object.entries({
    'smoke-self-healing': 'smoke',
    'regression-self-healing': 'regression',
    'full-self-healing': 'full'
  })) {
    assert.deepEqual(
      expectedPlaywrightCases({ profile, stage: 'core' }),
      expectedPlaywrightCases({ profile: base, stage: 'core' })
    );
  }
});

test('registered-only or missing required core cases cannot pass with a zero suite exit code', () => {
  const expected = expectedPlaywrightCases({ profile: 'smoke', stage: 'core' });
  const result = evaluatePlaywrightResults({
    report: { suites: [], errors: [] }, profile: 'smoke', stage: 'core', suiteExitCode: 0
  });
  assert.equal(result.status, 'BLOCKED');
  assert.deepEqual(result.missing, expected.map(item => item.id));
});

test('missing, skipped, interrupted, and failed required cases remain distinct', () => {
  const expected = expectedPlaywrightCases({ profile: 'regression', stage: 'core' });
  const skippedId = expected[0].id;
  const interruptedId = expected[1].id;
  const skipped = evaluatePlaywrightResults({
    report: reportFor(expected, { [skippedId]: 'skipped' }),
    profile: 'regression', stage: 'core', suiteExitCode: 0
  });
  const interrupted = evaluatePlaywrightResults({
    report: reportFor(expected, { [interruptedId]: 'interrupted' }),
    profile: 'regression', stage: 'core', suiteExitCode: 0
  });
  const failed = evaluatePlaywrightResults({
    report: reportFor(expected, { [skippedId]: 'failed' }),
    profile: 'regression', stage: 'core', suiteExitCode: 1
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

test('retries and expected-failure overrides cannot convert a core failure to PASS', () => {
  const expected = expectedPlaywrightCases({ profile: 'smoke', stage: 'core' });
  const report = reportFor(expected);
  const current = report.suites[0].suites[0].specs[0].tests[0];
  current.results = [{ status: 'failed' }, { status: 'passed' }];
  let result = evaluatePlaywrightResults({ report, profile: 'smoke', stage: 'core', suiteExitCode: 0 });
  assert.equal(result.status, 'FAIL');
  assert.equal(result.retried.length, 1);

  current.expectedStatus = 'failed';
  result = evaluatePlaywrightResults({ report, profile: 'smoke', stage: 'core', suiteExitCode: 0 });
  assert.equal(result.status, 'FAIL');
});
