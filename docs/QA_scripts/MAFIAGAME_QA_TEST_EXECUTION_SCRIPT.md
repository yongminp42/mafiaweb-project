# MAFIAGAME Reusable QA Test Execution Script

## Role

You are the QA engineer for the MAFIAGAME project.

Execute the project tests and validate the implementation against the MVP requirements. Produce a detailed QA report based only on actual test output, source code, and test evidence.

## Within-Attempt Failure Continuation and Self-Healing (All Profiles)

All six profiles run the shared Java and JavaScript suites, release coverage when its current-run prerequisites pass, and the functional core Playwright scenarios configured for that profile. Browser automation covers game actions, server state, permissions, synchronization, and gameplay results.

A test failure is recorded immediately but does not end the current profile attempt: continue every remaining stage whose own prerequisites are available, then finish result verification, core-video validation, cleanup, failure triage, and Korean reporting. JavaScript still runs after Java FAIL; release coverage runs only when its current-run Java and complete JavaScript TAP prerequisites are met; core Playwright runs when its own server prerequisites pass. Continue every remaining case in the started suite after its first failure, preserve the first failing case and all artifacts, and disable automatic retries. Mark only stages that could not run because of their own missing prerequisite as `BLOCKED`/`NOT RUN` with the exact reason. Later success never erases an earlier FAIL. Choices 4-6 continue the overall failure-driven session after a complete attempt's cleanup and report: diagnose, repair, run focused verification starting at the failed scope and continuing through the remaining required checks, then start a fresh complete profile attempt from the beginning. Continue until a complete selected-profile PASS or exhaustion of the single shared repair pool (8/12/20 repairs for choices 4/5/6). Do not end that session only because the cause is initially unknown, focused verification failed, the same signature returned, or progress is not immediate; continue diagnosis and use each remaining repair for a confirmed minimal correction. Genuine environment/prerequisite or cleanup blocks remain BLOCKED and cannot be counted as application repairs.

- After the first failure, compare logs, exit codes, structured results, related tests, and the implementation under `src/main/**` to classify the cause. Continue all remaining cases in started suites and all later stages whose own prerequisites pass before cleanup and reporting. If test or QA-script code is defective, make only the confirmed minimal fix, run focused continuation from the earliest failed segment (inclusive) through the remaining eligible segments, then rerun the entire selected profile from its beginning with a fresh `E2E_RUN_ID` and artifact directory. Report all runs separately. For standard profiles 1-3, do not modify `src/main/**`; finish all eligible tests, then report reproduction steps, cause, impact, and recommended fix before cleanup and stop. For self-healing profiles 4-6, finish this attempt's cleanup and report, then follow [the self-healing procedure](MAFIAGAME_QA_SELF_HEALING.md). Continue that diagnosis/repair cycle after each failure until the full profile passes or its global repair pool is exhausted.
- Set `failFast = false` for Java Gradle tests in the shared init script. Run Playwright with `--retries=0 --max-failures=0`, so a failed case does not stop the remaining configured core cases; do not retry cases inside that suite. Treat the JavaScript suite as one Node test run and require its TAP plan to be complete before release coverage. Record any suite failure in `$qaTestFailureObserved` and `$qaFirstFailedTestStage`, but never use that failure record to skip later cases or independent stages. An incomplete JavaScript TAP blocks only release coverage, which requires complete current-run evidence; core Playwright still proceeds when its own prerequisites pass. A self-healing profile starts a fresh complete attempt only after the current attempt, cleanup/reporting, diagnosis, an allowed repair, and focused verification are complete.
- Gate each later stage only on its actual prerequisites, not on an earlier test assertion failure. A Java FAIL does not prevent JavaScript or core browser tests; coverage is `BLOCKED`/`NOT RUN` when Java is not PASS. An incomplete JavaScript TAP prevents only coverage. Coverage failure does not prevent core browser stages. Do not misclassify environment `BLOCKED` states caused by DB, permissions, or services as test failures; mark only the stages that depend on the unavailable prerequisite `BLOCKED`/`NOT RUN` and continue independent work when safe.
- Record preflight, suite, cleanup, and reporting errors at their respective boundaries. Continue eligible test stages after a failure, then proceed to cleanup and reporting. Keep the shared server lifecycle `finally` block. Save native exit codes immediately after invocation and restore the error policy in `finally`.
- Record each stage's start/end time, profile/run ID, commands with secrets removed, actual exit code, PASS/FAIL/BLOCKED/NOT RUN status, exception type/message/stack/file/line, assertion expected/actual values, exact failed case ID, and reasons dependent stages did not run. Keep stage logs in separate files (`java-tests.log`, `javascript-tests.tap`, `playwright-core.log`, etc.) and preserve both stdout and stderr. Never log passwords, tokens, authorization headers, cookies, or secret environment variables.
- Store stage results in the run-specific `qa-stage-results.json` and append failure details to `qa-failures.json`. Include the fields above, `databaseMode`, the database preflight status, and paths to related JUnit XML, Gradle HTML, Playwright results.json, traces, core WebM, and validation JSON. In H2 mode, record external MariaDB access as `NOT RUN` and retain the generated database name; do not substitute a fake path or success result. Update results during execution so completed stages remain recorded if the run is interrupted.
- Record each cleanup independently so account-cleanup failure cannot prevent server cleanup, and server-cleanup failure cannot prevent the final Korean report. Clean up only accounts and processes identified as belonging to this run. Distinguish the first failure, cause classification, whether a fix/rerun occurred, and why later stages did not run. Preserve FAIL/BLOCKED according to the existing aggregation rules.
- Selected metadata may be absent from blocked or incomplete artifacts. Use `Get-QAOptionalField` or an equivalent null-safe accessor, and preserve available evidence such as file size, headers, and any parsed manifest fields. Missing fields while summarizing failure evidence must not stop stage recording, cleanup, or final Korean report generation.

For choices 4-6, every source, test, or QA-script repair must follow the dedicated self-healing decision and consume the same global pool: 8 repairs for choice 4, 12 for choice 5, and 20 for choice 6. `INVESTIGATE` continues diagnosis without consuming a repair; it is not a terminal failure. Do not stop a failure-driven session before the selected pool is exhausted, except when the complete profile passes or a genuine external prerequisite/cleanup block prevents safe continuation.

These stage- and within-suite case-continuation rules apply to every profile. Keep the existing prerequisite checks, environment-block classification, core browser-page-only recording policy, and cleanup/reporting flow.

## Run Configuration

Change only the values in this section before each run. Keep the rest of this document unchanged so that it can be reused for future QA runs.

```powershell
$qaWindows = [Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT
if (-not $qaWindows -and -not (Test-Path -LiteralPath '/proc/self/stat')) { throw 'Only Windows and Linux are supported.' }
$qaGradleWrapperName = if ($qaWindows) { 'gradlew.bat' } else { 'gradlew' }
$qaNpmCommand = if ($qaWindows) { 'npm.cmd' } else { 'npm' }
$requiredProjectFiles = @($qaGradleWrapperName, 'build.gradle', 'src/main/resources/application.properties')
$projectPath = (Resolve-Path -LiteralPath '.').Path
while ($projectPath) {
    $missingProjectFiles = @(
        $requiredProjectFiles | Where-Object {
            -not (Test-Path -LiteralPath (Join-Path $projectPath $_) -PathType Leaf)
        }
    )
    if ($missingProjectFiles.Count -eq 0) {
        break
    }

    $parentProjectPath = Split-Path -Path $projectPath -Parent
    if ([string]::IsNullOrWhiteSpace($parentProjectPath) -or $parentProjectPath -eq $projectPath) {
        $projectPath = $null
        break
    }
    $projectPath = $parentProjectPath
}
if (-not $projectPath) {
    throw "Could not find the MAFIAGAME project root above the current directory. Required files: $($requiredProjectFiles -join ', ')."
}
Set-Location -LiteralPath $projectPath
$qaProfileConfigPath = Join-Path $projectPath 'test/e2e/qa-profiles.json'
$qaProfileConfiguration = Get-Content -LiteralPath $qaProfileConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json -ErrorAction Stop
$profileDefaults = $qaProfileConfiguration.profiles
$repairsPerCoverageGroupForPoolSizing = [int]$qaProfileConfiguration.repairsPerCoverageGroupForPoolSizing
$profileNames = @($qaProfileConfiguration.selectionOrder)
$expectedProfileNames = @('smoke', 'regression', 'full', 'smoke-self-healing', 'regression-self-healing', 'full-self-healing')
$missingProfileNames = @($profileNames | Where-Object { $null -eq $profileDefaults.PSObject.Properties[$_] })
if (($profileNames -join ',') -ne ($expectedProfileNames -join ',') -or $profileNames.Count -ne 6 -or @($profileNames | Select-Object -Unique).Count -ne 6 -or
    @($profileNames | Where-Object { $_ -notin @('smoke', 'regression', 'full', 'smoke-self-healing', 'regression-self-healing', 'full-self-healing') }).Count -gt 0 -or
    $missingProfileNames.Count -gt 0) {
    throw "QA profile configuration must define all six standard and self-healing profiles: $qaProfileConfigPath"
}
$e2eEnabled = $true
$e2eProfile = $null
$e2eRunId = $null
$qaSelfHealingOutputDate = $null
$playerCounts = $null
$onlineBaseline = $null
$workerCount = 1
$baseUrl = 'http://127.0.0.1:8080'
$serverPort = 8080
$dbHost = $null
$dbPort = $null
$dbName = $null
$databaseMode = 'NOT RUN'
$databasePreflightStatus = 'NOT RUN'
$h2DatabaseConfiguration = $null
$testCodeModificationAllowed = $true
$applicationSourceModificationAllowed = $false
$deleteExistingData = $false
$deleteTestAccounts = $true
$qaFinalVerdict = $null
$qaFinalVerdictReason = ''
$qaFinalVerdictHelperStatus = 'NOT RUN'
$qaFinalVerdictHelperReason = ''
$qaTestFailureObserved = $false
$qaFirstFailedTestStage = $null
$accountCleanupStatus = 'NOT RUN'
$h2AccountCleanupPending = $false
$serverCleanupStatus = 'NOT RUN'
$serverStartupGateStatus = 'NOT RUN'
$serverStartupGateReason = ''
$javaTestExitCode = $null
$javaScriptTestExitCode = $null
$releaseCoverageExitCode = $null
$releaseCoverageStatus = 'NOT RUN'
$releaseCoverageReason = ''
$releaseJavaScriptStartedAt = $null
$releaseJavaScriptTapComplete = $false
$releaseJavaScriptTapReason = ''
$discoveryExitCode = $null
$e2eExitCode = $null
$playwrightCoreResultExitCode = $null
$coreResultStatus = 'NOT RUN'
$coreSuiteStarted = $false
$qaPartialScope = $false
```

### Interactive profile selection (required for every request that omits a profile)

Leave `$e2eProfile = $null` to make the QA run ask for a profile before any test,
build, or server command is started. A valid `1` through `6` selection proceeds
after the scope and estimate are printed; there is no second `Y` confirmation.
Run the configuration block and this selection block in the same PowerShell session.

When a user asks to run QA without naming a profile, present these choices and
wait for an explicit selection every time. This rule still applies when a QA run
was completed, failed, blocked, or cancelled earlier in the same conversation or
when the previous run used the same profile. Do not reuse the previous profile,
assume Smoke, start preflight, build the application, start a server, or run any
test before the user selects a profile for the new run.
The times below are estimates for a warm local environment with one worker; a
database, Gradle cache, server startup, or browser delay can make a run longer.

```powershell
if ([string]::IsNullOrWhiteSpace($e2eProfile)) {
    Write-Host ''
    Write-Host 'Select the QA scenario to run:' -ForegroundColor Cyan
    for ($profileIndex = 0; $profileIndex -lt $profileNames.Count; $profileIndex++) {
        $profileName = $profileNames[$profileIndex]
        $profile = $profileDefaults.PSObject.Properties[$profileName].Value
        $countsLabel = $profile.playerCounts -join '/'
        $coreLabel = "$countsLabel-player core"
        if ($profile.runExtendedScenarios) { $coreLabel += ' + enabled extensions' }
        Write-Host ('  {0}) {1} - {2}; {3}; {4} phases.' -f `
            ($profileIndex + 1), $profile.displayName, $coreLabel, 'functional core scenarios', $profile.phaseProfile)
        Write-Host "                    Estimated time: $($profile.estimatedTime)."
    }
    Write-Host ''
    Write-Host 'No profile is selected by default. Enter 1, 2, 3, 4, 5, or 6.' -ForegroundColor Yellow

    do {
        $profileChoice = (Read-Host 'Enter 1, 2, 3, 4, 5, or 6').Trim()
    } while ($profileChoice -notmatch '^\d+$' -or [int]$profileChoice -lt 1 -or [int]$profileChoice -gt $profileNames.Count)

    $e2eProfile = $profileNames[[int]$profileChoice - 1]
}

if ($profileNames -notcontains $e2eProfile) {
    throw "Unsupported QA profile: $e2eProfile. Use a configured standard or self-healing profile."
}
$selectedProfileDefaults = $profileDefaults.PSObject.Properties[$e2eProfile].Value
$qaBaseProfile = [string]$selectedProfileDefaults.baseProfile
$selfHealingEnabled = [bool]$selectedProfileDefaults.selfHealing
$maxSourceRepairAttempts = [int]$selectedProfileDefaults.maxRepairAttempts
$expectedRepairAttempts = @{
    'smoke-self-healing' = 8
    'regression-self-healing' = 12
    'full-self-healing' = 20
}
$applicationSourceModificationAllowed = $selfHealingEnabled
if ($qaBaseProfile -notin @('smoke', 'regression', 'full') -or $repairsPerCoverageGroupForPoolSizing -ne 2 -or
    ($selfHealingEnabled -and $maxSourceRepairAttempts -ne [int]$expectedRepairAttempts[$e2eProfile]) -or
    (-not $selfHealingEnabled -and $maxSourceRepairAttempts -ne 0)) {
    throw 'Invalid QA base profile or self-healing repair budget. No preflight has started.'
}
$qaBaseDefaults = $profileDefaults.PSObject.Properties[$qaBaseProfile].Value
if ($null -eq $qaBaseDefaults -or [bool]$qaBaseDefaults.selfHealing -or
    $qaBaseProfile -ne ($e2eProfile -replace '-self-healing$', '') -or
    $selfHealingEnabled -ne $e2eProfile.EndsWith('-self-healing')) {
    throw 'Invalid QA base-profile mapping or self-healing policy. No preflight has started.'
}
$scopeKeys = @(@($qaBaseDefaults.PSObject.Properties.Name) + @($selectedProfileDefaults.PSObject.Properties.Name) | Select-Object -Unique)
if ($selfHealingEnabled) {
    foreach ($scopeKey in $scopeKeys) {
        if ($scopeKey -in @('displayName', 'estimatedTime', 'selfHealing', 'maxRepairAttempts')) { continue }
        $baseValue = $qaBaseDefaults.PSObject.Properties[$scopeKey].Value | ConvertTo-Json -Compress
        $selectedValue = $selectedProfileDefaults.PSObject.Properties[$scopeKey].Value | ConvertTo-Json -Compress
        if ($baseValue -ne $selectedValue) { throw "Self-healing scope differs from its base: $scopeKey" }
    }
}

if ([string]::IsNullOrWhiteSpace($playerCounts)) {
    $playerCounts = $selectedProfileDefaults.playerCounts -join ','
}
$phaseProfile = $selectedProfileDefaults.phaseProfile

# Keep $phaseProfile as a PowerShell value during preflight and unit tests. Do not
# set $env:MAFIAGAME_PHASE_PROFILE before the Java suite: GamePhase.durationSeconds()
# uses that process environment variable to shorten phase durations, while Java
# duration tests expect production values. Export it only for the fresh application
# launcher, then restore the parent process environment immediately after
# Start-Process returns; the child keeps the values inherited at launch.

$maxE2ERunIdLength = [int]$selectedProfileDefaults.maxRunIdLength
if ([string]::IsNullOrWhiteSpace($e2eRunId)) {
    $e2eRunId = 'qa-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff')
} else {
    $e2eRunId = $e2eRunId.Trim()
}
if ($e2eRunId -notmatch '^[A-Za-z0-9][A-Za-z0-9_-]*$') {
    throw "E2E_RUN_ID must start with a letter or digit and contain only letters, digits, underscores, or hyphens. Current value: '$e2eRunId'. No DB check or test has started."
}
if ($e2eRunId.Length -gt $maxE2ERunIdLength) {
    throw "E2E_RUN_ID must be at most $maxE2ERunIdLength characters so generated signup nicknames stay within 30 characters. Current length: $($e2eRunId.Length). No DB check or test has started."
}

if ($e2eEnabled) {
    $allowedPlayerCounts = @(
        $selectedProfileDefaults.playerCounts |
            ForEach-Object { [int]$_ }
    )
    $configuredPlayerCounts = [System.Collections.Generic.List[int]]::new()
    foreach ($playerCountText in ($playerCounts -split ',')) {
        $playerCountText = $playerCountText.Trim()
        if ($playerCountText -notmatch '^\d+$') {
            throw "Invalid PLAYER_COUNTS value '$playerCountText'. Use unique integers supported by the selected profile. No DB check or test has started."
        }
        $playerCount = [int]$playerCountText
        if ($playerCount -notin $allowedPlayerCounts) {
            throw "PLAYER_COUNTS value $playerCount is outside the $e2eProfile profile. Allowed values: $($allowedPlayerCounts -join ','). No DB check or test has started."
        }
        if ($configuredPlayerCounts.Contains($playerCount)) {
            throw "PLAYER_COUNTS repeats $playerCount. Remove duplicate counts. No DB check or test has started."
        }
        $configuredPlayerCounts.Add($playerCount)
    }
    if ($configuredPlayerCounts.Count -eq 0) {
        throw 'PLAYER_COUNTS cannot be empty when E2E is enabled. No DB check or test has started.'
    }
    $playerCounts = $configuredPlayerCounts -join ','
    $fullPlayerCounts = $profileDefaults.PSObject.Properties['full'].Value.playerCounts -join ','
    if ($qaBaseProfile -eq 'full' -and $playerCounts -ne $fullPlayerCounts) {
        throw "A complete Full QA run requires PLAYER_COUNTS=$fullPlayerCounts; current value is $playerCounts. No DB check or test has started."
    }
}

