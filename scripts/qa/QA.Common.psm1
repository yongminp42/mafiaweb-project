Set-StrictMode -Version Latest

function Get-QAPlatform {
    $windows = [Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT
    if (-not $windows -and -not (Test-Path -LiteralPath '/proc/self/stat')) {
        throw 'QA supports Windows and Linux; this operating system is unsupported.'
    }
    [pscustomobject]@{ IsWindows = $windows; Name = if ($windows) { 'windows' } else { 'linux' } }
}

function Get-QAProcessInventory {
    [CmdletBinding()]
    param([int]$ProcessId = 0)
    if ((Get-QAPlatform).IsWindows) {
        if ($ProcessId -gt 0) {
            return Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -OperationTimeoutSec 3 -ErrorAction Stop
        }
        return Get-CimInstance Win32_Process -OperationTimeoutSec 3 -ErrorAction Stop
    }
    $ids = if ($ProcessId -gt 0) { @($ProcessId) } else {
        @(Get-ChildItem -LiteralPath '/proc' -Directory | Where-Object Name -Match '^\d+$' | ForEach-Object { [int]$_.Name })
    }
    foreach ($processNumber in $ids) {
        try {
            $live = Get-Process -Id $processNumber -ErrorAction Stop
            $identity = [IO.File]::ReadAllText("/proc/$processNumber/stat")
            # comm can contain spaces and parentheses; fields follow its final ')'.
            $fields = $identity.Substring($identity.LastIndexOf(')') + 2).Split(' ')
            if ($fields[0] -eq 'Z') { continue }
            $started = $live.StartTime
            $commandLine = [IO.File]::ReadAllText("/proc/$processNumber/cmdline").Replace([char]0, ' ')
            [pscustomobject]@{ ProcessId = $processNumber; ParentProcessId = [int]$fields[1]
                Name = $live.ProcessName; CreationDate = $started; ExecutablePath = $live.Path; CommandLine = $commandLine }
        } catch {
            if (Test-Path -LiteralPath "/proc/$processNumber/stat") { throw }
            # A process that exited during enumeration is no longer present.
        }
    }
}

function Get-QAListeningProcessIds {
    [CmdletBinding()]
    param([Parameter(Mandatory)][int]$Port)
    if ((Get-QAPlatform).IsWindows) {
        try {
            $connections = @(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object LocalPort -EQ $Port)
            return @($connections | Select-Object -ExpandProperty OwningProcess -Unique)
        } catch {
            $savedPreference = $ErrorActionPreference
            try {
                $ErrorActionPreference = 'Continue'
                $lines = @(& netstat.exe -ano -p tcp 2>&1)
                $nativeExit = $LASTEXITCODE
            } finally { $ErrorActionPreference = $savedPreference }
            if ($nativeExit -ne 0) { throw 'Windows listener ownership could not be inspected.' }
            $pattern = '^\s*TCP\s+\S+:' + [regex]::Escape([string]$Port) + '\s+\S+\s+LISTENING\s+(\d+)\s*$'
            return @($lines | ForEach-Object { if ($_ -match $pattern) { [int]$Matches[1] } } | Select-Object -Unique)
        }
    }
    $inodes = @{}
    foreach ($table in @('/proc/net/tcp', '/proc/net/tcp6')) {
        if (-not (Test-Path -LiteralPath $table)) { continue }
        foreach ($line in (Get-Content -LiteralPath $table | Select-Object -Skip 1)) {
            $fields = $line.Trim() -split '\s+'
            if ($fields[3] -eq '0A' -and [Convert]::ToInt32(($fields[1] -split ':')[-1], 16) -eq $Port) {
                $inodes[$fields[9]] = $true
            }
        }
    }
    if ($inodes.Count -eq 0) { return @() }
    $owners = @()
    foreach ($entry in (Get-ChildItem -LiteralPath '/proc' -Directory | Where-Object Name -Match '^\d+$')) {
        foreach ($fd in @(Get-ChildItem -LiteralPath (Join-Path $entry.FullName 'fd') -ErrorAction SilentlyContinue)) {
            if ($fd.LinkTarget -match '^socket:\[(\d+)\]$' -and $inodes.ContainsKey($Matches[1])) { $owners += [int]$entry.Name }
        }
    }
    # An occupied port without visible ownership must still block server startup.
    if ($owners.Count -eq 0) { return @(-1) }
    return @($owners | Select-Object -Unique)
}

function Get-QAGradleLaunch {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$ProjectPath,
        [Parameter(Mandatory)][string[]]$GradleArguments,
        [switch]$CaptureExitCode
    )
    $windows = (Get-QAPlatform).IsWindows
    $wrapper = Join-Path $ProjectPath $(if ($windows) { 'gradlew.bat' } else { 'gradlew' })
    if (-not (Test-Path -LiteralPath $wrapper -PathType Leaf)) { throw 'The platform Gradle wrapper is missing.' }
    if ($windows) {
        $launcher = $env:ComSpec
        if (-not $launcher) { $launcher = (Get-Command cmd.exe -ErrorAction Stop).Source }
        if (@(@($wrapper) + $GradleArguments | Where-Object { $_ -match '[&|<>^%!\r\n]' }).Count -gt 0) {
            throw 'Gradle launch paths and arguments must not contain cmd control characters.'
        }
        $command = (@($wrapper) + $GradleArguments | ForEach-Object { ConvertTo-QAWindowsArgument -Value $_ }) -join ' '
        if ($CaptureExitCode) {
            $arguments = '/d /v:on /s /c "' + $command + ' & set "qaGradleExitCode=!ERRORLEVEL!" & >"%QA_GRADLE_EXIT_CODE_PATH%" echo !qaGradleExitCode! & exit /b !qaGradleExitCode!"'
        } else {
            $arguments = '/d /s /c "' + $command + '"'
        }
    } else {
        $launcher = (Get-Command bash -ErrorAction Stop).Source
        # Keep a stable bash parent: the wrapper may exec Java in its own process.
        $parts = @('-c', 'bash "$@"; qaStatus=$?; exit "$qaStatus"', 'qa-gradle', $wrapper) + $GradleArguments
        $arguments = ($parts | ForEach-Object { ConvertTo-QAWindowsArgument -Value $_ }) -join ' '
    }
    $options = @{ FilePath = $launcher; ArgumentList = $arguments; WorkingDirectory = $ProjectPath; PassThru = $true }
    if ($windows) { $options.WindowStyle = 'Hidden' }
    [pscustomobject]@{ StartOptions = $options; ExpectedRootName = [IO.Path]::GetFileName($launcher) }
}

