param(
    [Parameter(Mandatory)][string]$ProjectPath,
    [Parameter(Mandatory)][string]$ArtifactDirectory,
    [Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9-]+$')][string]$RunId,
    [ValidateRange(30, 7200)][int]$TimeoutSeconds = 900,
    [switch]$CollectThreadDump,
    [int]$PreflightProcessId = 0,
    [datetime]$PreflightProcessStartedAt
)

# Invoked only by a separately authorized QA run. This file is not a test result.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProjectPath = [IO.Path]::GetFullPath($ProjectPath)
$ArtifactDirectory = [IO.Path]::GetFullPath($ArtifactDirectory)
$allowedRoot = [IO.Path]::GetFullPath((Join-Path $ProjectPath 'output/test_output')) + [IO.Path]::DirectorySeparatorChar
if (-not $ArtifactDirectory.StartsWith($allowedRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Java artifacts must be inside project output/test_output.'
}
if ($ProjectPath.Contains('"') -or $ArtifactDirectory.Contains('"')) { throw 'Invalid quoted path.' }
New-Item -ItemType Directory -Force -Path $ArtifactDirectory | Out-Null
$names = @('java-tests.log', 'java-tests.stderr.log', 'java-stage.json', 'java-progress.jsonl', 'java-progress.init.gradle')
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
$launcher = $null
$launcherStart = $null
$startedAt = [DateTimeOffset]::UtcNow
$stage = [ordered]@{ RunId = $RunId; Stage = 'Java'; Status = 'RUNNING'; StartedAt = $startedAt.ToString('o');
    TimeoutSeconds = $TimeoutSeconds; GradleExitCode = $null; TimedOut = $false; Cleanup = 'NOT RUN';
    ProcessPreflightStatus = 'NOT RUN'; ProcessPreflightId = $null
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
function Update-OwnedProcesses {
    $all = @(Get-CimInstance Win32_Process -OperationTimeoutSec 3 -ErrorAction Stop)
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

# A run-specific init script adds progress events without changing tests or build configuration.
$initPath = Join-Path $ArtifactDirectory 'java-progress.init.gradle'
[IO.File]::WriteAllText($initPath, @'
allprojects {
    tasks.withType(org.gradle.api.tasks.testing.Test).configureEach {
        failFast = true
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
        $runnerIdentity = Get-CimInstance Win32_Process -Filter "ProcessId = $PID" -OperationTimeoutSec 3 -ErrorAction Stop
        if ($null -eq $runnerIdentity -or [int]$runnerIdentity.ProcessId -ne $PID) {
            throw 'Java runner process identity could not be verified before launch.'
        }
        $processPreflightStatus = 'PASS (stage preflight)'
        $processPreflightProcessId = $PID
    }
    $stage.ProcessPreflightStatus = $processPreflightStatus
    $stage.ProcessPreflightId = $processPreflightProcessId
    $arguments = '/d /s /c ""' + (Join-Path $ProjectPath 'gradlew.bat') + '" test --no-daemon --rerun-tasks -x jsTest --max-workers=1 --console=plain -I "' + $initPath + '""'
    $launcher = Start-Process -FilePath $env:ComSpec -ArgumentList $arguments -WorkingDirectory $ProjectPath `
        -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $ArtifactDirectory 'java-tests.log') `
        -RedirectStandardError (Join-Path $ArtifactDirectory 'java-tests.stderr.log')
    $launcherStart = $launcher.StartTime
    $root = Get-CimInstance Win32_Process -Filter "ProcessId = $($launcher.Id)" -OperationTimeoutSec 3 -ErrorAction Stop
    if ($null -eq $root) { throw 'Launcher identity unavailable; process tracking blocked.' }
    if ($root.Name -ine [IO.Path]::GetFileName($env:ComSpec) -or
        [Math]::Abs(($root.CreationDate.ToUniversalTime() - $launcherStart.ToUniversalTime()).TotalMilliseconds) -gt 1) {
        throw 'Launcher PID identity changed; refusing descendant tracking.'
    }
    $known[[string]$launcher.Id] = @{ Id = $launcher.Id; ParentId = [int]$root.ParentProcessId;
        CreatedAt = $root.CreationDate.ToUniversalTime().ToString('o'); Name = $root.Name; Role = 'gradle-launcher'; Depth = 0 }
    Add-Progress 'started'
    $deadline = [DateTimeOffset]::UtcNow.AddSeconds($TimeoutSeconds)
    while (-not $launcher.WaitForExit(500)) {
        Update-OwnedProcesses
        Add-Progress 'waiting'
        if ([DateTimeOffset]::UtcNow -ge $deadline) { $stage.TimedOut = $true; break }
    }
    if ($stage.TimedOut) {
        $stage.Status = 'BLOCKED'
        $issues.Add('Java stage timeout; test hang cause unconfirmed. No assertion failure inferred.')
        if ($CollectThreadDump) {
            $jcmd = Join-Path $env:JAVA_HOME 'bin/jcmd.exe'
            $stage.ThreadDump = 'BLOCKED'
            if (Test-Path -LiteralPath $jcmd) {
                foreach ($worker in @($known.Values | Where-Object Role -eq 'test-worker')) {
                    $live = Get-CimInstance Win32_Process -Filter "ProcessId = $($worker.Id)" -OperationTimeoutSec 3 -ErrorAction Stop
                    if ($null -eq $live -or $live.CreationDate.ToUniversalTime().ToString('o') -ne $worker.CreatedAt) { continue }
                    $dump = $null
                    $attempt = [ordered]@{ WorkerId = $worker.Id; Status = 'BLOCKED'; ExitCode = $null; TimedOut = $false;
                        Stdout = "thread-$($worker.Id).stdout.log"; Stderr = "thread-$($worker.Id).stderr.log" }
                    try {
                        $dump = Start-Process -FilePath $jcmd -ArgumentList @([string]$worker.Id, 'Thread.print') -WindowStyle Hidden -PassThru `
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
        $stage.GradleExitCode = $launcher.ExitCode
        $stage.Status = if ($null -eq $stage.GradleExitCode) { 'BLOCKED' }
            elseif ($stage.GradleExitCode -eq 0) { 'PASS' } else { 'FAIL' }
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
                    $live = Get-CimInstance Win32_Process -Filter "ProcessId = $($owned.Id)" -OperationTimeoutSec 3 -ErrorAction Stop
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
                $live = Get-CimInstance Win32_Process -Filter "ProcessId = $($owned.Id)" -OperationTimeoutSec 3 -ErrorAction Stop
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