Write-Host "Selected QA profile: $e2eProfile; base: $qaBaseProfile; self-healing: $selfHealingEnabled; maximum repairs: $maxSourceRepairAttempts" -ForegroundColor Green
Write-Host "Player counts: $playerCounts; server phase profile: $phaseProfile; E2E run ID: $e2eRunId"
$extensionScopeLabel = if ($selectedProfileDefaults.runExtendedScenarios) { 'enabled extensions' } else { 'no extensions' }
Write-Host "Profile scope: core player counts $playerCounts; $extensionScopeLabel. Estimated time: $($selectedProfileDefaults.estimatedTime). Proceeding with the selected profile."
```

Configuration rules:

- Set `$e2eEnabled` to `$true` or `$false` before execution.
- Select one of the six profiles in `selectionOrder`. Reset the selection for every new QA request unless that request names the profile.
- Profile scope and estimates come from the shared profile JSON; every profile runs the configured functional core gameplay cases.
- Reject empty, repeated, malformed, or out-of-profile player counts before database preflight. A complete Full run includes every configured player count and enabled extension; a passing subset is `PARTIAL`.
- Explicit `E2E_RUN_ID` values must start with a letter or digit, contain only letters, digits, underscores, or hyphens, and stay within the selected profile limit. Use a new ID for every attempt.
- Leave `$onlineBaseline = $null` unless the existing online-user count is known and intentionally fixed. The first core scenario measures the baseline before its other test accounts sign in.
- Keep `$workerCount = 1` for the complete run and report requested and effective counts.
- Functional browser scenarios exercise game actions, server state, permissions, synchronization, and gameplay results.
- Keep Playwright native page video as gameplay evidence and validate the required core scenario recordings.
- The selected profile controls phase timing, trace retention, player counts, and core gameplay video.

### Evidence policy by profile

All profiles retain console output, assertions, JUnit/Gradle reports, Playwright JSON
results, traces, and required WebM evidence under
`output/test_output/YYYY-MM-DD/<test-name>/`. The profile JSON is the source for
player counts, timing, trace retention, and video settings.

| Profile | Core scope | Evidence policy |
|---|---|---|
| Smoke | Configured core player counts | Core result JSON, failure traces, and required gameplay video |
| Regression | Configured core player counts | Core result JSON, failure traces, and required gameplay video |
| Full | Configured core player counts and enabled extensions | Combined core discovery, result JSON, traces, and required gameplay videos |
| Smoke + Self Healing | Exactly the Smoke scope (choice 4) | Smoke evidence; one shared pool of up to 8 confirmed minimal repairs |
| Regression + Self Healing | Exactly the Regression scope (choice 5) | Regression evidence; one shared pool of up to 12 confirmed minimal repairs |
| Full + Self Healing | Exactly the Full scope and enabled extensions (choice 6) | Full evidence and discovery; one shared pool of up to 20 confirmed minimal repairs |

The exact player counts, timing, and evidence settings come from
`test/e2e/qa-profiles.json`. Replay is part of its parent core case and is not
counted separately. A targeted subset is an investigation result (`PARTIAL`),
never a complete-profile `PASS`. All profiles keep native Playwright video enabled
for core scenarios. Smoke does not run a separate discovery pass; Full discovers
all configured core cases once.

#### Permission boundary handling

Treat permission errors from the Codex execution sandbox as a process-capability
issue. Do not change Windows ACLs, persistent PowerShell execution policy, Windows
privacy settings, or run the shell as Administrator to work around them.

- **PowerShell script blocked by policy:** start a new local PowerShell
  process with a process-scoped RemoteSigned argument. Do not change a
  persistent execution policy or use Bypass.
- **Node `child_process.fork` returns `EPERM`:** retry the same common
  `Invoke-QAWorkerProbe` call, module path, run ID, and timeout in a process-capable execution context.
  Continue only if it confirms the expected ready message, exit code `0`, and child
  cleanup. If the selected Playwright lifecycle also needs an elevated Codex context,
  use `exec_command` with `sandbox_permissions: "require_escalated"`; that permission
  does not carry over to a separate ordinary-sandbox invocation. Any failed retry
  marks database preflight, Java, JavaScript, Playwright, and server startup `NOT RUN`.
- All profiles exclusively use Playwright native `recordVideo`. No external recording or transcoding tools are prerequisites. Never use screen sharing or machine-display capture as a fallback.

Use `test/e2e/qa-profiles.json` and the executable case contract for each profile's
scope and evidence. Smoke,
Regression, and Full use this same startup, account cleanup, and server finalizer.

### WebM video evidence (core gameplay required for all profiles)

All profiles record only E2E browser pages with Playwright's built-in video capture. Keep preflight, unit-test, and cleanup output in console logs only. If the browser does not start because of a DB block or another prerequisite, mark video as `NOT RUN`. If recording, saving, or validating required scenario video fails after the scenario starts, mark MVP 41 and the profile `BLOCKED`.

Resolve the DB client in this order: `QA_MARIADB_CLIENT_PATH`, `PATH`, the project's `output/qa-tools/mariadb-client/bin`, then standard MariaDB installation paths. Stop if an explicitly configured path is invalid. If no client is found and no invalid explicit path was selected, use the run-scoped isolated H2 fallback described in Environment Preflight. Do not download or install the client during a QA run.

Every profile records browser pages with Playwright native recordVideo.
`test/e2e/page-video.js` supplies recording options for all manually created test
contexts. Fixture pages also use `video: 'on'` in `playwright.config.js`.
Context creation starts native recording; context closure finalizes each page video.
The required representative video remains `core-4/core-flow.webm`.
The helper saves the required named video and a validation JSON, checks WebM EBML,
Chromium playback metadata and decoded frames, and compares scenario elapsed time
with video duration; only a video more than 500ms shorter than the measured interval
fails coverage. Other pages retain their native
WebM files under `page-videos`. Recording failures have no alternative capture path.
Playwright native recording still requires its own managed bundled encoder; it is
not an external QA encoding command. If missing, the common preflight may install
only the native recording bundle and required companions through the locally installed
Playwright CLI. It must not install global tools, browsers or npm packages. An
installation failure or a missing post-install executable is BLOCKED. If the execution
context cannot access its cache, use the permitted-context retry procedure; never
substitute a machine-display recorder.

Use Windows PowerShell 5.1 or newer on Windows and PowerShell 7 or newer on Linux for the common configuration, tests, cleanup,
and reporting.
Console output is retained as logs; window visibility is not a recording prerequisite.
Keep each console/transcript log single-writer. Never append with Add-Content to the
same path that Start-Transcript owns. Write structured stage failures to the run's
separate qa-runner-events.jsonl through Write-QAJsonLine; a secondary logging error
must not replace the original stage exception or skip cleanup.
If a separate process-scoped execution-policy session is needed:

```powershell
if ($qaWindows) {
    $qaPowerShellCommand = Get-Command powershell.exe -ErrorAction Stop
    Start-Process -FilePath $qaPowerShellCommand.Source -WindowStyle Hidden -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'RemoteSigned') -WorkingDirectory (Get-Location).Path
} else {
    $qaPowerShellCommand = Get-Command pwsh -ErrorAction Stop
    Start-Process -FilePath $qaPowerShellCommand.Source -ArgumentList @('-NoProfile') -WorkingDirectory (Get-Location).Path
}
```

`RemoteSigned` applies only to that process. Do not change persistent execution
policy or use `Bypass`. Run configuration and profile selection in that session.
No profile generates a temporary PowerShell wrapper. Smoke, Regression, and Full
call the worker-probe module function directly. The checked-in account-cleanup
script is BOM/parser-validated before DB access. Keep BOM handling scoped to
PowerShell scripts; write JSON, logs, and Markdown with their explicit format encoding.

Keep scripts that invoke the QA profile runner outside the runner-owned result
directory. Store those bootstrap/invocation scripts in the per-run
`qa-runner-<E2E_RUN_ID>` workspace below the same fixed date directory. The
`qa-run-<E2E_RUN_ID>` directory is reserved for evidence created by the QA run;
do not place `Invoke-QAProfile*.ps1` or other caller scripts there. The generated
worker-probe output consists of run-specific logs and structured JSON; the profile
runner does not generate a PowerShell wrapper.

After profile selection, initialize the run-specific output directory and expected
video paths before Initial Inspection and 0. Environment Preflight:

```powershell
$env:E2E_RUN_ID = $e2eRunId
$testOutputDate = if ($selfHealingEnabled -and -not [string]::IsNullOrWhiteSpace($qaSelfHealingOutputDate)) {
    $qaSelfHealingOutputDate
} else { Get-Date -Format 'yyyy-MM-dd' }
try {
    [void][DateTime]::ParseExact($testOutputDate, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture)
} catch { throw 'Invalid fixed QA output date. No preflight has started.' }
if ($selfHealingEnabled) { $qaSelfHealingOutputDate = $testOutputDate }
$env:E2E_OUTPUT_DATE = $testOutputDate
$testOutputDateRoot = Join-Path $projectPath (Join-Path 'output\test_output' $testOutputDate)
$qaRunnerWorkspacePath = Join-Path $testOutputDateRoot ('qa-runner-' + $env:E2E_RUN_ID)
$testResultPath = Join-Path $projectPath (Join-Path 'output\test_output' (Join-Path $testOutputDate ('qa-run-' + $env:E2E_RUN_ID)))
if (Test-Path -LiteralPath $qaRunnerWorkspacePath) {
    throw "QA runner workspace already exists; use a new E2E_RUN_ID and preserve the existing attempt: $qaRunnerWorkspacePath"
}
if (Test-Path -LiteralPath $testResultPath) {
    throw "QA output already exists; use a new E2E_RUN_ID and preserve the existing attempt: $testResultPath"
}
New-Item -ItemType Directory -Force -Path $testOutputDateRoot | Out-Null
New-Item -ItemType Directory -Path $qaRunnerWorkspacePath | Out-Null
New-Item -ItemType Directory -Path $testResultPath | Out-Null
$qaRunnerEventsPath = Join-Path $testResultPath 'qa-runner-events.jsonl'