function Resolve-QADatabaseClient {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$ProjectPath,
        [string]$ClientPath = $env:QA_MARIADB_CLIENT_PATH,
        [switch]$AllowUnavailable
    )
    if (-not [string]::IsNullOrWhiteSpace($ClientPath)) {
        $clientNames = if ((Get-QAPlatform).IsWindows) { @('mariadb.exe', 'mysql.exe') } else { @('mariadb', 'mysql') }
        if (-not (Test-Path -LiteralPath $ClientPath -PathType Leaf) -or
            [System.IO.Path]::GetFileName($ClientPath) -notin $clientNames) {
            throw 'QA_MARIADB_CLIENT_PATH must identify an existing platform MariaDB/MySQL client; refusing silent fallback.'
        }
        return [System.IO.Path]::GetFullPath($ClientPath)
    }
    $clientNames = if ((Get-QAPlatform).IsWindows) { @('mariadb.exe', 'mysql.exe') } else { @('mariadb', 'mysql') }
    foreach ($name in $clientNames) {
        $command = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue
        if ($null -ne $command) { return $command.Source }
    }
    $roots = @((Join-Path $ProjectPath 'output/qa-tools/mariadb-client'))
    foreach ($programRoot in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
        if ([string]::IsNullOrWhiteSpace($programRoot) -or -not (Test-Path -LiteralPath $programRoot)) { continue }
        $roots += @(Get-ChildItem -LiteralPath $programRoot -Directory -ErrorAction SilentlyContinue |
            Where-Object Name -Like 'MariaDB*' | Sort-Object Name -Descending | Select-Object -ExpandProperty FullName)
    }
    foreach ($root in $roots) {
        foreach ($name in $clientNames) {
            $candidate = Join-Path $root "bin/$name"
            if (Test-Path -LiteralPath $candidate -PathType Leaf) { return [System.IO.Path]::GetFullPath($candidate) }
        }
    }
    if ($AllowUnavailable) { return $null }
    throw 'MariaDB client unavailable. Select an existing platform client with QA_MARIADB_CLIENT_PATH or provision output/qa-tools/mariadb-client/bin before QA. QA remains BLOCKED; no automatic install or database service changes.'
}

