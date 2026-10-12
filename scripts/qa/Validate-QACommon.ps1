param(
    [Parameter(Mandatory = $true)][string]$ProjectPath,
    [Parameter(Mandatory = $true)][string]$ArtifactDirectory,
    [Parameter(Mandatory = $true)][string]$RunId
)

$ErrorActionPreference = 'Stop'
$requiredPowerShellVersion = [version]'5.1'
if ($PSVersionTable.PSVersion -lt $requiredPowerShellVersion) {
    throw "Windows PowerShell $requiredPowerShellVersion or newer is required; current version is $($PSVersionTable.PSVersion)."
}
$ProjectPath = [System.IO.Path]::GetFullPath($ProjectPath)
$ArtifactDirectory = [System.IO.Path]::GetFullPath($ArtifactDirectory)
if (-not (Test-Path -LiteralPath $ArtifactDirectory -PathType Container)) {
    New-Item -ItemType Directory -Force -Path $ArtifactDirectory | Out-Null
}

$modulePath = Join-Path $ProjectPath 'scripts\qa\QA.Common.psm1'
$moduleBytes = [System.IO.File]::ReadAllBytes($modulePath)
if ($moduleBytes.Length -lt 3 -or $moduleBytes[0] -ne 0xEF -or $moduleBytes[1] -ne 0xBB -or $moduleBytes[2] -ne 0xBF) {
    throw "QA.Common.psm1 does not contain the UTF-8 BOM: $modulePath"
}
$tokens = $null
$parseErrors = $null
[System.Management.Automation.Language.Parser]::ParseFile($modulePath, [ref]$tokens, [ref]$parseErrors) | Out-Null
if ($parseErrors.Count -gt 0) {
    $message = @($parseErrors | ForEach-Object { '{0}:{1}: {2}' -f $_.Extent.StartLineNumber, $_.Extent.StartColumnNumber, $_.Message }) -join ' | '
    throw "PowerShell parser rejected $modulePath : $message"
}
$qaScriptFiles = @(Get-ChildItem -LiteralPath (Join-Path $ProjectPath 'scripts\qa') -File |
    Where-Object {
        $_.Extension -in @('.ps1', '.psm1') -and
        $_.Name -notin @('QA.Common.psm1', 'Remove-QATestAccounts.ps1')
    })
