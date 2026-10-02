import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('E2E scopes and the three QA profiles are isolated', async () => {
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
  const coreSpec = await readFile(new URL('../e2e/mafia-mvp.spec.js', import.meta.url), 'utf8');
  const outputPathSource = await readFile(new URL('../e2e/test-output-path.js', import.meta.url), 'utf8');
  const roomLayoutSpec = await readFile(new URL('../e2e/room-layout.spec.js', import.meta.url), 'utf8');
  const appCss = await readFile(
    new URL('../../src/main/resources/static/css/app.css', import.meta.url),
    'utf8'
  );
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
  const workerProbeSource = await readFile(new URL('../../scripts/qa/worker-probe.cjs', import.meta.url), 'utf8');
  const workerProbeChildSource = await readFile(new URL('../../scripts/qa/worker-probe-child.cjs', import.meta.url), 'utf8');
  const powershellDefaults = runbook.match(/\$profileDefaults = @\{([\s\S]*?)\n\}/)?.[1];
  const jsRunbookSection = runbook.match(
    /## 2\. JavaScript Tests([\s\S]*?)## 3\. Playwright E2E Tests/
  )?.[1];
  const preflightSection = runbook.match(
    /## 0\. Environment Preflight([\s\S]*?)## 1\. Java Tests/
  )?.[1];
  const e2eRunbookSection = runbook.match(
    /## 3\. Playwright E2E Tests([\s\S]*?)## 4\. MVP Validation Scope/
  )?.[1];
  const javascriptTestFiles = [
    'test/js/stomp-client.test.js',
    'test/js/room-list.test.js',
    'test/js/chat.test.js',
    'test/js/e2e-profile.test.js',
    'test/js/qa-worker-probe.test.js'
  ];

  assert.ok(powershellDefaults, 'QA script must define profile defaults.');
  assert.ok(jsRunbookSection, 'QA script must include the JavaScript test section.');
  assert.ok(preflightSection, 'QA script must define the shared environment preflight.');
  assert.ok(e2eRunbookSection, 'QA script must define the shared game E2E lifecycle.');
  assert.match(preflightSection, /SPRING_DATASOURCE_URL/);
  assert.match(preflightSection, /SELECT 1/);
  assert.match(preflightSection, /--skip-ssl/);
  assert.match(preflightSection, /MYSQL_PWD/);
  assert.match(runbook, /\$projectPath = \(Resolve-Path -LiteralPath '\.'\)\.Path/);
  assert.match(runbook, /requiredProjectFiles = @\('gradlew\.bat', 'build\.gradle'/);
  assert.match(runbook, /Set-Location -LiteralPath \$projectPath/);
  assert.match(runbook, /\$env:E2E_OUTPUT_DATE = \$testOutputDate/);
  assert.match(outputPathSource, /process\.env\.E2E_OUTPUT_DATE/);
  assert.doesNotMatch(runbook, /\$mvpDocument\s*=/,
    'The QA runbook must not depend on the removed standalone MVP document path.');
  assert.match(runbook, /Use this runbook's Section 4 as the current MVP validation baseline/);
  assert.match(coreSpec, /shouldCaptureCoreGameplayVideo\(\)/);
  assert.match(coreSpec, /requestVideoFrameCallback/);
  assert.match(coreSpec, /core-video-validation\.json/);
  assert.match(runbook, /gameplayVideoValidationPath/);
  assert.match(runbook, /gameplayVideoDecodedFrameValid/);
  assert.match(runbook, /Full additionally requires continuous desktop progress capture and start\/end screenshots/);
  assert.match(runbook, /ffprobeCommand/);
  assert.match(runbook, /Full-profile progress MP4, start\/end screenshot, and recorder-log paths/);
  assert.match(runbook, /\$requiredSuiteExitCodes = \[ordered\]@\{/);
  assert.match(runbook, /\$qaFinalVerdict = 'PASS'/);
  const profileDefaultsStart = runbook.indexOf('$profileDefaults = @{');
  const profileConfirmationIndex = runbook.indexOf("Read-Host 'Start this QA scenario now?");
  assert.notEqual(profileDefaultsStart, -1, 'QA script must define defaults for each profile.');
  assert.notEqual(profileConfirmationIndex, -1, 'QA script must confirm profile execution.');
  const profileConfiguration = runbook.slice(profileDefaultsStart, profileConfirmationIndex);
  assert.match(profileConfiguration, /PLAYER_COUNTS repeats/);
  assert.match(profileConfiguration, /outside the \$e2eProfile profile/);
  assert.match(profileConfiguration, /A complete Full QA run requires PLAYER_COUNTS/);
  assert.match(profileConfiguration, /E2E_CAPACITY must be an integer from 4 through 8/);
  assert.match(profileConfiguration, /\$maxE2ERunIdLength = 22/);
  assert.match(profileConfiguration, /E2E_RUN_ID must be at most \$maxE2ERunIdLength characters/);
  assert.match(runbook, /Resolve-Path -LiteralPath \$qaJavaTempPath/);
  assert.ok(profileDefaultsStart < profileConfirmationIndex,
    'Profile values must be validated before the user confirms the run.');
  assert.ok(profileConfirmationIndex < runbook.indexOf('## 0. Environment Preflight'),
    'Profile confirmation and validation must precede DB and test preflight.');
  const coreSuiteExitIndex = runbook.indexOf('Playwright core suite exited with code $e2eExitCode.');
  const videoGateIndex = runbook.indexOf('$gameplayVideoState = if ($e2eEnabled)');
  const uiSuiteStartIndex = runbook.indexOf("$env:PLAYWRIGHT_OUTPUT_STAGE = 'ui'", coreSuiteExitIndex);
  assert.ok(coreSuiteExitIndex < videoGateIndex && videoGateIndex < uiSuiteStartIndex,
    'PowerShell must validate finalized core WEBM evidence before the UI suite starts.');
  assert.match(runbook, /same read-only probe in an authorized execution context/);
  assert.match(runbook, /netstat\.exe -ano/);
  assert.match(preflightSection, /Import-Module \$qaCommonModulePath -Force/);
  assert.match(preflightSection, /New-QAWorkerProbeScript -Path/);
  assert.match(preflightSection, /Test-QAUtf8BomScript -Path/);
  assert.match(preflightSection, /& \$qaWorkerProbeScriptPath/);
  assert.doesNotMatch(preflightSection, /node\s+-e/);
  assert.doesNotMatch(preflightSection, /fork\(process\.argv\[1\]/);
  assert.match(qaCommonModule, /function Write-QAUtf8BomScript/);
  assert.match(qaCommonModule, /System\.Text\.UTF8Encoding\]::new\(\$true\)/);
  assert.match(qaCommonModule, /0xEF -or \$bytes\[1\] -ne 0xBB -or \$bytes\[2\] -ne 0xBF/);
  assert.match(qaCommonModule, /Parser\]::ParseFile/);
  assert.match(qaCommonModule, /Refusing to reuse an existing PowerShell script/);
  assert.match(qaCommonModule, /Invoke-QAWorkerProbe -ProjectPath \$ProjectPath/);
  assert.match(workerProbeSource, /fork\(resolvedModulePath, args\.map\(String\), forkOptions\)/);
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
  const wrapperWriteIndex = preflightSection.indexOf('New-QAWorkerProbeScript -Path');
  const wrapperParserIndex = preflightSection.indexOf('Test-QAUtf8BomScript -Path $qaWorkerProbeScriptPath');
  const probeInvocationIndex = preflightSection.indexOf('& $qaWorkerProbeScriptPath');
  const datasourcePreflightIndex = runbook.indexOf('$effectiveDataSourceUrl');
  const javaTestIndex = runbook.indexOf('## 1. Java Tests');
  assert.ok(moduleBomCheckIndex >= 0 && moduleParserCheckIndex > moduleBomCheckIndex
    && moduleImportIndex > moduleParserCheckIndex && wrapperWriteIndex > moduleImportIndex
    && wrapperParserIndex > wrapperWriteIndex && probeInvocationIndex > wrapperParserIndex,
  'Every profile must BOM-check and parse the common module before import, then write/parse the temporary wrapper before the shared probe.');
  assert.ok(probeInvocationIndex < datasourcePreflightIndex && datasourcePreflightIndex < javaTestIndex,
    'A worker-probe failure must stop the run before DB preflight and all test suites.');
  assert.ok(runbook.indexOf('[QA_PROGRESS] Full desktop recording started before preflight:')
    < runbook.indexOf('## 0. Environment Preflight'),
  'Full desktop capture must start before the BOM/parser/probe gate.');
  assert.ok(
    runbook.indexOf('## 0. Environment Preflight') < runbook.indexOf('## 1. Java Tests'),
    'The Playwright fork probe must run before any test command.'
  );
  assert.match(e2eRunbookSection, /Smoke, Regression, and Full all call the\s+same BOM writer\/parser and worker-probe helper/);
  assert.match(e2eRunbookSection, /both[\s\S]*e2eEnabled[\s\S]*playwrightWorkerAvailable/);
  assert.match(e2eRunbookSection, /script write\/parser\/probe failure/);
  assert.match(e2eRunbookSection, /NOT RUN`\/`NOT STARTED/);
  assert.match(packageJson.scripts['test:js'], /--test-isolation=none/);
  assert.match(jsRunbookSection, /node --test --test-isolation=none/);
  assert.match(jsRunbookSection, /optimized lobby room-card flow/i);
  assert.match(jsRunbookSection, /used by all three QA profiles/);
  for (const file of javascriptTestFiles) {
    assert.ok(packageJson.scripts['test:js'].includes(file), `${file} must run from package.json.`);
    assert.ok(jsRunbookSection.includes(file), `${file} must run from the QA script.`);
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
    'RoomPresenceServiceTest.lobbySnapshotStillSynchronizesCurrentCountsAfterIncrementalBroadcasts',
    'RoomPresenceServiceTest.staleRoomCountBroadcastDoesNotOverwriteTheLatestPresenceCount',
    'RoomPresenceServiceTest.lobbySnapshotIsDeliveredBeforeAnyNewerIncrementalRoomCount',
    'RoomPresenceServiceTest.stalledLobbySnapshotDoesNotBlockPresenceWrites',
    'RoomPresenceServiceTest.lobbyCountWorkerContinuesWhileBothMaintenanceWorkersAreBlocked',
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
    roomLayoutSpec.includes("await expect(profileStats.nth(3).locator('.d-flex > strong')).toHaveText('1000 XP');"),
    'Room-layout E2E must check the initial profile experience.'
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
  assert.match(roomLayoutSpec, /#roomSplitter'\)\)\.toBeHidden\(\)/);
  assert.match(roomLayoutSpec, /data-life-status="alive"/);
  assert.match(roomLayoutSpec, /mobilePositions\.chatY\)\.toBeLessThan\(mobilePositions\.leftY\)/);
  assert.match(roomLayoutSpec, /nameGridColumn\)\.toBe\('2 \/ -1'\)/);
  assert.match(roomLayoutSpec, /statusMemoTopDifference\)\.toBeLessThanOrEqual\(2\)/);
  assert.match(roomLayoutSpec, /statusMemoTopDifference\)\.toBeGreaterThan\(2\)/);
  assert.match(roomLayoutSpec, /mobile-role-assignment-status/);
  assert.match(roomLayoutSpec, /async function expectChatComposerLayout\(/);
  assert.match(roomLayoutSpec, /footerHeight: 51,[\s\S]*?controlHeight: 36,[\s\S]*?fontSize: '12px'/);
  assert.match(roomLayoutSpec, /footerHeight: 55,[\s\S]*?controlHeight: 40,[\s\S]*?fontSize: '16px'/);
  assert.match(roomLayoutSpec, /#gameRolePanel \.game-role-caption/);
  assert.match(roomLayoutSpec, /#gameRolePanel \.alert-warning/);
  assert.match(roomLayoutSpec, /shouldCapturePatchNotesScreenshots\(\)/);
  assert.match(roomLayoutSpec, /patch-notes-summary-desktop/);
  assert.match(roomLayoutSpec, /patch-notes-summary-mobile/);
  assert.match(roomLayoutSpec, /desktopFooterLayout\.direction\)\.toBe\('row'\)/);
  assert.match(roomLayoutSpec, /mobileLayout\.footerDirection\)\.toBe\('column'\)/);
  assert.match(roomLayoutSpec, /mobileLayout\.actions\.alignSelf\)\.toBe\('flex-end'\)/);
  assert.match(roomLayoutSpec, /mobileLayout\.actions\.flexWrap\)\.toBe\('nowrap'\)/);
  assert.match(roomLayoutSpec, /mobileLayout\.actions\.top\)\.toBeGreaterThanOrEqual\(mobileLayout\.checkbox\.bottom\)/);
  assert.match(roomLayoutSpec, /mobileLayout\.actions\.rightInset\)/);
  assert.match(roomLayoutSpec, /mobileLayout\.actions\.bottomInset\)/);
  assert.match(roomLayoutSpec, /for \(const button of mobileLayout\.buttons\)/);
  assert.match(appCss,
    /\.patch-notes-modal:not\(\.patch-notes-detail-modal\) \.patch-notes-footer\s*\{\s*align-items:\s*flex-start;\s*flex-direction:\s*column;/);
  assert.match(appCss,
    /\.patch-notes-modal:not\(\.patch-notes-detail-modal\) \.patch-notes-footer-actions\s*\{\s*align-self:\s*flex-end;\s*flex-wrap:\s*nowrap;/);
  assert.match(roomLayoutSpec, /buildGradleSource\.match\(\/\^version/);
  assert.match(roomListTests,
    /patch notes summary shows the current release notes once and keeps history in the detailed view/);
  assert.match(roomListTests, /currentPatchNotesSummary/);
  assert.match(roomListTests, /summaryContent\.textContent\.includes\(currentPatchNotesVersion\)/);
  assert.doesNotMatch(roomLayoutSpec, /test\.skip\(/);
  assert.match(roomLayoutSpec, /async function dragRoomSplitter\(/);
  assert.match(roomLayoutSpec, /splitter\.scrollIntoViewIfNeeded\(\)/);
  assert.match(roomLayoutSpec, /splitter\.hover\(\)/);
  assert.match(roomLayoutSpec, /page\.mouse\.move\(/);
  assert.match(roomLayoutSpec, /resizedSplitWidth\)\.toBe\(68\)/);
  assert.match(roomLayoutSpec, /minSplitWidth\)\.toBe\(38\)/);
  assert.match(coreSpec, /const roleModal = page\.locator\('#gameRoleModal'\)/);
  assert.match(coreSpec, /await expect\(roleModal\)\.toBeHidden\(\)/);
  assert.match(coreSpec, /const ownRoleCard = page\.locator\('#memberGrid \.member\.is-role-details'\)/);
  assert.match(coreSpec, /await ownRoleCard\.click\(\)/);
  assert.match(coreSpec, /const postExecutionNightOccurrence = traces\[0\]\.gameStates\s*\.filter\(state => state\.phase === 'NIGHT'\)\s*\.length/);
  assert.match(coreSpec, /const nextDayDiscussionOccurrence = traces\[0\]\.gameStates\s*\.filter\(state => state\.phase === 'DAY_DISCUSSION'\)\s*\.length/);
  assert.match(coreSpec, /roleModalsReady = Promise\.all\(pages\.map\(async page =>/);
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
  assert.match(chatClientTests, /room detail splitter ignores keyboard resizing in stacked mobile layout/);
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
  assert.match(runbook, /62\. The chat header remains `채팅`/);
  assert.match(runbook, /63\. Participant cards update the existing target selector/);
  assert.match(runbook, /64\. At 390px, chat precedes the participant\/game column/);
  assert.match(runbook, /65\. The game-room splitter supports bounded pointer and keyboard resizing/);
  assert.match(runbook, /66\. During `ROLE_ASSIGNMENT`, the private role modal appears/);
  assert.match(runbook, /67\. The role modal presents the assigned role under `당신의 직업`/);
  assert.match(runbook, /68\. Every QA profile checks the compact chat composer/);
  assert.match(runbook, /69\. Every QA profile checks that the patch-note summary matches the current Gradle release/);
  assert.doesNotMatch(runbook, /rating-derived|friend-invite, help, and host-only room settings buttons appear in order/);
  assert.doesNotMatch(runbook, /does not execute game MVP items 1[–-]54/);
  assert.match(chatScrollSpec, /test\.skip\(!PROFILE_CONFIG\.runChatScroll/);
  assert.match(chatScrollSpec, /index <= PROFILE_CONFIG\.chatMessageCount/);
  assert.match(chatScrollSpec, /composerLayout\.footerHeight\)\.toBe\(51\)/);
  assert.match(chatScrollSpec, /composerLayout\.controlHeights\)\.toEqual\(\[36, 36, 36\]\)/);
  assert.match(chatScrollSpec, /composerLayout\.sendFontSize\)\.toBe\(composerLayout\.inputFontSize\)/);
  assert.match(roomLayoutSpec, /parseConfiguredUiCapacity\(\)/);
  assert.match(coreSpec, /assertE2ENickname/);
  assert.match(chatScrollSpec, /assertE2ENickname/);
  assert.match(roomLayoutSpec, /assertE2ENickname/);
  const executableProfileRows = runbook.split(/\r?\n/).filter(line =>
    /^\| (Smoke|Regression|Full) \|/.test(line)
    && /the dead badge in server-reported NIGHT/.test(line)
  );
  assert.equal(executableProfileRows.length, 3,
    'Smoke, Regression, and Full scope rows must all include the night-theme and server-NIGHT dead-badge checks.');
  assert.ok(executableProfileRows.every(line => /desktop\/mobile night-theme transitions/.test(line)),
    'Every profile must run the responsive night-theme transition checks.');

  const profiles = [
    {
      name: 'smoke', counts: [4], replay: [], capacity: 5,
      short: true, chatScroll: false, messages: 30, nightTheme: true, deadBadge: true,
      screenshots: false, patchNotesScreenshots: true, coreVideo: true, video: false, extended: false,
      trace: 'retain-on-failure', coreTimeoutMs: 5 * 60 * 1000, maxRunIdLength: 22
    },
    {
      name: 'regression', counts: [4, 6, 8], replay: [4], capacity: 5,
      short: true, chatScroll: true, messages: 30, nightTheme: true, deadBadge: true,
      screenshots: true, patchNotesScreenshots: true, coreVideo: true, video: false, extended: false,
      trace: 'retain-on-failure', coreTimeoutMs: 12 * 60 * 1000, maxRunIdLength: 22
    },
    {
      name: 'full', counts: [4, 5, 6, 7, 8], replay: [4, 5, 6, 7, 8], capacity: 8,
      short: false, chatScroll: true, messages: 210, nightTheme: true, deadBadge: true,
      screenshots: true, patchNotesScreenshots: true, coreVideo: true, video: true, extended: true,
      trace: 'on', coreTimeoutMs: 20 * 60 * 1000, maxRunIdLength: 22
    }
  ];

  try {
    for (const expected of profiles) {
      const phaseProfile = expected.short ? 'short' : 'production';
      const defaultLine = `${expected.name} = @{ playerCounts = '${expected.counts.join(',')}'; uiCapacity = ${expected.capacity}; phaseProfile = '${phaseProfile}'; roomLayoutMode = 'centered' }`;
      assert.ok(
        powershellDefaults.includes(defaultLine),
        `QA script defaults for ${expected.name} must match the E2E profile.`
      );

      process.env.E2E_PROFILE = expected.name;
      delete process.env.ROOM_LAYOUT_MODE;
      delete process.env.E2E_RUN_ID;
      const profile = await import(`../e2e/e2e-profile.js?qa-profile=${expected.name}`);
      assert.equal(profile.E2E_PROFILE, expected.name);
      assert.deepEqual(profile.parseConfiguredPlayerCounts(), expected.counts);
      assert.deepEqual(profile.PROFILE_CONFIG.replayPlayerCounts, expected.replay);
      assert.equal(profile.PROFILE_CONFIG.uiCapacity, expected.capacity);
      assert.equal(profile.PROFILE_CONFIG.coreTimeoutMs, expected.coreTimeoutMs);
      assert.equal(profile.PROFILE_CONFIG.phaseProfile, expected.short ? 'short' : 'production');
      assert.equal(profile.PROFILE_CONFIG.roomLayoutMode, 'centered');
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
      assert.equal(profile.assertE2ENickname(maximumScenarioNickname).length, 30);
      assert.throws(
        () => profile.assertE2ENickname(`PWth6-${'x'.repeat(expected.maxRunIdLength + 1)}-1`),
        /1-30 characters/
      );
      assert.throws(
        () => profile.resolveE2ERunId('qa-regression-20260929-172913'),
        /at most 22 characters/
      );
      assert.throws(
        () => profile.resolveE2ERunId('bad run id'),
        /start with a letter or digit/
      );
      assert.throws(
        () => profile.assertE2ENickname('x'.repeat(31)),
        /1-30 characters/
      );
      assert.equal(profile.ROOM_LAYOUT_MODE, 'centered');
      assert.equal(profile.usesCenteredRoomLayout(), true);
      assert.equal(profile.FULL_TIMING_ASSERTIONS, !expected.short);
      assert.equal(profile.PROFILE_CONFIG.runChatScroll, expected.chatScroll);
      assert.equal(profile.PROFILE_CONFIG.chatMessageCount, expected.messages);
      assert.equal(profile.shouldVerifyNightTheme(), expected.nightTheme);
      assert.equal(profile.shouldVerifyNightDeadBadge(), expected.deadBadge);
      assert.equal(profile.shouldCaptureScreenshots(), expected.screenshots);
      assert.equal(profile.PROFILE_CONFIG.capturePatchNotesScreenshots,
        expected.patchNotesScreenshots);
      assert.equal(profile.shouldCapturePatchNotesScreenshots(), expected.patchNotesScreenshots);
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
  const lifecycleStart = runbook.indexOf('### 3.1 Prepare the Test Environment');
  const lifecycleEnd = runbook.indexOf('### 3.5 Delete Test Accounts After the Run');
  assert.notEqual(lifecycleStart, -1);
  assert.notEqual(lifecycleEnd, -1);
  const lifecycle = runbook.slice(lifecycleStart, lifecycleEnd);

  assert.match(lifecycle, /Smoke, Regression, and Full all use this same server lifecycle/);
  assert.match(lifecycle, /\| Smoke \|[^\n]*\| Shared sections 3\.1–3\.4 \|/);
  assert.match(lifecycle, /\| Regression \|[^\n]*\| Shared sections 3\.1–3\.4 \|/);
  assert.match(lifecycle, /\| Full \|[^\n]*\| Shared sections 3\.1–3\.4 \|/);
  assert.match(lifecycle, /Starting MafiagameApplication using \.\* with PID/);
  assert.match(lifecycle, /taskkill\.exe \/PID \$appProcess\.Id \/T \/F/);
  assert.match(lifecycle, /\$launcherTreeTerminationConfirmed = \$true/);
  assert.match(lifecycle, /Stop-Process -Id \$qaApplicationProcessId/);
  assert.match(lifecycle, /QA server cleanup PASS/);
  assert.match(lifecycle, /temporarily use `Continue`, capture the/);
  assert.match(lifecycle, /Judge[\s\S]*?by its exit code and Playwright result summary/);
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
    ['Core', coreInvocation, /npm\.cmd run test:e2e/],
    ['UI', uiInvocation, /npm\.cmd run test:e2e:ui/],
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

test('Full QA startup prevents PowerShell policy and capture-gate silent skips', async () => {
  const runbook = await readFile(
    new URL('../../docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md', import.meta.url),
    'utf8'
  );
  const recordingSectionStart = runbook.indexOf('### Playwright gameplay WEBM evidence (required for all profiles)');
  const launcherStart = runbook.indexOf('For Full, perform profile selection, preflight (including the UTF-8 BOM/parser gate');
  const environmentStart = runbook.indexOf('\n## 0. Environment Preflight');
  const javaStart = runbook.indexOf('## 1. Java Tests');
  const permissionGuideStart = runbook.indexOf('#### Permission boundary handling');
  assert.notEqual(launcherStart, -1, 'QA runbook must explain the Full-profile PowerShell launch gate.');
  assert.notEqual(recordingSectionStart, -1, 'QA runbook must define the required gameplay and Full-profile recording evidence.');
  assert.notEqual(permissionGuideStart, -1, 'QA runbook must explain sandbox permission recovery.');
  assert.ok(recordingSectionStart < environmentStart, 'Recording instructions must precede environment preflight.');
  assert.ok(launcherStart < environmentStart, 'Full capture must start before environment preflight.');
  assert.ok(environmentStart < javaStart, 'Environment gates must precede Java tests.');

  const permissionGuide = runbook.slice(permissionGuideStart, recordingSectionStart);
  assert.match(permissionGuide, /Node `child_process\.fork` returns `EPERM`/);
  assert.match(permissionGuide, /sandbox_permissions: "require_escalated"/);
  assert.match(permissionGuide, /Win32 error 5 \/ `Access is denied`/);
  assert.match(permissionGuide, /Do not change Windows ACLs, persistent PowerShell execution policy/);
  assert.match(permissionGuide, /Do not change\s+machine-level capture permissions/);

  const startupGate = runbook.slice(launcherStart, environmentStart);
  const captureMarkerIndex = runbook.indexOf('[QA_PROGRESS] Full desktop recording started before preflight:');
  const databaseProbeIndex = runbook.indexOf("'SELECT 1;'");
  assert.notEqual(databaseProbeIndex, -1, 'The DB preflight must run an authenticated SELECT 1.');
  const javaCommandIndex = runbook.indexOf('.\\gradlew.bat test --no-daemon --rerun-tasks -x jsTest');
  const javaScriptCommandIndex = runbook.indexOf('node --test --test-isolation=none');
  const playwrightBranchIndex = runbook.indexOf('## 3. Playwright E2E Tests');
  assert.match(startupGate, /'-ExecutionPolicy', 'RemoteSigned'/);
  assert.match(startupGate, /'-NoProfile', '-NoExit', '-ExecutionPolicy', 'RemoteSigned'/,
    'The dedicated QA console must remain open so startup errors stay visible.');
  assert.match(startupGate, /-WindowStyle Maximized/);
  assert.match(startupGate, /MainWindowHandle -eq 0/);
  assert.match(startupGate, /Do not change a persistent\s+execution policy or use `Bypass`/);
  assert.match(startupGate, /Any generated or temporary `\.ps1` file[\s\S]*Write-QAUtf8BomScript/);
  assert.match(startupGate, /MainWindowTitle/);
  assert.match(startupGate, /Test-Path -LiteralPath \$progressVideoPath/);
  assert.match(startupGate, /Length -gt 0/);
  assert.match(startupGate, /\$ffmpegBin = \$env:FFMPEG_BIN/);
  assert.match(startupGate, /Join-Path \$ffmpegBin 'ffprobe\.exe'/);
  assert.match(startupGate, /PATH or FFMPEG_BIN/);
  assert.match(startupGate, /Full QA startup is BLOCKED before DB\/tests/);
  const captureToolGateStart = runbook.indexOf('if (-not $ffmpegCommand -or -not $ffprobeCommand)');
  const recorderStartInfo = runbook.indexOf('$ffmpegStartInfo = [System.Diagnostics.ProcessStartInfo]::new()');
  assert.ok(captureToolGateStart !== -1 && captureToolGateStart < recorderStartInfo,
    'Full QA must resolve both recorder tools before attempting to start capture.');
  const blockedReportStart = startupGate.indexOf('function Save-QAProgressPreflightBlockedReport');
  assert.ok(blockedReportStart !== -1 && blockedReportStart < captureToolGateStart,
    'Full QA must define its preflight-blocked report before checking recorder tools.');
  const blockedReport = startupGate.slice(blockedReportStart, captureToolGateStart);
  const captureToolGate = runbook.slice(captureToolGateStart, recorderStartInfo);
  assert.match(captureToolGate, /\$qaFinalVerdict = 'BLOCKED'/);
  assert.match(captureToolGate, /Save-QAProgressPreflightBlockedReport -Reason/);
  assert.match(blockedReport, /Java 테스트: NOT RUN/);
  assert.match(blockedReport, /JavaScript 테스트: NOT RUN/);
  assert.match(blockedReport, /Playwright\/서버\/계정 정리: NOT RUN/);
  assert.match(captureToolGate, /throw 'Full QA progress capture is BLOCKED/);
  assert.ok(captureMarkerIndex !== -1 && captureMarkerIndex < databaseProbeIndex,
    'Full desktop recording must be confirmed before the MariaDB probe.');
  assert.ok(databaseProbeIndex < javaCommandIndex && databaseProbeIndex < javaScriptCommandIndex,
    'Database preflight must precede both Java and JavaScript suites.');
  assert.ok(captureMarkerIndex < javaCommandIndex && captureMarkerIndex < javaScriptCommandIndex,
    'Full recording must be active before Java and JavaScript commands.');
  assert.ok(javaScriptCommandIndex < playwrightBranchIndex,
    'JavaScript tests must finish before the Playwright/server lifecycle.');
});