function New-QAIsolatedH2Configuration {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$ProjectPath,
        [Parameter(Mandatory = $true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_-]{0,21}$')][string]$RunId
    )

    $resolvedProjectPath = [System.IO.Path]::GetFullPath($ProjectPath)
    $buildFilePath = Join-Path $resolvedProjectPath 'build.gradle'
    $schemaPath = Join-Path $resolvedProjectPath 'src/test/resources/schema.sql'
    if (-not (Test-Path -LiteralPath $buildFilePath -PathType Leaf) -or
        [System.IO.File]::ReadAllText($buildFilePath) -notmatch '(?m)^\s*developmentOnly\s+.*com\.h2database:h2') {
        throw 'The project does not declare H2 on the bootRun runtime classpath; isolated H2 mode is unavailable.'
    }
    if (-not (Test-Path -LiteralPath $schemaPath -PathType Leaf)) {
        throw 'The H2-compatible QA schema src/test/resources/schema.sql is unavailable; isolated H2 mode is blocked.'
    }

    $safeRunId = [regex]::Replace($RunId, '[^A-Za-z0-9_]', '_')
    $databaseName = 'qa_' + $safeRunId + '_' + [guid]::NewGuid().ToString('N')
    $schemaUri = ([System.Uri]::new([System.IO.Path]::GetFullPath($schemaPath))).AbsoluteUri
    [pscustomobject]@{
        Mode = 'ISOLATED_H2'
        DatabaseName = $databaseName
        JdbcUrl = "jdbc:h2:mem:$databaseName;MODE=MariaDB;DB_CLOSE_DELAY=-1"
        DriverClassName = 'org.h2.Driver'
        Username = 'sa'
        Password = ''
        SchemaLocation = $schemaUri
        SchemaPath = [System.IO.Path]::GetFullPath($schemaPath)
    }
}

