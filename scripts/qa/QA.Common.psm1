Set-StrictMode -Version Latest

function Write-QAUtf8BomScript {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Content
    )

    if ([System.IO.Path]::GetExtension($Path) -ne '.ps1') {
        throw "Generated PowerShell source must use the .ps1 extension: $Path"
    }
    if (Test-Path -LiteralPath $Path) {
        throw "Refusing to reuse an existing PowerShell script: $Path"
    }

    $directory = Split-Path -Path $Path -Parent
    if (-not (Test-Path -LiteralPath $directory -PathType Container)) {
        throw "PowerShell script directory does not exist: $directory"
    }

    $encoding = [System.Text.UTF8Encoding]::new($true)
    $stream = $null
    $writer = $null
    try {
        $stream = [System.IO.File]::Open(
            $Path,
            [System.IO.FileMode]::CreateNew,
            [System.IO.FileAccess]::Write,
            [System.IO.FileShare]::None
        )
        $writer = [System.IO.StreamWriter]::new($stream, $encoding)
        $writer.Write($Content)
        $writer.Flush()
        $stream.Flush()
    }
    finally {
        if ($null -ne $writer) { $writer.Dispose() }
        elseif ($null -ne $stream) { $stream.Dispose() }
    }

    $bytes = [System.IO.File]::ReadAllBytes($Path)
    if ($bytes.Length -lt 3 -or $bytes[0] -ne 0xEF -or $bytes[1] -ne 0xBB -or $bytes[2] -ne 0xBF) {
        throw "UTF-8 BOM bytes EF BB BF were not written to $Path"
    }

    [pscustomobject]@{
        Path = $Path
        Bom = 'EF BB BF'
        ByteLength = $bytes.Length
        PowerShellVersion = $PSVersionTable.PSVersion.ToString()
        Status = 'PASS'
    }
}

function Test-QAUtf8BomScript {
    [CmdletBinding()]
    param([Parameter(Mandatory = $true)][string]$Path)

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "Generated PowerShell script is missing; a previous file will not be reused: $Path"
    }
    $bytes = [System.IO.File]::ReadAllBytes($Path)
    $hasBom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
    if (-not $hasBom) {
        throw "Generated PowerShell script is missing the UTF-8 BOM (EF BB BF): $Path"
    }

    $tokens = $null
    $errors = $null
    [System.Management.Automation.Language.Parser]::ParseFile(
        $Path,
        [ref]$tokens,
        [ref]$errors
    ) | Out-Null
    if ($errors.Count -gt 0) {
        $summary = @($errors | ForEach-Object {
            '{0}:{1}: {2}' -f $_.Extent.StartLineNumber, $_.Extent.StartColumnNumber, $_.Message
        }) -join ' | '
        throw "PowerShell parser rejected $Path : $summary"
    }

    [pscustomobject]@{
        Path = $Path
        Bom = 'EF BB BF'
        Parser = 'PASS'
        PowerShellVersion = $PSVersionTable.PSVersion.ToString()
        Status = 'PASS'
        Errors = @()
    }
}

function New-QAWorkerProbeScript {
    [CmdletBinding()]
    param([Parameter(Mandatory = $true)][string]$Path)

    $content = @'
param(
    [Parameter(Mandatory = $true)][string]$ProjectPath,
    [Parameter(Mandatory = $true)][string]$RunId,
    [Parameter(Mandatory = $true)][string]$ArtifactDirectory
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $ProjectPath 'scripts\qa\QA.Common.psm1') -Force
Write-Output "PowerShell 한국어 경로 확인: $ArtifactDirectory"
$probe = Invoke-QAWorkerProbe -ProjectPath $ProjectPath -RunId $RunId -ArtifactDirectory $ArtifactDirectory
$probe | ConvertTo-Json -Depth 8 -Compress
'@

    Write-QAUtf8BomScript -Path $Path -Content $content
}

