import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = relativePath => readFile(new URL(`../../${relativePath}`, import.meta.url), 'utf8');

test('six QA profiles share only functional E2E scope and keep self-healing budgets aligned', async () => {
  const configuration = JSON.parse(await read('test/e2e/qa-profiles.json'));
  const configModule = await read('test/e2e/qa-profile-config.js');
  const profileModule = await read('test/e2e/e2e-profile.js');
  const selection = ['smoke', 'regression', 'full', 'smoke-self-healing', 'regression-self-healing', 'full-self-healing'];
  assert.deepEqual(configuration.selectionOrder, selection);
  assert.deepEqual(Object.keys(configuration.profiles).sort(), [...selection].sort());
  assert.match(configModule, /fixedRepairBudgetGroups = 3/);
  assert.doesNotMatch(configModule, /UiRepairBudget|uiDesign|design\//i);
  assert.match(profileModule, /parseConfiguredPlayerCounts/);
  assert.doesNotMatch(profileModule, /uiCapacity|chatMessageCount|ROOM_LAYOUT_MODE|shouldCaptureScreenshots|shouldVerifyNight/i);

  for (const name of selection) {
    const profile = configuration.profiles[name];
    const baseName = name.replace(/-self-healing$/, '');
    const base = configuration.profiles[baseName];
    assert.equal(profile.baseProfile, baseName);
    assert.equal(profile.selfHealing, name.endsWith('-self-healing'));
    for (const field of ['playerCounts', 'replayPlayerCounts', 'runExtendedScenarios', 'phaseProfile', 'coreTimeoutMs', 'captureCoreVideo', 'trace']) {
      assert.deepEqual(profile[field], base[field], `${name} must share ${field} with its base profile`);
    }
    for (const removedField of ['uiCapacity', 'chatMessageCount', 'roomLayoutMode', 'uiDesignReferenceDirectory', 'uiDesignContract', 'uiDesignReferenceFormats', 'captureScreenshots', 'captureVideo', 'runChatScroll', 'verifyNightTheme', 'verifyNightDeadBadge']) {
      assert.equal(Object.hasOwn(profile, removedField), false, `${name} must not configure ${removedField}`);
    }
  }
  assert.equal(configuration.profiles['smoke-self-healing'].maxRepairAttempts, 8);
  assert.equal(configuration.profiles['regression-self-healing'].maxRepairAttempts, 12);
  assert.equal(configuration.profiles['full-self-healing'].maxRepairAttempts, 20);
});

test('Playwright QA scope contains functional game flow without visual inspection assets', async () => {
  const packageJson = JSON.parse(await read('package.json'));
  const runbook = await read('docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md');
  const commonModule = await read('scripts/qa/QA.Common.psm1');
  const coreSpec = await read('test/e2e/mafia-mvp.spec.js');
  const resultsContract = await read('scripts/qa/playwright-result-contract.mjs');
  const reportTest = await read('test/js/qa-playwright-results.test.js');

  assert.equal(Object.hasOwn(packageJson.scripts, 'test:e2e:ui'), false);
  assert.doesNotMatch(packageJson.scripts['test:js'], /ui-design-reference/);
  assert.match(packageJson.scripts['test:e2e'], /mafia-mvp\.spec\.js/);
  assert.doesNotMatch(runbook, /room-layout\.spec|chat-scroll\.spec|ui-design-reference|ui-design-contract|playwright-ui/i);
  for (const removedFile of ['test/e2e/room-layout.spec.js', 'test/e2e/chat-scroll.spec.js', 'test/e2e/ui-design-checks.js', 'test/e2e/room-release-checks.js', 'scripts/qa/ui-design-reference.mjs', 'scripts/qa/ui-design-contract.json', 'test/js/ui-design-reference.test.js']) {
    await assert.rejects(read(removedFile), { code: 'ENOENT' }, `${removedFile} must not remain in the test inventory`);
  }
  assert.doesNotMatch(commonModule, /Test-QAUiSuiteGate/);
  assert.match(resultsContract, /stage !== 'core'/);
  assert.match(reportTest, /Unsupported Playwright stage/);
  assert.match(coreSpec, /startPageVideoRecorder/);
  assert.match(coreSpec, /shouldCaptureCoreGameplayVideo/);
  assert.doesNotMatch(coreSpec, /page\.screenshot|getComputedStyle|colorsWithinTolerance|ui-design-reference|participant-dead.*backgroundColor/i);
});

test('QA runbook retains profile selection, prerequisites, and owned-server cleanup', async () => {
  const runbook = await read('docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md');
  const commonModule = await read('scripts/qa/QA.Common.psm1');
  const commonValidator = await read('scripts/qa/Validate-QACommon.ps1');
  assert.match(runbook, /node scripts\/qa\/inspect-environment\.mjs/);
  assert.match(runbook, /SPRING_DATASOURCE_URL/);
  assert.match(runbook, /authenticated read-only `SELECT 1`/i);
  assert.match(runbook, /\$qaFinalResult = Get-QAFinalVerdict/);
  assert.match(runbook, /--retries=0 --max-failures=0/);
  assert.match(runbook, /scripts\/qa\/Remove-QATestAccounts\.ps1/);
  assert.match(runbook, /Start-Process @qaServerStartOptions/);
  assert.match(runbook, /taskkill\.exe \/PID \$appProcess\.Id \/T \/F/);
  assert.match(commonModule, /function Get-QAFinalVerdict/);
  assert.match(commonValidator, /FinalVerdict = \[pscustomobject\]/);
  assert.doesNotMatch(commonValidator, /UiSuiteGate|Playwright UI/);
});

test('core video remains native Playwright evidence without a display-capture fallback', async () => {
  const runbook = await read('docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md');
  const coreSpec = await read('test/e2e/mafia-mvp.spec.js');
  const recorder = await read('test/e2e/page-video.js');
  assert.match(runbook, /Playwright native recordVideo/);
  assert.doesNotMatch(runbook, /room-layout-transition\.webm|chat-scroll\.webm/);
  assert.match(recorder, /recordVideo/);
  assert.match(recorder, /page\.video\(\)/);
  assert.doesNotMatch(recorder, /getDisplayMedia|child_process/);
  assert.match(coreSpec, /core-video-validation\.json/);
});