function Get-QANativeVideoEvidence {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$VideoPath, [string]$CoreValidationPath)
    $stream = $null
    $resolved = $VideoPath
    $manifest = $null
    $bytes = 0L
    $ebml = ''
    $maximumCoverageShortfallMs = 500
    try {
        $resolved = [IO.Path]::GetFullPath($VideoPath)
        $manifest = Get-Content -LiteralPath ($resolved + '.validation.json') -Raw -Encoding UTF8 | ConvertFrom-Json -ErrorAction Stop
        $stream = [IO.File]::OpenRead($resolved)
        $header = [byte[]]::new(4)
        $read = $stream.Read($header, 0, 4)
        $bytes = $stream.Length
        $ebml = [BitConverter]::ToString($header)
        if ($read -ne 4 -or $bytes -le 1024 -or $ebml -ne '1A-45-DF-A3') { throw 'Invalid WebM file or EBML.' }
        foreach ($field in @('status','captureSource','videoPath','ebml','bytes','durationSeconds','width','height','decodedFrame','presentedFrames','captureElapsedMs','durationDifferenceMs','durationSurplusMs','coverageShortfallMs','coverageToleranceMs','startedAt','endedAt')) {
            if ($null -eq $manifest.PSObject.Properties[$field]) { throw "Missing native video field: $field" }
        }
        if ($manifest.status -ne 'PASS' -or $manifest.captureSource -ne 'playwright-recordVideo' -or
            $manifest.videoPath -ne $resolved -or $manifest.ebml -ne $ebml -or $manifest.bytes -ne $bytes -or
            $manifest.decodedFrame -isnot [bool] -or -not $manifest.decodedFrame) { throw 'Native video identity, status or decode mismatch.' }
        foreach ($field in @('durationSeconds','width','height','presentedFrames','captureElapsedMs')) {
            $number = 0.0
            if (-not [double]::TryParse([string]$manifest.PSObject.Properties[$field].Value, [Globalization.NumberStyles]::Float,
                [Globalization.CultureInfo]::InvariantCulture, [ref]$number) -or $number -le 0 -or
                [double]::IsInfinity($number) -or [double]::IsNaN($number)) { throw "Invalid native video value: $field" }
        }
        # recordVideo starts with the context; the measured clock can start later and the context closes afterward.
        # Extra duration is expected, so only a material end-of-capture shortfall blocks evidence.
        $delta = [double]$manifest.durationSeconds * 1000 - [double]$manifest.captureElapsedMs
        if ([double]::IsNaN($delta) -or [double]::IsInfinity($delta)) { throw 'Invalid native video duration coverage range.' }
        $difference = [Math]::Abs($delta)
        $surplus = [Math]::Max(0.0, $delta)
        $shortfall = [Math]::Max(0.0, -$delta)
        foreach ($field in @('durationDifferenceMs','durationSurplusMs','coverageShortfallMs','coverageToleranceMs')) {
            $number = 0.0
            if (-not [double]::TryParse([string]$manifest.PSObject.Properties[$field].Value, [Globalization.NumberStyles]::Float,
                [Globalization.CultureInfo]::InvariantCulture, [ref]$number) -or $number -lt 0 -or
                [double]::IsInfinity($number) -or [double]::IsNaN($number)) { throw "Invalid native video coverage value: $field" }
        }
        if ([Math]::Abs($difference - [double]$manifest.durationDifferenceMs) -gt 1 -or
            [Math]::Abs($surplus - [double]$manifest.durationSurplusMs) -gt 1 -or
            [Math]::Abs($shortfall - [double]$manifest.coverageShortfallMs) -gt 1 -or
            [double]$manifest.coverageToleranceMs -ne $maximumCoverageShortfallMs) {
            throw 'Native video coverage metadata does not match its playback duration.'
        }
        if ($shortfall -gt $maximumCoverageShortfallMs) {
            throw "Native video ends $shortfall ms before the measured capture interval."
        }
        if ([datetime]$manifest.endedAt -lt [datetime]$manifest.startedAt) { throw 'Invalid capture timestamps.' }
        if ($CoreValidationPath) {
            $core = Get-Content -LiteralPath $CoreValidationPath -Raw -Encoding UTF8 | ConvertFrom-Json -ErrorAction Stop
            foreach ($manifestProperty in $manifest.PSObject.Properties) {
                $coreProperty = $core.PSObject.Properties[$manifestProperty.Name]
                if ($null -eq $coreProperty -or $coreProperty.Value -ne $manifestProperty.Value) {
                    throw "Core/companion manifest mismatch: $($manifestProperty.Name)"
                }
            }
        }
        [pscustomobject]@{ Status = 'PASS'; VideoPath = $resolved; Bytes = $bytes; EBML = $ebml; Manifest = $manifest; Reason = '' }
    } catch {
        [pscustomobject]@{ Status = 'BLOCKED'; VideoPath = $resolved; Bytes = $bytes; EBML = $ebml; Manifest = $manifest; Reason = 'Native video/manifest validation failed: ' + $_.Exception.Message }
    } finally { if ($null -ne $stream) { $stream.Dispose() } }
}

function Get-QAOptionalField {
    [CmdletBinding()]
    param(
        [AllowNull()][object]$InputObject,
        [Parameter(Mandatory = $true)][string]$Name,
        [AllowNull()][object]$DefaultValue = 'NOT AVAILABLE'
    )
    if ($null -eq $InputObject) { return $DefaultValue }
    if ($InputObject -is [System.Collections.IDictionary]) {
        if ($InputObject.Contains($Name) -and $null -ne $InputObject[$Name]) { return $InputObject[$Name] }
        return $DefaultValue
    }
    $property = $InputObject.PSObject.Properties[$Name]
    if ($null -ne $property -and $null -ne $property.Value) { return $property.Value }
    return $DefaultValue
}