function ConvertTo-QAWindowsArgument {
    [CmdletBinding()]
    param([AllowEmptyString()][Parameter(Mandatory = $true)][string]$Value)

    $builder = New-Object System.Text.StringBuilder
    [void]$builder.Append('"')
    $backslashes = 0
    foreach ($character in $Value.ToCharArray()) {
        if ($character -eq '\') {
            $backslashes++
            continue
        }
        if ($character -eq '"') {
            if ($backslashes -gt 0) {
                [void]$builder.Append(('\' * (2 * $backslashes)))
            }
            [void]$builder.Append('\"')
            $backslashes = 0
            continue
        }
        if ($backslashes -gt 0) {
            [void]$builder.Append(('\' * $backslashes))
            $backslashes = 0
        }
        [void]$builder.Append($character)
    }
    if ($backslashes -gt 0) {
        [void]$builder.Append(('\' * (2 * $backslashes)))
    }
    [void]$builder.Append('"')
    $builder.ToString()
}

function Get-QAWorkerProbeEvents {
    [CmdletBinding()]
    param([Parameter(Mandatory = $true)][string]$Path)

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return @() }
    $events = New-Object System.Collections.ArrayList
    foreach ($line in [System.IO.File]::ReadAllLines($Path, [System.Text.Encoding]::UTF8)) {
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        try {
            $parsedEvent = ConvertFrom-Json -InputObject $line -ErrorAction Stop
            [void]$events.Add($parsedEvent)
        }
        catch { throw "Invalid worker-probe event log at $Path : $($_.Exception.Message)" }
    }
    $events.ToArray()
}

function Get-QAProcessMetadata {
    [CmdletBinding()]
    param([Parameter(Mandatory = $true)][int]$ProcessId)

    $item = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction Stop
    if ($null -eq $item) { return $null }
    $created = [System.Management.ManagementDateTimeConverter]::ToDateTime($item.CreationDate)
    [pscustomobject]@{
        ProcessId = [int]$item.ProcessId
        ParentProcessId = [int]$item.ParentProcessId
        ExecutablePath = [string]$item.ExecutablePath
        CommandLine = [string]$item.CommandLine
        CreationTime = $created
    }
}

function Test-QAWorkerProcessIdentity {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][int]$ProcessId,
        [Parameter(Mandatory = $true)][int]$ParentProcessId,
        [Parameter(Mandatory = $true)][string]$ExpectedExecutablePath,
        [Parameter(Mandatory = $true)][string]$ExpectedModulePath,
        [Parameter(Mandatory = $true)][datetime]$ParentStartTime
    )

    try {
        $metadata = Get-QAProcessMetadata -ProcessId $ProcessId
        if ($null -eq $metadata) { return [pscustomobject]@{ Verified = $false; Reason = 'process-not-present'; Metadata = $null } }
        $pathMatches = [string]::Equals(
            [System.IO.Path]::GetFullPath($metadata.ExecutablePath),
            [System.IO.Path]::GetFullPath($ExpectedExecutablePath),
            [System.StringComparison]::OrdinalIgnoreCase
        )
        $commandMatches = $metadata.CommandLine.IndexOf($ExpectedModulePath, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
        $ownedByRun = ($metadata.ParentProcessId -eq $ParentProcessId) -and
            ($metadata.CreationTime -ge $ParentStartTime.AddSeconds(-2))
        [pscustomobject]@{
            Verified = ($pathMatches -and $commandMatches -and $ownedByRun)
            Reason = if (-not $pathMatches) { 'executable-mismatch' } elseif (-not $commandMatches) { 'module-path-mismatch' } elseif (-not $ownedByRun) { 'parent-or-start-time-mismatch' } else { 'verified-child' }
            Metadata = $metadata
        }
    }
    catch {
        [pscustomobject]@{ Verified = $false; Reason = "identity-query-failed: $($_.Exception.Message)"; Metadata = $null }
    }
}

function Stop-QAWorkerProbeProcess {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][System.Diagnostics.Process]$LauncherProcess,
        [Parameter(Mandatory = $true)][datetime]$LauncherStartTime,
        [Parameter(Mandatory = $true)][string]$NodeExecutablePath,
        [Parameter(Mandatory = $true)][string]$WorkerModulePath,
        [int]$WorkerProcessId = 0
    )

    $status = 'NOT RUN'
    $nativeExitCode = $null
    $details = ''
    try {
        $LauncherProcess.Refresh()
        if (-not $LauncherProcess.HasExited) {
            $live = Get-Process -Id $LauncherProcess.Id -ErrorAction Stop
            $samePath = [string]::Equals(
                [System.IO.Path]::GetFullPath($live.Path),
                [System.IO.Path]::GetFullPath($NodeExecutablePath),
                [System.StringComparison]::OrdinalIgnoreCase
            )
            $sameStart = [Math]::Abs(($live.StartTime - $LauncherStartTime).TotalSeconds) -le 2
            if (-not ($samePath -and $sameStart)) {
                return [pscustomobject]@{ Status = 'BLOCKED'; NativeExitCode = $null; Details = 'Launcher PID identity changed; it was not terminated.' }
            }

            $savedNativeErrorActionPreference = $ErrorActionPreference
            try {
                $ErrorActionPreference = 'Continue'
                $nativeOutput = & taskkill.exe /PID $LauncherProcess.Id /T /F 2>&1
                $nativeExitCode = $LASTEXITCODE
            }
            catch {
                $nativeExitCode = 1
                $nativeOutput = @($_.Exception.Message)
            }
            finally {
                $ErrorActionPreference = $savedNativeErrorActionPreference
            }
            $details = "taskkill.exe exit $nativeExitCode"
            $LauncherProcess.Refresh()
            if (-not $LauncherProcess.HasExited) {
                $LauncherProcess.Kill()
                [void]$LauncherProcess.WaitForExit(3000)
                $details += '; verified launcher process Kill fallback used'
            }
        }

        if ($WorkerProcessId -gt 0) {
            $childIdentity = Test-QAWorkerProcessIdentity `
                -ProcessId $WorkerProcessId `
                -ParentProcessId $LauncherProcess.Id `
                -ExpectedExecutablePath $NodeExecutablePath `
                -ExpectedModulePath $WorkerModulePath `
                -ParentStartTime $LauncherStartTime
            if ($childIdentity.Verified) {
                Stop-Process -Id $WorkerProcessId -ErrorAction Stop
                $deadline = (Get-Date).AddSeconds(3)
                do {
                    Start-Sleep -Milliseconds 100
                    $remaining = Get-QAProcessMetadata -ProcessId $WorkerProcessId
                } while ($null -ne $remaining -and (Get-Date) -lt $deadline)
                if ($null -eq $remaining) {
                    $details += '; verified worker child exited'
                } else {
                    $status = 'BLOCKED'
                    $details += '; verified worker child did not exit after Stop-Process'
                }
            } elseif ($childIdentity.Reason -eq 'process-not-present') {
                $details += '; worker child is no longer present'
            } else {
                $status = 'BLOCKED'
                $details += "; worker child not terminated: $($childIdentity.Reason)"
            }
        }

        if ($status -ne 'BLOCKED') {
            $LauncherProcess.Refresh()
            $status = if ($LauncherProcess.HasExited) { 'EXITED' } else { 'BLOCKED' }
        }
    }
    catch {
        $status = 'BLOCKED'
        $details += "; cleanup exception: $($_.Exception.Message)"
    }
    [pscustomobject]@{ Status = $status; NativeExitCode = $nativeExitCode; Details = $details }
}

function Invoke-QAWorkerProbe {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$ProjectPath,
        [Parameter(Mandatory = $true)][string]$RunId,
        [Parameter(Mandatory = $true)][string]$ArtifactDirectory,
        [ValidateRange(1, 20)][int]$TimeoutSeconds = 5
    )

    if (-not (Test-Path -LiteralPath $ArtifactDirectory -PathType Container)) {
        throw "Worker-probe artifact directory does not exist: $ArtifactDirectory"
    }
    $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $nodeCommand) { $nodeCommand = Get-Command node -ErrorAction SilentlyContinue }
    if (-not $nodeCommand) { throw 'Node.js is unavailable; worker probe is BLOCKED before tests and server startup.' }

    $nodePath = $nodeCommand.Source
    $runnerPath = Join-Path $ProjectPath 'scripts\qa\worker-probe.cjs'
    $workerModulePath = Join-Path $ProjectPath 'scripts\qa\worker-probe-child.cjs'
    foreach ($requiredFile in @($runnerPath, $workerModulePath)) {
        if (-not (Test-Path -LiteralPath $requiredFile -PathType Leaf)) {
            throw "Worker-probe module is missing: $requiredFile"
        }
    }

    $probeRunId = '{0}-probe-{1}' -f $RunId, ([guid]::NewGuid().ToString('N'))
    $eventPath = Join-Path $ArtifactDirectory ("worker-probe-$probeRunId.events.jsonl")
    $stdoutPath = Join-Path $ArtifactDirectory ("worker-probe-$probeRunId.stdout.log")
    $stderrPath = Join-Path $ArtifactDirectory ("worker-probe-$probeRunId.stderr.log")
    $resultPath = Join-Path $ArtifactDirectory ("worker-probe-$probeRunId.json")
    foreach ($newPath in @($eventPath, $stdoutPath, $stderrPath, $resultPath)) {
        if (Test-Path -LiteralPath $newPath) {
            throw "Refusing to reuse a worker-probe artifact: $newPath"
        }
    }

    $arguments = @(
        $runnerPath,
        '--run-id', $probeRunId,
        '--module-path', $workerModulePath,
        '--cwd', $ProjectPath,
        '--timeout-ms', ([string]($TimeoutSeconds * 1000)),
        '--event-file', $eventPath
    )
    $processInfo = New-Object System.Diagnostics.ProcessStartInfo
    $processInfo.FileName = $nodePath
    $processInfo.WorkingDirectory = $ProjectPath
    $processInfo.Arguments = (($arguments | ForEach-Object { ConvertTo-QAWindowsArgument -Value ([string]$_) }) -join ' ')
    $processInfo.UseShellExecute = $false
    $processInfo.CreateNoWindow = $true
    $processInfo.RedirectStandardOutput = $true
    $processInfo.RedirectStandardError = $true
    $probeProcess = New-Object System.Diagnostics.Process
    $probeProcess.StartInfo = $processInfo

    $launcherPid = $null
    $launcherStartTime = $null
    $workerPid = 0
    $result = $null
    $launcherExitCode = $null
    $stdoutTask = $null
    $stderrTask = $null
    $cleanup = [pscustomobject]@{ Status = 'NOT RUN'; NativeExitCode = $null; Details = 'Probe process did not start.' }
    $stdout = ''
    $stderr = ''
    $outerTimeout = $false
    try {
        if (-not $probeProcess.Start()) { throw 'Node worker-probe launcher did not start.' }
        $launcherPid = $probeProcess.Id
        $launcherStartTime = $probeProcess.StartTime
        $stdoutTask = $probeProcess.StandardOutput.ReadToEndAsync()
        $stderrTask = $probeProcess.StandardError.ReadToEndAsync()
        $deadline = (Get-Date).AddSeconds($TimeoutSeconds + 8)
        while (-not $probeProcess.WaitForExit(100)) {
            $events = Get-QAWorkerProbeEvents -Path $eventPath
            $workerStartEvent = $events | Where-Object { $_.type -eq 'worker-started' } | Select-Object -Last 1
            if ($workerStartEvent -and $workerStartEvent.workerPid) { $workerPid = [int]$workerStartEvent.workerPid }
            if ((Get-Date) -ge $deadline) {
                $outerTimeout = $true
                break
            }
        }
        if ($outerTimeout) {
            $cleanup = Stop-QAWorkerProbeProcess `
                -LauncherProcess $probeProcess `
                -LauncherStartTime $launcherStartTime `
                -NodeExecutablePath $nodePath `
                -WorkerModulePath $workerModulePath `
                -WorkerProcessId $workerPid
        } else {
            $probeProcess.WaitForExit()
            $launcherExitCode = $probeProcess.ExitCode
            $stdout = $stdoutTask.Result
            $stderr = $stderrTask.Result
            $cleanup = [pscustomobject]@{ Status = 'EXITED'; NativeExitCode = $probeProcess.ExitCode; Details = 'Worker-probe launcher exited.' }
        }
    }
    finally {
        if ($null -ne $launcherPid -and $null -ne $probeProcess) {
            $latestEvents = Get-QAWorkerProbeEvents -Path $eventPath
            $workerExitedEvent = $latestEvents | Where-Object { $_.type -eq 'worker-exited' } | Select-Object -Last 1
            $workerStartEvent = $latestEvents | Where-Object { $_.type -eq 'worker-started' } | Select-Object -Last 1
            if ($workerStartEvent -and $workerStartEvent.workerPid) { $workerPid = [int]$workerStartEvent.workerPid }
            if ($workerPid -gt 0 -and -not $workerExitedEvent) {
                $cleanup = Stop-QAWorkerProbeProcess `
                    -LauncherProcess $probeProcess `
                    -LauncherStartTime $launcherStartTime `
                    -NodeExecutablePath $nodePath `
                    -WorkerModulePath $workerModulePath `
                    -WorkerProcessId $workerPid
            }
        }
        if ($null -ne $launcherPid -and -not $probeProcess.HasExited -and $cleanup.Status -eq 'NOT RUN') {
            $cleanup = Stop-QAWorkerProbeProcess `
                -LauncherProcess $probeProcess `
                -LauncherStartTime $launcherStartTime `
                -NodeExecutablePath $nodePath `
                -WorkerModulePath $workerModulePath `
                -WorkerProcessId $workerPid
        }
        if (-not $outerTimeout -and $null -ne $probeProcess -and $probeProcess.HasExited) {
            $launcherExitCode = $probeProcess.ExitCode
            try { if ($null -ne $stdoutTask) { $stdout = $stdoutTask.Result } } catch { }
            try { if ($null -ne $stderrTask) { $stderr = $stderrTask.Result } } catch { }
        }
        if ($null -eq $launcherExitCode -and $null -ne $probeProcess) {
            try {
                $probeProcess.Refresh()
                if ($probeProcess.HasExited) { $launcherExitCode = $probeProcess.ExitCode }
            } catch { }
        }
        $probeProcess.Dispose()
    }

    $encoding = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($stdoutPath, $stdout, $encoding)
    [System.IO.File]::WriteAllText($stderrPath, $stderr, $encoding)
    $events = Get-QAWorkerProbeEvents -Path $eventPath
    $resultEvent = $events | Where-Object { $_.type -eq 'probe-result' } | Select-Object -Last 1
    if ($resultEvent) {
        $result = [pscustomobject]@{
            Status = [string]$resultEvent.status
            RunId = [string]$resultEvent.runId
            LauncherParentPid = [int]$resultEvent.launcherParentPid
            WorkerPid = if ($resultEvent.workerPid) { [int]$resultEvent.workerPid } else { $null }
            WorkerParentPid = if ($resultEvent.workerParentPid) { [int]$resultEvent.workerParentPid } else { $null }
            ModulePath = [string]$resultEvent.modulePath
            WorkingDirectory = [string]$resultEvent.cwd
            ReadyReceived = [bool]$resultEvent.readyReceived
            ReadyResponse = $resultEvent.readyResponse
            ExitCode = $resultEvent.exitCode
            Signal = $resultEvent.signal
            TimedOut = [bool]$resultEvent.timedOut
            SpawnErrorCode = if ($resultEvent.spawnError) { [string]$resultEvent.spawnError.code } else { $null }
            SpawnError = if ($resultEvent.spawnError) { [string]$resultEvent.spawnError.message } else { $null }
            ChildCleanupStatus = if ($cleanup.Status -eq 'EXITED' -and [string]$resultEvent.cleanupStatus -eq 'FAILED') { 'EXITED_AFTER_PS_CLEANUP' } else { [string]$resultEvent.cleanupStatus }
            LauncherPid = [int]$resultEvent.launcherPid
            OuterTimeout = $outerTimeout
            CleanupStatus = $cleanup.Status
            CleanupExitCode = $cleanup.NativeExitCode
            CleanupDetails = $cleanup.Details
            LauncherExitCode = $launcherExitCode
            EventLogPath = $eventPath
            StdoutPath = $stdoutPath
            StderrPath = $stderrPath
            ResultPath = $resultPath
        }
    } else {
        $result = [pscustomobject]@{
            Status = if ($outerTimeout) { 'TIMEOUT' } else { 'NO_RESULT' }
            RunId = $probeRunId
            LauncherPid = $launcherPid
            LauncherParentPid = $PID
            WorkerPid = if ($workerPid -gt 0) { $workerPid } else { $null }
            WorkerParentPid = $launcherPid
            ModulePath = $workerModulePath
            WorkingDirectory = $ProjectPath
            ReadyReceived = $false
            ReadyResponse = $null
            ExitCode = $null
            Signal = $null
            TimedOut = $outerTimeout
            SpawnErrorCode = $null
            SpawnError = 'Worker-probe launcher did not record a final result.'
            ChildCleanupStatus = 'UNKNOWN'
            OuterTimeout = $outerTimeout
            CleanupStatus = $cleanup.Status
            CleanupExitCode = $cleanup.NativeExitCode
            CleanupDetails = $cleanup.Details
            LauncherExitCode = $launcherExitCode
            EventLogPath = $eventPath
            StdoutPath = $stdoutPath
            StderrPath = $stderrPath
            ResultPath = $resultPath
        }
    }
    if ($result.CleanupStatus -eq 'BLOCKED' -or $result.ChildCleanupStatus -eq 'FAILED') {
        $result.Status = 'CLEANUP_FAILED'
    } elseif ($outerTimeout) {
        $result.Status = 'TIMEOUT'
    }
    [System.IO.File]::WriteAllText($resultPath, ($result | ConvertTo-Json -Depth 8), $encoding)
    $result
}

function Save-QAWorkerProbeFailureReport {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Profile,
        [Parameter(Mandatory = $true)][string]$RunId,
        [Parameter(Mandatory = $true)][object]$ProbeResult,
        [Parameter(Mandatory = $true)][string]$ArtifactDirectory,
        [string]$BomStatus = 'PASS',
        [string]$ParserStatus = 'PASS',
        [string]$Reason = '',
        [string]$ProgressRecordingStatus = 'NOT REQUIRED'
    )

    $verdict = if ($ProbeResult.Status -in @('TIMEOUT', 'SPAWN_ERROR', 'CLEANUP_FAILED', 'NO_RESULT', 'INTERRUPTED', 'EVENT_LOG_FAILED') -or $ProbeResult.SpawnErrorCode -eq 'EPERM') { 'BLOCKED' } else { 'FAIL' }
    $report = @"
# MAFIAGAME QA 사전 점검 실패 보고서

- 실행 날짜: $(Get-Date -Format 'yyyy-MM-dd')
- 실행 ID: $RunId
- 선택 프로필: $Profile
- 사전 점검 판정: $verdict
- 차단 원인: $Reason
- MVP 41: BLOCKED (worker 사전 점검이 테스트 시작 전에 중단됨)
- PowerShell: $($PSVersionTable.PSVersion)
- 임시 스크립트 UTF-8 BOM: $BomStatus
- PowerShell parser: $ParserStatus
- Worker probe: $($ProbeResult.Status)
- Child 준비 응답 수신: $($ProbeResult.ReadyReceived)
- Child 종료 코드: $($ProbeResult.ExitCode)
- Worker PID / launcher PID: $($ProbeResult.WorkerPid) / $($ProbeResult.LauncherPid)
- Worker 프로세스 정리: $($ProbeResult.ChildCleanupStatus)
- Launcher 프로세스 정리: $($ProbeResult.CleanupStatus)
- 정리 결과: $($ProbeResult.CleanupDetails)
- Full 진행 녹화: $ProgressRecordingStatus
- Java 테스트: NOT RUN (worker probe 실패 전 중단)
- JavaScript 테스트: NOT RUN (worker probe 실패 전 중단)
- 애플리케이션 서버: NOT STARTED / NOT RUN
- Playwright 테스트: NOT RUN
- 실행 산출물: $ArtifactDirectory
- Worker event log: $($ProbeResult.EventLogPath)
- Worker stdout: $($ProbeResult.StdoutPath)
- Worker stderr: $($ProbeResult.StderrPath)

프로브가 기대한 준비 응답과 종료 코드 0을 모두 확인하지 못해 이후 사전 점검, 테스트, 서버 시작을 수행하지 않았다. 프로세스 정리가 확인되지 않으면 해당 프로세스는 임의 종료하지 않고 BLOCKED로 유지한다.
"@
    $directory = Split-Path -Path $Path -Parent
    if (-not (Test-Path -LiteralPath $directory -PathType Container)) {
        throw "QA report directory does not exist: $directory"
    }
    [System.IO.File]::WriteAllText(
        $Path,
        $report,
        (New-Object System.Text.UTF8Encoding($false))
    )
    $Path
}

Export-ModuleMember -Function Write-QAUtf8BomScript, Test-QAUtf8BomScript, New-QAWorkerProbeScript, Invoke-QAWorkerProbe, Save-QAWorkerProbeFailureReport