$gameplayVideoState = 'NOT RUN'
$gameplayVideoDirectory = Join-Path $projectPath (Join-Path 'output\test_output' (Join-Path $testOutputDate ("mafia-mvp-test-{0}-{1}" -f $e2eProfile, $env:E2E_RUN_ID)))
$gameplayVideoPath = Join-Path (Join-Path $gameplayVideoDirectory 'core-4') 'core-flow.webm'
$gameplayVideoValidationPath = Join-Path (Join-Path $gameplayVideoDirectory 'core-4') 'core-video-validation.json'
$playwrightRunDirectory = Join-Path $projectPath (Join-Path 'output\test_output' (Join-Path $testOutputDate ('playwright-' + $env:E2E_RUN_ID)))
$playwrightCoreResultsPath = Join-Path (Join-Path $playwrightRunDirectory 'core') 'results.json'
$coreResultGatePath = Join-Path $testResultPath 'playwright-core-result-gate.json'
$coreResultGateLogPath = Join-Path $testResultPath 'playwright-core-result-gate.log'
# Core gameplay recording is initialized by Playwright when E2E contexts are created.
```

The core Playwright test writes `core-video-validation.json` with the same complete
manifest as the companion `.webm.validation.json`, after Chromium has checked the
finalized WebM metadata and decoded a frame. The shared `Get-QANativeVideoEvidence`
gate compares both manifests and the actual file, including capture source, EBML,
byte size, playback dimensions, decoded frame and capture-duration coverage. The
recording starts with its Playwright context/page setup, before the scenario clock
starts; the measured interval is recorded before context close flushes the video.
Therefore pre-roll/post-roll can make total playback longer than the measured
interval and must not cause a failure. Compare coverage one-sided: only a video
more than 500ms shorter than the measured interval is BLOCKED. Keep absolute
duration difference as diagnostic metadata, not as a symmetric pass/fail limit.
A Full profile checks every configured core video and each enabled extension video.



If E2E is disabled, leave the video evidence as `NOT RUN`; the overall profile
cannot be `PASS`. If the video or its playback manifest is missing or invalid,
classify MVP item 41 as `BLOCKED` unless another test has already made the overall
verdict `FAIL`. Continue account/server cleanup and report generation.

## Project Information


- Project path: use `$projectPath` from the run configuration.
- Report directory: use the fixed run directory `$testResultPath` under `output/test_output/$E2E_OUTPUT_DATE/`.
- E2E test execution: use `$e2eEnabled` from the run configuration.
- E2E player counts: use `$playerCounts` from the run configuration.
- Test code and QA script modification: use `$testCodeModificationAllowed`; only edit after evidence identifies a defect in the test or QA harness.
- Main application source modification: `$applicationSourceModificationAllowed` is `$false` for standard choices 1-3; report confirmed application defects and stop. Choices 4-6 permit minimal confirmed source repairs only after the failed attempt's cleanup and report, followed by focused verification and a fresh complete attempt through [the self-healing procedure](MAFIAGAME_QA_SELF_HEALING.md). Continue this loop after every failure while the global pool has repairs remaining; only a complete profile PASS or pool exhaustion ends it.
- Existing users, rooms, and database data: use `$deleteExistingData` from the run configuration.
- Test-account cleanup: use `$deleteTestAccounts` from the run configuration. This must remain `$true` for a normal QA run.

## Initial Inspection

Inspect the following files and directories before running tests:

- `AGENTS.md`
- `docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md` (Section 4 is the current MVP baseline)
- `package.json`
- `build.gradle`
- `src/main/**`
- `src/test/**`
- `test/js/**`
- `test/e2e/**`
- `src/main/resources/application.properties` and the effective `SPRING_DATASOURCE_URL` override (datasource host, port, and schema; record presence, never credentials)

Record the relevant project structure, test scripts, test configuration, and the MVP requirements defined in this runbook's Section 4.



## 0. Environment Preflight

### Development environment inspection (Windows and Linux)

Before inspecting scripts or starting verification, run `node scripts/qa/inspect-environment.mjs`. This read-only command detects the operating system, selected tool paths and versions, platform wrapper/launcher, PowerShell version, local dependencies, MariaDB/MySQL client availability, and whether the project has the isolated H2 runtime and schema. It performs no SQL, browser download, test, build, or server startup. For a selected QA run, save its JSON to `$testResultPath/development-environment.json` with exclusive creation. The report includes `databaseMode` (`mariadb`, `isolated-h2`, or `BLOCKED`); H2 selection is only a configuration check and does not prove application startup. Exit code `2` indicates missing full-QA prerequisites, not a test assertion failure; inspect `unitTests` and `fullQa` separately. Never claim this tool-availability check proves database access, native-video validity, or test success.

Windows uses `npm.cmd`, `gradlew.bat`, `cmd.exe`, PowerShell 5.1+, and CIM process ownership. Linux uses `npm`, `bash gradlew`, PowerShell 7+, and `/proc` process/socket ownership. All six profiles use the same dynamic selection. Use `QA_JAVA_HOME`, `JDK17_HOME`, or `JAVA_HOME` to select the Gradle launcher JVM. Preflight accepts a supported JDK 17+ launcher; it does not require that launcher to be exactly JDK 17. The project Java 17 toolchain is resolved by Gradle from `build.gradle` and the automatic-discovery settings in `gradle.properties` when the Java stage runs. If an explicit Java selector is set, use that JDK for child commands and restore the previous environment afterward. Timeout thread dumps use the retained selected Java home. `QA_POWERSHELL_PATH` and `QA_MARIADB_CLIENT_PATH` may select existing compatible tools. A missing MariaDB/MySQL client selects isolated H2 only when no explicit invalid client selector is set and both the `developmentOnly` H2 dependency and H2-compatible QA schema are available. Other missing tools remain BLOCKED. This inspection never installs tools or changes system services.

The configuration block derives `$qaWindows`, `$qaNpmCommand`, and `$qaGradleWrapperName`; the common module supplies `Get-QAGradleLaunch`, `Get-QAProcessInventory`, and `Get-QAListeningProcessIds`. Use those helpers for startup and cleanup. Apply Windows execution-policy and `taskkill.exe` branches only on Windows. On Linux, stop only processes whose PID, parent ancestry, and start time match this run; an occupied port with unobservable ownership still prevents startup.

Run the read-only development-environment inspection below first, then this gate after profile selection and before any Java, JavaScript, or Playwright command. If the MariaDB/MySQL client exists, this gate verifies an authenticated, read-only query against the datasource endpoint Spring will use; a port-only probe is insufficient. If no client exists, the gate selects an isolated per-run H2 database instead and does not contact the configured MariaDB endpoint. Never select H2 after a failed SQL query, invalid credentials, permission error, TLS failure, or invalid explicit client path.

```powershell
Write-Host '[QA_PROGRESS] 0/6 Environment preflight started.' -ForegroundColor Cyan

$requiredPowerShellVersion = [version]'5.1'
if (-not $qaWindows) { $requiredPowerShellVersion = [version]'7.0' }
if ($PSVersionTable.PSVersion -lt $requiredPowerShellVersion) {
    throw "Windows PowerShell $requiredPowerShellVersion or newer is required; current version is $($PSVersionTable.PSVersion)."
}

# This shared gate runs for Smoke, Regression, and Full after profile selection
# and artifact preparation. No browser page or video recorder exists yet.
$qaCommonModulePath = Join-Path $projectPath 'scripts\qa\QA.Common.psm1'
$qaAccountCleanupScriptPath = Join-Path $projectPath 'scripts\qa\Remove-QATestAccounts.ps1'
$qaPreflightGateStatus = 'NOT RUN'
$qaScriptBomStatus = 'NOT RUN'
$qaScriptParserStatus = 'NOT RUN'
$qaAccountCleanupScriptStatus = 'NOT RUN'
$qaWorkerProbeStatus = if ($e2eEnabled) { 'NOT RUN' } else { 'NOT REQUIRED' }
$qaWorkerProbeResult = $null
$playwrightWorkerAvailable = $false
$playwrightBlockReason = $null
$javaProcessTrackingPreflightStatus = 'NOT RUN'
$javaProcessTrackingPreflightReason = ''
$javaProcessTrackingPreflightProcessId = $null
$javaProcessTrackingPreflightStartedAt = $null
$javaProcessTrackingPreflight = $null

try {
    $moduleBytes = [System.IO.File]::ReadAllBytes($qaCommonModulePath)
    $moduleHasBom = $moduleBytes.Length -ge 3 -and $moduleBytes[0] -eq 0xEF -and $moduleBytes[1] -eq 0xBB -and $moduleBytes[2] -eq 0xBF
    if (-not $moduleHasBom) { throw "QA common module is missing UTF-8 BOM EF BB BF: $qaCommonModulePath" }
    $qaScriptBomStatus = 'PASS (EF BB BF)'

    $moduleTokens = $null
    $moduleParseErrors = $null
    [System.Management.Automation.Language.Parser]::ParseFile(
        $qaCommonModulePath,
        [ref]$moduleTokens,
        [ref]$moduleParseErrors
    ) | Out-Null
    if ($moduleParseErrors.Count -gt 0) {
        $moduleParseSummary = @($moduleParseErrors | ForEach-Object {
            '{0}:{1}: {2}' -f $_.Extent.StartLineNumber, $_.Extent.StartColumnNumber, $_.Message
        }) -join ' | '
        throw "PowerShell parser rejected $qaCommonModulePath : $moduleParseSummary"
    }
    $qaScriptDirectory = Join-Path $projectPath 'scripts\qa'
    $qaScriptFiles = @(Get-ChildItem -LiteralPath $qaScriptDirectory -File |
        Where-Object {
            $_.Extension -in @('.ps1', '.psm1') -and
            $_.Name -notin @('QA.Common.psm1', 'Remove-QATestAccounts.ps1')
        })
    if ($qaScriptFiles.Count -eq 0) { throw "No QA PowerShell sources found in $qaScriptDirectory" }
    $qaScriptParseFailures = [System.Collections.Generic.List[string]]::new()
    foreach ($qaScriptFile in $qaScriptFiles) {
        $tokens = $null
        $parseErrors = $null
        [System.Management.Automation.Language.Parser]::ParseFile(
            $qaScriptFile.FullName,
            [ref]$tokens,
            [ref]$parseErrors
        ) | Out-Null
        foreach ($parseError in $parseErrors) {
            $qaScriptParseFailures.Add("$($qaScriptFile.Name):$($parseError.Extent.StartLineNumber): $($parseError.Message)")
        }
    }
    if ($qaScriptParseFailures.Count -gt 0) {
        throw "PowerShell 5.1 parser rejected QA sources: $($qaScriptParseFailures -join ' | ')"
    }
    $qaScriptParserStatus = 'PASS'

    Import-Module $qaCommonModulePath -Force -Global
    if (-not (Get-Command Get-QAFinalVerdict -CommandType Function -ErrorAction SilentlyContinue)) {
        throw 'QA.Common.psm1 did not expose Get-QAFinalVerdict in the runner session.'
    }
    $qaFinalVerdictHelperStatus = 'PASS'

    # Parse the checked-in account cleanup script before DB checks, tests, or startup.
    $accountCleanupScriptCheck = Test-QAUtf8BomScript -Path $qaAccountCleanupScriptPath
    $qaAccountCleanupScriptStatus = $accountCleanupScriptCheck.Parser
    Write-Host "[QA_PROGRESS] Account cleanup script BOM/parser: $($accountCleanupScriptCheck.Bom)/$qaAccountCleanupScriptStatus." -ForegroundColor Green

    # Check the read-only process inventory before any Gradle process is started.
    # A BLOCKED result skips Java/coverage and prevents starting the server because
    # its process tree could not be safely tracked for health checks and cleanup.
    $qaDevelopmentEnvironmentPath = Join-Path $testResultPath 'development-environment.json'
    $savedInspectionPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        & node (Join-Path $projectPath 'scripts/qa/inspect-environment.mjs') $qaDevelopmentEnvironmentPath | Out-Null
        $qaDevelopmentEnvironmentExitCode = $LASTEXITCODE
    } finally { $ErrorActionPreference = $savedInspectionPreference }
    if ($qaDevelopmentEnvironmentExitCode -notin @(0, 2) -or -not (Test-Path -LiteralPath $qaDevelopmentEnvironmentPath)) {
        throw 'Development environment inspection did not produce a valid report.'
    }
    $qaDevelopmentEnvironment = Get-Content -LiteralPath $qaDevelopmentEnvironmentPath -Raw -Encoding UTF8 | ConvertFrom-Json
    Write-Host "[QA_PROGRESS] Platform=$($qaDevelopmentEnvironment.platform); database mode candidate=$($qaDevelopmentEnvironment.databaseMode); unit prerequisites=$($qaDevelopmentEnvironment.unitTests.status); full-QA prerequisites=$($qaDevelopmentEnvironment.fullQa.status)."
    # Independent JavaScript may continue; this remains an environment block.
    try {
        $qaRunnerProcess = Get-Process -Id $PID -ErrorAction Stop
        $javaProcessTrackingPreflightProcessId = $PID
        $javaProcessTrackingPreflightStartedAt = $qaRunnerProcess.StartTime
        $javaProcessTrackingPreflight = Get-QAOwnedProcessTree `
            -RootProcessId $PID `
            -RootStartedAt $qaRunnerProcess.StartTime `
            -ExpectedRootName $(if ($qaWindows) { $qaRunnerProcess.ProcessName + '.exe' } else { $qaRunnerProcess.ProcessName })
        $javaProcessTrackingPreflightStatus = [string]$javaProcessTrackingPreflight.Status
        $javaProcessTrackingPreflightReason = [string]$javaProcessTrackingPreflight.Reason
    } catch {
        $javaProcessTrackingPreflightStatus = 'BLOCKED'
        $javaProcessTrackingPreflightReason = $_.Exception.GetType().Name + ': ' + $_.Exception.Message
        try {
            Write-QAJsonLine -Path $qaRunnerEventsPath -Data ([ordered]@{
                At = [DateTimeOffset]::UtcNow.ToString('o')
                Stage = 'Java process tracking preflight'
                Status = 'BLOCKED'
                Reason = $javaProcessTrackingPreflightReason
            })
        } catch { Write-Warning 'Could not append the Java preflight incident to its dedicated JSONL file.' }
    }
    $javaProcessPreflightReportPath = Join-Path $testResultPath 'java-process-preflight.json'
    [IO.File]::WriteAllText(
        $javaProcessPreflightReportPath,
        ([ordered]@{
            Status = $javaProcessTrackingPreflightStatus
            ProcessId = $javaProcessTrackingPreflightProcessId
            StartedAt = if ($null -ne $javaProcessTrackingPreflightStartedAt) { $javaProcessTrackingPreflightStartedAt.ToUniversalTime().ToString('o') } else { $null }
            Reason = $javaProcessTrackingPreflightReason
            ProcessTree = if ($null -ne $javaProcessTrackingPreflight) { $javaProcessTrackingPreflight.Processes } else { @() }
        } | ConvertTo-Json -Depth 8),
        [Text.UTF8Encoding]::new($false)
    )

    if ($e2eEnabled) {
        $qaWorkerProbeResult = Invoke-QAWorkerProbe `
            -ProjectPath $projectPath `
            -RunId $env:E2E_RUN_ID `
            -ArtifactDirectory $testResultPath
        $qaWorkerProbeStatus = [string]$qaWorkerProbeResult.Status
        $probePassed = $qaWorkerProbeResult.Status -eq 'PASS' `
            -and $qaWorkerProbeResult.ReadyReceived `
            -and $qaWorkerProbeResult.ExitCode -eq 0 `
            -and $qaWorkerProbeResult.LauncherExitCode -eq 0 `
            -and $qaWorkerProbeResult.ChildCleanupStatus -eq 'EXITED' `
            -and $qaWorkerProbeResult.CleanupStatus -eq 'EXITED'
        if (-not $probePassed) {
            $playwrightBlockReason = "Worker probe failed its ready/exit/cleanup gate: $($qaWorkerProbeResult | ConvertTo-Json -Depth 8 -Compress)"
            throw $playwrightBlockReason
        }
        $playwrightWorkerAvailable = $true
    }
    $qaPreflightGateStatus = 'PASS'
    Write-Host "[QA_PROGRESS] PowerShell BOM/parser: $qaScriptBomStatus/$qaScriptParserStatus; account cleanup parser: $qaAccountCleanupScriptStatus; Node worker probe: $qaWorkerProbeStatus; Java process tracking: $javaProcessTrackingPreflightStatus." -ForegroundColor Green
} catch {
    $failureReason = $_.Exception.Message
    if ($qaScriptBomStatus -eq 'NOT RUN') { $qaScriptBomStatus = 'FAIL' }
    if ($qaScriptParserStatus -eq 'NOT RUN') { $qaScriptParserStatus = 'FAIL' }
    if ($qaAccountCleanupScriptStatus -ne 'PASS') { $qaScriptParserStatus = 'FAIL' }
    if ($null -eq $qaWorkerProbeResult) {
        $qaWorkerProbeResult = [pscustomobject]@{
            Status = if ($qaWorkerProbeStatus -eq 'NOT RUN') { 'PREFLIGHT_FAILED' } else { $qaWorkerProbeStatus }
            RunId = $env:E2E_RUN_ID
            LauncherPid = $null
            WorkerPid = $null
            ReadyReceived = $false
            ExitCode = $null
            SpawnErrorCode = $null
            ChildCleanupStatus = 'NOT RUN'
            CleanupStatus = 'NOT RUN'
            CleanupDetails = $failureReason
            EventLogPath = 'NOT CREATED'
            StdoutPath = 'NOT CREATED'
            StderrPath = 'NOT CREATED'
        }
        $qaWorkerProbeStatus = $qaWorkerProbeResult.Status
    }
    $qaPreflightGateStatus = if ($qaWorkerProbeResult.Status -in @('SPAWN_ERROR', 'TIMEOUT', 'CLEANUP_FAILED', 'NO_RESULT', 'INTERRUPTED', 'EVENT_LOG_FAILED') -or $qaWorkerProbeResult.SpawnErrorCode -eq 'EPERM') { 'BLOCKED' } else { 'FAIL' }
    $qaFinalVerdict = $qaPreflightGateStatus
    $qaFinalVerdictReason = "PowerShell/worker preflight failed before database, tests, and server startup: $failureReason"
    $qaPreflightReportPath = Join-Path $testResultPath 'qa-preflight-powershell-worker-report.md'
    if (Get-Command Save-QAWorkerProbeFailureReport -ErrorAction SilentlyContinue) {
        Save-QAWorkerProbeFailureReport `
            -Path $qaPreflightReportPath `
            -Profile $e2eProfile `
            -RunId $env:E2E_RUN_ID `
            -ProbeResult $qaWorkerProbeResult `
            -ArtifactDirectory $testResultPath `
            -RunDate $testOutputDate `
            -BomStatus $qaScriptBomStatus `
            -ParserStatus $qaScriptParserStatus `
            -Reason $failureReason | Out-Null
    } else {
        $fallbackReport = @"
# MAFIAGAME QA Preflight Failure Report

- Run ID: $env:E2E_RUN_ID
- Selected profile: $e2eProfile
- Final verdict: $qaFinalVerdict
- MVP 41: BLOCKED (worker preflight stopped before tests started)
- PowerShell: $($PSVersionTable.PSVersion)
- QA.Common UTF-8 BOM: $qaScriptBomStatus
- PowerShell parser: $qaScriptParserStatus
- Worker probe: $($qaWorkerProbeResult.Status)
- Ready response received: $($qaWorkerProbeResult.ReadyReceived)
- Child exit code: $($qaWorkerProbeResult.ExitCode)
- Child/launcher cleanup: $($qaWorkerProbeResult.ChildCleanupStatus) / $($qaWorkerProbeResult.CleanupStatus)
- Java/JavaScript/Playwright/server: NOT RUN / NOT STARTED
- Reason: $failureReason
- Artifacts: $testResultPath
"@
        [System.IO.File]::WriteAllText($qaPreflightReportPath, $fallbackReport, (New-Object System.Text.UTF8Encoding($false)))
    }

    Write-Host "[QA_PROGRESS] Final preflight verdict: $qaFinalVerdict. Tests and application server are NOT RUN. Report: $qaPreflightReportPath" -ForegroundColor Yellow
    throw "QA worker preflight $qaFinalVerdict; Java, JavaScript, Playwright, and application server remain NOT RUN/NOT STARTED."
}

# Only the project's Playwright native recording bundle may be installed here.
# Respect a user-configured cache; otherwise discover accessible caches from
# the current platform/user environment and select one with installed Chromium.
# Bind inventory, bundle installation, verification and later browsers to it.
if ($e2eEnabled) {
    $nativeVideoBundleReportPath = Join-Path $testResultPath 'native-video-bundle.json'
    $previousPlaywrightBrowsersPath = [Environment]::GetEnvironmentVariable('PLAYWRIGHT_BROWSERS_PATH', 'Process')
    $savedNativePreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        & node (Join-Path $projectPath 'scripts/qa/ensure-native-video.mjs') $nativeVideoBundleReportPath 2>&1 |
            Tee-Object (Join-Path $testResultPath 'native-video-bundle.log')
        $nativeVideoBundleExitCode = $LASTEXITCODE
    } finally { $ErrorActionPreference = $savedNativePreference }
    $nativeVideoBundleResult = if (Test-Path -LiteralPath $nativeVideoBundleReportPath) {
        Get-Content -LiteralPath $nativeVideoBundleReportPath -Raw -Encoding UTF8 | ConvertFrom-Json
    } else { $null }
    if ($nativeVideoBundleExitCode -ne 0 -or $null -eq $nativeVideoBundleResult -or $nativeVideoBundleResult.status -ne 'PASS') {
        $qaFinalVerdict = 'BLOCKED'
        $gameplayVideoState = 'BLOCKED'
        $qaFinalVerdictReason = 'Failed to prepare the Playwright recording bundle. Stopping without a fallback recorder.'
        throw $qaFinalVerdictReason
    }
    if ([string]::IsNullOrWhiteSpace([string]$nativeVideoBundleResult.browserCachePath)) {
        throw 'Playwright cache discovery returned no reusable browser cache path; dependent browser stages are BLOCKED.'
    }
    $env:PLAYWRIGHT_BROWSERS_PATH = [string]$nativeVideoBundleResult.browserCachePath
    Write-Host "[QA_PROGRESS] Playwright cache selected dynamically: $env:PLAYWRIGHT_BROWSERS_PATH; Chromium=$($nativeVideoBundleResult.browserExecutablePath)" -ForegroundColor Cyan
}

$databaseClientPath = Resolve-QADatabaseClient -ProjectPath $projectPath -AllowUnavailable
$databaseMode = if ($databaseClientPath) { 'mariadb' } else { 'isolated-h2' }
$databasePreflightStatus = 'NOT RUN'
$h2DatabaseConfiguration = $null
$databaseProbeSucceeded = $false
$isLoopbackDatabase = $false

if ($databaseMode -eq 'isolated-h2') {
    # An invalid explicit QA_MARIADB_CLIENT_PATH throws above. H2 is selected only
    # when the resolver found no client and the project runtime/schema are present.
    $h2DatabaseConfiguration = New-QAIsolatedH2Configuration -ProjectPath $projectPath -RunId $env:E2E_RUN_ID
    $dbName = $h2DatabaseConfiguration.DatabaseName
    $databasePreflightStatus = 'NOT RUN (isolated H2 selected; no external database was contacted)'
    Write-Host "[QA_PROGRESS] Database mode: ISOLATED_H2; run-scoped in-memory database $dbName. External MariaDB SELECT 1: NOT RUN."
} else {
    $effectiveDataSourceUrl = $env:SPRING_DATASOURCE_URL
    if ([string]::IsNullOrWhiteSpace($effectiveDataSourceUrl)) {
        $applicationPropertiesPath = Join-Path $projectPath 'src/main/resources/application.properties'
        $dataSourceProperty = Get-Content -LiteralPath $applicationPropertiesPath |
            Where-Object { $_ -match '^\s*spring\.datasource\.url\s*=' } |
            Select-Object -First 1
        if ($null -eq $dataSourceProperty -or $dataSourceProperty -notmatch '^\s*spring\.datasource\.url\s*=\s*(.*?)\s*$') {
            throw 'Could not resolve spring.datasource.url. Stop QA before tests; all requested test cases are NOT RUN.'
        }
        $effectiveDataSourceUrl = $Matches[1]
    }

    try {
        $databaseUri = [System.Uri]($effectiveDataSourceUrl -replace '^jdbc:', '')
    } catch {
        throw 'The effective datasource URL is invalid. Stop QA before tests; all requested test cases are NOT RUN.'
    }
    if ($databaseUri.Scheme -notin @('mariadb', 'mysql') -or [string]::IsNullOrWhiteSpace($databaseUri.Host)) {
        throw 'The effective datasource URL is not a supported MariaDB/MySQL endpoint. Stop QA before tests; all requested test cases are NOT RUN.'
    }
    $dbHost = $databaseUri.DnsSafeHost
    $dbPort = if ($databaseUri.IsDefaultPort) { 3306 } else { $databaseUri.Port }
    $dbName = $databaseUri.AbsolutePath.Trim('/')
    if ([string]::IsNullOrWhiteSpace($dbName) -or $dbPort -lt 1 -or $dbPort -gt 65535) {
        throw 'The effective datasource URL must include a schema and a valid port. Stop QA before tests; all requested test cases are NOT RUN.'
    }
    if ([string]::IsNullOrWhiteSpace($env:DB_USERNAME) -or -not (Test-Path Env:DB_PASSWORD)) {
        throw 'DB_USERNAME and DB_PASSWORD must be provided to the QA process; values are never printed. Stop QA before tests.'
    }

    $databaseArguments = @(
        '--protocol=tcp',
        "--host=$dbHost",
        "--port=$dbPort",
        "--user=$env:DB_USERNAME",
        "--database=$dbName"
    )
    $isLoopbackDatabase = $dbHost -in @('localhost', '127.0.0.1', '::1')
    if ($isLoopbackDatabase) {
        # The local MariaDB endpoint has an SSL initialization failure (client error 2026).
        # Keep SSL enabled for non-loopback database hosts.
        $databaseArguments += '--skip-ssl'
    }
    $databaseArguments += @('--batch', '--skip-column-names', '-e', 'SELECT 1;')

    $savedMysqlPassword = $env:MYSQL_PWD
    $savedDatabaseErrorPreference = $ErrorActionPreference
    $env:MYSQL_PWD = $env:DB_PASSWORD
    try {
        $ErrorActionPreference = 'Continue'
        $databaseProbeOutput = @(& $databaseClientPath @databaseArguments 2>&1)
        $databaseProbeExitCode = $LASTEXITCODE
    } catch {
        $databaseProbeOutput = @($_.Exception.Message)
        $databaseProbeExitCode = 1
    } finally {
        $ErrorActionPreference = $savedDatabaseErrorPreference
        if ($null -eq $savedMysqlPassword) {
            Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
        } else {
            $env:MYSQL_PWD = $savedMysqlPassword
        }
    }

    $databaseProbeText = ($databaseProbeOutput | ForEach-Object { [string]$_ }) -join ' '
    $databaseProbeValues = @(
        $databaseProbeOutput | ForEach-Object { ([string]$_).Trim() }
    )
    $databaseProbeSucceeded = ($databaseProbeExitCode -eq 0) -and ($databaseProbeValues -contains '1')
    if (-not $databaseProbeSucceeded) {
        $databaseErrorMatch = [regex]::Match($databaseProbeText, 'ERROR\s+(\d+)')
        $databaseErrorCode = if ($databaseErrorMatch.Success) { $databaseErrorMatch.Groups[1].Value } else { 'unavailable' }
        if ($databaseProbeText -match '(?i)access is denied|permission denied|operation not permitted|EPERM|10013') {
            throw "The authenticated MariaDB probe was blocked by execution permissions at $dbHost`:$dbPort. Retry the same read-only probe in an authorized execution context; do not change ACLs/firewall or restart the service. All tests are NOT RUN."
        }
        if ($databaseErrorCode -eq '2026' -or $databaseProbeText -match '(?i)SSL connection error') {
            throw "MariaDB SSL initialization failed (client error $databaseErrorCode) at $dbHost`:$dbPort. Loopback probes use --skip-ssl; for remote endpoints, configure valid TLS instead of disabling SSL. All tests are NOT RUN."
        }
        throw "Authenticated MariaDB SELECT 1 failed at $dbHost`:$dbPort/$dbName (client error $databaseErrorCode, exit $databaseProbeExitCode). Check TCP reachability, credentials, and schema grants without printing secrets. All tests are NOT RUN."
    }
    $databasePreflightStatus = 'PASS (authenticated MariaDB SELECT 1)'
    Write-Host "Authenticated MariaDB SELECT 1 passed at $dbHost`:$dbPort/$dbName (loopback SSL policy: $(if ($isLoopbackDatabase) { 'disabled for this local endpoint' } else { 'enabled' }))."
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js is not available. Stop this QA run as BLOCKED; do not install dependencies automatically.'
}

if ($e2eEnabled -and -not (Get-Command $qaNpmCommand -ErrorAction SilentlyContinue)) {
    throw 'The platform npm command is unavailable. Stop the E2E portion as BLOCKED; do not install dependencies automatically.'
}

$requiredDependencyPaths = @(
    (Join-Path $projectPath 'node_modules\jsdom')
)
if ($e2eEnabled) {
    $requiredDependencyPaths += (Join-Path $projectPath 'node_modules\@playwright\test')
}
foreach ($dependencyPath in $requiredDependencyPaths) {
    if (-not (Test-Path $dependencyPath)) {
        throw "Required local Node dependency is missing: $dependencyPath. Stop this QA run as BLOCKED; do not install it during this QA run."
    }
}

# The BOM/parser and worker probe gate ran before DB, tests, and server startup.
# Failure throws immediately; a successful E2E-enabled run has worker availability.
if (-not $e2eEnabled) {
    $gameplayVideoState = 'NOT RUN'
    if ($qaFinalVerdict -ne 'FAIL') {
        $qaFinalVerdict = 'BLOCKED'
        $qaFinalVerdictReason = 'E2E is disabled, so required core-game WebM evidence was not captured.'
    }
}
```

### `EPERM` remediation

If the shared Node worker probe returns `SPAWN_ERROR` with `EPERM`, first check
whether the current execution boundary blocks Node from creating child processes.
Retry the same `Invoke-QAWorkerProbe` helper, worker module path, run ID, and timeout
in an execution context that permits child creation. Continue to DB/tests/server
only when that same helper records the expected ready response, exit code `0`, and
verified child/launcher cleanup. If permission is not granted or the retry fails,
keep the whole run `BLOCKED`; database preflight, Java, JavaScript, Playwright, and
server startup are all `NOT RUN`. Record both probe results. Do not remove the gate or reduce the
Playwright worker count: `--workers=1` still creates a worker process and does not
bypass `EPERM`.

The repository default is `jdbc:mariadb://localhost:23306/mafiaweb`; an explicit
`SPRING_DATASOURCE_URL` overrides it when MariaDB mode is selected. If a valid
MariaDB/MySQL command-line client exists, a failed authenticated database probe is
an environment `BLOCKED` result, not an application `PASS`, and must not switch to
H2. The preflight uses the MariaDB client for read-only `SELECT 1`; it does not rely
on `Test-NetConnection` alone. On a loopback endpoint, use `--protocol=tcp
--skip-ssl` because the local MariaDB client has produced SSL initialization error
2026 without that option. Never disable TLS for a non-loopback host. The password is
passed only through the child process's temporary `MYSQL_PWD` environment variable,
restored in `finally`, and must never be written to command arguments, logs,
video artifacts or reports. Do not start, stop, restart, reinstall, or reconfigure the
existing MariaDB service as QA remediation.

If no compatible client is found and `QA_MARIADB_CLIENT_PATH` is not explicitly
invalid, select isolated H2. This mode uses the project's existing H2 development
runtime and `src/test/resources/schema.sql`, a unique `jdbc:h2:mem:` database per
`E2E_RUN_ID`, `MODE=MariaDB`, and `DB_CLOSE_DELAY=-1`. Disable Flyway and initialize
only the QA schema. Pass the exact `spring.datasource`, `spring.sql.init`, and
`spring.flyway` keys in a process-scoped `SPRING_APPLICATION_JSON`; clear inherited
datasource/Flyway overrides and `DB_USERNAME`/`DB_PASSWORD` from the server child,
then restore every previous environment value immediately after `Start-Process`.
Do not write credentials or the source machine's database endpoint into H2 evidence. H2 is
in-memory and is discarded when the verified QA JVM exits. Record the external
MariaDB query as `NOT RUN`; `MODE=MariaDB` provides useful compatibility coverage but
does not replace validation against the MariaDB engine or its migrations.

Previous workstation observation (2026-09-28): TCP and the MariaDB greeting were
reachable on port 23306, but a direct client query without `--skip-ssl` returned
error 2026. Repeating the same `SELECT 1` against `localhost:23306/mafiaweb` with
`--protocol=tcp --skip-ssl` succeeded. This isolates the failure to the local CLI's
SSL initialization; it is not evidence that the server is stopped or that the
credentials are invalid. Prior QA app-start and transaction reports also passed.

If the SQL probe reports access denied/`EPERM`/Windows socket error `10013`, treat
that as an execution-permission boundary rather than a stopped database. Retry the
same non-mutating probe in an authorized execution context. Continue QA only in a
context that can also start the selected test processes and reach the same endpoint;
if that context is unavailable, report DB/QA as `BLOCKED` and all unexecuted tests
as `NOT RUN`. Do not alter Windows ACLs, firewall rules, or persistent execution
policy. If process-enumeration APIs return access denied, use `netstat.exe -ano`
plus the QA startup log PID; never terminate a listener whose owner cannot be
verified.

## 1. Java Tests

Before starting, print `[QA_PROGRESS] 1/6 Java test suite started.` and retain its exit code and summary in the console log.

The same complete Gradle Java test suite runs for Smoke, Regression, and Full; the selected profile changes the Playwright E2E scope, timing, and evidence policy, not the Java test set. The restart recovery, Mafia parity, public lobby access and private snapshot authorization, and game-start ordering/rollback checks listed below are required in every profile. Do not mark them `NOT RUN` just because an E2E case is skipped by Smoke or Regression; if the Java suite cannot execute or complete, report the affected checks as `BLOCKED` or `NOT RUN` based on the actual output.

Run:

```powershell
$env:GRADLE_USER_HOME = Join-Path $projectPath '.gradle-test'
$releaseCoverageStartedAt = (Get-Date).ToUniversalTime().ToString('o')
$releaseCoverageDirectory = Join-Path $projectPath "output/test_output/$testOutputDate/release-coverage-$e2eRunId"
New-Item -ItemType Directory -Force -Path $releaseCoverageDirectory | Out-Null
Write-Host '[QA_PROGRESS] 1/6 Java test suite started.' -ForegroundColor Cyan
$savedNativePreference = $ErrorActionPreference
try {
    $ErrorActionPreference = 'Continue'
    if ($javaProcessTrackingPreflightStatus -ne 'PASS') {
        $javaStage = [pscustomobject]@{
            RunId = $e2eRunId
            Stage = 'Java'
            Status = 'BLOCKED'
            GradleExitCode = $null
            Cleanup = 'NOT RUN'
            ProcessPreflightStatus = $javaProcessTrackingPreflightStatus
            ProcessPreflightId = $javaProcessTrackingPreflightProcessId
            Issues = @("Shared process-tree preflight: $javaProcessTrackingPreflightReason")
            Stdout = 'NOT RUN'
            Stderr = 'NOT RUN'
        }
        [IO.File]::WriteAllText(
            (Join-Path $releaseCoverageDirectory 'java-stage.json'),
            ($javaStage | ConvertTo-Json -Depth 7),
            [Text.UTF8Encoding]::new($false)
        )
        $javaTestExitCode = $null
        $qaFinalVerdict = 'BLOCKED'
        $qaFinalVerdictReason = "Java process-tree preflight is $javaProcessTrackingPreflightStatus; Java and dependent coverage were not started."
        Write-Warning 'Java and dependent coverage are BLOCKED. Independent JavaScript may continue under its own prerequisite; server/browser stages also require a PASS process-tracking gate.'
    } else {
        $javaStage = & (Join-Path $projectPath 'scripts/qa/Invoke-JavaStage.ps1') `
            -ProjectPath $projectPath -ArtifactDirectory $releaseCoverageDirectory -RunId $e2eRunId -TimeoutSeconds 900 `
            -PreflightProcessId $javaProcessTrackingPreflightProcessId -PreflightProcessStartedAt $javaProcessTrackingPreflightStartedAt
        $javaTestExitCode = $javaStage.GradleExitCode
        if ($javaStage.Status -eq 'BLOCKED') {
            $qaFinalVerdict = 'BLOCKED'
            $qaFinalVerdictReason = "Java stage blocked before a verified result. Inspect $releaseCoverageDirectory."
            Write-Warning 'Java stage is BLOCKED before a verified test result. Preserve java-stage.json and stdout/stderr; classify this as an environment or runner block, not an assertion failure.'
        }
    }
} finally {
    $ErrorActionPreference = $savedNativePreference
}
Write-Host "[QA_PROGRESS] Java status=$($javaStage.Status); actual Gradle exit=$javaTestExitCode" -ForegroundColor Cyan
if ($javaStage.Status -eq 'FAIL' -or ($null -ne $javaTestExitCode -and $javaTestExitCode -ne 0)) {
    $qaTestFailureObserved = $true
    if ($null -eq $qaFirstFailedTestStage) { $qaFirstFailedTestStage = 'Java' }
    $qaFinalVerdict = 'FAIL'
    $qaFinalVerdictReason = 'Java test suite failed; continue the remaining eligible profile stages and preserve this failure.'
    Write-Warning 'Java test failure recorded; continue JavaScript and later independent stages. Release coverage still requires Java PASS.'
}
```

If Java exits nonzero, retain its failure details and continue JavaScript, server startup, discovery, and browser suites when their own prerequisites pass. Release coverage remains `NOT RUN` because it requires a current-run Java PASS. Do not alter or erase the Java exit code.

Every profile runs the Java stage with the shared runner and a timeout of up to 900 seconds. The timeout may be adjusted before a run but must not be removed. The runner writes separate stdout/stderr files, `java-progress.jsonl`, and `java-stage.json` during execution, and records suite/test start and finish events with a per-run Gradle init script. Gradle stdout/stderr are retained in log files rather than printed directly to the console. The console shows startup notices, filtered suite/test start and finish markers, and a log-size heartbeat every 15 seconds. The runner checks whether the current `GRADLE_USER_HOME` or project `.gradle-test` path is writable using a per-run probe file; if not, it uses the ignored `build/qa-gradle-user-home` directory. Restore inherited environment values immediately after starting the child process. Test registration or startup alone is not a pass. Clean up only Gradle launchers, daemons, and workers tracked by PID, parent PID, and creation time; retain `BLOCKED` if process tracking permission or cleanup verification is insufficient. If a timeout interrupts the run, the actual Gradle exit code is null; do not interpret a forced-termination code as a test assertion failure.

Before the Java stage, every profile performs a read-only platform process-tree preflight (Windows CIM or Linux /proc) using the current PowerShell PID and process start time. Pass that PID and time to the Java runner only if preflight passes. The runner verifies that it is the same PowerShell process instance and skips a duplicate CIM preflight when they match. If preflight is `BLOCKED`, do not start Gradle; record Java and dependent coverage as `BLOCKED`/`NOT RUN`. Because the same process-tracking data is required to verify server PID and child-process ownership and to clean them up safely, do not start the server launcher either. Record server health and core browser cases as `BLOCKED`/`NOT RUN`, then continue account cleanup and reporting. JavaScript may proceed as an independent stage if its own prerequisites pass. If the permission boundary is the cause, rerun the selected profile with a new ID in an authorized execution context. Do not change ACLs, services, or persistent execution policy; preserve the initial block and the authorized-context result separately.

Thread dumps are `NOT RUN` by default. Specify `-CollectThreadDump` only when a separate QA run permits collection with the same permissions. For a verified worker, try the project's JDK `jcmd Thread.print` for up to 10 seconds and preserve stdout/stderr. Access denied or collection failure makes the diagnostic `BLOCKED`; it is not the reason tests stopped and is not an assertion failure. Do not elevate permissions, change ACLs, firewalls, or execution policy, or rerun automatically. If the runner session itself was interrupted, do not treat its last `RUNNING` record as a completed result.

In the recording-bundle JSON, record CLI stdout/stderr with secrets removed, actual exit code, signal, timeout, PID, and cleanup-verification status in `attempts`; record expected and missing files in `paths`/`missingPaths`. An install command exit code of 0 alone is not a pass; verify that files exist and check their sizes. Do not bypass this process with an install command from another execution context or an external recorder.

`build.gradle` makes the Gradle `test` task depend on `jsTest`. The QA run executes
the Java and JavaScript suites separately so that the Java result is not hidden by a
second JavaScript invocation and so the JavaScript runner can use the environment-safe
test isolation setting below. Record the `-x jsTest` option in the report.

Collect and report:

- Java unit test results
- Spring integration test results
- MyBatis and database-related test results
- Total test count
- Passed, failed, and errored test counts
- Failed test class, method, file, and line number
- Optimization regressions: `RoomPresenceServiceTest.roomSnapshotsUseCachedSettingsWithoutFurtherDatabaseQueries`, `RoomPresenceServiceTest.currentCountReturnsDistinctLiveParticipantsForTheRequestedRoom`, `RoomPresenceServiceTest.databaseRoomLookupDoesNotHoldThePresenceWriteLock`, `RoomPresenceServiceTest.staleRoomLookupCannotRejoinAfterEmptyRoomDeletionCompletes`, `RoomPresenceServiceTest.emptyRoomDatabaseDeleteDoesNotHoldThePresenceWriteLock`, `RoomPresenceServiceTest.lobbyCountBroadcastsOnlyWhenParticipantCountChanges`, `RoomPresenceServiceTest.lobbySnapshotReflectsTheLatestPresenceWhenAnotherJoinCompletes`, `RoomPresenceServiceTest.staleRoomCountBroadcastDoesNotOverwriteTheLatestPresenceCount`, `RoomPresenceServiceTest.lobbySnapshotReturnsRoomSummaryAndOnlineCountWithoutBroadcastingItToEveryone`, `RoomPresenceServiceTest.lobbySnapshotDoesNotPublishRoomStateOrBlockAnotherRoomsPresenceWrite`, and `RoomPresenceServiceTest.lobbySnapshotIsAvailableWhileRoomDeletionWorkersAreBlocked`
- Mapper query behavior: `MapperIntegrationTest.roomMapperReturnsRoomMetadataWithoutCountingMembersAndStillListsTransfersAndDeletesRoom` confirms `findAll`/`findById` do not aggregate `room_members`; `RoomControllerTest.roomListKeepsOnlineUsersSeparateFromRoomParticipantCounts` and `RoomControllerTest.roomCardReturnsOneFragmentWithTheLatestLiveCount` confirm the live in-memory count is applied by the web layer, and the card route reads only the requested room's live count
- Role-confirmation and final-defense phase results, including timer and permission assertions
- Restart recovery: `MapperIntegrationTest.interruptedGameRecoveryResetsOnlyRoomsThatArePlaying` and `RoomPresenceServiceTest.resetsInterruptedPlayingRoomsWhenApplicationBecomesReady`; report that persisted `PLAYING` rooms reset while `WAITING` rooms remain unchanged
- Mafia parity termination: `RoomGameServiceTest.endsOneMafiaOneDoctorGameAtParityBeforeTheNightCanRepeat`
- Updated role table and opening phase: `RoomGameServiceTest.assignsExactRoleCountsAtTheSupportedPlayerBoundaries`, `RoomGameServiceTest.confirmsRolesPrivatelyAndStartsTheFirstNightWhenEveryLivingPlayerConfirms`, and `RoomGameServiceTest.startsTheFirstNightWhenTheRoleConfirmationTimerExpiresInRealTime`; `RoomGameRules.assignRoles` shuffles player IDs before assigning the fixed composition, so the test compares the exact role multiset without assuming a fixed player-to-role mapping. The Playwright core case also observes `ROLE_ASSIGNMENT → NIGHT → DAY_DISCUSSION`.
- Signup nickname uniqueness: SignupServiceTest.rejectsInvalidInputsDuplicateEmailAndDuplicateNickname checks an already-used nickname message, SignupServiceTest.classifiesNicknameUniquenessRaceAsDuplicateNickname and SignupServiceTest.classifiesEmailUniquenessRaceAsDuplicateEmail cover the post-insert unique-constraint race, and MapperIntegrationTest.nicknameLookupAndUniqueConstraintRejectDuplicateNicknames checks the mapper lookup and database constraint. All three profiles run these Gradle tests.
- Help role composition: RoomGameRulesTest.exposesTheExactRoleCompositionForEverySupportedRoomCapacity and RoomControllerTest.roomDetailUsesLiveParticipantsInsteadOfDatabaseMembers cover exact 4?8 composition data in every profile.
- Private Mafia teammate identity: RoomGameServiceTest.privatelyShowsEachMafiaTheOtherMafiaAndKeepsPublicRolesHidden checks private assignment and public-role secrecy; the core flow verifies teammate data only for Mafia players, including solo Mafia at 4 players and teammate names at 7/8 players.
- Spy parity: `RoomGameRulesTest.uncontactedLivingSpyDoesNotTurnMafiaMinorityIntoParityVictory`, `RoomGameRulesTest.contactedLivingSpyCountsTowardMafiaParityVictory`, and `RoomGameServiceTest.countsOnlyAContactedSpyTowardTheMafiaParityThreshold`.
- Settings-save feedback is not part of profile browser validation; RoomControllerTest.savingRoomSettingsFlashesTheSuccessMessageForTheModal remains shared Java evidence.
- Reconnect grace: `RoomPresenceServiceTest.cancelsGameDepartureWhenThePlayerReconnectsWithinTheGracePeriod`, `RoomGameServiceTest.removesAQueuedNightActionWhenAPlayerLeavesAfterReconnectGrace`, and the Full-profile browser deadline/reconnect scenario cover reconnect, expiry, and pending-action handling.
- Completed-game statistics and XP: `RoomGameServiceTest.recordsOneOutcomeForEveryParticipantWhenTheGameFinishes`, `RoomGameServiceTest.doesNotRecordStatisticsBeforeACompletedGame`, `MapperIntegrationTest.completedGameUpdatesEachAccountOnceEvenWhenTheResultIsReplayed`, and the profile E2E verify totals, +500 win XP, +100 loss XP, and replay.
- Lobby authorization: `WebSocketAuthorizationInterceptorTest.allowsPublicLobbySubscriptionWithoutLogin`, `WebSocketAuthorizationInterceptorTest.requiresLoginForPrivateLobbyPresenceSnapshot`, and `WebSocketAuthorizationInterceptorTest.allowsAuthenticatedLobbyPresenceSnapshotRequest`. Public incremental topics remain anonymous-readable; private initial snapshots require an authenticated session. Do not claim the removed anonymous full-snapshot throttle tests executed.
- Game-start delegation, ordering, and rollback: `ControllerDelegationTest.presenceControllerDelegatesGameStartToPresenceService`, `RoomPresenceServiceTest.usesTheCurrentFivePlayersWhenTheSixthLeavesBeforeStart`, `RoomPresenceServiceTest.restoresWaitingStatusWhenCreatingTheGameInstanceFails`, and `RoomGameServiceTest.removesPartiallyStartedGameWhenPublishingTheInitialStateFails`
- Relevant console output
- JUnit XML and Gradle HTML report paths

## 2. JavaScript Tests

Print `[QA_PROGRESS] 2/6 JavaScript test suite started.` before the command and
record its real exit code and summary afterward. Browser recording begins only when
the selected Playwright test page exists.

Run:

```powershell
Write-Host '[QA_PROGRESS] 2/6 JavaScript test suite started.' -ForegroundColor Cyan
$releaseJavaScriptTapPath = Join-Path $releaseCoverageDirectory 'javascript-tests.tap'
$releaseJavaScriptStartedAt = (Get-Date).ToUniversalTime()
$savedNativePreference = $ErrorActionPreference
try {
    $ErrorActionPreference = 'Continue'
    $releaseJavaScriptOutput = @(& $qaNpmCommand --silent run test:js 2>&1)
    $javaScriptTestExitCode = $LASTEXITCODE
} finally {
    $ErrorActionPreference = $savedNativePreference
}
$releaseJavaScriptTapLines = @($releaseJavaScriptOutput | ForEach-Object { [string]$_ })
$releaseJavaScriptTapText = if ($releaseJavaScriptTapLines.Count -gt 0) {
    [string]::Join([Environment]::NewLine, [string[]]$releaseJavaScriptTapLines) + [Environment]::NewLine
} else { '' }
[IO.File]::WriteAllText($releaseJavaScriptTapPath, $releaseJavaScriptTapText, [Text.UTF8Encoding]::new($false))
foreach ($line in $releaseJavaScriptTapLines) { Write-Host $line }
Write-Host "[QA_PROGRESS] JavaScript test suite exited with code $javaScriptTestExitCode." -ForegroundColor Cyan
if ($null -ne $javaScriptTestExitCode -and $javaScriptTestExitCode -ne 0) {
    $qaTestFailureObserved = $true
    if ($null -eq $qaFirstFailedTestStage) { $qaFirstFailedTestStage = 'JavaScript' }
    $qaFinalVerdict = 'FAIL'
    $qaFinalVerdictReason = 'JavaScript test suite failed; continue discovery and browser stages when their prerequisites pass.'
    Write-Warning 'JavaScript failure recorded; continue coverage when TAP is complete and continue later independent stages.'
}
```

If JavaScript exits nonzero, retain its failure details. Run coverage only when its Java and TAP evidence prerequisites pass; continue server startup, discovery, and browser suites when their own prerequisites pass.

The `package.json` `test:js` script is the single source for the JavaScript test set used by all six QA profiles. It includes case-result, dated-output, current Playwright page-video recorder, and self-healing policy regressions. The Java and JavaScript optimization and worker-probe regression checks are common gates in Smoke, Regression, Full, and their self-healing variants; only the Playwright scope and phase timing differ by base profile.
`--test-isolation=none` keeps the Node test runner in one process, which is required
in restricted Windows environments where the default per-file child-process spawn can
return `EPERM`. Do not run `npm install` or download test browsers as part of QA. The sole automatic-install exception is the missing Playwright native recording bundle and its required companions through the common preflight helper.

Verify and report:

- Total JavaScript test count
- Passed and failed test counts
- QA profile defaults, scenario/replay scope, timing/evidence flags, and rejection of invalid or out-of-profile player counts
- STOMP communication
- Lobby and participant synchronization
- Optimized lobby room-card flow: a missing live room is fetched from `/rooms/{roomId}/card`, inserted with its latest count, kept consistent with the active search/filter/order, and discarded if its count reaches zero or navigation begins before the response arrives
- Room settings capacity validation, password protection, host reconnect, and server-side capacity/lock synchronization.

- Experience-based level boundaries and default experience fallback in the shared Java test suite
- Ready state handling
- Server-authoritative game phases, transitions, timers, and action permissions
- Role confirmation requests and phase advancement

- Nominee-only public chat permission during final defense
- Private role delivery and secrecy
- Private Mafia teammate data is sent only to Mafia players; a solo Mafia has no teammates, and Spy/citizen roles receive no Mafia teammate data
- Nomination and execution vote rules
- Private police investigation results
- Investigation results use faction labels separately from exact Spy/Medium role data
- Game result publication
- Participant life status follows the server game state and reports eliminated players as dead


- Participant-card interactions: clicking a legal game target updates the existing target selector; throughout an active game, alive or eliminated participants can create/update private role memos for other participants. Memos use the current room/user key; cards reserved for the current vote/night action keep their action-selection behavior, and memo entry closes when the game finishes




- Phase guidance is published once per transition and delivered through the public room topic

- Finished-game channel reset: only `PUBLIC` remains selectable and dead-player public messages stay on the public topic
- Reconnection handling

The active-game reload check is profile-aware: Full requires at least 20 seconds
remaining in `NIGHT` and verifies that reconnect restores the same phase. Smoke
and Regression use three-second phases, so they verify WebSocket/game-panel
restoration without requiring the phase to remain unchanged while the page
reloads. All profiles then verify the next day and its investigation results.

Report the standalone JavaScript result separately from the Gradle Java result. If the
direct Node command is unavailable, classify JavaScript as `BLOCKED`; do not silently
replace it with source inspection.

### 0.1.2-beta Shared Release-Coverage Checks

Smoke, Regression, and Full use the same Java runner and JavaScript test files from the shared execution list above. Coverage runs once when current-run Java is PASS and the JavaScript TAP is complete. An unrelated JavaScript failure does not by itself block coverage; the verifier checks the required Java/Javascript cases against current-run evidence and fails if a required case did not pass. If Java is not PASS or TAP is incomplete, do not run the verifier and record coverage as `BLOCKED`/`NOT RUN`. If an environment block prevents Java or TAP prerequisites from being prepared, record coverage as `BLOCKED`/`NOT RUN`; do not report missing prerequisite artifacts as failed checks. Verify actual required-case passes in JUnit XML and TAP generated after this run started. Missing, failed, skipped, or reused results from an earlier run are not passes. Do not base the verdict on fixed file or test-case counts.

If Java is `BLOCKED` because process-tracking permission is unavailable, preserve Java and coverage as `BLOCKED` for that run and do not retry coverage with those artifacts. When continuing in an authorized process-execution context, run QA with a new `E2E_RUN_ID` so Java XML, JavaScript TAP, and the report are written to a new path. A later `PASS` must not overwrite the initial `BLOCKED` record.

```powershell
$releaseJavaScriptTapComplete = $false
$releaseJavaScriptTapReason = ''
if ($null -ne $javaScriptTestExitCode -and
    (Test-Path -LiteralPath $releaseJavaScriptTapPath -PathType Leaf)) {
    try {
        $tapText = [IO.File]::ReadAllText($releaseJavaScriptTapPath)
        $tapPlanMatches = [regex]::Matches($tapText, '(?m)^1\.\.(\d+)\s*$')
        $tapResultCount = [regex]::Matches($tapText, '(?m)^(?:ok|not ok)\s+\d+\s+-').Count
        if ((Get-Item -LiteralPath $releaseJavaScriptTapPath).LastWriteTimeUtc -lt $releaseJavaScriptStartedAt.ToUniversalTime()) {
            throw 'The TAP file predates the current JavaScript test stage.'
        }
        if ($tapText -notmatch '(?m)^TAP version \d+\s*$' -or $tapPlanMatches.Count -ne 1) {
            throw 'The TAP header or final top-level result plan is missing or duplicated.'
        }
        $tapPlannedResultCount = [int]$tapPlanMatches[0].Groups[1].Value
        if ($tapPlannedResultCount -ne $tapResultCount) {
            throw "The TAP plan declares $tapPlannedResultCount results but contains $tapResultCount top-level result lines."
        }
        $releaseJavaScriptTapComplete = $true
    } catch {
        $releaseJavaScriptTapReason = $_.Exception.GetType().Name + ': ' + $_.Exception.Message
    }
}

if ($null -ne $javaScriptTestExitCode -and -not $releaseJavaScriptTapComplete) {
    if ($null -eq $qaFirstFailedTestStage) { $qaFirstFailedTestStage = 'JavaScript TAP validation' }
    if ($qaFinalVerdict -ne 'FAIL') {
        $qaFinalVerdict = 'BLOCKED'
        $qaFinalVerdictReason = "JavaScript TAP validation failed: $releaseJavaScriptTapReason. Release coverage is blocked; continue later independent stages."
    }
    Write-Warning "JavaScript TAP output is incomplete; release coverage cannot run, but later independent stages continue. $releaseJavaScriptTapReason"
}

if ($null -eq $javaStage -or $javaStage.Status -ne 'PASS' -or $javaTestExitCode -ne 0) {
    $releaseCoverageStatus = 'BLOCKED'
    $releaseCoverageReason = 'Java suite did not complete PASS; coverage requires current-run Java XML and was not started.'
    Write-Warning "Release coverage BLOCKED: $releaseCoverageReason"
} elseif ($null -eq $javaScriptTestExitCode -or
    -not (Test-Path -LiteralPath $releaseJavaScriptTapPath -PathType Leaf) -or
    $null -eq $releaseJavaScriptStartedAt -or
    (Get-Item -LiteralPath $releaseJavaScriptTapPath).LastWriteTimeUtc -lt $releaseJavaScriptStartedAt.ToUniversalTime() -or
    -not $releaseJavaScriptTapComplete) {
    $releaseCoverageStatus = 'BLOCKED'
    $releaseCoverageReason = if ([string]::IsNullOrWhiteSpace($releaseJavaScriptTapReason)) {
        'Current-run JavaScript TAP output was missing, stale, or incomplete; coverage was not started.'
    } else {
        "Current-run JavaScript TAP output was incomplete: $releaseJavaScriptTapReason"
    }
    Write-Warning "Release coverage BLOCKED: $releaseCoverageReason"
} else {
    $savedNativePreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        node scripts/qa/verify-release-coverage.mjs `
            --java-results (Join-Path $projectPath 'build/test-results/test') `
            --javascript-tap $releaseJavaScriptTapPath `
            --since $releaseCoverageStartedAt `
            --output (Join-Path $releaseCoverageDirectory 'release-coverage.json') 2>&1 |
            Tee-Object (Join-Path $releaseCoverageDirectory 'release-coverage.log')
        $releaseCoverageExitCode = $LASTEXITCODE
        $releaseCoverageStatus = if ($releaseCoverageExitCode -eq 0) { 'PASS' } else { 'FAIL' }
    } finally {
        $ErrorActionPreference = $savedNativePreference
    }
    if ($releaseCoverageStatus -eq 'FAIL') {
        $qaTestFailureObserved = $true
        if ($null -eq $qaFirstFailedTestStage) { $qaFirstFailedTestStage = 'Release coverage' }
        $qaFinalVerdict = 'FAIL'
        $qaFinalVerdictReason = 'Release coverage failed; continue the eligible discovery and browser stages and preserve this failure.'
        Write-Warning 'Release evidence failed; continue later independent browser suites.'
    }
}
Write-Host "[QA_PROGRESS] Release coverage status=$releaseCoverageStatus; exit=$releaseCoverageExitCode; reason=$releaseCoverageReason" -ForegroundColor Cyan
```

Smoke, Regression, and Full all calculate release coverage from current-run Java and
JavaScript evidence when those coverage prerequisites pass. A coverage result never
gates otherwise-ready browser suites.

| Release report item | Common check in all profiles | Separate browser/production evidence |
|---|---|---|
| TASK-01 | Java regressions for partial/full Mafia non-submission, protection/defense, concurrent submissions, and deadline boundaries | Distinguish selection from actual submission. Do not claim an aggregation bug is fixed unless it was reproduced. |
| TASK-02 / FIND-01 | Java regressions for private handling of save failures, retries, duplicate-stat prevention, and timers in other rooms | Measure production DB latency separately. |
| TASK-03 | 100 H2 create-game-all-players-leave-delete cycles, deletion failures, and scheduled-task cleanup | Heap samples alone do not establish the absence of long-term leaks. |
| TASK-04 | Java regressions for room setup/start/return-to-waiting and immediate/scheduled host transfer while another room is delayed | Mock delays do not guarantee production throughput. |
| TASK-05 / FIND-02·04 | JS regressions for shared-state policy, role ordering/UUID/expiry, and presence versions | Report actual multi-browser reconnect behavior using the relevant E2E results. |
| TASK-06 | JS regressions for end-of-game memo storage, optional properties, target removal, next games, and reconnects | Distinguish actual role visibility from removal of inferred notes. |
| TASK-09 / FIND-05 | Java/JS regressions for online/room count separation, multiple tabs, and delayed lobby snapshots | Distinguish actual lobby/connection changes from core results. |
| TASK-10 | Java regressions for existing chat permissions and recipient policy | New feature expansion is separate future work. |
| TASK-11 | Excluded from the request and the common execution checks | Multi-server adoption validation was not run. |
| TASK-12 | Java regressions for reconnect/delete/new-game scheduled cancellation | Preserve the existing direct-key cancellation implementation. |
| TASK-13 / FIND-03 | Java regressions for real Spring template/destination resolution and forwarding only the requesting session for state/role/result requests | Also verify preservation of user-wide notifications and public-topic scope. |
| TASK-14 | Java/JS regressions for the requester's lobby snapshot and stale-fetch/deletion protection | Common lobby-screen checks. |
| TASK-15 | JS regressions for 8 players, 100 iterations, zero card/option regeneration, and focus retention | Distinguish jsdom measurements from real-browser performance. |
| TASK-16 | Java regressions for server phase metadata, default/current time, and minimum player count | Only Full checks actual production phase durations. |
| TASK-17 | Java regressions for the shared WebSocket error format, Korean error messages, and `broadcast=false` | Distinguish expected errors from server outages. |

Required class/method and JavaScript test names are maintained in `scripts/qa/verify-release-coverage.mjs`. A `PASS` in `release-coverage.json` is evidence of common regression execution; it does not replace browser or production-load validation. Browser entries remain `NOT RUN` because they require separate evidence. Record the selected profile's actual core browser results separately in the final report. Do not overwrite reports from earlier failures.

## 3. Playwright E2E Tests

Print `[QA_PROGRESS] 3/6 Playwright/server lifecycle started.` before the shared
lifecycle. Browser page recording runs during each selected browser scenario; preflight, suites and cleanup progress are retained as console logs.

The shared preflight above checks the same `child_process.fork` capability that
Playwright needs for its worker runner. Smoke, Regression, and Full all use the same
PowerShell source checks and worker-probe helper. Run sections 3.1–3.5 only when both
`$e2eEnabled` and `$playwrightWorkerAvailable` are `$true`. Within that branch, start
the QA server only when `$javaProcessTrackingPreflightStatus` is `PASS`;
Playwright discovery/core also require a healthy QA server. When process tracking is blocked, do not start Gradle
for the server or any Playwright command: record server startup as `BLOCKED`, health
and browser suites as `NOT RUN`, and server cleanup as `NOT RUN` because no server
process was started. Continue independent account cleanup and reporting. When
`$e2eEnabled` is `$false`, mark E2E items `NOT RUN`. A PowerShell source/parser/probe failure produces a
Korean preflight report and aborts the whole run before database access,
Java/JavaScript tests, server startup, or Playwright discovery; all those later items
are `NOT RUN`/`NOT STARTED`. The report includes script BOM/parser status, readiness
response, child exit code, timeout/spawn classification, launcher/worker PID
ownership, and cleanup status.

Keep the entire shared server lifecycle inside the same conditional branch for all
six profiles. The preflight must run before section 1, and its branch must be
checked before the `Start-Process` block in section 3.1.

### 3.1 Prepare the Test Environment

Reuse the run ID and result directory initialized before preflight. Keep the same
directory for Java, JavaScript, Playwright, cleanup, and report evidence:

```powershell
if (-not $env:E2E_RUN_ID -or -not (Test-Path -LiteralPath $testResultPath)) {
    throw 'QA run id/output directory was not initialized before preflight.'
}

# The imported common helper uses Windows listeners or Linux /proc socket ownership.

$existingServerProcessIds = @(Get-QAListeningProcessIds -Port $serverPort)

$startedServer = $false
$serverLaunchAttempted = $false
$appProcess = $null
$launcherStartTime = $null
$serverLaunchTime = $null
$qaApplicationProcessId = $null
$qaServerProcessId = $null
$startupStdoutPath = Join-Path $testResultPath ("bootRun.$env:E2E_RUN_ID.stdout.log")
$startupStderrPath = Join-Path $testResultPath ("bootRun.$env:E2E_RUN_ID.stderr.log")
$serverStartupDiagnosticsPath = Join-Path $testResultPath 'server-startup-events.jsonl'
$qaObservedServerProcesses = @{}
$qaServerProcessTreeObserved = $false
$qaServerProcessInventoryHadFailure = $false
$qaServerProcessInventoryReason = ''
$qaServerDiagnosticWriteFailure = ''
if (Test-Path -LiteralPath $serverStartupDiagnosticsPath) {
    throw "Refusing to overwrite startup diagnostics: $serverStartupDiagnosticsPath"
}
[IO.File]::WriteAllText($serverStartupDiagnosticsPath, '', [Text.UTF8Encoding]::new($false))

function Get-QAStartupLogText {
    $logParts = @()
    foreach ($logPath in @($startupStdoutPath, $startupStderrPath)) {
        if (Test-Path $logPath) {
            $logParts += Get-Content -Raw -Encoding utf8 $logPath
        }
    }
    $logParts -join "`n"
}

function Get-QAApplicationProcessIdFromLog {
    $startupText = Get-QAStartupLogText
    if ($startupText -match 'Starting MafiagameApplication using .* with PID (?<pid>\d+)') {
        return [int]$Matches['pid']
    }
    $null
}

function Test-QAApplicationProcessIdentity {
    param(
        [Parameter(Mandatory)][int]$ProcessId,
        [Parameter(Mandatory)][datetime]$LaunchTime
    )

    $process = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if ($null -eq $process -or $process.ProcessName -notin @('java', 'javaw')) {
        return $false
    }
    try {
        return $process.StartTime -ge $LaunchTime.AddSeconds(-2)
    } catch {
        return $false
    }
}

function Write-QAServerStartupDiagnostic {
    param([Parameter(Mandatory)][string]$Event)

    $tree = Get-QAOwnedProcessTree `
        -RootProcessId $appProcess.Id `
        -RootStartedAt $launcherStartTime `
        -ExpectedRootName $qaServerLaunch.ExpectedRootName
    if ($tree.Status -eq 'PASS') {
        $script:qaServerProcessTreeObserved = $true
        foreach ($process in $tree.Processes) {
            $key = [string]$process.ProcessId
            if ($script:qaObservedServerProcesses.ContainsKey($key) -and
                $script:qaObservedServerProcesses[$key].CreatedAt -ne $process.CreatedAt) {
                $script:qaServerProcessInventoryHadFailure = $true
                $script:qaServerProcessInventoryReason = "PID $key changed identity during the run."
                continue
            }
            $script:qaObservedServerProcesses[$key] = $process
        }
    } elseif ($tree.Status -eq 'BLOCKED') {
        $script:qaServerProcessInventoryHadFailure = $true
        $script:qaServerProcessInventoryReason = $tree.Reason
    }

    $appProcess.Refresh()
    $launcherExited = $appProcess.HasExited
    $launcherExitCode = if ($launcherExited) { $appProcess.ExitCode } else { $null }
    $stdoutBytes = if (Test-Path -LiteralPath $startupStdoutPath) { (Get-Item -LiteralPath $startupStdoutPath).Length } else { 0 }
    $stderrBytes = if (Test-Path -LiteralPath $startupStderrPath) { (Get-Item -LiteralPath $startupStderrPath).Length } else { 0 }
    $startupText = Get-QAStartupLogText
    $applicationPid = Get-QAApplicationProcessIdFromLog
    $eventData = [ordered]@{
        At = [DateTimeOffset]::UtcNow.ToString('o')
        Event = $Event
        ElapsedSeconds = [Math]::Round(([DateTime]::UtcNow - $serverLaunchTime.ToUniversalTime()).TotalSeconds, 3)
        LauncherPid = $appProcess.Id
        LauncherExited = $launcherExited
        LauncherExitCode = $launcherExitCode
        ApplicationPid = $applicationPid
        StartupMarkerSeen = ($startupText -match 'Started MafiagameApplication')
        ProcessTreeStatus = $tree.Status
        ProcessTreeReason = $tree.Reason
        Processes = @($tree.Processes)
        StdoutBytes = $stdoutBytes
        StderrBytes = $stderrBytes
    }
    try {
        Write-QAJsonLine -Path $serverStartupDiagnosticsPath -Data $eventData
    } catch {
        $script:qaServerDiagnosticWriteFailure = $_.Exception.GetType().Name + ': ' + $_.Exception.Message
        try {
            Write-QAJsonLine -Path $qaRunnerEventsPath -Data ([ordered]@{
                At = [DateTimeOffset]::UtcNow.ToString('o')
                Stage = 'QA server startup diagnostics'
                Status = 'BLOCKED'
                Reason = $script:qaServerDiagnosticWriteFailure
            })
        } catch { Write-Warning 'Startup diagnostic logging failed; original server stage handling continues.' }
    }
    $eventData
}
function Get-QAObservedServerProcessStatus {
    $stillRunning = [Collections.Generic.List[int]]::new()
    $verificationFailures = [Collections.Generic.List[int]]::new()
    foreach ($owned in $script:qaObservedServerProcesses.Values) {
        try {
            $current = Get-QAProcessMetadata -ProcessId ([int]$owned.ProcessId)
            if ($null -eq $current) { continue }
            $expectedCreatedAt = [datetime]::Parse(
                [string]$owned.CreatedAt,
                [Globalization.CultureInfo]::InvariantCulture,
                [Globalization.DateTimeStyles]::RoundtripKind
            )
            $deltaMs = [Math]::Abs(($current.CreationTime.ToUniversalTime() - $expectedCreatedAt.ToUniversalTime()).TotalMilliseconds)
            if ($deltaMs -le 3000) { $stillRunning.Add([int]$owned.ProcessId) }
            # A PID reused by a different process instance does not identify this run's process.
        } catch {
            $verificationFailures.Add([int]$owned.ProcessId)
        }
    }
    [pscustomobject]@{
        StillRunning = @($stillRunning.ToArray())
        VerificationFailures = @($verificationFailures.ToArray())
    }
}
```
```

Smoke, Regression, and Full all use this same server lifecycle; profile-specific
branches may select test scope and phase timing only. Keep process startup, health
checking, account cleanup, and this finalizer in one outer `try/finally` for every
profile. In particular, the `try` must begin before `Start-Process`; set
`$serverLaunchAttempted` immediately before invoking it and set `$startedServer`
immediately after it returns, before log inspection, health checks, or any other
operation that can throw. H2 cleanup uses the launch-attempt flag conservatively so
an uncertain startup cannot be reported as a discarded database.

Use `test/e2e/qa-profiles.json` for profile-specific counts, timing,
traces, and videos. This section defines the shared server lifecycle only.

Start a fresh application instance built from the current workspace. Do not stop or
reuse the user's existing server. This block is the first body of the shared outer
`try`; do not execute it outside the `try/finally` lifecycle:

```powershell
if ($javaProcessTrackingPreflightStatus -ne 'PASS') {
    $startedServer = $false
    $serverStartupGateStatus = 'BLOCKED'
    $serverStartupGateReason = "Server launch skipped because process tracking preflight was $javaProcessTrackingPreflightStatus. $javaProcessTrackingPreflightReason"
    Write-Warning "$serverStartupGateReason No QA launcher was started; health, core browser cases, and server cleanup remain NOT RUN."
    try {
        Write-QAJsonLine -Path $qaRunnerEventsPath -Data ([ordered]@{
            At = [DateTimeOffset]::UtcNow.ToString('o')
            Stage = 'QA server startup gate'
            Status = 'BLOCKED'
            ProcessTrackingStatus = $javaProcessTrackingPreflightStatus
            ProcessTrackingReason = $javaProcessTrackingPreflightReason
            LauncherStarted = $false
        })
    } catch { Write-Warning 'Could not record the server startup gate; continue cleanup and report with the console reason.' }
} else {
    Write-Host '[QA_PROGRESS] 3/6 Starting the fresh QA application server.' -ForegroundColor Cyan
    if ($existingServerProcessIds.Count -gt 0) {
        throw "QA port $serverPort is already in use by PID(s) $($existingServerProcessIds -join ', '). Choose an unused serverPort and matching baseUrl."
    }
    $qaJavaTempPath = Join-Path $testResultPath 'java-tmp'
    New-Item -ItemType Directory -Path $qaJavaTempPath -Force | Out-Null
    $qaJavaTempPath = (Resolve-Path -LiteralPath $qaJavaTempPath).Path
    $previousGradleUserHome = $env:GRADLE_USER_HOME
    $previousServerPort = $env:SERVER_PORT
    $previousServerProfile = $env:E2E_PROFILE
    $previousPhaseProfile = $env:MAFIAGAME_PHASE_PROFILE
    $previousTemp = $env:TEMP
    $previousTmp = $env:TMP
    $previousServerJavaHome = $env:JAVA_HOME
    $qaDatabaseEnvironmentNames = @(
        'SPRING_APPLICATION_JSON',
        'SPRING_DATASOURCE_URL',
        'SPRING_DATASOURCE_DRIVER_CLASS_NAME',
        'SPRING_DATASOURCE_USERNAME',
        'SPRING_DATASOURCE_PASSWORD',
        'SPRING_SQL_INIT_MODE',
        'SPRING_SQL_INIT_SCHEMA_LOCATIONS',
        'SPRING_FLYWAY_ENABLED',
        'DB_USERNAME',
        'DB_PASSWORD'
    )
    $previousQaDatabaseEnvironment = @{}
    foreach ($qaEnvironmentName in $qaDatabaseEnvironmentNames) {
        $previousQaDatabaseEnvironment[$qaEnvironmentName] = [pscustomobject]@{
            Exists = Test-Path -LiteralPath "Env:$qaEnvironmentName"
            Value = [Environment]::GetEnvironmentVariable($qaEnvironmentName, 'Process')
        }
    }
    try {
        $env:GRADLE_USER_HOME = Join-Path $projectPath '.gradle-test'
        $env:SERVER_PORT = "$serverPort"
        $env:E2E_PROFILE = $e2eProfile
        $env:MAFIAGAME_PHASE_PROFILE = $phaseProfile
        if ($env:QA_JAVA_HOME) { $env:JAVA_HOME = $env:QA_JAVA_HOME } elseif ($env:JDK17_HOME) { $env:JAVA_HOME = $env:JDK17_HOME }
        # Spring Boot checks ownership of its temp directory. Isolate it from a shared
        # Windows TEMP folder that may have been created by another account.
        $env:TEMP = $qaJavaTempPath
        $env:TMP = $qaJavaTempPath
        if ($databaseMode -eq 'isolated-h2') {
            foreach ($qaInheritedSetting in @(
                'SPRING_DATASOURCE_URL',
                'SPRING_DATASOURCE_DRIVER_CLASS_NAME',
                'SPRING_DATASOURCE_USERNAME',
                'SPRING_DATASOURCE_PASSWORD',
                'SPRING_SQL_INIT_MODE',
                'SPRING_SQL_INIT_SCHEMA_LOCATIONS',
                'SPRING_FLYWAY_ENABLED',
                'DB_USERNAME',
                'DB_PASSWORD'
            )) {
                Remove-Item -LiteralPath "Env:$qaInheritedSetting" -ErrorAction SilentlyContinue
            }
            $h2SpringProperties = [ordered]@{
                spring = [ordered]@{
                    datasource = [ordered]@{
                        url = $h2DatabaseConfiguration.JdbcUrl
                        'driver-class-name' = $h2DatabaseConfiguration.DriverClassName
                        username = $h2DatabaseConfiguration.Username
                        password = $h2DatabaseConfiguration.Password
                    }
                    sql = [ordered]@{
                        init = [ordered]@{
                            mode = 'always'
                            'schema-locations' = $h2DatabaseConfiguration.SchemaLocation
                        }
                    }
                    flyway = [ordered]@{ enabled = $false }
                }
            }
            $env:SPRING_APPLICATION_JSON = ConvertTo-Json -InputObject $h2SpringProperties -Depth 8 -Compress
        }
        $serverLaunchTime = Get-Date
        $qaServerLaunch = Get-QAGradleLaunch -ProjectPath $projectPath -GradleArguments @('bootRun', '--no-daemon')
        $qaServerStartOptions = $qaServerLaunch.StartOptions
        $serverLaunchAttempted = $true
        $appProcess = Start-Process @qaServerStartOptions `
            -RedirectStandardOutput $startupStdoutPath `
            -RedirectStandardError $startupStderrPath
        $startedServer = $true
        $serverStartupGateStatus = 'STARTED'
        $launcherStartTime = $appProcess.StartTime
    }
    finally {
        foreach ($qaEnvironmentName in $qaDatabaseEnvironmentNames) {
            $previousValue = $previousQaDatabaseEnvironment[$qaEnvironmentName]
            if ($previousValue.Exists) {
                [Environment]::SetEnvironmentVariable($qaEnvironmentName, $previousValue.Value, 'Process')
            } else {
                Remove-Item -LiteralPath "Env:$qaEnvironmentName" -ErrorAction SilentlyContinue
            }
        }
        if ($null -eq $previousGradleUserHome) { Remove-Item Env:GRADLE_USER_HOME -ErrorAction SilentlyContinue } else { $env:GRADLE_USER_HOME = $previousGradleUserHome }
        if ($null -eq $previousServerPort) { Remove-Item Env:SERVER_PORT -ErrorAction SilentlyContinue } else { $env:SERVER_PORT = $previousServerPort }
        if ($null -eq $previousServerProfile) { Remove-Item Env:E2E_PROFILE -ErrorAction SilentlyContinue } else { $env:E2E_PROFILE = $previousServerProfile }
        if ($null -eq $previousPhaseProfile) { Remove-Item Env:MAFIAGAME_PHASE_PROFILE -ErrorAction SilentlyContinue } else { $env:MAFIAGAME_PHASE_PROFILE = $previousPhaseProfile }
        if ($null -eq $previousServerJavaHome) { Remove-Item Env:JAVA_HOME -ErrorAction SilentlyContinue } else { $env:JAVA_HOME = $previousServerJavaHome }
        if ($null -eq $previousTemp) { Remove-Item Env:TEMP -ErrorAction SilentlyContinue } else { $env:TEMP = $previousTemp }
        if ($null -eq $previousTmp) { Remove-Item Env:TMP -ErrorAction SilentlyContinue } else { $env:TMP = $previousTmp }
    }

    Write-QAServerStartupDiagnostic -Event 'launcher-started' | Out-Null
}
```

### 3.2 Server Health Check

Wait up to 60 seconds. The HTTP endpoint is checked only after the newly started
process reports that the current application finished starting. This prevents an
old process already serving the same port from being mistaken for this QA run.
Probe immediately after the startup marker, then retry once per second:

```powershell
if ($javaProcessTrackingPreflightStatus -ne 'PASS') {
    $response = $null
    $startupReady = $false
    $serverStartupGateStatus = 'BLOCKED'
    Write-Host "[QA_PROGRESS] Server health check NOT RUN: process tracking preflight was $javaProcessTrackingPreflightStatus; launcher was not started." -ForegroundColor Yellow
} else {
    $response = $null
    $startupReady = $false
    $deadline = (Get-Date).AddSeconds(60)

while ((Get-Date) -lt $deadline -and $response -ne 200) {
    Write-QAServerStartupDiagnostic -Event 'health-poll' | Out-Null
    $startupText = Get-QAStartupLogText

    if ($startupText -match 'APPLICATION FAILED TO START|Web server failed to start|Port .* was already in use') {
        throw "The QA application failed during startup. Inspect $startupStdoutPath and $startupStderrPath."
    }

    $loggedApplicationProcessId = Get-QAApplicationProcessIdFromLog
    if ($null -ne $loggedApplicationProcessId) {
        if ($null -ne $qaApplicationProcessId -and $qaApplicationProcessId -ne $loggedApplicationProcessId) {
            throw "The QA startup logs reported multiple application PIDs ($qaApplicationProcessId, $loggedApplicationProcessId)."
        }
        $qaApplicationProcessId = $loggedApplicationProcessId
        if (-not (Test-QAApplicationProcessIdentity -ProcessId $qaApplicationProcessId -LaunchTime $serverLaunchTime)) {
            throw "The logged QA Java process $qaApplicationProcessId is no longer present or its identity cannot be verified."
        }
    } elseif ($appProcess.HasExited) {
        throw "The Gradle launcher exited before logging the QA application PID. Inspect $startupStdoutPath and $startupStderrPath."
    }

    $startupReady = $startupText -match 'Started MafiagameApplication'

    if ($startupReady) {
        if ($null -eq $qaApplicationProcessId) {
            throw 'The application startup marker appeared without the earlier application PID marker.'
        }
        $listenerProcessIds = @(Get-QAListeningProcessIds -Port $serverPort)
        if ($listenerProcessIds.Count -gt 1) {
            throw "Could not uniquely identify the new QA server on port $serverPort; listener PIDs: $($listenerProcessIds -join ', ')."
        }
        if ($listenerProcessIds.Count -eq 1) {
            $qaServerProcessId = [int]$listenerProcessIds[0]
            if ($qaServerProcessId -ne $qaApplicationProcessId) {
                throw "Port $serverPort is owned by PID $qaServerProcessId, not the QA application PID $qaApplicationProcessId. Leave the unverified listener untouched."
            }
        }

        try {
            $response = (Invoke-WebRequest -Uri "$baseUrl/login" -UseBasicParsing -TimeoutSec 3).StatusCode
        } catch {
            $response = $null
        }
    }

    if ($response -ne 200) {
        Start-Sleep -Seconds 1
    }
}

if (-not $startupReady -or $response -ne 200 -or $null -eq $qaApplicationProcessId -or $null -eq $qaServerProcessId) {
    $serverStartupGateStatus = 'BLOCKED'
    $serverStartupGateReason = 'The newly started application did not meet the verified process identity and HTTP 200 health gate.'
    Write-QAServerStartupDiagnostic -Event 'health-timeout' | Out-Null
    throw "The newly started application did not report a healthy startup within 60 seconds. Inspect $startupStdoutPath, $startupStderrPath, and $serverStartupDiagnosticsPath."
}
Write-QAServerStartupDiagnostic -Event 'health-ready' | Out-Null
$serverStartupGateStatus = 'PASS'
$serverStartupGateReason = ''
}
```

Record the result:

- HTTP 200: `PASS`
- Missing `Started MafiagameApplication`, an exited process, a startup error, no response, timeout, or other status: `BLOCKED`; do not run Playwright against any process that was already listening on the port.

### 3.3 Run Playwright

Run only the selected profile functional core gameplay cases and preserve the exact case-result and required gameplay-video gates.



Set the common browser environment:

powershell:
$env:PLAYER_COUNTS = $playerCounts
$env:BASE_URL = $baseUrl
$env:E2E_PROFILE = $e2eProfile
if ($null -ne $onlineBaseline) {
    $env:ONLINE_BASELINE = [string]$onlineBaseline
} else {
    Remove-Item Env:ONLINE_BASELINE -ErrorAction SilentlyContinue
}

Use one worker and disable retries. Smoke and Regression do not need a separate
discovery pass. Full discovers only the core scenario file before account creation:

powershell:
if ($javaProcessTrackingPreflightStatus -ne 'PASS') {
    $discoveryExitCode = $null
    Write-Host "[QA_PROGRESS] Playwright discovery NOT RUN: process tracking preflight was $javaProcessTrackingPreflightStatus." -ForegroundColor Yellow
} elseif ($qaBaseProfile -eq 'full') {
    $env:PLAYWRIGHT_OUTPUT_STAGE = 'discovery'
    $savedNativeErrorActionPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        & $qaNpmCommand exec -- playwright test test/e2e/mafia-mvp.spec.js --list --workers=$workerCount 2>&1 |
            Tee-Object -FilePath (Join-Path $testResultPath 'playwright-discovery.log')
        $discoveryExitCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $savedNativeErrorActionPreference
    }
    if ($discoveryExitCode -ne 0) {
        $qaTestFailureObserved = $true
        if ($null -eq $qaFirstFailedTestStage) { $qaFirstFailedTestStage = 'Playwright discovery' }
        $qaFinalVerdict = 'FAIL'
        $qaFinalVerdictReason = 'Full Playwright discovery failed; continue the configured core suite when its prerequisites pass.'
    }
} else {
    $discoveryExitCode = $null
    Write-Host "Skipping redundant Playwright discovery for $e2eProfile profile."
}

--list verifies registration only. The structured result gate below must confirm
the exact configured case identifiers and statuses. Preserve the first failure,
continue the rest of the configured core cases, and never retry a failed case.

powershell:
if ([string]::IsNullOrWhiteSpace([string]$qaNpmCommand)) {
    $qaNpmCommand = if ($qaWindows) { 'npm.cmd' } else { 'npm' }
}
if (-not (Get-Command $qaNpmCommand -ErrorAction SilentlyContinue)) {
    throw "The configured npm command is unavailable: $qaNpmCommand"
}

$coreLogPath = Join-Path $testResultPath 'playwright-core.log'
if ($e2eEnabled -and $javaProcessTrackingPreflightStatus -eq 'PASS' -and
    $startupReady -and $response -eq 200) {
    $coreSuiteStarted = $true
    $env:PLAYWRIGHT_OUTPUT_STAGE = 'core'
    $savedNativeErrorActionPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        & $qaNpmCommand run test:e2e -- --workers=$workerCount --retries=0 --max-failures=0 2>&1 |
            Tee-Object -FilePath $coreLogPath
        $e2eExitCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $savedNativeErrorActionPreference
    }

    $coreVerifierOutput = @(node (Join-Path $projectPath 'scripts\qa\playwright-result-contract.mjs') --profile $e2eProfile --stage core --counts $playerCounts --report $playwrightCoreResultsPath --output $coreResultGatePath --suite-exit-code ([string]$e2eExitCode) 2>&1)
    $playwrightCoreResultExitCode = $LASTEXITCODE
    $coreVerifierOutput | Tee-Object -FilePath $coreResultGateLogPath
    if (Test-Path -LiteralPath $coreResultGatePath -PathType Leaf) {
        $coreResultStatus = [string](Get-Content -LiteralPath $coreResultGatePath -Raw -Encoding UTF8 | ConvertFrom-Json).status
    } else {
        $coreResultStatus = 'BLOCKED'
    }

    if ($coreResultStatus -eq 'FAIL' -or $e2eExitCode -ne 0) {
        $qaTestFailureObserved = $true
        if ($null -eq $qaFirstFailedTestStage) { $qaFirstFailedTestStage = 'Playwright core' }
        $qaFinalVerdict = 'FAIL'
        $qaFinalVerdictReason = 'A required core Playwright case failed.'
    } elseif ($coreResultStatus -eq 'BLOCKED') {
        $qaFinalVerdict = 'BLOCKED'
        $qaFinalVerdictReason = 'A required core Playwright case is missing, skipped, or interrupted.'
    } elseif ($coreResultStatus -eq 'PARTIAL') {
        $qaPartialScope = $true
    }
} else {
    $e2eExitCode = $null
    $coreResultStatus = 'NOT RUN'
    Write-Host "Playwright core NOT RUN: process tracking=$javaProcessTrackingPreflightStatus; server ready=$startupReady; HTTP=$response." -ForegroundColor Yellow
}

$gameplayVideoState = if (-not $e2eEnabled -or -not $coreSuiteStarted) { 'NOT RUN' } else { 'BLOCKED' }
$requiredCoreVideoEvidence = @()
if ($coreSuiteStarted) {
    foreach ($count in ($playerCounts -split ',')) {
        $directory = Join-Path $gameplayVideoDirectory ("core-$count")
        $requiredCoreVideoEvidence += Get-QANativeVideoEvidence -VideoPath (Join-Path $directory 'core-flow.webm') -CoreValidationPath (Join-Path $directory 'core-video-validation.json')
    }
    if ($qaBaseProfile -eq 'full') {
        $requiredCoreVideoEvidence += Get-QANativeVideoEvidence -VideoPath (Join-Path $gameplayVideoDirectory 'six-to-five-threshold/six-to-five-threshold.webm')
        $requiredCoreVideoEvidence += Get-QANativeVideoEvidence -VideoPath (Join-Path $gameplayVideoDirectory 'deadline-reconnect/deadline-reconnect.webm')
    }
    [IO.File]::WriteAllText((Join-Path $testResultPath 'core-native-video-gate.json'), (ConvertTo-Json -InputObject $requiredCoreVideoEvidence -Depth 12), [Text.UTF8Encoding]::new($false))
    if (@($requiredCoreVideoEvidence | Where-Object Status -NE 'PASS').Count -eq 0) {
        $gameplayVideoState = 'PASS'
    }
}
if ($coreSuiteStarted -and $gameplayVideoState -ne 'PASS' -and $qaFinalVerdict -ne 'FAIL') {
    $qaFinalVerdict = 'BLOCKED'
    $qaFinalVerdictReason = 'Required core gameplay video or Chromium playback evidence is missing or invalid.'
}

Remove-Item Env:E2E_PROFILE -ErrorAction SilentlyContinue
Remove-Item Env:PLAYWRIGHT_OUTPUT_STAGE -ErrorAction SilentlyContinue
Remove-Item Env:MAFIAGAME_PHASE_PROFILE -ErrorAction SilentlyContinue
Remove-Item Env:ONLINE_BASELINE -ErrorAction SilentlyContinue

Record each exact case identity and result from core/results.json, the suite
exit code, the result-gate JSON/log, and required video-gate results. If a
prerequisite prevents execution, record the core stage and its video as
BLOCKED or NOT RUN with the reason. Continue to account/server cleanup and
the final report regardless of the core result.
### 3.4 Clean Up Only the Test Server

Print `[QA_PROGRESS] 5/6 QA server cleanup started.` before the shared finalizer and
`[QA_PROGRESS] 5/6 QA server cleanup finished.` only after both verified process
termination and port release have been checked. Keep console logs through cleanup; stop browser recording before closing its page.

Use this same finalizer for Smoke, Regression, and Full; do not fork or bypass it in
profile-specific branches. The outer `try` begins before the server is launched and
contains health checks, discovery, all selected-profile E2E commands, account
cleanup, and report bookkeeping. Account cleanup must run before server termination,
including when startup, discovery, or a Playwright case fails. The application PID
is captured from Spring Boot's early `Starting MafiagameApplication ... with PID`
log line, not only from the later `Started` marker. This lets cleanup find the JVM
even if an exception interrupts the health-check loop before it records the port
listener.

```powershell
try {
    # Health check, Playwright discovery, and Playwright execution
}
finally {
    Write-Host '[QA_PROGRESS] 4/6 Current-run test-account cleanup started.' -ForegroundColor Cyan
    if ($deleteTestAccounts -eq $true) {
        try {
            $accountCleanupScriptPath = Join-Path $projectPath 'scripts\qa\Remove-QATestAccounts.ps1'
            $sessionGraceWaitSeconds = if ($coreSuiteStarted) { 31 } else { 0 }
            if ($databaseMode -eq 'isolated-h2') {
                # The per-run H2 database exists only inside the QA JVM. Defer its
                # cleanup attestation until the owned process tree has been stopped.
                $h2AccountCleanupPending = $true
                $accountCleanupStatus = 'NOT RUN'
            } else {
                $accountCleanupParameters = @{
                    ProjectPath = $projectPath
                    ArtifactDirectory = $testResultPath
                    RunId = $env:E2E_RUN_ID
                    DatabaseMode = 'mariadb'
                    DatabaseClientPath = $databaseClientPath
                    DatabaseHost = $dbHost
                    DatabasePort = $dbPort
                    DatabaseUsername = $env:DB_USERNAME
                    DatabaseName = $dbName
                    SessionGraceWaitSeconds = $sessionGraceWaitSeconds
                }
                $accountCleanupResult = & $accountCleanupScriptPath @accountCleanupParameters
                $accountCleanupStatus = [string]$accountCleanupResult.Status
                $accountCleanupFoundCount = $accountCleanupResult.FoundCount
                $accountCleanupDeletedCount = $accountCleanupResult.DeletedCount
                $accountCleanupRemainingCount = $accountCleanupResult.RemainingCount
                if ($accountCleanupStatus -ne 'PASS') {
                    $accountCleanupReason = 'See test-account-cleanup.log and test-account-cleanup.json.'
                }
            }
        } catch {
            $accountCleanupStatus = 'BLOCKED'
            $accountCleanupReason = $_.Exception.GetType().Name + ': ' + $_.Exception.Message
            Write-Warning "Current-run account cleanup BLOCKED: $accountCleanupReason"
        }
    }
    Remove-Item Env:PLAYWRIGHT_OUTPUT_STAGE -ErrorAction SilentlyContinue
    if ($e2eEnabled) {
        if ($null -eq $previousPlaywrightBrowsersPath) {
            Remove-Item Env:PLAYWRIGHT_BROWSERS_PATH -ErrorAction SilentlyContinue
        } else {
            $env:PLAYWRIGHT_BROWSERS_PATH = $previousPlaywrightBrowsersPath
        }
    }
    Write-Host '[QA_PROGRESS] 5/6 QA server cleanup started.' -ForegroundColor Cyan
    if ($startedServer) {
        $cleanupProblems = [System.Collections.Generic.List[string]]::new()
        $launcherTreeExitCode = $null
        $launcherTreeOutput = @()
        $remainingOwnedProcessIds = @()
        $ownedProcessVerificationFailures = @()

        # Recover the early Spring Boot PID even if startup/health-check code threw.
        if ($null -eq $qaApplicationProcessId) {
            $qaApplicationProcessId = Get-QAApplicationProcessIdFromLog
        }

        if ($null -ne $qaApplicationProcessId) {
            $applicationIdentityIsValid = Test-QAApplicationProcessIdentity `
                -ProcessId $qaApplicationProcessId `
                -LaunchTime $serverLaunchTime

            if ($applicationIdentityIsValid) {
                Stop-Process -Id $qaApplicationProcessId -Force -ErrorAction SilentlyContinue
                Wait-Process -Id $qaApplicationProcessId -Timeout 10 -ErrorAction SilentlyContinue
            } elseif (Get-Process -Id $qaApplicationProcessId -ErrorAction SilentlyContinue) {
                $cleanupProblems.Add("PID $qaApplicationProcessId exists but is not verifiably this run's Java process; it was left untouched.")
            }
        }

        # Stop the QA-owned cmd/Gradle process tree too; stopping only cmd.exe can
        # orphan bootRun's JVM when Gradle has detached its child process.
        if ($null -ne $appProcess) {
            $launcher = Get-Process -Id $appProcess.Id -ErrorAction SilentlyContinue
            if ($null -ne $launcher) {
                $launcherIsSameRun = $false
                try {
                    $launcherIsSameRun = $launcher.StartTime -eq $launcherStartTime
                } catch {
                    $launcherIsSameRun = $false
                }

                if ($launcherIsSameRun) {
                    $savedNativeErrorActionPreference = $ErrorActionPreference
                    try {
                        $ErrorActionPreference = 'Continue'
                        if ($qaWindows) {
                            $launcherTreeOutput = @(& taskkill.exe /PID $appProcess.Id /T /F 2>&1)
                            $launcherTreeExitCode = $LASTEXITCODE
                        } else {
                            $launcherTreeOutput = @()
                            $launcherTreeExitCode = $null
                            # Linux cleanup below stops verified owned descendants before their parent.
                        }
                    } finally {
                        $ErrorActionPreference = $savedNativeErrorActionPreference
                    }
                    if ($launcherTreeOutput.Count -gt 0) {
                        $launcherTreeOutput | ForEach-Object { Write-Host $_ }
                    }
                    if ($qaWindows -and (Get-Process -Id $appProcess.Id -ErrorAction SilentlyContinue)) {
                        Stop-Process -Id $appProcess.Id -Force -ErrorAction SilentlyContinue
                    }
                } else {
                    $cleanupProblems.Add("Launcher PID $($appProcess.Id) could not be verified as this run and was left untouched.")
                }
            }
        }

        # taskkill output is diagnostic; safely stop only process instances already
        # observed beneath this exact launcher, deepest descendants first.
        $ownedBeforeStop = Get-QAObservedServerProcessStatus
        $ownedStillRunning = @($ownedBeforeStop.StillRunning)
        $ownedProcessVerificationFailures = @($ownedBeforeStop.VerificationFailures)
        foreach ($owned in @($qaObservedServerProcesses.Values | Sort-Object Depth -Descending)) {
            if ($owned.ProcessId -notin $ownedStillRunning) { continue }
            try {
                Stop-Process -Id ([int]$owned.ProcessId) -Force -ErrorAction Stop
            } catch {
                $cleanupProblems.Add("Could not stop verified QA-owned PID $($owned.ProcessId): $($_.Exception.GetType().Name).")
            }
        }

        $cleanupDeadline = (Get-Date).AddSeconds(10)
        do {
            Start-Sleep -Milliseconds 250
            $qaApplicationStillRunning = $false
            if ($null -ne $qaApplicationProcessId) {
                $qaApplicationStillRunning = Test-QAApplicationProcessIdentity `
                    -ProcessId $qaApplicationProcessId `
                    -LaunchTime $serverLaunchTime
            }
            $launcherStillRunning = $false
            if ($null -ne $appProcess) {
                $currentLauncher = Get-Process -Id $appProcess.Id -ErrorAction SilentlyContinue
                if ($null -ne $currentLauncher) {
                    try {
                        $launcherStillRunning = $currentLauncher.StartTime -eq $launcherStartTime
                    } catch {
                        $launcherStillRunning = $false
                    }
                }
            }
            $remainingListenerProcessIds = @(Get-QAListeningProcessIds -Port $serverPort)
            $ownedStatus = Get-QAObservedServerProcessStatus
            $remainingOwnedProcessIds = @($ownedStatus.StillRunning)
            $ownedProcessVerificationFailures = @($ownedStatus.VerificationFailures)
        } while ((Get-Date) -lt $cleanupDeadline -and
            ($qaApplicationStillRunning -or $launcherStillRunning -or $remainingListenerProcessIds.Count -gt 0 -or $remainingOwnedProcessIds.Count -gt 0))

        if ($qaApplicationStillRunning) {
            $cleanupProblems.Add("QA application PID $qaApplicationProcessId is still running.")
        }
        if (-not $qaServerProcessTreeObserved) {
            $cleanupProblems.Add('No successful read-only process-tree snapshot was captured for this QA launcher.')
        }
        if ($qaServerProcessInventoryHadFailure) {
            $cleanupProblems.Add("Process-tree inventory was interrupted: $qaServerProcessInventoryReason")
        }
        if ($ownedProcessVerificationFailures.Count -gt 0) {
            $cleanupProblems.Add("Could not verify owned PID instance(s): $($ownedProcessVerificationFailures -join ', ').")
        }
        if ($remainingOwnedProcessIds.Count -gt 0) {
            $cleanupProblems.Add("QA-owned process instance(s) remain: $($remainingOwnedProcessIds -join ', ').")
        }
        if ($launcherStillRunning) {
            $cleanupProblems.Add("The QA Gradle launcher process $($appProcess.Id) is still running.")
        }
        if ($remainingListenerProcessIds.Count -gt 0) {
            $cleanupProblems.Add("Port $serverPort still has listener PID(s) $($remainingListenerProcessIds -join ', '); unverified listeners were not terminated.")
        }

        if ($cleanupProblems.Count -gt 0) {
            $serverCleanupStatus = 'BLOCKED'
            Write-Warning "QA server cleanup is BLOCKED: $($cleanupProblems -join ' ')"
        } else {
            $serverCleanupStatus = 'PASS'
            Write-Host "QA server cleanup PASS: the observed process tree for launcher PID $($appProcess.Id) exited; port $serverPort is free."
        }

        $serverCleanupJsonPath = Join-Path $testResultPath 'server-cleanup.json'
        try {
            if (Test-Path -LiteralPath $serverCleanupJsonPath) {
                throw "Refusing to overwrite cleanup evidence: $serverCleanupJsonPath"
            }
            [IO.File]::WriteAllText(
                $serverCleanupJsonPath,
                ([ordered]@{
                    Status = $serverCleanupStatus
                    ApplicationPid = $qaApplicationProcessId
                    LauncherPid = if ($null -ne $appProcess) { $appProcess.Id } else { $null }
                    TaskkillExitCode = $launcherTreeExitCode
                    TaskkillOutput = @($launcherTreeOutput | ForEach-Object { [string]$_ })
                    ProcessTreeObserved = $qaServerProcessTreeObserved
                    ProcessInventoryHadFailure = $qaServerProcessInventoryHadFailure
                    ProcessInventoryReason = $qaServerProcessInventoryReason
                    ObservedProcesses = @($qaObservedServerProcesses.Values)
                    RemainingOwnedProcessIds = $remainingOwnedProcessIds
                    RemainingListenerProcessIds = $remainingListenerProcessIds
                    Problems = @($cleanupProblems.ToArray())
                } | ConvertTo-Json -Depth 10),
                [Text.UTF8Encoding]::new($false)
            )
        } catch {
            $serverCleanupStatus = 'BLOCKED'
            $cleanupProblems.Add("Could not persist server cleanup evidence: $($_.Exception.GetType().Name).")
            Write-Warning 'QA server cleanup is BLOCKED because its structured result could not be saved.'
        }
    }
    if ($h2AccountCleanupPending) {
        try {
            $accountCleanupParameters = @{
                ProjectPath = $projectPath
                ArtifactDirectory = $testResultPath
                RunId = $env:E2E_RUN_ID
                DatabaseMode = 'isolated-h2'
                H2JdbcUrl = $h2DatabaseConfiguration.JdbcUrl
                H2DatabaseName = $h2DatabaseConfiguration.DatabaseName
                H2DatabaseMayExist = [bool]$serverLaunchAttempted
                ServerCleanupStatus = $serverCleanupStatus
            }
            $accountCleanupResult = & $accountCleanupScriptPath @accountCleanupParameters
            $accountCleanupStatus = [string]$accountCleanupResult.Status
            $accountCleanupFoundCount = $accountCleanupResult.FoundCount
            $accountCleanupDeletedCount = $accountCleanupResult.DeletedCount
            $accountCleanupRemainingCount = $accountCleanupResult.RemainingCount
            if ($accountCleanupStatus -ne 'PASS') {
                $accountCleanupReason = [string]$accountCleanupResult.Reason
                if ([string]::IsNullOrWhiteSpace($accountCleanupReason)) {
                    $accountCleanupReason = 'See test-account-cleanup.log and test-account-cleanup.json.'
                }
            }
        } catch {
            $accountCleanupStatus = 'BLOCKED'
            $accountCleanupReason = $_.Exception.GetType().Name + ': ' + $_.Exception.Message
            Write-Warning "Isolated H2 data cleanup BLOCKED: $accountCleanupReason"
        }
    }
    Write-Host "[QA_PROGRESS] Account cleanup result: $accountCleanupStatus" -ForegroundColor Cyan
    Write-Host "[QA_PROGRESS] 5/6 QA server cleanup finished: $serverCleanupStatus" -ForegroundColor Cyan
}
```

The preflight records any existing listener and stops before starting QA. During
cleanup, terminate only the Java PID identified by this run's unique startup log and
verified against its launch time, plus the exact launcher process tree returned by
`Start-Process`. Never stop a different listener PID. If the app PID, launcher, or
listener cannot be verified, leave the unverified process untouched and report
cleanup as `BLOCKED`; confirm both the QA process and port are clear before reporting
cleanup `PASS`.

`taskkill.exe` can return `Access denied` even when the verified QA launcher is
already exiting. Treat its exit code as diagnostic evidence, continue the direct
`Stop-Process` fallback, and make the cleanup decision only after the bounded wait:
the run's Java PID and launcher PID must be absent and the server port must be free.
Do not keep an early cleanup warning as a final blocker if those post-wait checks
confirm the QA processes have exited; retain the taskkill output in the run log.

### 3.5 Delete Test Accounts After the Run

Print `[QA_PROGRESS] 4/6 current-run test-account cleanup started.` before cleanup,
then show the matching account count, deleted count, and result. Preserve the same
`E2E_RUN_ID` used for creation. Complete both account and server cleanup before writing the final report.

After Playwright completes, delete every account created by this QA run. Do this before writing the final report, and record the number of accounts found and deleted.
In MariaDB mode, set `$accountCleanupStatus` to `PASS` only when the run-specific
cleanup succeeds and the remaining account count is zero; otherwise set it to
`BLOCKED` and record the exact database output. In isolated H2 mode, set it to
`PASS` only after the verified server shutdown proves the unique in-memory database
was discarded; row counts are `NOT AVAILABLE`, not zero. Preserve cleanup output in
the run log.

Use the checked-in `scripts/qa/Remove-QATestAccounts.ps1` from every profile. In
MariaDB mode, invoke it before stopping the server so it can delete only accounts
matching the current `E2E_RUN_ID`. Do not generate a cleanup `.ps1` by interpolating
SQL into an expandable PowerShell string: the SQL `user` table identifier uses a
backtick, which PowerShell interprets as an escape in expandable strings. The shared
preflight parses this helper before DB preflight, tests, or server startup. The helper
constructs that identifier from `[char]96`, so its PowerShell source contains no SQL
backtick escape.

In isolated H2 mode, defer the same helper invocation until after server cleanup.
Pass `DatabaseMode='isolated-h2'`, the run-scoped H2 URL/name, whether server launch
was attempted, and the final `ServerCleanupStatus`. The helper accepts `PASS` only when the
H2 URL is a validated per-run `jdbc:h2:mem:` database and the started server's owned
process tree and port cleanup passed. The database disappears with that JVM, so the
helper records `DatabaseDestroyed=true`; row-level `FoundCount`/`DeletedCount` are
unavailable and remain null. If no server launch was attempted, it records that no database
or browser accounts were created. Never report MariaDB cleanup or a MariaDB query as
passing in H2 mode.

The E2E test account email format is:

```text
playwright.<E2E_RUN_ID>.<scenarioId>.<playerNumber>@example.com
```

The functional core suite uses the current run ID in every generated account and
room title, so cleanup selects only records created by that run.

Cleanup rules:

- Run cleanup only when `$deleteTestAccounts -eq $true`.
- Use the exact current `$env:E2E_RUN_ID` as the selector. Never delete by a broad `playwright.%` pattern.
- In MariaDB mode, first select and record the matching `user_id` and `email` values. Confirm that every match belongs to the current run.
- In MariaDB mode, remove dependent `room_members` rows and test-created `game_room` rows before removing `user_stats` and `user` rows, because of foreign-key relationships.
- Do not delete pre-existing users, rooms, or records. Do not delete a room or account that is still being used by another active session.
- If MariaDB cleanup cannot run or verification shows remaining matching accounts, report cleanup as `BLOCKED`. In H2 mode, report `BLOCKED` if the owned server shutdown cannot be verified; never infer cleanup from an unverified process state.
- Leave every pre-existing server running; account cleanup must not terminate it.
- In MariaDB mode, use the resolved platform MariaDB/MySQL client (`mariadb.exe`/`mysql.exe` on Windows, `mariadb`/`mysql` on Linux) with `--protocol=tcp`; add `--skip-ssl` only for a loopback endpoint. Temporarily map `DB_PASSWORD` to `MYSQL_PWD`, restore the prior value in `finally`, and never place the password in a command-line argument or captured output.

The following SQL template applies only to MariaDB cleanup. Bind the exact generated email prefix from the current run rather than copying an untrusted value into the query:

```sql
START TRANSACTION;

CREATE TEMPORARY TABLE qa_test_users AS
SELECT user_id
FROM `user`
WHERE email LIKE CONCAT('playwright.', :e2e_run_id, '.%@example.com');

DELETE rm
FROM room_members rm
JOIN qa_test_users qtu ON qtu.user_id = rm.user_id;

DELETE gr
FROM game_room gr
JOIN qa_test_users qtu ON qtu.user_id = gr.host_user_id
WHERE gr.title LIKE CONCAT('Playwright MVP %', :e2e_run_id, '%');

DELETE us
FROM user_stats us
JOIN qa_test_users qtu ON qtu.user_id = us.user_id;

DELETE u
FROM `user` u
JOIN qa_test_users qtu ON qtu.user_id = u.user_id;

SELECT COUNT(*) AS remaining_test_accounts
FROM `user`
WHERE email LIKE CONCAT('playwright.', :e2e_run_id, '.%@example.com');

COMMIT;
```

Require `remaining_test_accounts = 0` for cleanup `PASS`. If the transaction fails, roll it back and report the cleanup result separately from the application test result.

## 4. MVP Validation Scope

Use this runbook's Section 4 as the current MVP validation baseline. A separate
legacy MVP document is not part of this workspace and is not a QA dependency.
Validate the listed requirements against the current source and test evidence.

This game MVP scope applies to Smoke, Regression, and Full. Validate the items
included in the selected profile and report cases outside that profile as `NOT RUN`.
There is no separate DuckDNS profile in the current game QA scope.

Exclude the additional feature in section `5.3 Skip-Day Vote`.

Classify every item as exactly one of:

- `PASS`
- `FAIL`
- `BLOCKED`
- `NOT RUN`

Validate the following:

1. Mafia, doctor, police, and citizen role assignment
2. Private role visibility
3. 60-second day timer
4. 20-second nomination vote timer
5. 20-second final defense timer
6. 20-second execution vote timer
7. 35-second night timer
8. Duplicate nomination vote prevention
9. Self-nomination prevention
10. Dead-player vote prevention
11. Execution candidate vote prevention
12. Mafia kill
13. Doctor protection
14. Private police investigation result
15. Role-specific night action validation
16. Citizen night-action prevention
17. Citizen victory condition
18. Mafia victory condition
19. Server-side victory evaluation immediately after voting or night actions
20. Immediate result display after victory
21. Winning faction display
22. Personal role display in the result
23. Server game state records alive/dead status and provides the corresponding life-status value
24. Return to `WAITING`
25. Ready state reset
26. Replay in the same room
27. State restoration after refresh or reconnection
28. Public and mafia chat channel separation
29. Night chat and dead-channel isolation restrictions
30. No-action behavior for mafia, spy, doctor, police, and medium
31. Doctor self-protection, including consecutive nights
32. No role/investigation disclosure on death
33. Full role reveal after game completion
34. Server-time deadline handling and duplicate-request idempotency
35. The leave action navigates to the public room list
38. System phase-message type, public delivery, one-message-per-transition behavior, and phase-specific guidance
41. All profiles: record executed E2E browser pages exclusively with Playwright native recordVideo. Validate named core-4/core-flow.webm, core-video-validation.json, page WebM EBML, browser duration/dimensions/decoded-frame results and scenario duration. Unstarted browser scenarios have NOT RUN video evidence; missing or invalid required scenario video blocks MVP 41.
42. Host-only room settings support capacities from 4?8 and password set/change/remove behavior
43. Capacity reduction below live participants is rejected by the server; updated capacity and lock state synchronize to every participant
44. After `FINISHED`, only the public channel remains available and public messages from dead participants are delivered to the public topic
45. Investigation results show `마피아팀`/`시민팀` as the faction and show Spy/Medium exact roles separately as `직업: <역할>`

46. Application-ready recovery resets persisted `PLAYING` rooms to `WAITING` and leaves rooms already in `WAITING` unchanged
47. When the parity-eligible living Mafia team and the living citizen faction reach parity, the game ends in Mafia victory before another night cycle; an uncontacted living Spy is excluded, and zero living Mafia-team roles still takes precedence for citizen victory
48. Anonymous sessions can read the public lobby topic; private initial lobby snapshots require an authenticated session, target only the requester, and do not trigger a full broadcast to other users
49. Game start is delegated with the WebSocket session ID, transitions the database room before in-memory game creation, restores `WAITING` if creation fails, and removes partial game state if initial publication fails
50. Role assignment shuffles players across the exact 4–8 player table: five players have two Citizens and no Spy; seven players have two Mafia, Soldier, and Medium, with no Spy. Verify the role multiset, not a fixed player-to-role order
51. Role confirmations or the 15-second role timer advance to the first `NIGHT`; the first night lasts 35 seconds before `DAY_DISCUSSION`
53. An uncontacted living Spy is excluded from Mafia parity, while a successfully contacted Spy is included; contact also grants access to Mafia chat
54. The 30-second playing-game reconnect grace preserves state and pending night actions; expiry removes the departed player and re-evaluates victory
55. A completed game updates each participant's statistics once for its completion id; replay increments totals again, while an unfinished game leaves totals unchanged
56. A win adds 500 XP and a loss adds 100 XP, profile XP and level reflect the persisted amount, and a repeated completion id does not award XP again
57. Signup rejects a nickname already in use, returns the nickname-specific message, and remains correct when concurrent signups race at the database unique constraint; mapper lookup and the unique index agree
58. The server exposes the exact role-count table for each 4?8 player capacity; role assignment uses the players who start the game
59. Each Mafia receives teammate role data privately; public game state hides roles and non-Mafia players receive no Mafia teammate data



63. Participant cards update the existing target selector when selected; throughout an active game, alive or eliminated players can create/update private memos for other participants, including dead players. Vote/night action targets retain their target-selection behavior; memo entry closes at `FINISHED` and saved values remain room/user scoped

66. During `ROLE_ASSIGNMENT`, the private role modal appears when the role arrives and closes after confirmation or phase transition

### 4.1 Extended Boundary and Resilience Checks

The following checks are required when the QA request includes boundary, disconnect, or concurrency coverage. They are separate from the normal 4/5/6/7/8-player E2E boundary run and must be reported individually:

1. Role-count boundaries: 4 players = `MAFIA/POLICE/DOCTOR/CITIZEN`; 5 players = `MAFIA/POLICE/DOCTOR/CITIZEN/CITIZEN`; 6 players = `MAFIA/SPY/POLICE/DOCTOR/SOLDIER/CITIZEN`; 7 players = `MAFIA/MAFIA/POLICE/DOCTOR/SOLDIER/MEDIUM/CITIZEN`; 8 players = `MAFIA/MAFIA/SPY/POLICE/DOCTOR/SOLDIER/MEDIUM/CITIZEN`.
2. Mafia-team count includes `MAFIA` and `SPY`; the exact role table, rather than a citizen-count formula, determines all slots.
3. Invalid start boundaries: fewer than 4 participants must keep start disabled or return a warning; more than 8 participants must be rejected by the server or prevented by room capacity.
4. Mafia victory threshold: after checking citizen victory when no Mafia-team role remains, `aliveMafiaTeamForParity >= aliveCitizenFaction` must finish the game for the Mafia; an uncontacted living Spy is excluded from the parity count, while a contacted one is included.
5. Citizen victory precedence: zero living Mafia-team roles must finish the game for citizens even when faction counts would otherwise be equal.
6. A 6-player game must continue after the actual Mafia is executed while the Spy remains alive; citizen victory is allowed only after the Spy is also dead.
7. In a 7- or 8-player game, if two Mafia players select different night targets, exactly one of the submitted highest-count targets is resolved; if they select the same target, that target is resolved unless protected. The Spy cannot submit a kill action.
8. Nomination ties must not select an execution candidate and must move to the night phase without hanging.
9. A last-session disconnect must remove that participant from alive counts after the configured 30-second reconnect grace period and re-evaluate victory; a reconnect within the grace period must restore the current state and pending night action without marking the player dead.
10. A pre-start departure must be reflected in the participant count before roles are assigned; a 6-to-5 transition removes `SPY` and `SOLDIER`, adds a second `CITIZEN`, and assigns exactly `MAFIA/POLICE/DOCTOR/CITIZEN/CITIZEN`, or prevents start until the state is stable.
11. Requests arriving at or immediately before a phase deadline must be serialized against server `phaseEndsAt`; requests received after it are invalid and cannot enter the next phase. Record this as `NOT RUN` when timing cannot be made deterministic.
12. A submitted night action survives a disconnect only while the player is within the 30-second reconnect grace period; after grace expiry it is removed before a subsequent night resolution.
13. Public chat is delivered only to the public channel; mafia chat is delivered only to living Mafia users and a Spy after successful contact; dead users and the living Medium can use the private dead channel, and dead messages must not be visible to other living users.
14. The same room can be replayed after `FINISHED` at 4, 5, 6, 7, and 8 players, with Ready reset and fresh role assignment.
15. The measured opening order is approximately 15 seconds for role confirmation, 35 seconds for the first night, then 60 seconds for day discussion. Later cycles use 60/20/20/20/35 seconds for day, nomination, final defense, execution, and night; a client-side countdown alone is insufficient evidence.
17. `GameResultStatsService` records every participant's win/loss and total once per completed game id; replay increments the totals again and an unfinished game does not update them.

For each extended check, record the evidence source (`Java service test`, `JavaScript test`, `Playwright E2E`, external verification, or `source inspection`) and classify it as `PASS`, `FAIL`, `BLOCKED`, or `NOT RUN`. Source inspection alone cannot be reported as an executed test `PASS`.

Use this evidence split when producing the report:

- The normal 4/5/6/7/8 flows, role displays and confirmation, the first `NIGHT` before
  `DAY_DISCUSSION`, final-defense nominee chat, actual browser chat, Mafia-team execution
  flow, replay, and phase-duration assertions are `Playwright E2E` results.
- Restart recovery, Mafia parity termination, public lobby subscriptions and authenticated private snapshots,
  and coordinated game-start ordering/rollback are Java unit, mapper integration, and controller
  delegation test results. Keep the database-backed PLAYING-only reset result distinct from the
  service-level application-ready callback test.
- Role-rule edge cases, no-action behavior, self/consecutive doctor protection,
  post-departure target rejection, exact server-deadline rejection, duplicate request
  idempotency, and invalid participant-count starts are `Java service test` results.
- The six-player browser resilience test supplies `Playwright E2E` evidence for the
  pre-start 6→5 transition, reconnect within the 30-second grace period, 30-second
  departure expiry, and a near-deadline request attempt. `RoomGameServiceTest` supplies
  Java evidence that expiry removes a queued night action and re-evaluates victory. The
  exact after-`phaseEndsAt` acceptance rule still requires the Java server-time test.
- A true simultaneous two-Mafia network attack is not proven by sequential service
  submissions or by the nomination race. Keep that item `NOT RUN` unless the executed
  output contains a dedicated concurrent night-action test; this applies only to the
  7- and 8-player role sets because the 6-player set has one Mafia and one Spy.

### 4.2 Implementation Contracts to Verify

The shared Java and JavaScript regression checks below run in every selected profile because their suites execute before the profile-specific Playwright branches. Record their actual test results separately from the profile-specific browser scenarios.

#### Optimized room and lobby paths

- `RoomPresenceService.snapshot` builds state from in-memory participants, status, and cached room settings; after a room is joined, ready-state changes and `currentState` must not call `RoomService.getRoom` again.
- `RoomPresenceService.join` reads room metadata before taking the shared write lock. A blocked metadata lookup must not block `currentCounts`; if a room deletion starts while a lookup is in flight, its deletion generation must force a fresh lookup so stale data cannot recreate the deleted room.
- `RoomPresenceService.cleanupRoomIfStillEmpty` performs the database deletion outside the shared write lock. A blocked delete must not block presence reads for another room.
- The two maintenance workers and the dedicated lobby-count worker use independent execution capacity. A delayed lobby snapshot must still be delivered while both maintenance workers are occupied by blocked room deletions.
- Incremental lobby room-count and online-player messages are sent only when their values change. A ready-state-only update must continue reaching the room topic without producing duplicate lobby count messages, while an explicit lobby snapshot still sends the current full counts to a new subscriber.
- `RoomMapper.findAll` and `RoomMapper.findById` return room metadata without aggregating `room_members`; the lobby and new-card controller paths overlay the live count from `RoomPresenceService`.
- The new `/rooms/{roomId}/card` route returns one Thymeleaf room-card fragment with the current live count and a 404 if the room disappears before the fetch completes. `room-list.js` must insert only a still-active room and rerun list numbering, search, and filtering.
- Existing room-card count updates must use the requested room's live count directly. Count-only lobby snapshots must not rescan the rendered card list; a snapshot removing cards should refresh and renumber the list once after the batch.

Automated evidence for these checks:

- `RoomPresenceServiceTest.roomSnapshotsUseCachedSettingsWithoutFurtherDatabaseQueries`
- `RoomPresenceServiceTest.currentCountReturnsDistinctLiveParticipantsForTheRequestedRoom`
- `RoomPresenceServiceTest.databaseRoomLookupDoesNotHoldThePresenceWriteLock`
- `RoomPresenceServiceTest.staleRoomLookupCannotRejoinAfterEmptyRoomDeletionCompletes`
- `RoomPresenceServiceTest.emptyRoomDatabaseDeleteDoesNotHoldThePresenceWriteLock`
- `RoomPresenceServiceTest.lobbyCountBroadcastsOnlyWhenParticipantCountChanges`
- `RoomPresenceServiceTest.lobbySnapshotReflectsTheLatestPresenceWhenAnotherJoinCompletes`
- `RoomPresenceServiceTest.staleRoomCountBroadcastDoesNotOverwriteTheLatestPresenceCount`
- `RoomPresenceServiceTest.lobbySnapshotReturnsRoomSummaryAndOnlineCountWithoutBroadcastingItToEveryone`
- `RoomPresenceServiceTest.lobbySnapshotDoesNotPublishRoomStateOrBlockAnotherRoomsPresenceWrite`
- `RoomPresenceServiceTest.lobbySnapshotIsAvailableWhileRoomDeletionWorkersAreBlocked`
- `MapperIntegrationTest.roomMapperReturnsRoomMetadataWithoutCountingMembersAndStillListsTransfersAndDeletesRoom`
- `RoomControllerTest.roomCardReturnsOneFragmentWithTheLatestLiveCount` and `RoomControllerTest.roomCardReturnsNotFoundWhenTheRoomWasDeletedBeforeItWasFetched`
- `test/js/room-list.test.js` covers insertion, active filtering/search, a zero-count response arriving before the fetched card, and no full-card scan for count-only snapshots with one batched refresh for removals.
- The shared `RoomControllerTest` and `RoomPresenceServiceTest` coverage runs in all six profiles; the room-list contract runs in the same shared JavaScript suite.

#### Signup, role composition, and private-role contracts

- Signup normalizes the nickname before checking `UserMapper.existsByNickname`; Flyway migration `V2__unique_user_name.sql` adds the unique `user_name` constraint as the final guard if two signup requests pass the precheck concurrently. A constraint race is rechecked and reported as the matching nickname/email validation message.
- RoomGameRules.roleCountsForPlayerCount provides the exact 4?8 role table used for game assignment.
- `RoomGameService` includes teammate nicknames only in a Mafia player's private `/queue/game-role` assignment. Spy/citizen assignments carry no teammate list, a solo Mafia gets an empty list, and public `RoomGameState` continues to omit roles.
- `chat.js` creates teammate list items with text content, hides the panel for non-Mafia roles, and displays the solo-Mafia message when the private list is empty.

#### Game-room client behavior

- `test/js/chat.test.js` verifies card-based target selection and private role memos during role assignment, day discussion, final defense, and night, including eliminated users and dead memo targets, and that memo entry closes at game end. These are shared JavaScript behavior tests, not rendered-style checks. The shared JavaScript suite runs these checks in Smoke, Regression, and Full.

- The functional core flow verifies private role data, game actions, life-state behavior, and phase transitions; it does not compare day/night colors or styles.

Automated evidence in all six profiles includes shared Java and JavaScript logic tests and the selected functional core gameplay scenarios.

When source inspection is used to explain a result, inspect these contracts directly and include the file and line number in the report:

- `RoomGameRules.createRoles`/`assignRoles`: the exact 4–8 player role table is applied; `SPY` first appears at 6 players and is part of the Mafia team, `SOLDIER` first appears at 6, and `MEDIUM` first appears at 7.
- `GamePhase`: `ROLE_ASSIGNMENT` is 15 seconds and `FINAL_DEFENSE` is 20 seconds; both are part of the server phase enum.
- `RoomGameService.submitAction`: `ROLE_CONFIRM` is accepted only during `ROLE_ASSIGNMENT`, once per living player, and all confirmations can advance the room early to the first `NIGHT`; the 15-second role timer has the same destination, and the first 35-second night advances to `DAY_DISCUSSION`.
- `RoomGameService.moveAfterNominationVote`/`validateChat`: a unique nominee enters `FINAL_DEFENSE`, and only that nominee may use public chat during the defense phase.
- `RoomGameRules.determineWinner`: citizen victory is checked first when no living Mafia-team role remains; Mafia parity compares the living citizen faction against the parity-eligible Mafia count, excluding an uncontacted Spy and including a contacted Spy.
- Restart recovery: `RoomPresenceService.resetInterruptedGamesAfterRestart` resets persisted `PLAYING` rooms when the application is ready; `RoomMapper.resetInterruptedGamesToWaiting` must leave already-`WAITING` rooms unchanged. Verify both the service test and `MapperIntegrationTest.interruptedGameRecoveryResetsOnlyRoomsThatArePlaying`.
- Lobby synchronization: public subscriptions are readable without login; the private initial snapshot request requires login and is session-specific. Verify the current WebSocket authorization tests and lobby snapshot regressions instead of the former anonymous broadcast request/throttle contract.
- Game startup: `RoomPresenceController.startGame` delegates with the WebSocket session ID to `RoomPresenceService.startGame`; the service transitions the room before creating the in-memory game, restores `WAITING` if creation fails, and `RoomGameService.startGame` removes a partially created game if its initial state publication fails.
- `RoomGameService.handlePlayerDeparture`: after the reconnect grace period, a player whose last room session disconnects becomes non-alive, pending actions are removed, and victory is re-evaluated.
- `RoomPresenceService`: the last session retains a playing participant for 30 seconds, reconnect cancels the departure, expiry removes the participant and notifies the game service, a departed dead player may rejoin as a spectator without revival, and game start accepts only 4–8 current participants.
- Room-presence snapshots use cached settings/status, room metadata reads and empty-room database deletion stay outside the shared write lock, and deletion-generation checks reject stale in-flight lookups.
- Lobby updates carry room revision, status, capacity, lock and participant count, plus a separate online-count revision. Snapshot merging and deletion tombstones prevent stale state from replacing current summaries. Identical updates may be coalesced; settings/status changes must still propagate without a participant-count change.
- Room summary SQL does not join/aggregate `room_members`; list and card routes overlay the current in-memory count, and a late room-card response is inserted only while the room still has a positive live count.
- `RoomService.updateRoomSettings`/`RoomPresenceService.updateRoomSettings`: only a waiting-room host may update settings; capacities stay within 4–8 and cannot drop below live participants; password changes are normalized, encoded, removable, and broadcast with the updated capacity/lock state.
- `RoomController.updateRoomSettings` and `rooms/detail.html`: successful saves flash `방 설정이 저장되었습니다.`, reopen the modal after redirect, and render the message in the modal footer; the host bypasses the room password on reconnect, while non-host access requires the session password grant.
- `chat.js`: the host start button is disabled below four participants, and the current presence snapshot drives the displayed participant count and readiness state.
- `ChatService`/`RoomGameService`: public, Mafia, and dead-channel permissions are checked from the authoritative alive/role/phase state; a Spy is added to Mafia chat only after a successful Mafia investigation, a Medium may use dead chat while alive, and dead players cannot use Mafia chat.
- `RoomGameService.snapshot`: roles are null before `FINISHED` and included for all players only after game completion.
- `src/main/resources/templates/rooms/detail.html`: the game-room leave control is a `.room-leave` link labelled `나가기` and targeting `/rooms`.

- `RoomGameService.broadcastPhaseSystemMessage`/`phaseSystemMessage`: a real phase transition publishes one public `SYSTEM` chat message containing the transition result and role-appropriate instructions; state synchronization must not publish a duplicate.
- `ChatMessage.system`: phase system messages use the `SYSTEM` type, public channel, and `게임 안내` sender; the Spy contact system message uses the same `SYSTEM` type in the private Mafia channel.
- The chat client routes messages according to server-provided channel and phase state.
- `src/main/resources/static/js/chat.js`: live presence updates revalidate the selected room capacity, disable invalid options, show the warning, disable save, synchronize the lock indicator, and force `FINISHED` users back to the public channel.
- `GameFaction.investigationLabel` and `RoomGameService.buildInvestigationDeliveries`: investigation payloads use `마피아팀`/`시민팀` for faction labels and keep exact Spy/Medium role labels separate.

- `GameResultStatsService.recordCompletedGame`/`MapperIntegrationTest`: a unique game-completion id and account updates share one transaction; wins add 500 XP, losses add 100 XP, and repeated completion ids do not double-count. The profile E2E checks totals and XP after the first completion and replay.
- `test/e2e/mafia-mvp.spec.js`: profile-driven count cases verify the updated role compositions, the first `ROLE_ASSIGNMENT → NIGHT → DAY_DISCUSSION` sequence, final defense, result stats and XP in the profile, and replay; enabled six-player resilience cases are discovered before execution.

Do not infer a runtime result from these contracts. Use them only to identify implementation evidence, expected behavior, or the root cause of a failed or unexecuted test.

### 4.3 Phase System Message Checks

Validate server publication and recipient delivery of phase guidance:

1. Starting a game publishes one `SYSTEM` message for `ROLE_ASSIGNMENT`. It instructs each player to check the private role and confirm it without revealing the role.
2. `DAY_DISCUSSION` publishes the night result when applicable and explains that living players should discuss and prepare for nomination.
3. `NOMINATION_VOTE` explains the single-target nomination rule and the tie-to-night behavior.
4. `FINAL_DEFENSE` identifies the defense phase and explains that only the nominee may speak in the public channel.
5. `EXECUTION_VOTE` explains the nominee exclusion and the yes-versus-no majority rule.
6. `NIGHT` explains the mafia kill, doctor protection, police investigation, and citizen wait behavior without naming private targets or results.
7. `FINISHED` announces completion and directs players to the public role/result reveal.
8. A state synchronization request, reconnect, duplicate action, or timer refresh does not publish a second system message for the same phase.
9. System messages are delivered through the public room topic to all subscribed room clients, including clients that are dead, while mafia chat and police investigation results remain private.


Automated evidence for these checks:

- `RoomGameServiceTest.broadcastsSystemGuidanceWhenAGamePhaseStarts` verifies server publication at game start and at a phase transition.

- `test/e2e/mafia-mvp.spec.js` traces `SYSTEM` messages and waits for role, day, nomination, defense, execution, night, and finished guidance in the browser flow.

## 5. Analysis Rules

- Do not mark an unexecuted or unsupported item as `PASS`.
- On the first test failure, preserve the failure and continue every remaining case in the started suite and every later stage whose prerequisites pass. Keep Playwright automatic retries disabled and do not set suite fail-fast limits. Mark only stages blocked by their own missing prerequisites `BLOCKED`/`NOT RUN`. For focused self-healing continuation, resume inclusively at the earliest failed segment and continue through the remaining eligible segments: a Full core failure at 5 players starts `PLAYER_COUNTS=5,6,7,8` (including selected extensions). Do not repeat earlier passed segments during focused continuation. After focused PASS, rerun the full selected profile from its beginning under a new run ID and preserve every attempt.
- Separate application defects from test-code defects.
- Use console output, logs, source code, and test assertions as evidence.
- Provide file names and line numbers for all relevant findings.
- Only modify test code or QA scripts when evidence confirms the test/harness caused the failure. Standard profiles 1-3 never modify main application source (`src/main/**`) during QA. Self-healing profiles 4-6 permit confirmed application repairs between finalized attempts, following the dedicated procedure; never weaken test assertions or required evidence to manufacture a pass.
- If a main application defect is confirmed, retain this attempt's FAIL, finish all remaining eligible stages, complete cleanup, and include the root-cause analysis in its Korean QA report. Choices 1-3 then stop. Choices 4-6 evaluate repair eligibility and continue with confirmed minimal repairs, focused continuation from the earliest failed segment (inclusive) through the remaining eligible segments, and then fresh complete attempts from the beginning until a full PASS or exhaustion of the selected global pool. An initially unknown cause, failed focused verification, repeated signature, or lack of immediate progress does not end the repair loop; continue evidence-based diagnosis.
- Report both the initial failed result and any corrected rerun result, including commands, exit codes, evidence paths, and the reason for the classification.
- Do not delete or revert existing user changes.
- Delete only the test accounts and dependent records created by the current QA run, as described in section 3.5. Preserve all pre-existing users, rooms, and database records.
- Treat the 5.3 daytime skip-vote feature as excluded, not as a failure.

## 6. Required Report Format

The report order below applies to all six profiles. Self-healing sessions also save the attempt/repair history and Korean summary required by the dedicated procedure.

The saved QA report must be written entirely in Korean for Smoke, Regression, and
Full and their self-healing variants. Write the executive summary, environment description, result explanations,
MVP assessments, failure/blocked-item analysis, reproduction steps, root cause,
recommended fixes, and final verdict explanation in Korean. Preserve commands,
paths, test/class/method names, status tokens (`PASS`/`FAIL`/`BLOCKED`/`NOT RUN`),
exception text, and console/log excerpts verbatim when exact evidence is important;
add Korean explanations around them. This language requirement applies to the
report file itself, not only the final chat response.

## 6.1 Automatic Report Saving

After all requested tests and MVP checks are complete, automatically save the final report as a Markdown file under the run directory fixed at startup from `E2E_OUTPUT_DATE` and `E2E_RUN_ID`.

The report must not be saved only in the chat response. It must be persisted to disk.

Use this naming convention:

```text
MAFIAGAME_QA_REPORT_<yyyy-MM-dd>_<E2E_RUN_ID>.md
```

Example:

```text
output/test_output/2026-10-04/qa-run-qa-20261004-173155/MAFIAGAME_QA_REPORT_2026-10-04_qa-20261004-173155.md
```

After all test suites and both cleanup stages finish, call the shared
`Get-QAFinalVerdict` function from `scripts/qa/QA.Common.psm1`. The final decision
and `Validate-QACommon.ps1` regression checks use this same implementation. A case
status is valid only with its matching verifier exit code (`PASS`/`0` or
`PARTIAL`/`3`). Missing, blank, unknown, or mismatched results block a pass. A
reported required-case failure remains `FAIL`; incomplete required evidence or
cleanup cannot pass. Run this after browser video finalization and cleanup; retain the verdict in the console log:

```powershell
$requiredSuiteExitCodes = [ordered]@{
    Java = $javaTestExitCode
    JavaScript = $javaScriptTestExitCode
    ReleaseCoverage = $releaseCoverageExitCode
}
if ($e2eEnabled) {
    $requiredSuiteExitCodes['Playwright core'] = $e2eExitCode
    if ($qaBaseProfile -eq 'full') {
        $requiredSuiteExitCodes['Playwright discovery'] = $discoveryExitCode
    }
}

$caseResultStatuses = [ordered]@{
    Core = $coreResultStatus
}
if ($javaStage.Status -eq 'BLOCKED') {
    # Preserve runner/cleanup BLOCKED even if a real Gradle exit code was collected.
    $caseResultStatuses['Java execution/cleanup'] = 'BLOCKED'
}
$resultVerifierExitCodes = [ordered]@{
    Core = $playwrightCoreResultExitCode
}
$requiredEvidence = [ordered]@{
    GameplayVideo = $gameplayVideoState
    AccountCleanup = $accountCleanupStatus
    ServerCleanup = $serverCleanupStatus
}
# The required core browser video is mandatory.

$priorVerdictReason = $qaFinalVerdictReason
try {
    # Re-import at the report scope so a nested runner/exception handler cannot
    # hide the exported function from this final call.
    Import-Module $qaCommonModulePath -Force -Global
    if (-not (Get-Command Get-QAFinalVerdict -CommandType Function -ErrorAction SilentlyContinue)) {
        throw 'QA.Common.psm1 did not expose Get-QAFinalVerdict at finalization scope.'
    }
    $qaFinalResult = Get-QAFinalVerdict `
        -SuiteExitCodes $requiredSuiteExitCodes `
        -CaseStatuses $caseResultStatuses `
        -VerifierExitCodes $resultVerifierExitCodes `
        -RequiredEvidence $requiredEvidence `
        -PartialScope $qaPartialScope
    $qaFinalVerdict = $qaFinalResult.Status
    $qaFinalVerdictReason = $qaFinalResult.Reason
    $qaFinalVerdictHelperStatus = 'PASS'
    $qaFinalVerdictHelperReason = ''
} catch {
    $qaFinalVerdictHelperStatus = 'BLOCKED'
    $qaFinalVerdictHelperReason = $_.Exception.GetType().Name + ': ' + $_.Exception.Message
    $hasRecordedSuiteFailure = @($requiredSuiteExitCodes.GetEnumerator() | Where-Object {
        $null -ne $_.Value -and [int]$_.Value -ne 0
    }).Count -gt 0
    $hasRecordedCaseFailure = @($caseResultStatuses.GetEnumerator() | Where-Object {
        ([string]$_.Value).Trim().ToUpperInvariant() -eq 'FAIL'
    }).Count -gt 0
    if ($qaFinalVerdict -eq 'FAIL' -or $hasRecordedSuiteFailure -or $hasRecordedCaseFailure) {
        $qaFinalVerdict = 'FAIL'
    } else {
        $qaFinalVerdict = 'BLOCKED'
    }
    $reasonParts = @()
    if (-not [string]::IsNullOrWhiteSpace($priorVerdictReason)) { $reasonParts += $priorVerdictReason }
    $reasonParts += "Final verdict helper failed; fallback status is $qaFinalVerdict. $qaFinalVerdictHelperReason"
    $qaFinalVerdictReason = $reasonParts -join ' | '
    Write-Warning "Get-QAFinalVerdict unavailable at finalization; preserved report generation with $qaFinalVerdict. $qaFinalVerdictHelperReason"
}
```

Console stages are retained as logs. Finalize native videos by closing their contexts, save and validate required page evidence, and retain the final verdict in the log.

```powershell
Write-Host "[QA_PROGRESS] 6/6 Provisional verdict: $qaFinalVerdict; verdict helper: $qaFinalVerdictHelperStatus; server startup gate: $serverStartupGateStatus; account cleanup: $accountCleanupStatus; server cleanup: $serverCleanupStatus" -ForegroundColor Cyan
```
If native browser video finalization or validation fails, retain partial artifacts and mark MVP 41 and the selected profile BLOCKED unless a test failure already determines FAIL. Include the validation JSON and Playwright error in the Korean report; do not mark missing or unreadable required evidence PASS.

Before saving:

1. Create the report directory if it does not exist.
2. Do not overwrite an existing report with the same filename.
3. Include the actual execution ID, commands, console output, test results, MVP status, failures, root causes, and artifact paths.
4. Include `Get-QAFinalVerdict` lookup status/reason and the server process-tracking gate status/reason. A verdict-helper error must be reported as `BLOCKED` unless an independently recorded required failure makes the result `FAIL`; continue cleanup and write the report.
5. If E2E is disabled, include `E2E: NOT RUN` and the reason in the report.
6. If a test is blocked or not executed, do not mark it as `PASS`.
7. Report the absolute saved file path in the final response.
8. For every profile, include browser WebM and validation JSON paths, file sizes, EBML results, duration, dimensions and decoded-frame results. Missing or invalid required browser video blocks MVP 41 and the selected profile.
9. Keep structured evidence and the report together under the exact current `qa-run-<E2E_RUN_ID>` directory. Confirm referenced JSON/JSONL files belong to that run ID; do not use a later rerun's files to support an earlier report. If a referenced source artifact is missing, identify it and do not claim the dependent stage `PASS`.

The PowerShell setup for the report path is:

```powershell
$reportDirectoryPath = $testResultPath
$reportDate = $testOutputDate
$reportRunId = if ($env:E2E_RUN_ID) { $env:E2E_RUN_ID } else { 'no-e2e' }
$reportFileName = "MAFIAGAME_QA_REPORT_${reportDate}_${reportRunId}.md"
$reportFilePath = Join-Path $reportDirectoryPath $reportFileName
if (Test-Path -LiteralPath $reportFilePath) {
    throw "QA report already exists; refusing to overwrite: $reportFilePath"
}

Write-Host "The final QA report must be saved to: $reportFilePath"
```

Use the file-writing mechanism supported by the execution environment to persist the completed Markdown report. Do not delete previous reports.

Write the report in the following order:

1. Execution environment, including QA.Common import and final-verdict helper status
2. Database preflight mode and dependency availability
   In MariaDB mode, include the effective host, port, and schema (never credentials),
   whether authenticated read-only `SELECT 1` succeeded, the local/remote SSL policy,
   and any permission-related retry context/result. In isolated H2 mode, include the
   run-scoped database name, `NOT RUN` for external MariaDB access, and the cleanup
   evidence showing the transient database was discarded with the verified server
   shutdown. State that H2 `MODE=MariaDB` is not a MariaDB-engine or migration test.
   If an available MariaDB client probe did not pass, mark dependent scopes
   `BLOCKED`/`NOT RUN`; do not fall back to H2 or claim the service is stopped.
3. Inspected files and directories
4. Commands executed
5. Java test summary and details
6. JavaScript test summary and details
7. Server process-tracking gate, startup and health-check result; when the gate blocks startup, record health/browser as `NOT RUN` and server cleanup as `NOT RUN` because no server process was launched
8. Playwright discovery inventory, requested/effective workers, and E2E summary
   Include the selected `$e2eProfile`, effective player counts, replay scope,
   phase profile, trace/video policy, exact required case IDs/results from
   both structured JSON reports, result-gate statuses, and both suite exit codes.
9. Separate 4-player, 5-player, 6-player, 7-player, 8-player, 6→5, and reconnect/deadline results
10. MVP validation table
11. Failed and blocked items
12. Reproduction steps
13. Root-cause analysis
14. Application defect versus test-code defect classification
15. Files and line numbers requiring changes
16. Recommended fixes, including code snippets where useful
17. Generated test artifact paths
18. Confirmation that existing data was preserved
19. Test-account cleanup status and evidence; include MariaDB remaining-account count or H2 `DatabaseDestroyed` status with row counts marked unavailable
20. Final verdict: `PASS`, `FAIL`, or `BLOCKED`

The MVP validation table and the per-scenario results must explicitly report:

- `ROLE_ASSIGNMENT`: role delivery is private, the public game state does not reveal roles, each living player can confirm once, duplicate confirmation is rejected, and the phase advances to the first `NIGHT` on all confirmations or after 15 seconds. The first `NIGHT` lasts 35 seconds before `DAY_DISCUSSION`.
- `FINAL_DEFENSE`: a unique nominee enters the 20-second phase, only the nominee can use public chat, non-nominees are rejected, and a nominee departure skips execution and advances to night.
- Measured server-side phase durations: approximately 15 seconds for role assignment, 60 seconds for day discussion, 20 seconds for nomination, 20 seconds for final defense, 20 seconds for execution, and 35 seconds for night.
- Restart recovery, Mafia parity, public lobby access and private snapshot authorization/coalescing, game-start ordering/rollback, and the F-18–F-24 feature checks: report validation items 46–59 with their Java, Playwright, JavaScript, or external evidence, and distinguish the `MapperIntegrationTest` database result from service and controller unit tests.
- Current coverage: report duplicate nickname behavior and database uniqueness (item 57), role compositions for all 4–8 capacities and live capacity synchronization (item 58), and private Mafia teammate names/role secrecy (item 59). Use shared Java/JavaScript results plus the profile-specific Playwright cases; mark only unselected player-count scenarios `NOT RUN`.
- Optimization regressions: report the eleven `RoomPresenceServiceTest` methods, mapper metadata behavior, controller card route/404 behavior, and room-list insertion/filter/race/no-rescan/batched-removal checks as shared Java/JavaScript evidence for the selected profile; never infer that the separate performance-benchmark numbers were rerun from these functional regressions.

For every result, include:

- Actual console output
- Error messages
- Test class and method names
- Related source files and line numbers
- JUnit XML paths
- Gradle HTML report path
- All-profile gameplay WebM path and `core-video-validation.json` path, file size, EBML header, playback duration, dimensions, decoded-frame result, and MVP 41 state

- Playwright trace and gameplay video paths
- Playwright core discovery output and the seven required functional scenario names

- Requested worker count and effective worker count (`1` for the current suite)
- Application stdout and stderr log paths
- PowerShell version; common module and checked-in account-cleanup helper BOM/parser status
- Worker probe run ID, module path, working directory, launcher/worker PIDs and parent relation, expected readiness message, child exit code, timeout/spawn status, and verified cleanup result
- Worker probe event, stdout, stderr, and JSON result paths; include any native `taskkill.exe` exit code and the verified `Stop-Process` fallback result

Runbook instructions and test commands: English
Saved QA report, including MVP results and analysis: Korean (preserve exact technical evidence verbatim where needed)

### 6.2 Self-Healing Continuation (Choices 4-6)

After saving this attempt's Korean report, use `$selfHealingEnabled` to decide whether to continue the session. Standard profiles end after their existing triage/report flow. Self-healing profiles follow [the repair decision, verification, and session summary procedure](MAFIAGAME_QA_SELF_HEALING.md) before the final chat response. Do not end a repair-eligible self-healing request after reporting only its initial failure.

Only a helper decision of `REPAIR` with exit code `0` starts a patch. Preserve every focused-verification result. If focused verification fails, return to diagnosis with the new evidence and submit another repair decision; the failed check consumes that repair slot. `INVESTIGATE`/exit `4` means continue collecting evidence and diagnosing without a patch or budget consumption, then submit another decision. A repeated signature or missing immediate progress never ends a failure-driven session while repairs remain; do not repeat an identical patch without new evidence. Start a fresh complete attempt after focused verification passes. End the failure-driven loop after a complete profile PASS or exhaustion of the selected global pool. A genuine environment/prerequisite or cleanup block remains BLOCKED until resolved; then resume the same session with its existing repair count. Retain all attempt reports and link the session summary in the final response. Preserve `$qaSelfHealingOutputDate` across attempts, restoring it from the session after reinitializing the configuration block; never reuse a failed attempt's execution-stage state, run ID, output directory, or process ownership.