function Write-QAJsonLine {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][object]$Data
    )

    $fullPath = [IO.Path]::GetFullPath($Path)
    if ([IO.Path]::GetExtension($fullPath) -ine '.jsonl' -or
        [IO.Path]::GetFileName($fullPath) -ieq 'qa-console.log') {
        throw 'Structured QA events require a dedicated .jsonl artifact; do not append them to the console/transcript log.'
    }
    $directory = Split-Path -Path $fullPath -Parent
    if (-not (Test-Path -LiteralPath $directory -PathType Container)) {
        throw "Structured QA event directory does not exist: $directory"
    }

    $line = ($Data | ConvertTo-Json -Depth 12 -Compress) + [Environment]::NewLine
    $bytes = [Text.UTF8Encoding]::new($false).GetBytes($line)
    $stream = $null
    try {
        $stream = [IO.File]::Open($fullPath, [IO.FileMode]::Append, [IO.FileAccess]::Write, [IO.FileShare]::Read)
        $stream.Write($bytes, 0, $bytes.Length)
        $stream.Flush()
    } finally {
        if ($null -ne $stream) { $stream.Dispose() }
    }
}

function Get-QAOwnedProcessTree {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][int]$RootProcessId,
        [Parameter(Mandatory = $true)][datetime]$RootStartedAt,
        [string]$ExpectedRootName = 'cmd.exe',
        [AllowEmptyCollection()][object[]]$ProcessInventory
    )

    try {
        if ($PSBoundParameters.ContainsKey('ProcessInventory')) {
            $inventory = @($ProcessInventory)
        } else {
            $inventory = @(Get-QAProcessInventory)
        }

        $records = @{}
        foreach ($item in $inventory) {
            if ($null -eq $item -or $null -eq $item.ProcessId -or $null -eq $item.ParentProcessId) { continue }
            $createdAt = $item.CreationDate
            if ($createdAt -isnot [datetime]) {
                try {
                    $createdAt = [Management.ManagementDateTimeConverter]::ToDateTime([string]$createdAt)
                } catch {
                    continue
                }
            }
            $id = [int]$item.ProcessId
            $records[[string]$id] = [pscustomobject]@{
                ProcessId = $id
                ParentProcessId = [int]$item.ParentProcessId
                Name = [string]$item.Name
                CreationDate = [datetime]$createdAt
            }
        }

        $root = $records[[string]$RootProcessId]
        if ($null -eq $root) {
            return [pscustomobject]@{ Status = 'NOT PRESENT'; RootProcessId = $RootProcessId; Processes = @(); Reason = 'Root process is no longer present in the read-only inventory.' }
        }
        if ($ExpectedRootName -and $root.Name -ine $ExpectedRootName) {
            return [pscustomobject]@{ Status = 'BLOCKED'; RootProcessId = $RootProcessId; Processes = @(); Reason = 'Root process name does not match the launched process.' }
        }
        $rootDeltaMs = [Math]::Abs(($root.CreationDate.ToUniversalTime() - $RootStartedAt.ToUniversalTime()).TotalMilliseconds)
        if ([double]::IsNaN($rootDeltaMs) -or [double]::IsInfinity($rootDeltaMs) -or $rootDeltaMs -gt 3000) {
            return [pscustomobject]@{ Status = 'BLOCKED'; RootProcessId = $RootProcessId; Processes = @(); Reason = 'Root PID creation time does not match this QA launcher.' }
        }

        $owned = @{}
        $owned[[string]$RootProcessId] = [pscustomobject]@{
            ProcessId = $root.ProcessId; ParentProcessId = $root.ParentProcessId; Name = $root.Name
            CreatedAt = $root.CreationDate.ToUniversalTime().ToString('o'); Depth = 0
        }
        do {
            $added = $false
            foreach ($candidate in $records.Values) {
                $key = [string]$candidate.ProcessId
                if ($owned.ContainsKey($key)) { continue }
                $parentKey = [string]$candidate.ParentProcessId
                if (-not $owned.ContainsKey($parentKey)) { continue }
                $parent = $owned[$parentKey]
                $parentCreatedAt = [datetime]::Parse(
                    $parent.CreatedAt,
                    [Globalization.CultureInfo]::InvariantCulture,
                    [Globalization.DateTimeStyles]::RoundtripKind
                )
                if ($candidate.CreationDate.ToUniversalTime() -lt $parentCreatedAt.ToUniversalTime()) { continue }
                $owned[$key] = [pscustomobject]@{
                    ProcessId = $candidate.ProcessId; ParentProcessId = $candidate.ParentProcessId; Name = $candidate.Name
                    CreatedAt = $candidate.CreationDate.ToUniversalTime().ToString('o'); Depth = $parent.Depth + 1
                }
                $added = $true
            }
        } while ($added)

        $processes = @($owned.Values | Sort-Object Depth, ProcessId)
        [pscustomobject]@{ Status = 'PASS'; RootProcessId = $RootProcessId; Processes = $processes; Reason = '' }
    } catch {
        [pscustomobject]@{ Status = 'BLOCKED'; RootProcessId = $RootProcessId; Processes = @(); Reason = $_.Exception.GetType().Name + ': ' + $_.Exception.Message }
    }
}

