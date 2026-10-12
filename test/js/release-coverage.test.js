import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { RELEASE_CHECKS, EXCLUDED_RELEASE_CHECKS, parseJUnit, parseTap, isCompleteTap, evaluateCoverage } from '../../scripts/qa/verify-release-coverage.mjs';

test('release coverage rejects missing, skipped, failed and errored execution evidence', () => {
  const records = parseJUnit('<testsuite name="example.Suite"><testcase name="pass()"/><testcase name="skip()"><skipped/></testcase><testcase name="fail()"><failure/></testcase><testcase name="error()"><error/></testcase></testsuite>');
  const checks = ['pass', 'skip', 'fail', 'error', 'absent'].map(name => ({ id: name, java: [`example.Suite#${name}`] }));
  assert.deepEqual(evaluateCoverage(records, [], checks).map(check => check.status), ['PASS', 'NOT RUN', 'FAIL', 'FAIL', 'NOT RUN']);
  assert.equal(evaluateCoverage(records, [], [{ id: 'browser', java: ['example.Suite#pass'], browser: 'live browser' }])[0].browser.status, 'NOT RUN');
});

test('release coverage parses real TAP outcomes and never turns skipped or duplicate failures into passes', () => {
  const records = parseTap('TAP version 13\nok 1 - normal\nok 2 - skipped # SKIP disabled\nnot ok 3 - broken\nok 4 - pending # TODO later\nok 5 - broken\n1..5\n');
  assert.deepEqual(evaluateCoverage([], records, ['normal', 'skipped', 'broken', 'pending', 'missing'].map(name => ({ id: name, js: [name] }))).map(check => check.status), ['PASS', 'NOT RUN', 'FAIL', 'NOT RUN', 'NOT RUN']);
  for (const outcomes of [['NOT RUN', 'FAIL', 'PASS'], ['FAIL', 'NOT RUN', 'PASS']]) {
    assert.equal(evaluateCoverage([], outcomes.map(status => ({ key: 'duplicate', status })), [{ id: 'duplicate', js: ['duplicate'] }])[0].status, 'FAIL');
  }
});

test('release coverage requires one complete ordered TAP plan and rejects truncated or bailed-out output', () => {
  assert.equal(isCompleteTap('TAP version 13\nok 1 - first\nok 2 - second\n1..2\n# tests 2\n'), true);
  for (const tap of [
    'ok 1 - first\n', 'ok 1 - first\n1..2\n',
    'ok 1 - first\nok 1 - duplicate\n1..2\n',
    'ok 2 - out-of-order\nok 1 - first\n1..2\n',
    'ok 1 - first\n1..1\n1..1\n', '1..0\n',
    'ok 1 - first\n1..1\nBail out! interrupted\n'
  ]) assert.equal(isCompleteTap(tap), false, tap);
});

test('all release tasks except the excluded multi-server work map to real common regression tests', async () => {
  const expected = Array.from({ length: 17 }, (_, index) => `TASK-${String(index + 1).padStart(2, '0')}`);
  assert.deepEqual(RELEASE_CHECKS.map(check => check.id).concat(EXCLUDED_RELEASE_CHECKS).sort(), expected.sort());
  const packageJson = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  const jsPaths = packageJson.scripts['test:js'].split(/\s+/).filter(token => /\.(?:js|mjs)$/.test(token));
  const jsSources = (await Promise.all(jsPaths.map(file => readFile(new URL(`../../${file}`, import.meta.url), 'utf8')))).join('\n');
  for (const check of RELEASE_CHECKS) {
    assert.ok((check.java?.length || 0) + (check.js?.length || 0) > 0, `${check.id} requires execution evidence`);
    for (const key of check.java || []) {
      const [className, method] = key.split('#');
      const source = await readFile(new URL(`../../src/test/java/${className.replaceAll('.', '/')}.java`, import.meta.url), 'utf8');
      assert.match(source, new RegExp(`@Test\\s+void\\s+${method}\\s*\\(`), `${check.id}: ${key} must be a real JUnit test`);
    }
    for (const name of check.js || []) {
      assert.ok(jsSources.includes(`test('${name}'`) || jsSources.includes(`test("${name}"`), `${check.id}: missing common JS test ${name}`);
    }
  }
});

test('every QA profile uses the complete common suites and gates current release execution evidence', async () => {
  const runbook = await readFile(new URL('../../docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md', import.meta.url), 'utf8');
  const packageJson = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  const section = runbook.split('## 2. JavaScript Tests')[1].split('## 3. Playwright E2E Tests')[0];
  const paths = packageJson.scripts['test:js'].split(/\s+/).filter(token => /\.(?:js|mjs)$/.test(token));
  assert.equal(new Set(paths).size, paths.length, 'The package script must not list a JavaScript suite more than once.');
  assert.equal(section.match(/& \$qaNpmCommand --silent run test:js/g)?.length ?? 0, 1,
    'The runbook must invoke the shared JavaScript test script once.');
  for (const file of paths) {
    assert.ok(!section.includes(file), `The runbook must not duplicate the package test list: ${file}`);
  }
  assert.match(runbook, /verify-release-coverage\.mjs/);
  assert.match(runbook, /ReleaseCoverage = \$releaseCoverageExitCode/);
  assert.match(runbook, /--since \$releaseCoverageStartedAt/);
  assert.match(runbook, /Smoke, Regression, and Full use the same Java runner and JavaScript test files/);
  assert.match(runbook, /Coverage runs once when current-run Java is PASS and the JavaScript TAP is complete/);
  assert.match(runbook, /An unrelated JavaScript failure does not by itself block coverage/);
  const layout = await readFile(new URL('../e2e/room-layout.spec.js', import.meta.url), 'utf8');
  assert.match(layout, /verifyReleasePalette\(page/);
  assert.match(layout, /expectReadyCardColors\(host, capacity\)/);
  assert.ok(!layout.includes('verifyReleasePalette() // disabled'));
});
