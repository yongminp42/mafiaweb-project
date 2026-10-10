import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { PROFILE_DEFINITIONS, PROFILE_SELECTION_ORDER } from '../e2e/qa-profile-config.js';
import { expectedPlaywrightCases } from '../../scripts/qa/playwright-result-contract.mjs';
import { evaluateRepairDecision, summarizeSelfHealing, renderSelfHealingReport } from '../../scripts/qa/self-healing.mjs';

const profile = 'smoke-self-healing';
const runId = 'qa-initial';
const triage = overrides => ({
  profile, runId, repairCount: 0, verdict: 'FAIL', testFailure: true,
  completeScope: true, cleanupComplete: true, cause: 'application', confirmed: true,
  preservesTestContract: true, failureSignature: 'case-A: source assertion',
  previousFailureSignatures: [], evidencePaths: ['observed-failure.log'],
  files: ['src/main/resources/static/js/room-state.js'], ...overrides
});

test('choices 4-6 inherit every executable scope and evidence setting from choices 1-3', () => {
  assert.deepEqual(PROFILE_SELECTION_ORDER, [
    'smoke', 'regression', 'full', 'smoke-self-healing', 'regression-self-healing', 'full-self-healing'
  ]);
  const expectedRepairBudgets = { smoke: 10, regression: 14, full: 22 };
  for (const base of ['smoke', 'regression', 'full']) {
    const healing = `${base}-self-healing`;
    const omitMetadata = definition => Object.fromEntries(Object.entries(definition)
      .filter(([key]) => !['displayName', 'estimatedTime', 'selfHealing', 'maxRepairAttempts'].includes(key)));
    assert.deepEqual(omitMetadata(PROFILE_DEFINITIONS[healing]), omitMetadata(PROFILE_DEFINITIONS[base]));
    assert.equal(PROFILE_DEFINITIONS[base].selfHealing, false);
    assert.equal(PROFILE_DEFINITIONS[base].maxRepairAttempts, 0);
    assert.equal(PROFILE_DEFINITIONS[healing].selfHealing, true);
    assert.equal(PROFILE_DEFINITIONS[healing].maxRepairAttempts, expectedRepairBudgets[base]);
    for (const stage of ['core', 'ui']) {
      assert.deepEqual(expectedPlaywrightCases({ profile: healing, stage }),
        expectedPlaywrightCases({ profile: base, stage }));
    }
  }
});

test('only a finalized confirmed failure in a self-healing profile permits a source repair', () => {
  const decision = evaluateRepairDecision(triage());
  assert.equal(decision.action, 'REPAIR');
  assert.equal(decision.applicationSourceModificationAllowed, true);
  assert.equal(decision.nextRepairAttempt, 1);
  assert.match(decision.reason, /focused continuation from the failed scope through every remaining eligible stage/);
  assert.match(decision.reason, /restart the complete profile from the beginning under a fresh run ID/);
  assert.equal(evaluateRepairDecision(triage({ repairCount: 3 })).action, 'REPAIR');
  assert.equal(evaluateRepairDecision(triage({ repairCount: 9 })).action, 'REPAIR');
  assert.equal(evaluateRepairDecision(triage({ repairCount: 10 })).action, 'STOP');
  for (const standard of ['smoke', 'regression', 'full']) {
    const result = evaluateRepairDecision(triage({ profile: standard }));
    assert.equal(result.action, 'STOP');
    assert.equal(result.applicationSourceModificationAllowed, false);
  }
  for (const override of [
    { verdict: 'BLOCKED' }, { testFailure: false }, { cleanupComplete: false },
    { completeScope: false }, { cause: 'environment' }, { cause: 'unknown' },
    { confirmed: false }, { preservesTestContract: false }, { evidencePaths: [] },
    { repairCount: 10 },
    { previousFailureSignatures: ['case-A: source assertion'] }
  ]) assert.notEqual(evaluateRepairDecision(triage(override)).action, 'REPAIR');
  assert.equal(evaluateRepairDecision(triage({
    previousFailureSignatures: ['case-A: source assertion'], newEvidence: true
  })).action, 'REPAIR');
  assert.throws(() => evaluateRepairDecision(triage({ repairCount: -1 })), /non-negative integer/);
  assert.throws(() => evaluateRepairDecision(triage({ runId: 'bad run id' })), /valid finalized/);
});

test('repairs cannot cross defect scopes, change runtime DB configuration, or escape the source tree', () => {
  for (const file of [
    '../src/main/App.java', 'src/main/../test/fake.js', '/src/main/App.java',
    'C:/src/main/App.java', 'src\\main\\App.java', 'README.md',
    'src/main/resources/db/migration/V1__schema.sql',
    'src/main/resources/application-local.yml', 'src/main/resources/application.properties',
    'test/e2e/mafia-mvp.spec.js'
  ]) assert.equal(evaluateRepairDecision(triage({ files: [file] })).action, 'INVESTIGATE', file);
  const testFix = evaluateRepairDecision(triage({ cause: 'test', files: ['test/js/chat.test.js'] }));
  assert.equal(testFix.action, 'REPAIR');
  assert.equal(testFix.applicationSourceModificationAllowed, false);
  assert.equal(evaluateRepairDecision(triage({ cause: 'test' })).action, 'INVESTIGATE');
  assert.equal(evaluateRepairDecision(triage({ cause: 'qa-script', files: ['scripts/qa/QA.Common.psm1'] })).action, 'REPAIR');
});