function Test-QAUiSuiteGate {
    [CmdletBinding()]
    param(
        [bool]$E2EEnabled = $false,
        [bool]$WorkerAvailable = $false,
        [string]$ProcessTrackingStatus = 'NOT RUN',
        [bool]$ServerReady = $false,
        [Nullable[int]]$HttpStatus
    )
    return $E2EEnabled -and
        $WorkerAvailable -and
        $ProcessTrackingStatus.Trim().ToUpperInvariant() -eq 'PASS' -and
        $ServerReady -and
        $null -ne $HttpStatus -and
        [int]$HttpStatus -eq 200
}

function Get-QAFinalVerdict {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][System.Collections.IDictionary]$SuiteExitCodes,
        [Parameter(Mandatory = $true)][System.Collections.IDictionary]$CaseStatuses,
        [Parameter(Mandatory = $true)][System.Collections.IDictionary]$VerifierExitCodes,
        [Parameter(Mandatory = $true)][System.Collections.IDictionary]$RequiredEvidence,
        [bool]$PartialScope = $false
    )

    $failedSuites = New-Object System.Collections.Generic.List[string]
    $notRunSuites = New-Object System.Collections.Generic.List[string]
    $invalidSuites = New-Object System.Collections.Generic.List[string]
    foreach ($entry in $SuiteExitCodes.GetEnumerator()) {
        $exitCode = 0
        if ($null -eq $entry.Value) {
            [void]$notRunSuites.Add([string]$entry.Key)
        } elseif (-not [int]::TryParse([string]$entry.Value, [ref]$exitCode)) {
            [void]$invalidSuites.Add([string]$entry.Key)
        } elseif ($exitCode -ne 0) {
            [void]$failedSuites.Add([string]$entry.Key)
        }
    }

    $failedCases = New-Object System.Collections.Generic.List[string]
    $blockedCases = New-Object System.Collections.Generic.List[string]
    $partialCases = New-Object System.Collections.Generic.List[string]
    foreach ($entry in $CaseStatuses.GetEnumerator()) {
        $caseName = [string]$entry.Key
        $status = if ($null -eq $entry.Value) { '' } else { ([string]$entry.Value).Trim().ToUpperInvariant() }
        if ($status -eq 'FAIL') {
            [void]$failedCases.Add($caseName)
            continue
        }
        if ($status -notin @('PASS', 'PARTIAL')) {
            [void]$blockedCases.Add("$caseName ($status)")
            continue
        }

        if (-not $VerifierExitCodes.Contains($caseName) -or $null -eq $VerifierExitCodes[$caseName]) {
            [void]$blockedCases.Add("$caseName (판정기 미실행)")
            continue
        }
        $verifierExitCode = 0
        if (-not [int]::TryParse([string]$VerifierExitCodes[$caseName], [ref]$verifierExitCode)) {
            [void]$blockedCases.Add("$caseName (판정기 오류)")
            continue
        }
        $expectedExitCode = if ($status -eq 'PASS') { 0 } else { 3 }
        if ($verifierExitCode -ne $expectedExitCode) {
            [void]$blockedCases.Add("$caseName (JSON $status / 판정기 종료 코드 $verifierExitCode)")
            continue
        }
        if ($status -eq 'PARTIAL') { [void]$partialCases.Add($caseName) }
    }

    $blockedEvidence = New-Object System.Collections.Generic.List[string]
    foreach ($requiredName in @('GameplayVideo', 'AccountCleanup', 'ServerCleanup')) {
        if (-not $RequiredEvidence.Contains($requiredName) -or
            [string]$RequiredEvidence[$requiredName] -ne 'PASS') {
            [void]$blockedEvidence.Add($requiredName)
        }
    }

    if ($failedSuites.Count -gt 0 -or $failedCases.Count -gt 0) {
        $status = 'FAIL'
        $reason = "실패한 테스트: $(@($failedSuites + $failedCases) -join ', ')."
    } elseif ($notRunSuites.Count -gt 0 -or $invalidSuites.Count -gt 0 -or
        $blockedCases.Count -gt 0 -or $blockedEvidence.Count -gt 0) {
        $status = 'BLOCKED'
        $reason = "미실행 테스트: $(@($notRunSuites) -join ', '); 잘못된 종료 코드: $(@($invalidSuites) -join ', '); 판정 불가 사례: $(@($blockedCases) -join ', '); 미통과 필수 증거/정리: $(@($blockedEvidence) -join ', ')."
    } elseif ($partialCases.Count -gt 0 -or $PartialScope) {
        $status = 'PARTIAL'
        $reason = '검증 가능한 필수 항목은 통과했으나 선택 프로필의 전체 사례 범위가 아닙니다.'
    } else {
        $status = 'PASS'
        $reason = '필수 테스트, 사례 판정, 영상, 테스트 계정 정리, 서버 정리가 모두 통과했습니다.'
    }

    [pscustomobject]@{
        Status = $status
        Reason = $reason
        FailedSuites = @($failedSuites)
        NotRunSuites = @($notRunSuites)
        InvalidSuites = @($invalidSuites)
        FailedCases = @($failedCases)
        BlockedCases = @($blockedCases)
        PartialCases = @($partialCases)
        BlockedEvidence = @($blockedEvidence)
    }
}

