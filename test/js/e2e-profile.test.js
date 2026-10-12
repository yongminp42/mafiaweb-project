import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('E2E scopes and the six QA profiles are isolated', async () => {
  const previousProfile = process.env.E2E_PROFILE;
  const previousRoomLayoutMode = process.env.ROOM_LAYOUT_MODE;
  const previousRunId = process.env.E2E_RUN_ID;
  const runbook = await readFile(
    new URL('../../docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md', import.meta.url),
    'utf8'
  );
  const packageJson = JSON.parse(await readFile(
    new URL('../../package.json', import.meta.url),
    'utf8'
  ));
  const profileConfiguration = JSON.parse(await readFile(
    new URL('../e2e/qa-profiles.json', import.meta.url),
    'utf8'
  ));
  const profileConfigurationModule = await readFile(
    new URL('../e2e/qa-profile-config.js', import.meta.url),
    'utf8'
  );
  const coreSpec = await readFile(new URL('../e2e/mafia-mvp.spec.js', import.meta.url), 'utf8');
  const e2eProfileSource = await readFile(new URL('../e2e/e2e-profile.js', import.meta.url), 'utf8');
  const playwrightConfig = await readFile(new URL('../../playwright.config.js', import.meta.url), 'utf8');
  const resultContract = await readFile(new URL('../../scripts/qa/playwright-result-contract.mjs', import.meta.url), 'utf8');
  const outputPathSource = await readFile(new URL('../e2e/test-output-path.js', import.meta.url), 'utf8');
  const roomLayoutSpec = await readFile(new URL('../e2e/room-layout.spec.js', import.meta.url), 'utf8');
  const signupServiceTests = await readFile(
    new URL('../../src/test/java/kr/or/mafia/mafiagame/service/SignupServiceTest.java', import.meta.url),
    'utf8'
  );
  const mapperIntegrationTests = await readFile(
    new URL('../../src/test/java/kr/or/mafia/mafiagame/dao/MapperIntegrationTest.java', import.meta.url),
    'utf8'
  );
  const roomGameServiceTests = await readFile(
    new URL('../../src/test/java/kr/or/mafia/mafiagame/service/RoomGameServiceTest.java', import.meta.url),
    'utf8'
  );
  const roomGameRulesTests = await readFile(
    new URL('../../src/test/java/kr/or/mafia/mafiagame/service/RoomGameRulesTest.java', import.meta.url),
    'utf8'
  );
  const roomControllerTests = await readFile(
    new URL('../../src/test/java/kr/or/mafia/mafiagame/controller/RoomControllerTest.java', import.meta.url),
    'utf8'
  );
  const chatClientTests = await readFile(new URL('./chat.test.js', import.meta.url), 'utf8');
  const chatScrollSpec = await readFile(new URL('../e2e/chat-scroll.spec.js', import.meta.url), 'utf8');
  const roomListTests = await readFile(new URL('./room-list.test.js', import.meta.url), 'utf8');
  const qaCommonModule = await readFile(new URL('../../scripts/qa/QA.Common.psm1', import.meta.url), 'utf8');
  const qaCommonValidation = await readFile(new URL('../../scripts/qa/Validate-QACommon.ps1', import.meta.url), 'utf8');
  const nicknameInspectionScript = await readFile(new URL('../../scripts/qa/Inspect-NicknameMigration.ps1', import.meta.url), 'utf8');
  const nicknameMigrationProbe = await readFile(new URL('../../scripts/qa/NicknameMigrationProbe.java', import.meta.url), 'utf8');
  const workerProbeSource = await readFile(new URL('../../scripts/qa/worker-probe.cjs', import.meta.url), 'utf8');
  const workerProbeChildSource = await readFile(new URL('../../scripts/qa/worker-probe-child.cjs', import.meta.url), 'utf8');
  const jsRunbookSection = runbook.match(
    /## 2\. JavaScript Tests([\s\S]*?)## 3\. Playwright E2E Tests/
  )?.[1];
  const preflightSection = runbook.match(
    /## 0\. Environment Preflight([\s\S]*?)## 1\. Java Tests/
  )?.[1];
  const e2eRunbookSection = runbook.match(
    /## 3\. Playwright E2E Tests([\s\S]*?)## 4\. MVP Validation Scope/
  )?.[1];
  const javascriptTestFiles = packageJson.scripts['test:js']
    .split(/\s+/)
    .filter(argument => /\.m?js$/.test(argument));

  assert.match(runbook, /test\/e2e\/qa-profiles\.json/);
  assert.match(runbook, /\$profileDefaults = \$qaProfileConfiguration\.profiles/);
  assert.match(profileConfigurationModule, /readFileSync\([\s\S]*qa-profiles\.json/);
  assert.deepEqual(
    Object.keys(profileConfiguration.profiles).sort(),
    [...profileConfiguration.selectionOrder].sort(),
    'Every profile definition must be included in the configured selection order.'
  );
  assert.match(e2eProfileSource, /PROFILE_DEFINITIONS\s*\}\s*from '\.\/qa-profile-config\.js'/);
  assert.match(resultContract, /PROFILE_DEFINITIONS/);
  assert.ok(jsRunbookSection, 'QA script must include the JavaScript test section.');
  assert.ok(preflightSection, 'QA script must define the shared environment preflight.');
  assert.ok(e2eRunbookSection, 'QA script must define the shared game E2E lifecycle.');
  assert.match(preflightSection, /SPRING_DATASOURCE_URL/);
  assert.match(preflightSection, /SELECT 1/);
  assert.match(runbook, /Use Windows PowerShell 5\.1 or newer/);
  assert.match(preflightSection, /\$requiredPowerShellVersion = \[version\]'5\.1'/);
  assert.match(preflightSection, /PowerShell 5\.1 parser rejected QA sources/);
  assert.match(preflightSection, /Name -notin @\('QA\.Common\.psm1', 'Remove-QATestAccounts\.ps1'\)/);
  assert.match(qaCommonValidation, /Name -notin @\('QA\.Common\.psm1', 'Remove-QATestAccounts\.ps1'\)/);
  assert.doesNotMatch(qaCommonModule, /ConvertFrom-Json\s+-AsHashtable/);
  assert.doesNotMatch(nicknameInspectionScript, /\.ArgumentList|\.Environment\[|\.Kill\(\$true\)/);
  assert.match(nicknameInspectionScript, /EnvironmentVariables\['MYSQL_PWD'\]/);
  assert.doesNotMatch(nicknameMigrationProbe, /QA_PWSH_PATH|QA_POWERSHELL_PATH|powershell\.exe/);
  assert.match(nicknameMigrationProbe, /START TRANSACTION READ ONLY/);
  assert.match(preflightSection, /--skip-ssl/);
  assert.match(preflightSection, /MYSQL_PWD/);
  assert.match(runbook, /\$projectPath = \(Resolve-Path -LiteralPath '\.'\)\.Path/);
  assert.match(runbook, /requiredProjectFiles = @\(\$qaGradleWrapperName, 'build\.gradle'/);
  assert.match(runbook, /\$qaGradleWrapperName = if \(\$qaWindows\) \{ 'gradlew\.bat' \} else \{ 'gradlew' \}/);
  assert.match(runbook, /Set-Location -LiteralPath \$projectPath/);
  assert.match(runbook, /\$env:E2E_OUTPUT_DATE = \$testOutputDate/);
  assert.match(outputPathSource, /process\.env\.E2E_OUTPUT_DATE/);
  assert.match(runbook, /\$reportDirectoryPath = \$testResultPath/);
  assert.match(runbook, /\$reportDate = \$testOutputDate/);
  assert.doesNotMatch(runbook, /qaReportDirectory/);
  assert.match(runbook, /playwright-<E2E_RUN_ID>\/core\/results\.json/);
  assert.match(runbook, /playwright-<E2E_RUN_ID>\/ui\/results\.json/);
  assert.doesNotMatch(runbook, /\$mvpDocument\s*=/,
    'The QA runbook must not depend on the removed standalone MVP document path.');
  assert.match(runbook, /Use this runbook's Section 4 as the current MVP validation baseline/);
  assert.match(coreSpec, /shouldCaptureCoreGameplayVideo\(\)/);
  assert.match(await readFile(new URL('../e2e/page-video.js', import.meta.url), 'utf8'), /requestVideoFrameCallback/);
  assert.match(coreSpec, /core-video-validation\.json/);
  assert.match(runbook, /gameplayVideoValidationPath/);
  assert.match(runbook, /gameplayVideoDecodedFrameValid/);
  assert.match(runbook, /Every profile records browser pages with Playwright native recordVideo\./);
  assert.match(runbook, /decoded frames/);
  assert.match(playwrightConfig, /\['json',\s*\{\s*outputFile:/);
  assert.match(playwrightConfig, /resolvePlaywrightOutputDirectory\(outputStage, runId\)/);
  assert.match(resultContract, /const missing =/);
  assert.match(resultContract, /const skipped =/);
  assert.match(resultContract, /const interrupted =/);
  assert.match(resultContract, /const failed =/);
  assert.match(resultContract, /status = 'PARTIAL'/);
  assert.match(runbook, /--list` output checks registration only and cannot establish test success/);
  assert.match(preflightSection, /PLAYWRIGHT_BROWSERS_PATH/);
  assert.match(preflightSection, /selected dynamically/);
  assert.match(runbook, /\$canStartUiSuite = Test-QAUiSuiteGate `\s+-E2EEnabled \$e2eEnabled `\s+-WorkerAvailable \$playwrightWorkerAvailable `\s+-ProcessTrackingStatus \$javaProcessTrackingPreflightStatus `\s+-ServerReady \$startupReady `\s+-HttpStatus \$response/);
  assert.match(runbook, /Core\/video failures remain part of the final verdict but do not gate the independent UI suite/);
  assert.match(runbook, /--max-failures=0/);
  assert.doesNotMatch(runbook, /--max-failures=1/);
  assert.match(runbook, /continue every remaining test case in each started suite after its first failure/i);
  assert.match(runbook, /\$qaTestFailureObserved = \$false/);
  assert.doesNotMatch(runbook, /\$qaStopAfterTestFailure/);
  assert.match(runbook, /Java test failure recorded; continue JavaScript and later independent stages/);
  assert.match(runbook, /JavaScript test suite started/);
  assert.match(runbook, /coverage is `BLOCKED`\/`NOT RUN` when Java is not PASS/);
  assert.match(runbook, /continue core\/UI suites when the QA server and browser prerequisites pass/);
  assert.match(runbook, /continue UI tests when the QA server and browser prerequisites pass/);
  assert.match(runbook, /if \(\$e2eEnabled -and\s+\$javaProcessTrackingPreflightStatus -eq 'PASS' -and \$startupReady -and \$response -eq 200\)/);
  assert.match(qaCommonModule, /function Test-QAUiSuiteGate[\s\S]*?\$E2EEnabled[\s\S]*?\$WorkerAvailable[\s\S]*?\$ProcessTrackingStatus[\s\S]*?\$ServerReady[\s\S]*?\$HttpStatus[\s\S]*?\$ProcessTrackingStatus\.Trim\(\)\.ToUpperInvariant\(\) -eq 'PASS'/);
  assert.doesNotMatch(qaCommonModule.match(/function Test-QAUiSuiteGate \{([\s\S]*?)\n\}/)?.[1] ?? '', /CoreExitCode|CoreResultStatus|GameplayVideoStatus/);
  assert.match(runbook, /If test or QA-script code is defective, make only the confirmed minimal fix, run focused continuation from the earliest failed segment \(inclusive\) through the remaining eligible segments, then rerun the entire selected profile/);
  assert.match(runbook, /resume inclusively at the earliest failed segment and continue through the remaining eligible segments: a Full core failure at 5 players starts `PLAYER_COUNTS=5,6,7,8`.*while a UI failure resumes at UI/);
  assert.match(runbook, /Do not repeat earlier passed segments during focused continuation/);
  assert.match(runbook, /For standard profiles 1-3, do not modify `src\/main\/\*\*`; finish all eligible tests/);
  assert.match(runbook, /For self-healing profiles 4-6, finish this attempt's cleanup and report/);
  assert.match(runbook, /every source, test, or QA-script repair must follow the dedicated self-healing decision/);
  assert.match(runbook, /A test failure is recorded immediately but does not end the current profile attempt/);
  assert.match(runbook, /qa-stage-results\.json/);
  assert.match(runbook, /qa-failures\.json/);
  assert.doesNotMatch(runbook, /--reporter=list/);
  assert.match(playwrightConfig, /video: 'on'/);
  assert.match(runbook, /\$requiredSuiteExitCodes = \[ordered\]@\{/);
  assert.match(runbook, /\$qaFinalResult = Get-QAFinalVerdict/);
  assert.match(runbook, /\$qaFinalVerdict = \$qaFinalResult\.Status/);
  assert.match(runbook, /matching verifier exit code/);
  assert.match(qaCommonModule, /function Get-QAFinalVerdict/);
  assert.match(qaCommonModule, /expectedExitCode = if \(\$status -eq 'PASS'\) \{ 0 \} else \{ 3 \}/);
  assert.match(qaCommonValidation, /\$finalVerdictUiMismatch = Invoke-QAFinalVerdictProbe -UiStatus 'PASS' -UiVerifier 2/);
  assert.match(qaCommonValidation, /\$finalVerdictPartialMismatch = Invoke-QAFinalVerdictProbe -CoreStatus 'PARTIAL' -CoreVerifier 0/);
  const profileDefaultsStart = runbook.indexOf('$profileDefaults = $qaProfileConfiguration.profiles');
  assert.notEqual(profileDefaultsStart, -1, 'QA script must load the shared profile defaults.');
  assert.doesNotMatch(runbook, /Read-Host 'Start this QA scenario now\?/,
    'Selecting or explicitly naming a profile is sufficient to proceed.');
  const profileSetupSection = runbook.slice(profileDefaultsStart, runbook.indexOf('## 0. Environment Preflight'));
  assert.match(profileSetupSection, /smoke-self-healing.*regression-self-healing.*full-self-healing/);
  assert.match(profileSetupSection, /\$qaBaseProfile = \[string\]\$selectedProfileDefaults\.baseProfile/);
  assert.match(profileSetupSection, /\$applicationSourceModificationAllowed = \$selfHealingEnabled/);
  assert.match(profileSetupSection, /\$maxSourceRepairAttempts = \[int\]\$selectedProfileDefaults\.maxRepairAttempts/);
  assert.match(profileSetupSection, /\$qaSelfHealingOutputDate = \$testOutputDate/);
  assert.match(runbook, /### 6\.2 Self-Healing Continuation \(Choices 4-6\)/);
  assert.match(profileSetupSection, /PLAYER_COUNTS repeats/);
  assert.match(profileSetupSection, /outside the \$e2eProfile profile/);
  assert.match(profileSetupSection, /A complete Full QA run requires PLAYER_COUNTS/);
  assert.match(profileSetupSection, /E2E_CAPACITY must be an integer from 4 through 8/);
  assert.match(profileSetupSection, /\$maxE2ERunIdLength = \[int\]\$selectedProfileDefaults\.maxRunIdLength/);
  assert.match(profileSetupSection, /E2E_RUN_ID must be at most \$maxE2ERunIdLength characters/);
  assert.match(runbook, /Resolve-Path -LiteralPath \$qaJavaTempPath/);
  assert.ok(profileDefaultsStart < runbook.indexOf('## 0. Environment Preflight'),
    'Profile values must be validated before DB and test preflight.');
  const coreSuiteExitIndex = runbook.indexOf('Playwright core suite exited with code $e2eExitCode.');
  const videoGateIndex = runbook.indexOf('$gameplayVideoState = if (-not $e2eEnabled -or -not $coreSuiteStarted)');
  const uiSuiteStartIndex = runbook.indexOf("$env:PLAYWRIGHT_OUTPUT_STAGE = 'ui'", coreSuiteExitIndex);
  assert.ok(coreSuiteExitIndex < videoGateIndex && videoGateIndex < uiSuiteStartIndex,
    'PowerShell must validate finalized core WEBM evidence before the UI suite starts.');
  assert.match(runbook, /same read-only probe in an authorized execution context/);
  assert.match(qaCommonModule, /netstat\.exe -ano/);
  assert.match(qaCommonModule, /\/proc\/net\/tcp/);
  assert.match(preflightSection, /Import-Module \$qaCommonModulePath -Force/);
  assert.match(preflightSection, /Test-QAUtf8BomScript -Path/);
  assert.match(preflightSection, /Invoke-QAWorkerProbe `\s+-ProjectPath \$projectPath/);
  assert.doesNotMatch(preflightSection, /New-QAWorkerProbeScript|qaWorkerProbeScriptPath/);
  assert.doesNotMatch(preflightSection, /node\s+-e/);
  assert.doesNotMatch(preflightSection, /fork\(process\.argv\[1\]/);
  assert.match(qaCommonModule, /function Test-QAUtf8BomScript/);
  const bomScriptHelper = qaCommonModule.match(/function Test-QAUtf8BomScript \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(bomScriptHelper, 'The shared BOM and parser helper must exist.');
  assert.match(bomScriptHelper, /\[System\.IO\.File\]::ReadAllBytes\(\$Path\)/);
  assert.match(bomScriptHelper, /\$hasBom = \$bytes\.Length -ge 3 -and \$bytes\[0\] -eq 0xEF -and \$bytes\[1\] -eq 0xBB -and \$bytes\[2\] -eq 0xBF/);
  assert.match(bomScriptHelper, /Parser\]::ParseFile/);
  const workerProbeHelper = qaCommonModule.match(/function Invoke-QAWorkerProbe \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(workerProbeHelper, 'The shared worker-probe helper must exist.');
  assert.match(workerProbeHelper, /Join-Path \$ProjectPath 'scripts\\qa\\worker-probe\.cjs'/);
  assert.match(workerProbeHelper, /'--cwd', \$ProjectPath/);
  assert.match(workerProbeSource, /forkWorker = fork/);
  assert.match(workerProbeSource, /forkWorker\(resolvedModulePath, args\.map\(String\), forkOptions\)/);
  assert.match(workerProbeSource, /execArgv: \[\]/);
  assert.match(workerProbeSource, /delete childEnvironment\.NODE_OPTIONS/);
  assert.match(workerProbeSource, /cwd: resolvedCwd/);
  assert.match(workerProbeSource, /READY_RESPONSE_MISSING/);
  assert.match(workerProbeSource, /CHILD_EXIT_NONZERO/);
  assert.match(workerProbeSource, /SPAWN_ERROR/);
  assert.match(workerProbeSource, /TIMEOUT/);
  assert.match(qaCommonModule, /LauncherExitCode = \$launcherExitCode/);
  assert.match(preflightSection, /LauncherExitCode -eq 0/);
  assert.match(workerProbeChildSource, /qa-worker-ready/);
  assert.match(preflightSection, /\$playwrightWorkerAvailable = \$false/);
  assert.match(preflightSection, /\$playwrightBlockReason =/);
  assert.match(runbook, /`EPERM`/);
  assert.match(runbook, /require_escalated/);
  assert.match(runbook, /`--workers=1` still creates a worker process/);
  assert.match(runbook, /Any failed retry\s+marks database preflight, Java, JavaScript, Playwright, and server startup `NOT RUN`/);
  const moduleBomCheckIndex = preflightSection.indexOf('$moduleBytes = [System.IO.File]::ReadAllBytes($qaCommonModulePath)');
  const moduleParserCheckIndex = preflightSection.indexOf('[System.Management.Automation.Language.Parser]::ParseFile(');
  const moduleImportIndex = preflightSection.indexOf('Import-Module $qaCommonModulePath -Force');
  const scriptParserLoopIndex = preflightSection.indexOf('$qaScriptFiles = @(');
  const accountCleanupParserIndex = preflightSection.indexOf('Test-QAUtf8BomScript -Path $qaAccountCleanupScriptPath');
  const probeInvocationIndex = preflightSection.indexOf('$qaWorkerProbeResult = Invoke-QAWorkerProbe');
  const datasourcePreflightIndex = runbook.indexOf('$effectiveDataSourceUrl');
  const javaTestIndex = runbook.indexOf('## 1. Java Tests');
  assert.ok(moduleBomCheckIndex >= 0 && moduleParserCheckIndex > moduleBomCheckIndex
    && scriptParserLoopIndex > moduleParserCheckIndex && moduleImportIndex > scriptParserLoopIndex
    && accountCleanupParserIndex > moduleImportIndex && probeInvocationIndex > accountCleanupParserIndex,
  'Every profile must validate the shared PowerShell sources and cleanup helper before probing Node worker support.');
  assert.ok(probeInvocationIndex < datasourcePreflightIndex && datasourcePreflightIndex < javaTestIndex,
    'A worker-probe failure must stop the run before DB preflight and all test suites.');
  assert.match(runbook, /Every profile records browser pages with Playwright native recordVideo/);
  assert.ok(
    runbook.indexOf('## 0. Environment Preflight') < runbook.indexOf('## 1. Java Tests'),
    'The Playwright fork probe must run before any test command.'
  );
  assert.match(e2eRunbookSection, /Smoke, Regression, and Full all use the same\s+PowerShell source checks and worker-probe helper/);
  assert.match(e2eRunbookSection, /both[\s\S]*e2eEnabled[\s\S]*playwrightWorkerAvailable/);
  assert.match(e2eRunbookSection, /PowerShell source\/parser\/probe failure/);
  assert.match(e2eRunbookSection, /NOT RUN`\/`NOT STARTED/);
  assert.match(packageJson.scripts['test:js'], /--test-isolation=none/);
  assert.match(packageJson.scripts['test:js'], /--test-reporter=tap/);
  assert.equal(new Set(javascriptTestFiles).size, javascriptTestFiles.length,
    'The package test command must not list a JavaScript suite more than once.');
  assert.match(jsRunbookSection, /& \$qaNpmCommand --silent run test:js/);
  assert.doesNotMatch(jsRunbookSection, /(?:test\/js|src\/test\/js)\/[^\s`]+\.m?js/);
  assert.match(jsRunbookSection, /optimized lobby room-card flow/i);
  assert.match(jsRunbookSection, /used by all six QA profiles/);
  for (const file of javascriptTestFiles) {
    assert.ok(file.endsWith('.js') || file.endsWith('.mjs'), `${file} must be a JavaScript test path.`);
  }
  for (const optimizationTest of [
    'room list applies the active search and status filter to a newly inserted card',
    'room list discards a fetched card when its live count reaches zero first',
    'room list updates existing counts without rescanning cards and refreshes once for batched removals'
  ]) {
    assert.ok(roomListTests.includes(optimizationTest), `Missing optimization regression: ${optimizationTest}`);
  }
  for (const optimizationTest of [
    'RoomPresenceServiceTest.roomSnapshotsUseCachedSettingsWithoutFurtherDatabaseQueries',
    'RoomPresenceServiceTest.currentCountReturnsDistinctLiveParticipantsForTheRequestedRoom',
    'RoomPresenceServiceTest.databaseRoomLookupDoesNotHoldThePresenceWriteLock',
    'RoomPresenceServiceTest.staleRoomLookupCannotRejoinAfterEmptyRoomDeletionCompletes',
    'RoomPresenceServiceTest.emptyRoomDatabaseDeleteDoesNotHoldThePresenceWriteLock',
    'RoomPresenceServiceTest.lobbyCountBroadcastsOnlyWhenParticipantCountChanges',
    'RoomPresenceServiceTest.lobbySnapshotReflectsTheLatestPresenceWhenAnotherJoinCompletes',
    'RoomPresenceServiceTest.staleRoomCountBroadcastDoesNotOverwriteTheLatestPresenceCount',
    'RoomPresenceServiceTest.lobbySnapshotReturnsRoomSummaryAndOnlineCountWithoutBroadcastingItToEveryone',
    'RoomPresenceServiceTest.lobbySnapshotDoesNotPublishRoomStateOrBlockAnotherRoomsPresenceWrite',
    'RoomPresenceServiceTest.lobbySnapshotIsAvailableWhileRoomDeletionWorkersAreBlocked',
    'MapperIntegrationTest.roomMapperReturnsRoomMetadataWithoutCountingMembersAndStillListsTransfersAndDeletesRoom',
    'RoomControllerTest.roomCardReturnsOneFragmentWithTheLatestLiveCount',
    'RoomControllerTest.roomCardReturnsNotFoundWhenTheRoomWasDeletedBeforeItWasFetched'
  ]) {
    assert.ok(runbook.includes(optimizationTest), `QA runbook must map: ${optimizationTest}`);
  }
  assert.match(coreSpec, /for \(const playerCount of PLAYER_COUNTS\)/);
  assert.match(coreSpec, /if \(shouldReplayPlayerCount\(playerCount\)\)/);
  assert.match(coreSpec, /if \(RUN_EXTENDED_SCENARIOS && PLAYER_COUNTS\.includes\(6\)\)/);
  assert.match(coreSpec, /experience: 1000 \+ \(won \? 500 : 100\)/);
  assert.match(coreSpec, /stats\.experience\)\.toBe\(previousStats\.experience/);
  assert.ok(
    roomLayoutSpec.includes("await expect(profileStats).toHaveCount(4);"),
    'Room-layout E2E must account for the XP card in the profile.'
  );
  assert.ok(
    roomLayoutSpec.includes("await expect(experiencePanel.locator('h2')).toHaveText('레벨 1');") &&
      roomLayoutSpec.includes("await expect(experiencePanel.locator('p.font-mono')).toHaveText('0 / 1000 XP');") &&
      roomLayoutSpec.includes('Number(levelMatch[1]) * Number(progressMatch[2]) + Number(progressMatch[1])).toBe(1000);'),
    'Room-layout E2E must check the initial level, visible XP progress, and 1000 XP total.'
  );
  assert.ok(
    roomLayoutSpec.includes("await expect(host.locator('#invite')).toHaveCount(0);"),
    'Room-layout E2E must reflect the removed friend-invite control.'
  );
  assert.match(roomLayoutSpec, /nickname-check@example\.com/);
  assert.match(roomLayoutSpec, /이미 사용 중인 닉네임입니다\./);
  assert.match(roomLayoutSpec, /expect\(nickname\.length\)\.toBeLessThanOrEqual\(30\)/);
  assert.match(roomLayoutSpec, /expectRoleComposition\(host, capacity\)/);
  assert.match(roomLayoutSpec, /expectRoleComposition\(host, updatedCapacity\)/);
  assert.match(roomLayoutSpec, /host\.locator\('#gamePanel'\)\)\.toBeHidden\(\)/);
  assert.match(chatScrollSpec, /waiting room omits the standalone game panel/);
  assert.match(runbook, /no standalone `GAME` placeholder or visible game-action panel/);
  assert.match(runbook, /waiting room omits the standalone game panel and chat scrolls without growing the page/);
  assert.match(roomLayoutSpec, /host\.locator\('\.room-leave'\)/);
  assert.match(runbook, /\.room-leave` link with `\/rooms` as its destination and `나가기`/);
  assert.match(roomLayoutSpec, /#roomReadySummary/);
  assert.match(roomLayoutSpec, /#chatChannelContextStatus/);
  assert.match(roomLayoutSpec, /data-life-status="alive"/);
  assert.match(roomLayoutSpec, /mobilePositions\.chatY\)\.toBeLessThan\(mobilePositions\.leftY\)/);
  assert.match(roomLayoutSpec, /nameGridColumn\)\.toBe\('2 \/ -1'\)/);
  assert.match(roomLayoutSpec, /statusMemoTopDifference\)\.toBeLessThanOrEqual\(2\)/);
  assert.match(roomLayoutSpec, /statusMemoTopDifference\)\.toBeGreaterThan\(2\)/);
  assert.match(roomLayoutSpec, /mobile-role-assignment-status/);
  assert.match(roomLayoutSpec, /async function expectChatComposerLayout\(/);
  assert.match(roomLayoutSpec, /footerHeight: 145\.5,[\s\S]*?controlHeight: 44,[\s\S]*?fontSize: '12px'/);
  assert.match(roomLayoutSpec, /footerHeight: 91\.5,[\s\S]*?controlHeight: 40,[\s\S]*?fontSize: '16px'/);
  assert.match(roomLayoutSpec, /#gameRolePanel \.game-role-caption/);
  assert.match(roomLayoutSpec, /#gameRolePanel \.alert-warning/);
  assert.doesNotMatch(roomLayoutSpec, /test\.skip\(/);
  assert.match(roomLayoutSpec, /page\.mouse\.move\(/);
  assert.match(coreSpec, /const roleModal = page\.locator\('#gameRoleModal'\)/);
  assert.match(coreSpec, /await expect\(roleModal\)\.toBeHidden\(\)/);
  assert.match(coreSpec, /const ownRoleCard = page\.locator\('#memberGrid \.member\.is-role-details'\)/);
  assert.match(coreSpec, /await ownRoleCard\.click\(\)/);
  assert.match(coreSpec, /const postExecutionNightOccurrence = traces\[0\]\.gameStates\s*\.filter\(state => state\.phase === 'NIGHT'\)\s*\.length/);
  assert.match(coreSpec, /const nextDayDiscussionOccurrence = traces\[0\]\.gameStates\s*\.filter\(state => state\.phase === 'DAY_DISCUSSION'\)\s*\.length/);
  assert.match(coreSpec, /const rolePagesReady = pages\.map\(async page => \{\s*await expect\(page\.locator\('#gameRoleModal'\)\)\.toBeVisible\(\{ timeout: 15_000 \}\);\s*await expect\(page\.locator\('#gameRolePanel'\)\)\.toBeVisible\(\{ timeout: 5_000 \}\);\s*await expect\(page\.locator\('#gameRoleLabel'\)\)\.toHaveText\(\/\\S\+\/, \{ timeout: 5_000 \}\);/);
  assert.match(coreSpec, /const roleLabelsReady = Promise\.all\(rolePagesReady\);/);
  assert.match(coreSpec, /const firstRoleConfirmation = \(async \(\) => \{\s*await roleLabelsReady;\s*const \{ confirmButton, roleModal \} = await getRoleConfirmationControls\(pages\[0\]\);[\s\S]*?await sendRawRoomFrame\(pages\[0\], roomUrl, 'game', \{\s*action: 'ROLE_CONFIRM'\s*\}\);[\s\S]*?const duplicateError = expectRoomError\([\s\S]*?'이미 역할을 확인했습니다\.'/);
  assert.match(coreSpec, /const roleConfirmationSequence = \(async \(\) => \{\s*const \{ confirmationUi, duplicateError \} = await firstRoleConfirmation;[\s\S]*?const \[roleLabels\] = await Promise\.all\(\[\s*roleLabelsReady,\s*confirmationUi\s*\]\);[\s\S]*?const mafiaIndex = roleLabels\.findIndex\(roleLabel => roleLabel === ROLE_LABELS\.MAFIA\);/);
  assert.match(coreSpec, /async function confirmRoleForPage\(page, onConfirmationRequested = \(\) => \{\}\) \{\s*const \{ confirmButton, roleModal \} = await getRoleConfirmationControls\(page\);\s*onConfirmationRequested\(Date\.now\(\)\);\s*await confirmButton\.click\(\);/);
  assert.match(coreSpec, /const roleConfirmationRequestTimes = \[\];[\s\S]*?roleConfirmationRequestTimes\.push\(Date\.now\(\)\);\s*await confirmButton\.click\(\);/);
  assert.match(coreSpec, /if \(mafiaIndex !== 0\) \{\s*await confirmRoleForPage\(\s*pages\[mafiaIndex\],\s*requestedAt => roleConfirmationRequestTimes\.push\(requestedAt\)\s*\);\s*\}[\s\S]*?await verifyMafiaRoleDetailsFromOwnCard\(pages\[mafiaIndex\], expectedTeammates\);/);
  assert.match(coreSpec, /expect\(roleConfirmationRequestTimes\)\.toHaveLength\(playerCount\);\s*const lastRoleConfirmationRequestedAt = Math\.max\(\.\.\.roleConfirmationRequestTimes\);/);
  assert.match(coreSpec, /nightTransitionAfterLastConfirmationMs =\s*firstNightState\.receivedAt - lastRoleConfirmationRequestedAt;\s*expect\(nightTransitionAfterLastConfirmationMs\)\.toBeGreaterThanOrEqual\(0\);\s*expect\(nightTransitionAfterLastConfirmationMs\)\.toBeLessThan\(8_000\);/);
  assert.match(coreSpec, /const remainingRoleConfirmations = pages\s*\.map\(\(page, index\) => index === 0 \|\| index === mafiaIndex[\s\S]*?await Promise\.all\(\[\.\.\.remainingRoleConfirmations, duplicateError\]\);/);
  assert.match(coreSpec, /await Promise\.all\(\[\s*rolePhaseReady,\s*roleStateReady,\s*roleSystemMessageReady,\s*roleLabelsReady,\s*roleConfirmationSequence\s*\]\);/);
  assert.match(coreSpec, /const secondRoleModalsReady = Promise\.all\(pages\.map\(async page =>[\s\S]*?await confirmRoleForPage\(page\)/);
  assert.match(coreSpec, /roleSystemMessageReady = waitForSystemMessage\(traces/);
  assert.match(coreSpec, /deadCardStyle\.decorativeBadgeContent\)\.toBe\('none'\)/);
  assert.match(coreSpec, /#mafiaTeammatesPanel/);
  assert.match(coreSpec, /#noMafiaTeammatesNotice/);
  assert.match(coreSpec, /roleModal\.locator\('\.game-role-caption'\)/);
  assert.match(coreSpec, /roleModal\.locator\('\.alert-warning'\)/);
  assert.match(runbook, /focused role reveal when role details open at assignment, disappearance after confirmation, reopening from the player's own card/);
  assert.match(coreSpec, /dayState\.players\.every\(player => player\.role == null\)/);
  assert.match(chatClientTests, /chat renders a role received through the private role queue/);
  assert.match(chatClientTests, /player cards select game targets and allow private role memos throughout active games/);
  assert.match(runbook, /private role memos during role assignment, day discussion, final defense, and night/);
  assert.match(chatClientTests, /chatChannelContextName'\)\.textContent, '마피아 채널'/);
  assert.match(chatClientTests, /room summaries and chat context reflect waiting, play, and eliminated states/);
  for (const requiredTest of [
    'rejectsInvalidInputsDuplicateEmailAndDuplicateNickname',
    'classifiesNicknameUniquenessRaceAsDuplicateNickname',
    'classifiesEmailUniquenessRaceAsDuplicateEmail'
  ]) {
    assert.ok(signupServiceTests.includes(requiredTest), `Signup tests must include ${requiredTest}.`);
  }
  assert.ok(mapperIntegrationTests.includes('nicknameLookupAndUniqueConstraintRejectDuplicateNicknames'));
  assert.ok(roomGameServiceTests.includes('privatelyShowsEachMafiaTheOtherMafiaAndKeepsPublicRolesHidden'));
  assert.ok(roomGameServiceTests.includes('containsExactlyInAnyOrderElementsOf(expectedRoles)'));
  assert.ok(roomGameRulesTests.includes('exposesTheExactRoleCompositionForEverySupportedRoomCapacity'));
  assert.ok(roomControllerTests.includes('gameRoleCompositions'));
  assert.match(runbook, /56\. A win adds 500 XP and a loss adds 100 XP/);
  assert.match(runbook, /shuffles player IDs before assigning the fixed composition/);
  assert.match(runbook, /57\. Signup rejects a nickname already in use/);
  assert.match(runbook, /58\. The room-help modal lists the exact role counts/);
  assert.match(runbook, /59\. Each Mafia receives the other Mafia nicknames only through their private role assignment/);
  assert.match(runbook, /60\. Before game start, the room shows the correct ready count/);
  assert.match(runbook, /61\. After game start, the ready summary is hidden/);
  assert.match(runbook, /62\. The chat header remains `방 채팅`/);
  assert.match(runbook, /63\. Participant cards update the existing target selector/);
  assert.match(runbook, /64\. At 390px, chat precedes the participant\/game column/);
  assert.match(runbook, /66\. During `ROLE_ASSIGNMENT`, the private role modal appears/);
  assert.match(runbook, /67\. The role modal presents the assigned role under `당신의 직업`/);
  assert.match(runbook, /68\. Every QA profile checks the compact chat composer/);
  assert.doesNotMatch(runbook, /rating-derived|friend-invite, help, and host-only room settings buttons appear in order/);
  assert.doesNotMatch(runbook, /does not execute game MVP items 1[–-]54/);
  assert.match(chatScrollSpec, /test\.skip\(!PROFILE_CONFIG\.runChatScroll/);
  assert.match(chatScrollSpec, /index <= PROFILE_CONFIG\.chatMessageCount/);
  assert.match(chatScrollSpec, /composerLayout\.footerHeight\)\.toBe\(145\.5\)/);
  assert.match(chatScrollSpec, /composerLayout\.controlHeights\)\.toEqual\(\[44, 44, 44\]\)/);
  assert.match(chatScrollSpec, /composerLayout\.sendFontSize\)\.toBe\(composerLayout\.inputFontSize\)/);
  assert.match(roomLayoutSpec, /parseConfiguredUiCapacity\(\)/);
  assert.match(coreSpec, /assertE2ENickname/);
  assert.match(chatScrollSpec, /assertE2ENickname/);
  assert.match(roomLayoutSpec, /assertE2ENickname/);
  const profileDisplayNames = profileConfiguration.selectionOrder
    .map(name => profileConfiguration.profiles[name].displayName);
  const executableProfileRows = runbook.split(/\r?\n/).filter(line =>
    profileDisplayNames.some(name => line.startsWith(`| ${name} |`))
  );
  assert.equal(executableProfileRows.length, profileConfiguration.selectionOrder.length,
    'The profile summary table must contain one row per configured profile.');
  for (const profileName of profileConfiguration.selectionOrder) {
    const displayName = profileConfiguration.profiles[profileName].displayName;
    assert.ok(executableProfileRows.some(row => row.startsWith(`| ${displayName} |`)),
      `The profile summary must include ${displayName}.`);
  }
  assert.equal(executableProfileRows.length, profileConfiguration.selectionOrder.length,
    'Profile scope rows must not be duplicated elsewhere in the runbook.');

  const profiles = profileConfiguration.selectionOrder.map(name => {
    const configuration = profileConfiguration.profiles[name];
    return {
      name,
      counts: configuration.playerCounts,
      replay: configuration.replayPlayerCounts,
      capacity: configuration.uiCapacity,
      layoutMode: configuration.roomLayoutMode,
      phaseProfile: configuration.phaseProfile,
      chatScroll: configuration.runChatScroll,
      messages: configuration.chatMessageCount,
      nightTheme: configuration.verifyNightTheme,
      deadBadge: configuration.verifyNightDeadBadge,
      screenshots: configuration.captureScreenshots,
      coreVideo: configuration.captureCoreVideo,
      video: configuration.captureVideo,
      extended: configuration.runExtendedScenarios,
      trace: configuration.trace,
      coreTimeoutMs: configuration.coreTimeoutMs,
      maxRunIdLength: configuration.maxRunIdLength
    };
  });

  try {
    for (const expected of profiles) {
      process.env.E2E_PROFILE = expected.name;
      delete process.env.ROOM_LAYOUT_MODE;
      delete process.env.E2E_RUN_ID;
      const profile = await import(`../e2e/e2e-profile.js?qa-profile=${expected.name}`);
      assert.equal(profile.E2E_PROFILE, expected.name);
      assert.equal(profile.BASE_E2E_PROFILE, profileConfiguration.profiles[expected.name].baseProfile);
      assert.deepEqual(profile.representativeItems([1, 2, 3]),
        profile.BASE_E2E_PROFILE === 'full' ? [1, 2, 3] : [1, 2]);
      assert.deepEqual(profile.parseConfiguredPlayerCounts(), expected.counts);
      assert.deepEqual(profile.PROFILE_CONFIG.replayPlayerCounts, expected.replay);
      assert.equal(profile.PROFILE_CONFIG.uiCapacity, expected.capacity);
      assert.equal(profile.PROFILE_CONFIG.coreTimeoutMs, expected.coreTimeoutMs);
      assert.equal(profile.PROFILE_CONFIG.phaseProfile, expected.phaseProfile);
      assert.equal(profile.PROFILE_CONFIG.roomLayoutMode, expected.layoutMode);
      assert.equal(profile.PROFILE_CONFIG.maxRunIdLength, expected.maxRunIdLength);
      assert.equal(profile.E2E_RUN_ID_MAX_LENGTH, expected.maxRunIdLength);
      assert.ok(profile.E2E_RUN_ID.length <= expected.maxRunIdLength);
      assert.equal(profile.resolveE2ERunId('r2609291735'), 'r2609291735');
      assert.equal(
        profile.resolveE2ERunId('x'.repeat(expected.maxRunIdLength)).length,
        expected.maxRunIdLength
      );
      assert.equal(profile.assertE2ENickname('PW-safe-1'), 'PW-safe-1');
      const maximumScenarioNickname = `PWth6-${'x'.repeat(expected.maxRunIdLength)}-1`;
      assert.equal(profile.assertE2ENickname(maximumScenarioNickname), maximumScenarioNickname);
      assert.throws(
        () => profile.resolveE2ERunId('x'.repeat(expected.maxRunIdLength + 1)),
        new RegExp(`at most ${expected.maxRunIdLength} characters`)
      );
      assert.throws(
        () => profile.resolveE2ERunId('bad run id'),
        /start with a letter or digit/
      );
      assert.throws(
        () => profile.assertE2ENickname('x'.repeat(31)),
        /1-30 characters/
      );
      assert.equal(profile.ROOM_LAYOUT_MODE, expected.layoutMode);
      assert.equal(profile.usesCenteredRoomLayout(), expected.layoutMode === 'centered');
      assert.equal(profile.FULL_TIMING_ASSERTIONS, expected.phaseProfile === 'production');
      assert.equal(profile.PROFILE_CONFIG.runChatScroll, expected.chatScroll);
      assert.equal(profile.PROFILE_CONFIG.chatMessageCount, expected.messages);
      assert.equal(profile.shouldVerifyNightTheme(), expected.nightTheme);
      assert.equal(profile.shouldVerifyNightDeadBadge(), expected.deadBadge);
      assert.equal(profile.shouldCaptureScreenshots(), expected.screenshots);
      assert.equal(profile.shouldCaptureCoreGameplayVideo(), expected.coreVideo);
      assert.equal(profile.shouldCaptureVideo(), expected.video);
      assert.equal(profile.PROFILE_CONFIG.runExtendedScenarios, expected.extended);
      assert.equal(profile.PROFILE_CONFIG.trace, expected.trace);
      assert.deepEqual(
        expected.counts.filter(count => profile.shouldReplayPlayerCount(count)),
        expected.replay
      );
      assert.deepEqual(profile.parseConfiguredPlayerCounts(String(expected.counts[0])),
        [expected.counts[0]]);
      assert.equal(profile.parseConfiguredUiCapacity(String(expected.capacity)), expected.capacity);
      assert.equal(profile.parseConfiguredUiCapacity(''), expected.capacity);
      assert.throws(() => profile.parseConfiguredUiCapacity('3'), /integer from 4 through 8/);
      assert.throws(() => profile.parseConfiguredUiCapacity('8.5'), /integer from 4 through 8/);
      assert.throws(() => profile.parseConfiguredUiCapacity('invalid'), /integer from 4 through 8/);
      assert.throws(() => profile.parseConfiguredPlayerCounts('9'), /integers from 4 through 8/);
      assert.throws(() => profile.parseConfiguredPlayerCounts(`${expected.counts[0]},${expected.counts[0]}`), /duplicate player counts/);
      const outsideCount = [4, 5, 6, 7, 8].find(count => !expected.counts.includes(count));
      if (outsideCount) {
        assert.throws(() => profile.parseConfiguredPlayerCounts(String(outsideCount)),
          /subset/);
      }
    }
    const profile = await import('../e2e/e2e-profile.js?qa-profile=invalid-check');
    assert.throws(() => profile.resolveE2EProfile(''), /selected explicitly/);
    assert.throws(() => profile.resolveE2EProfile('unknown'), /selected explicitly/);
  } finally {
    if (previousProfile === undefined) {
      delete process.env.E2E_PROFILE;
    } else {
      process.env.E2E_PROFILE = previousProfile;
    }
    if (previousRoomLayoutMode === undefined) {
      delete process.env.ROOM_LAYOUT_MODE;
    } else {
      process.env.ROOM_LAYOUT_MODE = previousRoomLayoutMode;
    }
    if (previousRunId === undefined) {
      delete process.env.E2E_RUN_ID;
    } else {
      process.env.E2E_RUN_ID = previousRunId;
    }
  }
});

test('game QA profiles share orphan-safe server startup and cleanup', async () => {
  const runbook = await readFile(
    new URL('../../docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md', import.meta.url),
    'utf8'
  );
  const qaCommonModule = await readFile(
    new URL('../../scripts/qa/QA.Common.psm1', import.meta.url),
    'utf8'
  );
  const qaCommonValidator = await readFile(
    new URL('../../scripts/qa/Validate-QACommon.ps1', import.meta.url),
    'utf8'
  );
  const profileSource = await readFile(new URL('../e2e/e2e-profile.js', import.meta.url), 'utf8');
  const lifecycleStart = runbook.indexOf('### 3.1 Prepare the Test Environment');
  const lifecycleEnd = runbook.indexOf('### 3.5 Delete Test Accounts After the Run');
  assert.notEqual(lifecycleStart, -1);
  assert.notEqual(lifecycleEnd, -1);
  const lifecycle = runbook.slice(lifecycleStart, lifecycleEnd);

  assert.match(lifecycle, /Smoke, Regression, and Full all use this same server lifecycle/);
  assert.match(lifecycle, /Use `test\/e2e\/qa-profiles\.json` for profile-specific counts, timing, screenshots,/);
  assert.match(lifecycle, /server-startup-events\.jsonl/);
  assert.match(lifecycle, /Write-QAServerStartupDiagnostic -Event 'health-poll'/);
  assert.match(lifecycle, /-RedirectStandardError \$startupStderrPath\s*\n\s*\$startedServer = \$true/);
  assert.match(lifecycle, /Start-Process @qaServerStartOptions/);
  assert.match(qaCommonModule, /PassThru = \$true/);
  assert.match(lifecycle, /\$startedServer = \$true[\s\S]*?\$launcherStartTime = \$appProcess\.StartTime/);
  assert.match(lifecycle, /Get-QAObservedServerProcessStatus/);
  assert.match(lifecycle, /remainingOwnedProcessIds/);
  assert.match(lifecycle, /ElapsedSeconds =/);
  assert.match(lifecycle, /StdoutBytes =/);
  assert.match(lifecycle, /StderrBytes =/);
  assert.match(qaCommonModule, /function Get-QAOwnedProcessTree/);
  assert.match(qaCommonModule, /function Write-QAJsonLine/);
  assert.match(qaCommonModule, /qa-console\.log/);
  assert.match(qaCommonValidator, /consoleAppendRejected/);
  assert.match(qaCommonValidator, /reused\/mismatched root PID/);
  assert.match(runbook, /Keep each console\/transcript log single-writer[\s\S]*separate qa-runner-events\.jsonl/);
  const profileConfiguration = JSON.parse(await readFile(
    new URL('../e2e/qa-profiles.json', import.meta.url),
    'utf8'
  ));
  const profileConfigurationModule = await readFile(
    new URL('../e2e/qa-profile-config.js', import.meta.url),
    'utf8'
  );
  assert.match(profileSource, /PROFILE_DEFINITIONS\s*\}\s*from '\.\/qa-profile-config\.js'/);
  assert.match(profileConfigurationModule, /readFileSync\([\s\S]*qa-profiles\.json/);
  assert.deepEqual(
    Object.keys(profileConfiguration.profiles).sort(),
    [...profileConfiguration.selectionOrder].sort(),
    'Every profile definition must be included in the configured selection order.'
  );
  assert.match(lifecycle, /Starting MafiagameApplication using \.\* with PID/);
  assert.match(lifecycle, /taskkill\.exe \/PID \$appProcess\.Id \/T \/F/);
  assert.doesNotMatch(lifecycle, /launcherTreeTerminationConfirmed/);
  assert.match(lifecycle, /Stop-Process -Id \$qaApplicationProcessId/);
  assert.match(lifecycle, /QA server cleanup PASS/);
  assert.doesNotMatch(lifecycle, /\$null -eq \$qaApplicationProcessId -and -not \$launcherTreeTerminationConfirmed/,
    'A taskkill error must not override verified post-cleanup process and port checks.');
  assert.doesNotMatch(lifecycle, /if \(\$launcherTreeExitCode -ne 0\)/,
    'The taskkill result is diagnostic; final process-tree and listener state decide cleanup.');
  assert.match(lifecycle, /temporarily use `Continue`, capture the/);
  assert.match(lifecycle, /Judge[\s\S]*?by its exit code and structured per-case JSON/);
  const coreStart = lifecycle.indexOf("$env:PLAYWRIGHT_OUTPUT_STAGE = 'core'");
  const uiStart = lifecycle.indexOf("$env:PLAYWRIGHT_OUTPUT_STAGE = 'ui'", coreStart + 1);
  const cleanupStart = lifecycle.indexOf('# Stop the QA-owned cmd/Gradle process tree too;');
  const cleanupWaitStart = lifecycle.indexOf('$cleanupDeadline = (Get-Date).AddSeconds(10)', cleanupStart);
  assert.ok(coreStart !== -1 && uiStart > coreStart, 'Core and UI invocations must be present separately.');
  assert.ok(cleanupStart !== -1 && cleanupWaitStart > cleanupStart, 'The launcher cleanup and final wait must be present.');

  const coreInvocation = lifecycle.slice(coreStart, uiStart);
  const uiInvocation = lifecycle.slice(uiStart, cleanupStart);
  const launcherCleanup = lifecycle.slice(cleanupStart, cleanupWaitStart);
  for (const [name, invocation, command] of [
    ['Core', coreInvocation, /& \$qaNpmCommand run test:e2e/],
    ['UI', uiInvocation, /& \$qaNpmCommand run test:e2e:ui/],
    ['launcher cleanup', launcherCleanup, /\$launcherTreeOutput = @\(& taskkill\.exe/]
  ]) {
    assert.match(invocation, /\$savedNativeErrorActionPreference = \$ErrorActionPreference/,
      `${name} must save the caller's native error policy.`);
    assert.match(invocation, /\$ErrorActionPreference = 'Continue'/,
      `${name} must allow native stderr without aborting cleanup.`);
    assert.match(invocation, command, `${name} native command must be present.`);
    assert.match(invocation, /\$LASTEXITCODE/,
      `${name} must capture the native exit code.`);
    assert.match(invocation, /finally\s*\{[\s\S]*?\$ErrorActionPreference = \$savedNativeErrorActionPreference/,
      `${name} must restore the caller's native error policy.`);
  }
});

test('all QA profiles gate release coverage on current Java and JavaScript artifacts', async () => {
  const runbook = await readFile(
    new URL('../../docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md', import.meta.url),
    'utf8'
  );
  const javaRunner = await readFile(new URL('../../scripts/qa/Invoke-JavaStage.ps1', import.meta.url), 'utf8');
  const profileSource = await readFile(new URL('../e2e/e2e-profile.js', import.meta.url), 'utf8');
  const preflightStart = runbook.indexOf('## 0. Environment Preflight');
  const javaStart = runbook.indexOf('## 1. Java Tests');
  const javascriptStart = runbook.indexOf('## 2. JavaScript Tests');
  const coverageStart = runbook.indexOf('### 0.1.2-beta Shared Release-Coverage Checks');
  const coverageEnd = runbook.indexOf('| Release report item', coverageStart);
  assert.ok(preflightStart !== -1 && javaStart > preflightStart && javascriptStart > javaStart && coverageStart > javascriptStart);
  assert.ok(coverageEnd > coverageStart);
  const preflight = runbook.slice(preflightStart, javaStart);
  assert.match(preflight, /Get-QAOwnedProcessTree/);
  assert.match(preflight, /java-process-preflight\.json/);
  assert.match(runbook.slice(javaStart, javascriptStart), /-PreflightProcessId \$javaProcessTrackingPreflightProcessId/);
  assert.match(javaRunner, /Java process-tree preflight belongs to a different PowerShell process instance/);
  assert.match(javaRunner, /Get-QAProcessInventory -ProcessId \$PID/);
  assert.match(javaRunner, /Get-QAGradleLaunch/);
  assert.match(javaRunner, /failFast = false/);
  assert.doesNotMatch(javaRunner, /failFast = true/);
  const coverage = runbook.slice(coverageStart, coverageEnd);

  assert.match(coverage, /\$javaStage\.Status -ne 'PASS'/);
  assert.match(coverage, /\$releaseCoverageStatus = 'BLOCKED'/);
  assert.match(coverage, /Java suite did not complete PASS/);
  assert.match(coverage, /Current-run JavaScript TAP output was missing, stale, or incomplete/);
  assert.match(coverage, /\$releaseJavaScriptTapComplete = \$true/);
  assert.match(coverage, /\$tapPlanMatches\.Count -ne 1/);
  assert.match(coverage, /\$tapPlannedResultCount -ne \$tapResultCount/);
  assert.match(coverage, /node scripts\/qa\/verify-release-coverage\.mjs/);
  assert.match(coverage, /\$releaseCoverageStatus = if \(\$releaseCoverageExitCode -eq 0\) \{ 'PASS' \} else \{ 'FAIL' \}/);
  assert.match(coverage, /new `E2E_RUN_ID`/);
  assert.match(coverage, /A later `PASS` must not overwrite the initial `BLOCKED` record/);
  assert.doesNotMatch(coverage, /\$e2eProfile\s+-eq\s+'(?:smoke|regression|full)'/);
  const javaGate = coverage.slice(coverage.indexOf("if ($null -eq $javaStage"), coverage.indexOf("} elseif ($null -eq $javaScriptTestExitCode"));
  assert.doesNotMatch(javaGate, /verify-release-coverage\.mjs/);
  assert.match(runbook.slice(0, coverageStart), /\$releaseCoverageExitCode = \$null/);
  assert.match(runbook, /Smoke, Regression, and Full use the same Java runner and JavaScript test files from the shared execution list above/);
  const profileConfiguration = JSON.parse(await readFile(
    new URL('../e2e/qa-profiles.json', import.meta.url),
    'utf8'
  ));
  const profileConfigurationModule = await readFile(
    new URL('../e2e/qa-profile-config.js', import.meta.url),
    'utf8'
  );
  assert.match(profileSource, /PROFILE_DEFINITIONS\s*\}\s*from '\.\/qa-profile-config\.js'/);
  assert.match(profileConfigurationModule, /readFileSync\([\s\S]*qa-profiles\.json/);
  assert.deepEqual(
    Object.keys(profileConfiguration.profiles).sort(),
    [...profileConfiguration.selectionOrder].sort(),
    'Every profile definition must be included in the configured selection order.'
  );
});

test('every QA profile uses native browser recording without a machine-display fallback', async () => {
  const runbook = await readFile(new URL('../../docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md', import.meta.url), 'utf8');
  const recorder = await readFile(new URL('../e2e/page-video.js', import.meta.url), 'utf8');
  assert.match(runbook, /Resolve-QADatabaseClient -ProjectPath/);
  assert.doesNotMatch(runbook, /gdigrab|desktop-recorder|ffmpegCommand|ffprobeCommand/);
  assert.match(recorder, /recordVideo/);
  assert.match(recorder, /page\.video\(\)/);
  assert.doesNotMatch(recorder, /getDisplayMedia|child_process/);
  for (const name of ['mafia-mvp', 'room-layout', 'chat-scroll']) {
    const source = await readFile(new URL('../e2e/' + name + '.spec.js', import.meta.url), 'utf8');
    assert.match(source, /startPageVideoRecorder/);
    assert.match(source, /pageVideoContextOptions/);
  }
});