function sessionFixture() {
  return {
    profile,
    attempts: [
      { runId, verdict: 'FAIL', completeScope: true, cleanupComplete: true, reportPath: 'initial-report.md' },
      { runId: 'qa-rerun', verdict: 'PASS', completeScope: true, cleanupComplete: true, reportPath: 'rerun-report.md' }
    ],
    repairs: [{ decision: evaluateRepairDecision(triage()), toRunId: 'qa-rerun',
      diffPath: 'repair.diff', verificationPath: 'focused.log', verificationStatus: 'PASS' }]
  };
}

test('a repaired complete pass keeps the initial FAIL and every evidence link', () => {
  const summary = summarizeSelfHealing(sessionFixture());
  assert.equal(summary.status, 'PASS');
  assert.equal(summary.healed, true);
  assert.equal(summary.initialVerdict, 'FAIL');
  assert.equal(summary.attempts[0].verdict, 'FAIL');
  assert.equal(summary.repairCount, 1);
  const report = renderSelfHealingReport(summary);
  assert.match(report, /최초 결과: FAIL/);
  assert.match(report, /initial-report\.md/);
  assert.match(report, /focused\.log/);
});

test('partial passes, incomplete cleanup, missing repair chains and failed focused checks cannot heal', () => {
  for (const override of [{ completeScope: false }, { cleanupComplete: false }]) {
    const session = sessionFixture();
    Object.assign(session.attempts[1], override);
    assert.equal(summarizeSelfHealing(session).status, 'BLOCKED');
  }
  const missingRepair = sessionFixture(); missingRepair.repairs = [];
  assert.throws(() => summarizeSelfHealing(missingRepair), /every finalized attempt/);
  const duplicate = sessionFixture(); duplicate.attempts[1].runId = runId;
  assert.throws(() => summarizeSelfHealing(duplicate), /every finalized attempt/);
  const malformed = sessionFixture(); malformed.attempts[1].runId = '../outside';
  assert.throws(() => summarizeSelfHealing(malformed), /every finalized attempt/);
  const unfinishedCleanup = sessionFixture(); unfinishedCleanup.attempts[0].cleanupComplete = false;
  assert.throws(() => summarizeSelfHealing(unfinishedCleanup), /allowed repair/);
  const skippedVerification = sessionFixture(); skippedVerification.repairs[0].verificationStatus = 'FAIL';
  assert.throws(() => summarizeSelfHealing(skippedVerification), /passing focused verification/);
  const terminal = sessionFixture(); terminal.attempts.pop(); delete terminal.repairs[0].toRunId;
  terminal.repairs[0].verificationStatus = 'FAIL';
  const result = summarizeSelfHealing(terminal);
  assert.equal(result.status, 'FAIL'); assert.equal(result.healed, false); assert.equal(result.repairCount, 1);
});

test('CLI records actual evidence, refuses absent artifacts and preserves existing outputs', async () => {
  const dateRoot = path.resolve('output/test_output', new Date().toISOString().slice(0, 10));
  await mkdir(dateRoot, { recursive: true });
  const directory = await mkdtemp(path.join(dateRoot, 'qa-self-healing-fixture-'));
  const evidence = path.join(directory, 'observed-failure.log');
  await writeFile(evidence, 'Fixture: actual assertion failure.\n');
  const inputPath = path.join(directory, 'triage.json');
  const outputPath = path.join(directory, 'decision.json');
  await writeFile(inputPath, JSON.stringify(triage({ evidencePaths: [evidence] })));
  const cliEnvironment = { ...process.env };
  // Run the real CLI without Node's inherited test-runner output interception.
  delete cliEnvironment.NODE_TEST_CONTEXT;
  const invoke = output => spawnSync(process.execPath,
    ['scripts/qa/self-healing.mjs', 'decision', inputPath, output], { encoding: 'utf8', env: cliEnvironment });
  const success = invoke(outputPath);
  assert.equal(success.status, 0, success.stderr);
  assert.equal(JSON.parse(await readFile(outputPath, 'utf8')).action, 'REPAIR');
  const duplicate = invoke(outputPath);
  assert.equal(duplicate.status, 2); assert.match(duplicate.stderr, /EEXIST/,
    JSON.stringify({ stdout: duplicate.stdout, stderr: duplicate.stderr, signal: duplicate.signal, error: duplicate.error?.code }));
  await writeFile(inputPath, JSON.stringify(triage({ evidencePaths: [path.join(directory, 'absent.log')] })));
  const absent = invoke(path.join(directory, 'absent-decision.json'));
  assert.equal(absent.status, 2); assert.match(absent.stderr, /ENOENT/);
  await writeFile(inputPath, JSON.stringify(triage({ evidencePaths: [evidence] })));
  const escape = invoke(path.resolve('qa-decision-outside.json'));
  assert.equal(escape.status, 2);
  assert.match(escape.stderr, /Artifacts must stay under/);
});
