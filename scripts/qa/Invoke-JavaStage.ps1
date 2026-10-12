param(
    [Parameter(Mandatory)][string]$ProjectPath,
    [Parameter(Mandatory)][string]$ArtifactDirectory,
    [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_-]{0,21}$')][string]$RunId,
    [ValidateRange(30, 7200)][int]$TimeoutSeconds = 900,
    [string[]]$TestClassFilter = @(),
    [switch]$CollectThreadDump,
    [int]$PreflightProcessId = 0,
    [datetime]$PreflightProcessStartedAt
)

# Invoked only by a separately authorized QA run. This file is not a test result.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProjectPath = [IO.Path]::GetFullPath($ProjectPath)
Import-Module (Join-Path $ProjectPath 'scripts/qa/QA.Common.psm1') -Force
$ArtifactDirectory = [IO.Path]::GetFullPath($ArtifactDirectory)
$allowedRoot = [IO.Path]::GetFullPath((Join-Path $ProjectPath 'output/test_output')) + [IO.Path]::DirectorySeparatorChar
$pathComparison = if ((Get-QAPlatform).IsWindows) { [StringComparison]::OrdinalIgnoreCase } else { [StringComparison]::Ordinal }
if (-not $ArtifactDirectory.StartsWith($allowedRoot, $pathComparison)) {
    throw 'Java artifacts must be inside project output/test_output.'
}
if ($ProjectPath.Contains('"') -or $ArtifactDirectory.Contains('"')) { throw 'Invalid quoted path.' }
New-Item -ItemType Directory -Force -Path $ArtifactDirectory | Out-Null
$names = @('java-tests.log', 'java-tests.stderr.log', 'java-stage.json', 'java-progress.jsonl', 'java-progress.init.gradle', 'gradle-exit-code.txt')
foreach ($name in $names) {
    if (Test-Path -LiteralPath (Join-Path $ArtifactDirectory $name)) { throw "Refusing to overwrite $name" }
}
$utf8 = [Text.UTF8Encoding]::new($false)
$progressPath = Join-Path $ArtifactDirectory 'java-progress.jsonl'
$resultPath = Join-Path $ArtifactDirectory 'java-stage.json'
$known = @{}
$issues = [Collections.Generic.List[string]]::new()
$processPreflightStatus = 'NOT RUN'
$processPreflightProcessId = $null
$gradleUserHomeMode = 'NOT RUN'
$launcher = $null
$launcherStart = $null
$startedAt = [DateTimeOffset]::UtcNow
$stage = [ordered]@{ RunId = $RunId; Stage = 'Java'; Status = 'RUNNING'; StartedAt = $startedAt.ToString('o');
    TimeoutSeconds = $TimeoutSeconds; TestClassFilter = @($TestClassFilter); GradleExitCode = $null; GradleExitCodeSource = 'NOT RUN'; TimedOut = $false; Cleanup = 'NOT RUN';
    ProcessPreflightStatus = 'NOT RUN'; ProcessPreflightId = $null
    GradleUserHomeMode = 'NOT RUN'
    ThreadDump = 'NOT RUN'; ThreadDumpAttempts = @(); Processes = @(); Issues = @(); Stdout = 'java-tests.log'; Stderr = 'java-tests.stderr.log' }
