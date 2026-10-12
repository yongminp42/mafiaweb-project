import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  resolveE2EOutputDate,
  resolvePlaywrightOutputDirectory,
  resolveTestOutputDirectory
} from '../e2e/test-output-path.js';

test('Playwright output and page artifacts keep the run-start date across midnight', () => {
  const previousDate = process.env.E2E_OUTPUT_DATE;
  process.env.E2E_OUTPUT_DATE = '2026-10-04';
  try {
    const afterMidnight = new Date('2026-10-05T00:01:00.000Z');
    const playwrightPath = resolvePlaywrightOutputDirectory('ui', 'qa-midnight', afterMidnight);
    const scenarioPath = resolveTestOutputDirectory('core-gameplay-test', 'qa-midnight', afterMidnight);
    assert.match(playwrightPath, /[\\/]2026-10-04[\\/]playwright-qa-midnight[\\/]ui$/);
    assert.match(scenarioPath, /[\\/]2026-10-04[\\/]core-gameplay-test-qa-midnight$/);
  } finally {
    if (previousDate === undefined) delete process.env.E2E_OUTPUT_DATE;
    else process.env.E2E_OUTPUT_DATE = previousDate;
  }
});

test('E2E output date rejects malformed and impossible calendar dates', () => {
  assert.throws(() => resolveE2EOutputDate('2026/10/04'), /YYYY-MM-DD/);
  assert.throws(() => resolveE2EOutputDate('2026-02-30'), /valid calendar date/);
  assert.equal(resolveE2EOutputDate('2026-10-04'), '2026-10-04');
});