function Test-QAUtf8BomScript {
    [CmdletBinding()]
    param([Parameter(Mandatory = $true)][string]$Path)

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "PowerShell script is missing: $Path"
    }
    $bytes = [System.IO.File]::ReadAllBytes($Path)
    $hasBom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
    if (-not $hasBom) {
        throw "PowerShell script is missing the UTF-8 BOM (EF BB BF): $Path"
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
    $stream = $null
    $reader = $null
    $lines = New-Object System.Collections.Generic.List[string]
    try {
        $share = [System.IO.FileShare]::ReadWrite -bor [System.IO.FileShare]::Delete
        $stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, $share)
        $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8, $true)
        while ($null -ne ($line = $reader.ReadLine())) { [void]$lines.Add($line) }
    }
    finally {
        if ($null -ne $reader) { $reader.Dispose() }
        elseif ($null -ne $stream) { $stream.Dispose() }
    }
    for ($index = 0; $index -lt $lines.Count; $index++) {
        $line = $lines[$index]
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        try {
            $parsedEvent = ConvertFrom-Json -InputObject $line -ErrorAction Stop
            [void]$events.Add($parsedEvent)
        }
        catch {
            if ($index -eq ($lines.Count - 1)) { break }
            throw "Invalid worker-probe event log at $Path : $($_.Exception.Message)"
        }
    }
    $events.ToArray()
}