function Save-Stage {
    $stage.Processes = @($known.Values)
    $stage.Issues = @($issues.ToArray())
    [IO.File]::WriteAllText($resultPath, ($stage | ConvertTo-Json -Depth 7), $utf8)
}
function Add-Progress([string]$Event) {
    [IO.File]::AppendAllText($progressPath, ((@{ At = [DateTimeOffset]::UtcNow.ToString('o'); Event = $Event } |
        ConvertTo-Json -Compress) + [Environment]::NewLine), $utf8)
    Save-Stage
}
function Read-NewGradleProgress([string]$Path, [long]$Offset, [string]$Carry) {
    $nextOffset = $Offset
    $nextCarry = $Carry
    $stream = $null
    try {
        if (-not [IO.File]::Exists($Path)) {
            return [pscustomobject]@{ Offset = $nextOffset; Carry = $nextCarry }
        }
        $stream = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
        if ($stream.Length -le $Offset) {
            return [pscustomobject]@{ Offset = $nextOffset; Carry = $nextCarry }
        }
        $stream.Position = $Offset
        $buffer = [byte[]]::new(16384)
        $read = $stream.Read($buffer, 0, $buffer.Length)
        $nextOffset = $stream.Position
        $text = $Carry + [Text.Encoding]::UTF8.GetString($buffer, 0, $read)
        $lines = $text.Split([char]10)
        $completeLineCount = $lines.Length - 1
        if ($text.EndsWith("`n")) { $nextCarry = '' }
        else { $nextCarry = $lines[$lines.Length - 1] }
        for ($index = 0; $index -lt $completeLineCount; $index++) {
            $line = $lines[$index].TrimEnd([char]13)
            if ($line -match '^\[QA_JAVA_(SUITE_START|TEST_START|TEST_END)\]') {
                Write-Host "[Gradle] $line" -ForegroundColor DarkGray
            }
        }
    } catch {
        # The Gradle process may have the log open while flushing; retry on the next poll.
    } finally {
        if ($null -ne $stream) { $stream.Dispose() }
    }
    [pscustomobject]@{ Offset = $nextOffset; Carry = $nextCarry }
}
function Update-OwnedProcesses {
    $all = @(Get-QAProcessInventory)
    do {
        $added = $false
        foreach ($candidate in $all) {
            $key = [string]$candidate.ProcessId
            if ($known.ContainsKey($key)) { continue }
            $parentKey = [string]$candidate.ParentProcessId
            if (-not $known.ContainsKey($parentKey)) { continue }
            $parent = $known[$parentKey]
            $liveParent = $all | Where-Object { $_.ProcessId -eq $candidate.ParentProcessId } | Select-Object -First 1
            if ($null -eq $liveParent -or $liveParent.CreationDate.ToUniversalTime().ToString('o') -ne $parent.CreatedAt) { continue }
            if ($candidate.CreationDate -lt $liveParent.CreationDate) { continue }
            $role = if ($candidate.CommandLine -match 'Gradle Test Executor|GradleWorkerMain') { 'test-worker' }
                elseif ($candidate.CommandLine -match 'GradleDaemon') { 'gradle-daemon' } else { 'launcher-child' }
            $known[$key] = @{ Id = [int]$candidate.ProcessId; ParentId = [int]$candidate.ParentProcessId;
                CreatedAt = $candidate.CreationDate.ToUniversalTime().ToString('o'); Name = $candidate.Name;
                Role = $role; Depth = $parent.Depth + 1 }
            $added = $true
        }
    } while ($added)
}
function Test-WritableGradleHome([string]$Path) {
    $probe = $null
    $probePath = $null
    try {
        $resolvedPath = [IO.Path]::GetFullPath($Path)
        [IO.Directory]::CreateDirectory($resolvedPath) | Out-Null
        $probePath = Join-Path $resolvedPath ('.qa-gradle-write-{0}-{1}.tmp' -f $RunId, $PID)
        $probe = [IO.File]::Open($probePath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
        $probe.Dispose()
        [IO.File]::Delete($probePath)
        return $resolvedPath
    } catch {
        if ($null -ne $probe) { $probe.Dispose() }
        if ($null -ne $probePath -and [IO.File]::Exists($probePath)) {
            try { [IO.File]::Delete($probePath) } catch { }
        }
        return $null
    }
}

# A run-specific init script adds progress events without changing tests or build configuration.
$initPath = Join-Path $ArtifactDirectory 'java-progress.init.gradle'
[IO.File]::WriteAllText($initPath, @'
allprojects {
    tasks.withType(org.gradle.api.tasks.testing.Test).configureEach {
        failFast = false
        maxParallelForks = 5
        beforeSuite { suite -> logger.lifecycle("[QA_JAVA_SUITE_START] ${suite.name}") }
        beforeTest { descriptor -> logger.lifecycle("[QA_JAVA_TEST_START] ${descriptor.className} :: ${descriptor.name}") }
        afterTest { descriptor, result -> logger.lifecycle("[QA_JAVA_TEST_END] ${descriptor.className} :: ${descriptor.name} :: ${result.resultType}") }
        testLogging { events 'failed', 'skipped'; showStandardStreams = true }
    }
}
'@, $utf8)
Save-Stage
try {
    # The runbook can supply a full process-tree preflight captured in this same
    # PowerShell process before other suites. Revalidate PID and start time without
    # repeating the CIM request; direct invocations still perform their own lookup.
    $hasPreflightId = $PSBoundParameters.ContainsKey('PreflightProcessId') -and $PreflightProcessId -gt 0
    $hasPreflightStart = $PSBoundParameters.ContainsKey('PreflightProcessStartedAt')
    if ($hasPreflightId -xor $hasPreflightStart) {
        throw 'Both PreflightProcessId and PreflightProcessStartedAt must be supplied together.'
    }
    if ($hasPreflightId) {
        $runnerIdentity = Get-Process -Id $PID -ErrorAction Stop
        $startDeltaMs = [Math]::Abs(($runnerIdentity.StartTime.ToUniversalTime() - $PreflightProcessStartedAt.ToUniversalTime()).TotalMilliseconds)
        if ($PID -ne $PreflightProcessId -or $startDeltaMs -gt 3000) {
            throw 'Java process-tree preflight belongs to a different PowerShell process instance.'
        }
        $processPreflightStatus = 'PASS (shared run preflight)'
        $processPreflightProcessId = $PreflightProcessId
    } else {
        $runnerIdentity = Get-QAProcessInventory -ProcessId $PID
        if ($null -eq $runnerIdentity -or [int]$runnerIdentity.ProcessId -ne $PID) {
            throw 'Java runner process identity could not be verified before launch.'
        }
        $processPreflightStatus = 'PASS (stage preflight)'
        $processPreflightProcessId = $PID
    }
    $stage.ProcessPreflightStatus = $processPreflightStatus
    $stage.ProcessPreflightId = $processPreflightProcessId
    $configuredGradleHome = if (-not [string]::IsNullOrWhiteSpace($env:GRADLE_USER_HOME)) {
        $env:GRADLE_USER_HOME
    } else {
        Join-Path $ProjectPath '.gradle-test'
    }
    $selectedGradleHome = Test-WritableGradleHome $configuredGradleHome
    if ($null -ne $selectedGradleHome) {
        $gradleUserHomeMode = if ([string]::IsNullOrWhiteSpace($env:GRADLE_USER_HOME)) { 'project-local' } else { 'configured' }
    } else {
        $selectedGradleHome = Test-WritableGradleHome (Join-Path $ProjectPath 'build/qa-gradle-user-home')
        if ($null -eq $selectedGradleHome) {
            throw 'The configured and project-local Gradle user homes are not writable.'
        }
        $gradleUserHomeMode = 'workspace-fallback'
        $issues.Add('Configured Gradle user home was not writable; using the ignored workspace-local fallback.')
    }
    $stage.GradleUserHomeMode = $gradleUserHomeMode
    Write-Host "[QA_PROGRESS] Gradle user home mode=$gradleUserHomeMode." -ForegroundColor DarkCyan
    $gradleExitCodePath = Join-Path $ArtifactDirectory 'gradle-exit-code.txt'
    $captureExitCode = (Get-QAPlatform).IsWindows
    $gradleArguments = @('test', '--no-daemon', '--rerun-tasks', '-x', 'jsTest', '--max-workers=5', '--console=plain', '-I', $initPath)
    foreach ($testClass in $TestClassFilter) {
        if ([string]::IsNullOrWhiteSpace($testClass)) { throw 'TestClassFilter values must not be empty.' }
        $gradleArguments += @('--tests', $testClass)
    }
    $launch = Get-QAGradleLaunch -ProjectPath $ProjectPath -GradleArguments $gradleArguments -CaptureExitCode:$captureExitCode
    $previousGradleUserHome = $env:GRADLE_USER_HOME
    $previousJavaHome = $env:JAVA_HOME
    $previousGradleExitCodePath = $env:QA_GRADLE_EXIT_CODE_PATH
    $selectedJavaHome = if ($env:QA_JAVA_HOME) { $env:QA_JAVA_HOME } elseif ($env:JDK17_HOME) { $env:JDK17_HOME } else { $env:JAVA_HOME }
    try {
        if ($selectedJavaHome) { $env:JAVA_HOME = $selectedJavaHome }
        $env:GRADLE_USER_HOME = $selectedGradleHome
        if ($captureExitCode) { $env:QA_GRADLE_EXIT_CODE_PATH = $gradleExitCodePath }
        $startOptions = $launch.StartOptions
        $launcher = Start-Process @startOptions -RedirectStandardOutput (Join-Path $ArtifactDirectory 'java-tests.log') `
            -RedirectStandardError (Join-Path $ArtifactDirectory 'java-tests.stderr.log')
    } finally {
        if ($null -eq $previousJavaHome) { Remove-Item Env:JAVA_HOME -ErrorAction SilentlyContinue } else { $env:JAVA_HOME = $previousJavaHome }
        if ($null -eq $previousGradleUserHome) {
            Remove-Item Env:GRADLE_USER_HOME -ErrorAction SilentlyContinue
        } else {
            $env:GRADLE_USER_HOME = $previousGradleUserHome
        }
        if ($null -eq $previousGradleExitCodePath) {
            Remove-Item Env:QA_GRADLE_EXIT_CODE_PATH -ErrorAction SilentlyContinue
        } else {
            $env:QA_GRADLE_EXIT_CODE_PATH = $previousGradleExitCodePath
        }
    }
    Write-Host '[QA_PROGRESS] Gradle launched; stdout/stderr are captured in java-tests.log and java-tests.stderr.log.' -ForegroundColor Cyan
    $gradleStdoutPath = Join-Path $ArtifactDirectory 'java-tests.log'
    $gradleOutputOffset = [long]0
    $gradleOutputCarry = ''
    $launcherStart = $launcher.StartTime
    $root = Get-QAProcessInventory -ProcessId $launcher.Id
    if ($null -eq $root) { throw 'Launcher identity unavailable; process tracking blocked.' }
    if ($root.Name -ine $launch.ExpectedRootName -or
        [Math]::Abs(($root.CreationDate.ToUniversalTime() - $launcherStart.ToUniversalTime()).TotalMilliseconds) -gt 1) {
        throw 'Launcher PID identity changed; refusing descendant tracking.'
    }
    $known[[string]$launcher.Id] = @{ Id = $launcher.Id; ParentId = [int]$root.ParentProcessId;
        CreatedAt = $root.CreationDate.ToUniversalTime().ToString('o'); Name = $root.Name; Role = 'gradle-launcher'; Depth = 0 }
    Add-Progress 'started'
    $deadline = [DateTimeOffset]::UtcNow.AddSeconds($TimeoutSeconds)
    $lastConsoleHeartbeat = [DateTimeOffset]::UtcNow
    while (-not $launcher.WaitForExit(500)) {
        Update-OwnedProcesses
        Add-Progress 'waiting'
        $progressRead = Read-NewGradleProgress $gradleStdoutPath $gradleOutputOffset $gradleOutputCarry
        $gradleOutputOffset = $progressRead.Offset
        $gradleOutputCarry = $progressRead.Carry
        if ([DateTimeOffset]::UtcNow - $lastConsoleHeartbeat -ge [TimeSpan]::FromSeconds(15)) {
            $stdoutBytes = 0
            $stderrBytes = 0
            try { $stdoutBytes = (Get-Item -LiteralPath (Join-Path $ArtifactDirectory 'java-tests.log')).Length } catch { $stdoutBytes = -1 }
            try { $stderrBytes = (Get-Item -LiteralPath (Join-Path $ArtifactDirectory 'java-tests.stderr.log')).Length } catch { $stderrBytes = -1 }
            Write-Host "[QA_PROGRESS] Java Gradle still running; captured stdout=${stdoutBytes}B stderr=${stderrBytes}B." -ForegroundColor DarkCyan
            $lastConsoleHeartbeat = [DateTimeOffset]::UtcNow
        }
        if ([DateTimeOffset]::UtcNow -ge $deadline) { $stage.TimedOut = $true; break }
    }
    if ($stage.TimedOut) {
        $stage.Status = 'BLOCKED'
        $issues.Add('Java stage timeout; test hang cause unconfirmed. No assertion failure inferred.')
        if ($CollectThreadDump) {
            $jcmdName = if ((Get-QAPlatform).IsWindows) { 'jcmd.exe' } else { 'jcmd' }
            if (-not [string]::IsNullOrWhiteSpace($selectedJavaHome)) {
                $jcmd = Join-Path $selectedJavaHome (Join-Path 'bin' $jcmdName)
            } else {
                $jcmdCommand = Get-Command $jcmdName -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
                $jcmd = if ($null -ne $jcmdCommand) { $jcmdCommand.Source } else { $null }
            }
            $stage.ThreadDump = 'BLOCKED'
            if ($jcmd -and (Test-Path -LiteralPath $jcmd)) {
                foreach ($worker in @($known.Values | Where-Object Role -eq 'test-worker')) {
                    $live = Get-QAProcessInventory -ProcessId $worker.Id
                    if ($null -eq $live -or $live.CreationDate.ToUniversalTime().ToString('o') -ne $worker.CreatedAt) { continue }
                    $dump = $null
                    $attempt = [ordered]@{ WorkerId = $worker.Id; Status = 'BLOCKED'; ExitCode = $null; TimedOut = $false;
                        Stdout = "thread-$($worker.Id).stdout.log"; Stderr = "thread-$($worker.Id).stderr.log" }
                    try {
                        $dumpOptions = @{ FilePath = $jcmd; ArgumentList = @([string]$worker.Id, 'Thread.print'); PassThru = $true }
                        if ((Get-QAPlatform).IsWindows) { $dumpOptions.WindowStyle = 'Hidden' }
                        $dump = Start-Process @dumpOptions `
                            -RedirectStandardOutput (Join-Path $ArtifactDirectory "thread-$($worker.Id).stdout.log") `
                            -RedirectStandardError (Join-Path $ArtifactDirectory "thread-$($worker.Id).stderr.log")
                        if ($dump.WaitForExit(10000)) {
                            $attempt.ExitCode = $dump.ExitCode
                            if ($dump.ExitCode -eq 0) { $attempt.Status = 'COLLECTED' }
                        } else { $attempt.TimedOut = $true }
                        if ($attempt.Status -ne 'COLLECTED') {
                            $issues.Add("Thread dump unavailable for PID $($worker.Id); diagnostic failure, not assertion failure.")
                        }
                    } catch {
                        [IO.File]::AppendAllText((Join-Path $ArtifactDirectory $attempt.Stderr),
                            ('Thread dump invocation blocked: ' + $_.Exception.GetType().Name + [Environment]::NewLine), $utf8)
                    } finally {
                        try {
                            if ($null -ne $dump -and -not $dump.HasExited) { $dump.Kill() }
                        } finally {
                            $stage.ThreadDumpAttempts += [pscustomobject]$attempt
                            if ($null -ne $dump) { $dump.Dispose() }
                        }
                    }
                }
                if ($stage.ThreadDumpAttempts.Count -gt 0 -and
                    @($stage.ThreadDumpAttempts | Where-Object Status -ne 'COLLECTED').Count -eq 0) {
                    $stage.ThreadDump = 'COLLECTED'
                }
            }
        }
    } else {
        $launcher.WaitForExit()
        $launcher.Refresh()
        $processExitCode = $launcher.ExitCode
        $sidecarExitCode = $null
        if ($captureExitCode -and [IO.File]::Exists($gradleExitCodePath)) {
            $sidecarText = [IO.File]::ReadAllText($gradleExitCodePath).Trim()
            $parsedSidecarExitCode = 0
            if ([int]::TryParse($sidecarText, [ref]$parsedSidecarExitCode)) {
                $sidecarExitCode = $parsedSidecarExitCode
            }
        }
        if ($null -ne $sidecarExitCode -and $null -ne $processExitCode -and $sidecarExitCode -ne $processExitCode) {
            $stage.Status = 'BLOCKED'
            $issues.Add('Gradle process and exit-code sidecar disagree; Java result is unverified.')
        } elseif ($null -ne $sidecarExitCode) {
            $stage.GradleExitCode = $sidecarExitCode
            $stage.GradleExitCodeSource = 'Sidecar'
            $stage.Status = if ($sidecarExitCode -eq 0) { 'PASS' } else { 'FAIL' }
        } elseif ($null -ne $processExitCode) {
            $stage.GradleExitCode = $processExitCode
            $stage.GradleExitCodeSource = 'Process'
            if ($captureExitCode) { $issues.Add('Gradle exit-code sidecar was missing or invalid; the process exit code was verified directly.') }
            $stage.Status = if ($processExitCode -eq 0) { 'PASS' } else { 'FAIL' }
        } else {
            $stage.Status = 'BLOCKED'
            $issues.Add('Gradle exit code could not be verified from the process or sidecar.')
        }
        while ($true) {
            $previousOutputOffset = $gradleOutputOffset
            $progressRead = Read-NewGradleProgress $gradleStdoutPath $gradleOutputOffset $gradleOutputCarry
            $gradleOutputOffset = $progressRead.Offset
            $gradleOutputCarry = $progressRead.Carry
            $outputLength = if ([IO.File]::Exists($gradleStdoutPath)) { (Get-Item -LiteralPath $gradleStdoutPath).Length } else { 0 }
            if ($gradleOutputOffset -ge $outputLength -or $gradleOutputOffset -le $previousOutputOffset) { break }
        }
    }
} catch {
    $stage.Status = 'BLOCKED'
    $stage.ProcessPreflightStatus = $processPreflightStatus
    $stage.ProcessPreflightId = $processPreflightProcessId
    $issues.Add('Java runner or process diagnosis blocked before a verified result: ' + $_.Exception.GetType().Name + ': ' + $_.Exception.Message)
} finally {
    # Stop only observed descendants whose PID + creation time still match this run.
    try {
        if ($null -ne $launcher) {
            try { Update-OwnedProcesses } catch { $issues.Add('Final process inventory unavailable.') }
            foreach ($owned in @($known.Values | Sort-Object Depth -Descending)) {
                try {
                    $live = Get-QAProcessInventory -ProcessId $owned.Id
                    if ($null -ne $live -and $live.CreationDate.ToUniversalTime().ToString('o') -eq $owned.CreatedAt) {
                        Stop-Process -Id $owned.Id -Force -ErrorAction Stop
                    }
                } catch { $issues.Add("Cleanup unavailable for owned PID $($owned.Id).") }
            }
            # If CIM failed before tracking, the returned launcher object still identifies our own process.
            $launcher.Refresh()
            if (-not $launcher.HasExited -and $launcher.StartTime -eq $launcherStart) { $launcher.Kill() }
            Start-Sleep -Milliseconds 300
            foreach ($owned in @($known.Values)) {
                $live = Get-QAProcessInventory -ProcessId $owned.Id
                if ($null -ne $live -and $live.CreationDate.ToUniversalTime().ToString('o') -eq $owned.CreatedAt) {
                    throw 'An owned process remains alive.'
                }
            }
            $stage.Cleanup = if ($issues -contains 'Final process inventory unavailable.') { 'BLOCKED' } else { 'VERIFIED' }
        }
    } catch { $stage.Cleanup = 'BLOCKED'; $issues.Add('Owned process cleanup could not be verified.') }
    if ($stage.Cleanup -eq 'BLOCKED') { $stage.Status = 'BLOCKED' }
    $stage.EndedAt = [DateTimeOffset]::UtcNow.ToString('o')
    Add-Progress 'finished'
    if ($null -ne $launcher) { $launcher.Dispose() }
}
[pscustomobject]$stage