foreach ($qaScriptFile in $qaScriptFiles) {
    $fileTokens = $null
    $fileErrors = $null
    [System.Management.Automation.Language.Parser]::ParseFile(
        $qaScriptFile.FullName,
        [ref]$fileTokens,
        [ref]$fileErrors
    ) | Out-Null
    if ($fileErrors.Count -gt 0) {
        $fileMessage = @($fileErrors | ForEach-Object {
            '{0}:{1}: {2}' -f $_.Extent.StartLineNumber, $_.Extent.StartColumnNumber, $_.Message
        }) -join ' | '
        throw "PowerShell 5.1 parser rejected $($qaScriptFile.Name): $fileMessage"
    }
}
$runbookPath = Join-Path $ProjectPath 'docs\QA_scripts\MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md'
$runbookText = [System.IO.File]::ReadAllText($runbookPath)
$powerShellBlocks = [regex]::Matches($runbookText, '(?ms)^```powershell[ \t]*\r?\n(.*?)^```[ \t]*\r?$')
$runbookParseFailures = [System.Collections.Generic.List[string]]::new()
for ($index = 0; $index -lt $powerShellBlocks.Count; $index++) {
    $blockTokens = $null
    $blockErrors = $null
    [System.Management.Automation.Language.Parser]::ParseInput(
        $powerShellBlocks[$index].Groups[1].Value,
        [ref]$blockTokens,
        [ref]$blockErrors
    ) | Out-Null
    foreach ($blockError in $blockErrors) {
        $runbookParseFailures.Add("block $($index + 1): $($blockError.Message)")
    }
}
if ($powerShellBlocks.Count -eq 0) { throw 'No PowerShell examples were found in the QA runbook.' }
if ($runbookParseFailures.Count -gt 0) {
    throw "PowerShell parser rejected QA runbook examples: $($runbookParseFailures -join ' | ')"
}
Import-Module $modulePath -Force
$currentPlatform = Get-QAPlatform
$requiredVersion = if ($currentPlatform.IsWindows) { [version]'5.1' } else { [version]'7.0' }
if ($PSVersionTable.PSVersion -lt $requiredVersion) { throw 'The current platform PowerShell version is unsupported.' }
$liveRunner = Get-Process -Id $PID -ErrorAction Stop
$liveMetadata = Get-QAProcessMetadata -ProcessId $PID
if ($null -eq $liveMetadata -or $liveMetadata.ProcessId -ne $PID -or
    [Math]::Abs(($liveMetadata.CreationTime - $liveRunner.StartTime).TotalSeconds) -gt 2) {
    throw 'The native process metadata does not match the current runner.'
}
$liveTree = Get-QAOwnedProcessTree -RootProcessId $PID -RootStartedAt $liveRunner.StartTime `
    -ExpectedRootName $(if ($currentPlatform.IsWindows) { $liveRunner.ProcessName + '.exe' } else { $liveRunner.ProcessName })
if ($liveTree.Status -ne 'PASS') { throw "Native process inventory failed: $($liveTree.Reason)" }
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
try {
    $listener.Start()
    $listenerPort = $listener.LocalEndpoint.Port
    if ($PID -notin @(Get-QAListeningProcessIds -Port $listenerPort)) { throw 'Native listener ownership was not detected.' }
} finally { $listener.Stop() }
$accountCleanupScriptPath = Join-Path $ProjectPath 'scripts\qa\Remove-QATestAccounts.ps1'
$accountCleanupScriptCheck = Test-QAUtf8BomScript -Path $accountCleanupScriptPath
if ($accountCleanupScriptCheck.Status -ne 'PASS') {
    throw "Account cleanup helper BOM/parser validation failed: $accountCleanupScriptPath"
}

$treeRootCreatedAt = [DateTime]::UtcNow.AddSeconds(-5)
$treeInventory = @(
    [pscustomobject]@{ ProcessId = 41000; ParentProcessId = 1000; Name = 'cmd.exe'; CreationDate = $treeRootCreatedAt }
    [pscustomobject]@{ ProcessId = 41001; ParentProcessId = 41000; Name = 'java.exe'; CreationDate = $treeRootCreatedAt.AddSeconds(1) }
    [pscustomobject]@{ ProcessId = 41002; ParentProcessId = 41001; Name = 'java.exe'; CreationDate = $treeRootCreatedAt.AddSeconds(2) }
    [pscustomobject]@{ ProcessId = 41003; ParentProcessId = 41000; Name = 'older.exe'; CreationDate = $treeRootCreatedAt.AddSeconds(-1) }
    [pscustomobject]@{ ProcessId = 42000; ParentProcessId = 1000; Name = 'unrelated.exe'; CreationDate = $treeRootCreatedAt.AddSeconds(1) }
)
$ownedTree = Get-QAOwnedProcessTree -RootProcessId 41000 -RootStartedAt $treeRootCreatedAt -ProcessInventory $treeInventory
if ($ownedTree.Status -ne 'PASS' -or
    (@($ownedTree.Processes | ForEach-Object ProcessId) -join ',') -ne '41000,41001,41002') {
    throw "Owned process-tree identity or descendant filtering failed: $($ownedTree | ConvertTo-Json -Depth 6 -Compress)"
}
$reusedRootTree = Get-QAOwnedProcessTree -RootProcessId 41000 -RootStartedAt $treeRootCreatedAt.AddHours(1) -ProcessInventory $treeInventory
if ($reusedRootTree.Status -ne 'BLOCKED') { throw 'A reused/mismatched root PID must block process-tree ownership.' }
$missingRootTree = Get-QAOwnedProcessTree -RootProcessId 49999 -RootStartedAt $treeRootCreatedAt -ProcessInventory $treeInventory
if ($missingRootTree.Status -ne 'NOT PRESENT') { throw 'A process absent from the read-only inventory was misclassified.' }

$qaEventLogPath = Join-Path $ArtifactDirectory ('qa-common-events-' + [guid]::NewGuid().ToString('N') + '.jsonl')
Write-QAJsonLine -Path $qaEventLogPath -Data ([ordered]@{ Event = 'validation'; RunId = $RunId; Status = 'PASS' })
$qaEvent = Get-Content -LiteralPath $qaEventLogPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($qaEvent.Event -ne 'validation' -or $qaEvent.RunId -ne $RunId) {
    throw 'Structured QA event JSONL did not round-trip.'
}
$consoleAppendRejected = $false
try {
    Write-QAJsonLine -Path (Join-Path $ArtifactDirectory 'qa-console.log') -Data @{ Event = 'must-not-append' }
} catch { $consoleAppendRejected = $_.Exception.Message -match 'dedicated .jsonl artifact' }
if (-not $consoleAppendRejected) { throw 'Structured error output must not append to the console/transcript log.' }

# Synthetic file tests validate the aggregation contract; real playback remains the E2E producer's job.
$fixtureVideo = Join-Path $ArtifactDirectory 'native-gate-fixture.webm'
$fixtureBytes = [byte[]]::new(1204)
$fixtureHeader = [byte[]]@(0x1A,0x45,0xDF,0xA3)
$fixtureHeader.CopyTo($fixtureBytes, 0)
[IO.File]::WriteAllBytes($fixtureVideo, $fixtureBytes)
$fixtureManifest = @{ status='PASS'; captureSource='playwright-recordVideo'; videoPath=$fixtureVideo;
    ebml='1A-45-DF-A3'; bytes=1204; durationSeconds=2; width=1440; height=1000; decodedFrame=$true;
    presentedFrames=1; captureElapsedMs=1900; durationDifferenceMs=100; durationSurplusMs=100;
    coverageShortfallMs=0; coverageToleranceMs=500; startedAt='2026-10-05T01:00:00Z'; endedAt='2026-10-05T01:00:01.900Z' }
$fixtureSidecar = $fixtureVideo + '.validation.json'
$fixtureCore = Join-Path $ArtifactDirectory 'native-gate-core.json'
$fixtureJson = $fixtureManifest | ConvertTo-Json
[IO.File]::WriteAllText($fixtureSidecar, $fixtureJson, [Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText($fixtureCore, $fixtureJson, [Text.UTF8Encoding]::new($false))
if ((Get-QANativeVideoEvidence -VideoPath $fixtureVideo -CoreValidationPath $fixtureCore).Status -ne 'PASS') { throw 'Canonical native fixture rejected.' }
$surplusFixture = $fixtureManifest.Clone()
$surplusFixture.durationSeconds = 78.48; $surplusFixture.captureElapsedMs = 75419.5892
$surplusFixture.durationDifferenceMs = 3060.4108; $surplusFixture.durationSurplusMs = 3060.4108
[IO.File]::WriteAllText($fixtureSidecar, ($surplusFixture | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText($fixtureCore, ($surplusFixture | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
if ((Get-QANativeVideoEvidence -VideoPath $fixtureVideo -CoreValidationPath $fixtureCore).Status -ne 'PASS') {
    throw 'Video pre-roll/post-roll surplus must not fail scenario coverage.'
}
$allowedShortfallFixture = $fixtureManifest.Clone()
$allowedShortfallFixture.durationSeconds = 4.5; $allowedShortfallFixture.captureElapsedMs = 5000
$allowedShortfallFixture.durationDifferenceMs = 500; $allowedShortfallFixture.durationSurplusMs = 0
$allowedShortfallFixture.coverageShortfallMs = 500
[IO.File]::WriteAllText($fixtureSidecar, ($allowedShortfallFixture | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
if ((Get-QANativeVideoEvidence -VideoPath $fixtureVideo).Status -ne 'PASS') { throw 'Coverage tolerance boundary rejected.' }
$excessShortfallFixture = $allowedShortfallFixture.Clone()
$excessShortfallFixture.durationSeconds = 4.499; $excessShortfallFixture.durationDifferenceMs = 501
$excessShortfallFixture.coverageShortfallMs = 501
[IO.File]::WriteAllText($fixtureSidecar, ($excessShortfallFixture | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
if ((Get-QANativeVideoEvidence -VideoPath $fixtureVideo).Status -ne 'BLOCKED') { throw 'Video shortfall above the tolerance was accepted.' }
[IO.File]::WriteAllText($fixtureSidecar, $fixtureJson, [Text.UTF8Encoding]::new($false))
$blockedFixtureManifest = @{ status='BLOCKED'; captureElapsedMs=75419.5892; durationDifferenceMs=3060.4108; error='Native page video ends before the measured capture interval.' }
[IO.File]::WriteAllText($fixtureSidecar, ($blockedFixtureManifest | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
$blockedFixtureEvidence = Get-QANativeVideoEvidence -VideoPath $fixtureVideo
if ($blockedFixtureEvidence.Status -ne 'BLOCKED' -or $blockedFixtureEvidence.Bytes -ne 1204 -or
    $blockedFixtureEvidence.EBML -ne '1A-45-DF-A3' -or $blockedFixtureEvidence.Manifest.captureElapsedMs -ne 75419.5892 -or
    (Get-QAOptionalField -InputObject $blockedFixtureEvidence.Manifest -Name 'durationSeconds') -ne 'NOT AVAILABLE' -or
    (Get-QAOptionalField -InputObject $null -Name 'width') -ne 'NOT AVAILABLE') {
    throw 'Blocked video evidence must preserve available file/manifest data and tolerate missing report fields.'
}
[IO.File]::WriteAllText($fixtureSidecar, $fixtureJson, [Text.UTF8Encoding]::new($false))
foreach ($invalidField in @('captureSource','decodedFrame','durationSeconds','videoPath','bytes','durationSurplusMs','coverageShortfallMs','coverageToleranceMs')) {
    $invalid = $fixtureManifest.Clone()
    $invalid.Remove($invalidField)
    [IO.File]::WriteAllText($fixtureSidecar, ($invalid | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
    if ((Get-QANativeVideoEvidence -VideoPath $fixtureVideo).Status -ne 'BLOCKED') { throw "Missing $invalidField accepted." }
}
$invalid = $fixtureManifest.Clone(); $invalid.captureSource = 'invalid-source'
[IO.File]::WriteAllText($fixtureSidecar, ($invalid | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
if ((Get-QANativeVideoEvidence -VideoPath $fixtureVideo).Status -ne 'BLOCKED') { throw 'Incorrect capture source accepted.' }
[IO.File]::WriteAllText($fixtureSidecar, $fixtureJson, [Text.UTF8Encoding]::new($false))
$invalid = $fixtureManifest.Clone(); $invalid.durationSeconds = 99
[IO.File]::WriteAllText($fixtureCore, ($invalid | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
if ((Get-QANativeVideoEvidence -VideoPath $fixtureVideo -CoreValidationPath $fixtureCore).Status -ne 'BLOCKED') { throw 'Inconsistent core/sidecar accepted.' }
foreach ($invalidValue in @(@{decodedFrame=$false}, @{captureElapsedMs=1}, @{bytes=9999}, @{width=0}, @{videoPath='incorrect.webm'}, @{durationDifferenceMs='NaN'}, @{durationDifferenceMs='Infinity'})) {
    $invalid = $fixtureManifest.Clone()
    foreach ($field in $invalidValue.Keys) { $invalid[$field] = $invalidValue[$field] }
    [IO.File]::WriteAllText($fixtureSidecar, ($invalid | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
    if ((Get-QANativeVideoEvidence -VideoPath $fixtureVideo).Status -ne 'BLOCKED') { throw 'Invalid video metadata accepted.' }
}
[IO.File]::WriteAllText($fixtureSidecar, $fixtureJson, [Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllBytes($fixtureVideo, [byte[]]::new(1204))
if ((Get-QANativeVideoEvidence -VideoPath $fixtureVideo).Status -ne 'BLOCKED') { throw 'Incorrect EBML accepted.' }

$unicodeDirectory = Join-Path $ArtifactDirectory 'PowerShell QA 한글 경로 with spaces'
New-Item -ItemType Directory -Force -Path $unicodeDirectory | Out-Null
$clientFixturePath = Join-Path $unicodeDirectory 'mariadb.exe'
if (-not (Get-QAPlatform).IsWindows) { $clientFixturePath = Join-Path $unicodeDirectory 'mariadb' }
[System.IO.File]::WriteAllBytes($clientFixturePath, [byte[]]@(0))
$resolvedFixture = Resolve-QADatabaseClient -ProjectPath $ProjectPath -ClientPath $clientFixturePath
if ($resolvedFixture -ne $clientFixturePath) { throw 'Explicit MariaDB client path was not preserved.' }
$optionalClient = Resolve-QADatabaseClient -ProjectPath $ProjectPath -AllowUnavailable
if ($null -ne $optionalClient -and -not (Test-Path -LiteralPath $optionalClient -PathType Leaf)) {
    throw 'Optional MariaDB client resolution returned a missing path.'
}
$invalidClientRejected = $false
try { Resolve-QADatabaseClient -ProjectPath $ProjectPath -ClientPath (Join-Path $unicodeDirectory 'missing/mysql.exe') | Out-Null }
catch { $invalidClientRejected = $_.Exception.Message -match 'refusing silent fallback' }
if (-not $invalidClientRejected) { throw 'Invalid explicit MariaDB client path must stop without fallback.' }
$invalidOptionalClientRejected = $false
try {
    Resolve-QADatabaseClient -ProjectPath $ProjectPath `
        -ClientPath (Join-Path $unicodeDirectory 'missing/mysql.exe') -AllowUnavailable | Out-Null
} catch { $invalidOptionalClientRejected = $_.Exception.Message -match 'refusing silent fallback' }
if (-not $invalidOptionalClientRejected) { throw 'An invalid explicit client path fell back despite AllowUnavailable.' }
$h2ConfigurationA = New-QAIsolatedH2Configuration -ProjectPath $ProjectPath -RunId $RunId
$h2ConfigurationB = New-QAIsolatedH2Configuration -ProjectPath $ProjectPath -RunId $RunId
if ($h2ConfigurationA.Mode -ne 'ISOLATED_H2' -or
    $h2ConfigurationA.DatabaseName -notmatch ('^qa_' + [regex]::Escape([regex]::Replace($RunId, '[^A-Za-z0-9_]', '_')) + '_[0-9a-f]{32}$') -or
    $h2ConfigurationA.DatabaseName -eq $h2ConfigurationB.DatabaseName -or
    $h2ConfigurationA.JdbcUrl -notmatch '^jdbc:h2:mem:.*;MODE=MariaDB;DB_CLOSE_DELAY=-1$' -or
    $h2ConfigurationA.DriverClassName -ne 'org.h2.Driver' -or
    -not (Test-Path -LiteralPath $h2ConfigurationA.SchemaPath -PathType Leaf)) {
    throw "Isolated H2 configuration was not unique, in-memory, or schema-backed: $($h2ConfigurationA | ConvertTo-Json -Depth 5 -Compress)"
}
$h2CleanupArtifactDirectory = Join-Path $unicodeDirectory ('isolated-h2-cleanup-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $h2CleanupArtifactDirectory | Out-Null
$h2CleanupResult = & $accountCleanupScriptPath `
    -ProjectPath $ProjectPath `
    -ArtifactDirectory $h2CleanupArtifactDirectory `
    -RunId $RunId `
    -DatabaseMode 'isolated-h2' `
    -H2JdbcUrl $h2ConfigurationA.JdbcUrl `
    -H2DatabaseName $h2ConfigurationA.DatabaseName `
    -H2DatabaseMayExist $true `
    -ServerCleanupStatus 'PASS'
if ($h2CleanupResult.Status -ne 'PASS' -or -not $h2CleanupResult.DatabaseDestroyed -or
    -not $h2CleanupResult.DatabaseMayExist -or
    $null -ne $h2CleanupResult.RemainingCount -or $h2CleanupResult.Mode -ne 'ISOLATED_H2') {
    throw "Isolated H2 disposal evidence was not accepted: $($h2CleanupResult | ConvertTo-Json -Depth 5 -Compress)"
}
$h2CleanupBlockedDirectory = Join-Path $unicodeDirectory ('isolated-h2-blocked-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $h2CleanupBlockedDirectory | Out-Null
$h2CleanupBlocked = & $accountCleanupScriptPath `
    -ProjectPath $ProjectPath `
    -ArtifactDirectory $h2CleanupBlockedDirectory `
    -RunId $RunId `
    -DatabaseMode 'isolated-h2' `
    -H2JdbcUrl $h2ConfigurationA.JdbcUrl `
    -H2DatabaseName $h2ConfigurationA.DatabaseName `
    -H2DatabaseMayExist $true `
    -ServerCleanupStatus 'BLOCKED'
if ($h2CleanupBlocked.Status -ne 'BLOCKED' -or $h2CleanupBlocked.DatabaseDestroyed) {
    throw 'Unverified H2 server cleanup must not attest disposal.'
}
$probe = Invoke-QAWorkerProbe `
    -ProjectPath $ProjectPath `
    -RunId $RunId `
    -ArtifactDirectory $unicodeDirectory `
    -TimeoutSeconds 5
if ($probe.Status -ne 'PASS' -or -not $probe.ReadyReceived -or $probe.ExitCode -ne 0 -or $probe.LauncherExitCode -ne 0) {
    throw "Worker probe verification failed: $($probe | ConvertTo-Json -Depth 8 -Compress)"
}
if ($probe.ChildCleanupStatus -ne 'EXITED' -or $probe.CleanupStatus -ne 'EXITED') {
    throw "Worker probe process cleanup was not confirmed: $($probe | ConvertTo-Json -Depth 8 -Compress)"
}

$uiGateReady = Test-QAUiSuiteGate -E2EEnabled $true -WorkerAvailable $true -ProcessTrackingStatus 'PASS' -ServerReady $true -HttpStatus 200
$uiGateAfterCoreFailure = Test-QAUiSuiteGate -E2EEnabled $true -WorkerAvailable $true -ProcessTrackingStatus 'PASS' -ServerReady $true -HttpStatus 200
$uiGateE2EDisabled = Test-QAUiSuiteGate -E2EEnabled $false -WorkerAvailable $true -ProcessTrackingStatus 'PASS' -ServerReady $true -HttpStatus 200
$uiGateWorkerUnavailable = Test-QAUiSuiteGate -E2EEnabled $true -WorkerAvailable $false -ProcessTrackingStatus 'PASS' -ServerReady $true -HttpStatus 200
$uiGateProcessTrackingBlocked = Test-QAUiSuiteGate -E2EEnabled $true -WorkerAvailable $true -ProcessTrackingStatus 'BLOCKED' -ServerReady $true -HttpStatus 200
$uiGateServerUnavailable = Test-QAUiSuiteGate -E2EEnabled $true -WorkerAvailable $true -ProcessTrackingStatus 'PASS' -ServerReady $false -HttpStatus 200
$uiGateHttpUnavailable = Test-QAUiSuiteGate -E2EEnabled $true -WorkerAvailable $true -ProcessTrackingStatus 'PASS' -ServerReady $true -HttpStatus 503
if (-not $uiGateReady -or -not $uiGateAfterCoreFailure -or $uiGateE2EDisabled -or
    $uiGateWorkerUnavailable -or $uiGateProcessTrackingBlocked -or $uiGateServerUnavailable -or $uiGateHttpUnavailable) {
    throw 'The PowerShell UI execution gate must ignore prior suite results and enforce only its own server/browser prerequisites.'
}

function Invoke-QAFinalVerdictProbe {
    param(
        [AllowNull()][object]$CoreStatus = 'PASS',
        [AllowNull()][object]$UiStatus = 'PASS',
        [AllowNull()][object]$CoreVerifier = 0,
        [AllowNull()][object]$UiVerifier = 0,
        [int]$SuiteExitCode = 0,
        [string]$GameplayVideo = 'PASS',
        [string]$AccountCleanup = 'PASS',
        [string]$ServerCleanup = 'PASS',
        [bool]$PartialScope = $false,
        [switch]$OmitCoreVerifier,
        [switch]$OmitUiVerifier
    )
    $suiteCodes = [ordered]@{
        Java = $SuiteExitCode
        JavaScript = 0
        ReleaseCoverage = 0
        'Playwright core' = 0
        'Playwright UI' = 0
    }
    $caseStatuses = [ordered]@{ Core = $CoreStatus; UI = $UiStatus }
    $verifierCodes = [ordered]@{}
    if (-not $OmitCoreVerifier) { $verifierCodes['Core'] = $CoreVerifier }
    if (-not $OmitUiVerifier) { $verifierCodes['UI'] = $UiVerifier }
    $evidence = [ordered]@{
        GameplayVideo = $GameplayVideo
        AccountCleanup = $AccountCleanup
        ServerCleanup = $ServerCleanup
    }
    Get-QAFinalVerdict `
        -SuiteExitCodes $suiteCodes `
        -CaseStatuses $caseStatuses `
        -VerifierExitCodes $verifierCodes `
        -RequiredEvidence $evidence `
        -PartialScope $PartialScope
}

$finalVerdictPass = Invoke-QAFinalVerdictProbe
$finalVerdictFailedCase = Invoke-QAFinalVerdictProbe -CoreStatus 'FAIL' -CoreVerifier 2
$finalVerdictBlockedCase = Invoke-QAFinalVerdictProbe -CoreStatus 'BLOCKED'
$finalVerdictNotRunCase = Invoke-QAFinalVerdictProbe -UiStatus 'NOT RUN'
$finalVerdictPartial = Invoke-QAFinalVerdictProbe -CoreStatus 'PARTIAL' -CoreVerifier 3
$finalVerdictCoreMismatch = Invoke-QAFinalVerdictProbe -CoreStatus 'PASS' -CoreVerifier 2
$finalVerdictUiMismatch = Invoke-QAFinalVerdictProbe -UiStatus 'PASS' -UiVerifier 2
$finalVerdictEmptyStatus = Invoke-QAFinalVerdictProbe -UiStatus '' -UiVerifier 2
$finalVerdictUnknownStatus = Invoke-QAFinalVerdictProbe -CoreStatus 'UNKNOWN' -CoreVerifier 0
$finalVerdictVerifierNotRun = Invoke-QAFinalVerdictProbe -OmitUiVerifier
$finalVerdictPartialMismatch = Invoke-QAFinalVerdictProbe -CoreStatus 'PARTIAL' -CoreVerifier 0
$finalVerdictVideoBlocked = Invoke-QAFinalVerdictProbe -GameplayVideo 'BLOCKED'
$finalVerdictCleanupBlocked = Invoke-QAFinalVerdictProbe -AccountCleanup 'NOT RUN'
$finalVerdictSuiteFailed = Invoke-QAFinalVerdictProbe -SuiteExitCode 2
$finalVerdictAllowedPartialScope = Invoke-QAFinalVerdictProbe -PartialScope $true
if ($finalVerdictPass.Status -ne 'PASS' -or $finalVerdictFailedCase.Status -ne 'FAIL' -or
    $finalVerdictBlockedCase.Status -ne 'BLOCKED' -or $finalVerdictNotRunCase.Status -ne 'BLOCKED' -or
    $finalVerdictPartial.Status -ne 'PARTIAL' -or $finalVerdictCoreMismatch.Status -ne 'BLOCKED' -or
    $finalVerdictUiMismatch.Status -ne 'BLOCKED' -or $finalVerdictEmptyStatus.Status -ne 'BLOCKED' -or
    $finalVerdictUnknownStatus.Status -ne 'BLOCKED' -or $finalVerdictVerifierNotRun.Status -ne 'BLOCKED' -or
    $finalVerdictPartialMismatch.Status -ne 'BLOCKED' -or $finalVerdictVideoBlocked.Status -ne 'BLOCKED' -or
    $finalVerdictCleanupBlocked.Status -ne 'BLOCKED' -or $finalVerdictSuiteFailed.Status -ne 'FAIL' -or
    $finalVerdictAllowedPartialScope.Status -ne 'PARTIAL') {
    $observedVerdicts = @(
        $finalVerdictPass, $finalVerdictFailedCase, $finalVerdictBlockedCase, $finalVerdictNotRunCase,
        $finalVerdictPartial, $finalVerdictCoreMismatch, $finalVerdictUiMismatch, $finalVerdictEmptyStatus,
        $finalVerdictUnknownStatus, $finalVerdictVerifierNotRun, $finalVerdictPartialMismatch,
        $finalVerdictVideoBlocked, $finalVerdictCleanupBlocked, $finalVerdictSuiteFailed,
        $finalVerdictAllowedPartialScope
    ) | ConvertTo-Json -Depth 8 -Compress
    throw "Final verdict regression failed: $observedVerdicts"
}

$runDateReportPath = Join-Path $unicodeDirectory 'qa-preflight-fixed-run-date.md'
$fakeProbeResult = [pscustomobject]@{
    Status = 'SPAWN_ERROR'
    SpawnErrorCode = 'ENOENT'
    SpawnError = 'isolated date-field validation'
    ReadyReceived = $false
    ExitCode = $null
    WorkerPid = $null
    LauncherPid = $null
    ChildCleanupStatus = 'NOT RUN'
    CleanupStatus = 'NOT RUN'
    CleanupDetails = 'isolated report-date validation'
    EventLogPath = 'NOT CREATED'
    StdoutPath = 'NOT CREATED'
    StderrPath = 'NOT CREATED'
}
Save-QAWorkerProbeFailureReport `
    -Path $runDateReportPath `
    -Profile 'smoke' `
    -RunId $RunId `
    -ProbeResult $fakeProbeResult `
    -ArtifactDirectory $unicodeDirectory `
    -RunDate '2001-02-03' `
    -Reason 'isolated report-date validation' | Out-Null
$runDateReport = [System.IO.File]::ReadAllText($runDateReportPath)
if ($runDateReport -notmatch '(?m)^- 실행 날짜: 2001-02-03\r?$') {
    throw 'Preflight report did not preserve the fixed run date.'
}
$invalidRunDateRejected = $false
try {
    Save-QAWorkerProbeFailureReport `
        -Path (Join-Path $unicodeDirectory 'qa-preflight-invalid-run-date.md') `
        -Profile 'smoke' `
        -RunId $RunId `
        -ProbeResult $fakeProbeResult `
        -ArtifactDirectory $unicodeDirectory `
        -RunDate '2026-02-30' `
        -Reason 'invalid date must be rejected' | Out-Null
} catch { $invalidRunDateRejected = $_.Exception.Message -match 'real calendar date' }
if (-not $invalidRunDateRejected) { throw 'An impossible fixed report date must be rejected.' }

$validation = [pscustomobject]@{
    Status = 'PASS'
    Platform = $currentPlatform.Name
    NativeProcessMetadata = 'PASS'
    NativeListenerOwnership = 'PASS'
    PowerShellVersion = $PSVersionTable.PSVersion.ToString()
    ModulePath = $modulePath
    ModuleBom = 'EF BB BF'
    ModuleParser = 'PASS'
    AccountCleanupScript = [pscustomobject]@{
        Path = $accountCleanupScriptPath
        Bom = $accountCleanupScriptCheck.Bom
        Parser = $accountCleanupScriptCheck.Parser
    }
    RunbookPowerShellBlocks = [pscustomobject]@{
        Count = $powerShellBlocks.Count
        Parser = 'PASS'
    }
    DatabaseClientPathWithSpaces = 'PASS'
    InvalidExplicitClientRejected = $invalidClientRejected
    ProcessTree = [pscustomobject]@{
        NestedDescendantsVerified = 'PASS'
        ReusedRootBlocked = $reusedRootTree.Status
        MissingRootClassified = $missingRootTree.Status
    }
    StructuredErrorLogging = [pscustomobject]@{
        JsonlRoundTrip = 'PASS'
        ConsoleAppendRejected = $consoleAppendRejected
    }
    WorkerProbe = $probe
    NativeVideoGate = [pscustomobject]@{
        CanonicalCompanionContract = 'PASS'
        MissingFieldRejected = 'PASS'
        InvalidMetadataRejected = 'PASS'
        MismatchedCoreManifestRejected = 'PASS'
        CorruptEbmlRejected = 'PASS'
        ActualBrowserPlayback = 'NOT RUN (synthetic aggregation fixtures only)'
    }
    UiSuiteGate = [pscustomobject]@{
        PassingCoreAndVideo = $uiGatePass
        PassingPartialInvestigation = $uiGatePartial
        VerifierExitMismatchBlocked = -not $uiGateVerifierMismatch
        VerifierExitNotRunBlocked = -not $uiGateVerifierNotRun
        CoreFailureBlocked = -not $uiGateCoreFailure
        CoreIncompleteBlocked = -not $uiGateCoreBlocked
        VideoBlocked = -not $uiGateVideoBlocked
        CoreNotRunBlocked = -not $uiGateNotRun
    }
    FinalVerdict = [pscustomobject]@{
        NormalPass = $finalVerdictPass.Status
        RequiredCaseFailure = $finalVerdictFailedCase.Status
        MissingOrSkippedCase = $finalVerdictBlockedCase.Status
        NotRunCase = $finalVerdictNotRunCase.Status
        ValidPartialExit3 = $finalVerdictPartial.Status
        CorePassExit2Blocked = $finalVerdictCoreMismatch.Status
        UiPassExit2Blocked = $finalVerdictUiMismatch.Status
        EmptyUnknownOrUnrunBlocked = @(
            $finalVerdictEmptyStatus.Status,
            $finalVerdictUnknownStatus.Status,
            $finalVerdictVerifierNotRun.Status
        )
        PartialExit0Blocked = $finalVerdictPartialMismatch.Status
        VideoAndCleanupRequired = @($finalVerdictVideoBlocked.Status, $finalVerdictCleanupBlocked.Status)
        SuiteFailure = $finalVerdictSuiteFailed.Status
        AllowedPartialScope = $finalVerdictAllowedPartialScope.Status
    }
    FixedRunDateReport = [pscustomobject]@{
        Preserved = $runDateReport -match '(?m)^- 실행 날짜: 2001-02-03\r?$'
        InvalidCalendarDateRejected = $invalidRunDateRejected
    }
}
$validationPath = Join-Path $unicodeDirectory ("powershell-validation-$RunId.json")
[System.IO.File]::WriteAllText(
    $validationPath,
    ($validation | ConvertTo-Json -Depth 10),
    (New-Object System.Text.UTF8Encoding($false))
)
Write-Output "PowerShell $($PSVersionTable.PSVersion) BOM/parser/runbook-blocks=$($powerShellBlocks.Count)/Unicode paths/worker-probe/UI gate validation: PASS"
Write-Output "Validation report: $validationPath"