function Get-QAProcessMetadata {
    [CmdletBinding()]
    param([Parameter(Mandatory = $true)][int]$ProcessId)

    $item = Get-QAProcessInventory -ProcessId $ProcessId
    if ($null -eq $item) { return $null }
    $created = $item.CreationDate
    if ($created -isnot [datetime]) {
        $created = [System.Management.ManagementDateTimeConverter]::ToDateTime([string]$created)
    }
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
            $(if ((Get-QAPlatform).IsWindows) { [System.StringComparison]::OrdinalIgnoreCase } else { [System.StringComparison]::Ordinal })
        )
        $comparison = if ((Get-QAPlatform).IsWindows) { [System.StringComparison]::OrdinalIgnoreCase } else { [System.StringComparison]::Ordinal }
        $commandMatches = $metadata.CommandLine.IndexOf($ExpectedModulePath, $comparison) -ge 0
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
                $(if ((Get-QAPlatform).IsWindows) { [System.StringComparison]::OrdinalIgnoreCase } else { [System.StringComparison]::Ordinal })
            )
            $sameStart = [Math]::Abs(($live.StartTime - $LauncherStartTime).TotalSeconds) -le 2
            if (-not ($samePath -and $sameStart)) {
                return [pscustomobject]@{ Status = 'BLOCKED'; NativeExitCode = $null; Details = 'Launcher PID identity changed; it was not terminated.' }
            }

            $savedNativeErrorActionPreference = $ErrorActionPreference
            try {
                $ErrorActionPreference = 'Continue'
                if ((Get-QAPlatform).IsWindows) {
                    $nativeOutput = & taskkill.exe /PID $LauncherProcess.Id /T /F 2>&1
                    $nativeExitCode = $LASTEXITCODE
                } else {
                    $nativeOutput = @()
                    $nativeExitCode = $null
                }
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
        [string]$RunDate = (Get-Date -Format 'yyyy-MM-dd'),
        [string]$BomStatus = 'PASS',
        [string]$ParserStatus = 'PASS',
        [string]$Reason = ''
    )

    if ($RunDate -notmatch '^\d{4}-\d{2}-\d{2}$') {
        throw "QA report RunDate must use YYYY-MM-DD format: $RunDate"
    }
    try {
        [datetime]::ParseExact($RunDate, 'yyyy-MM-dd', [System.Globalization.CultureInfo]::InvariantCulture) | Out-Null
    } catch {
        throw "QA report RunDate must be a real calendar date: $RunDate"
    }
    $verdict = if ($ProbeResult.Status -in @('TIMEOUT', 'SPAWN_ERROR', 'CLEANUP_FAILED', 'NO_RESULT', 'INTERRUPTED', 'EVENT_LOG_FAILED') -or $ProbeResult.SpawnErrorCode -eq 'EPERM') { 'BLOCKED' } else { 'FAIL' }
    $report = @"
# MAFIAGAME QA 사전 점검 실패 보고서

- 실행 날짜: $RunDate
- 실행 ID: $RunId
- 선택 프로필: $Profile
- 사전 점검 판정: $verdict
- 차단 원인: $Reason
- MVP 41: BLOCKED (worker 사전 점검이 테스트 시작 전에 중단됨)
- PowerShell: $($PSVersionTable.PSVersion)
- QA.Common UTF-8 BOM: $BomStatus
- PowerShell parser: $ParserStatus
- Worker probe: $($ProbeResult.Status)
- Child 준비 응답 수신: $($ProbeResult.ReadyReceived)
- Child 종료 코드: $($ProbeResult.ExitCode)
- Worker PID / launcher PID: $($ProbeResult.WorkerPid) / $($ProbeResult.LauncherPid)
- Worker 프로세스 정리: $($ProbeResult.ChildCleanupStatus)
- Launcher 프로세스 정리: $($ProbeResult.CleanupStatus)
- 정리 결과: $($ProbeResult.CleanupDetails)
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

Export-ModuleMember -Function Get-QAGradleLaunch, Get-QAPlatform, Get-QAProcessInventory, Get-QAListeningProcessIds, Resolve-QADatabaseClient, New-QAIsolatedH2Configuration, Get-QANativeVideoEvidence, Get-QAOptionalField, Write-QAJsonLine, Get-QAProcessMetadata, Get-QAOwnedProcessTree, Test-QAUiSuiteGate, Get-QAFinalVerdict, Test-QAUtf8BomScript, ConvertTo-QAWindowsArgument, Invoke-QAWorkerProbe, Save-QAWorkerProbeFailureReport
