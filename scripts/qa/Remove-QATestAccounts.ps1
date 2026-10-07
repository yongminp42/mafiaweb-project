param(
    [Parameter(Mandatory = $true)][string]$ProjectPath,
    [Parameter(Mandatory = $true)][string]$ArtifactDirectory,
    [Parameter(Mandatory = $true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_-]{0,21}$')][string]$RunId,
    [Parameter(Mandatory = $true)][string]$DatabaseClientPath,
    [Parameter(Mandatory = $true)][string]$DatabaseHost,
    [Parameter(Mandatory = $true)][ValidateRange(1, 65535)][int]$DatabasePort,
    [Parameter(Mandatory = $true)][string]$DatabaseUsername,
    [Parameter(Mandatory = $true)][string]$DatabaseName,
    [ValidateRange(0, 90)][int]$SessionGraceWaitSeconds = 0
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProjectPath = [IO.Path]::GetFullPath($ProjectPath)
Import-Module (Join-Path $ProjectPath 'scripts/qa/QA.Common.psm1') -Force
$ArtifactDirectory = [IO.Path]::GetFullPath($ArtifactDirectory)
$testOutputRoot = [IO.Path]::GetFullPath((Join-Path $ProjectPath 'output\test_output')) + [IO.Path]::DirectorySeparatorChar
$pathComparison = if ((Get-QAPlatform).IsWindows) { [StringComparison]::OrdinalIgnoreCase } else { [StringComparison]::Ordinal }
if (-not $ArtifactDirectory.StartsWith($testOutputRoot, $pathComparison)) {
    throw 'Account cleanup artifacts must be inside output/test_output.'
}
if (-not (Test-Path -LiteralPath $ArtifactDirectory -PathType Container)) {
    throw "Account cleanup artifact directory is missing: $ArtifactDirectory"
}
if (-not (Test-Path -LiteralPath $DatabaseClientPath -PathType Leaf) -or
    [IO.Path]::GetFileName($DatabaseClientPath) -notin $(if ((Get-QAPlatform).IsWindows) { @('mariadb.exe', 'mysql.exe') } else { @('mariadb', 'mysql') })) {
    throw 'DatabaseClientPath must identify a compatible client for the current operating system.'
}
if (-not (Test-Path Env:DB_PASSWORD)) {
    throw 'DB_PASSWORD is not set for the child database process.'
}

$resultPath = Join-Path $ArtifactDirectory 'test-account-cleanup.json'
$logPath = Join-Path $ArtifactDirectory 'test-account-cleanup.log'
foreach ($path in @($resultPath, $logPath)) {
    if (Test-Path -LiteralPath $path) {
        throw "Refusing to overwrite existing account cleanup artifact: $path"
    }
}

$accountCleanupStatus = 'BLOCKED'
$accountCleanupFoundCount = 0
$accountCleanupDeletedCount = 0
$accountCleanupRemainingCount = $null
$selectedRows = @()
$cleanupOutput = [Collections.Generic.List[string]]::new()

function Invoke-QACleanupSql {
    param([Parameter(Mandatory = $true)][string]$Sql)

    $oldPassword = $env:MYSQL_PWD
    $oldPreference = $ErrorActionPreference
    try {
        $env:MYSQL_PWD = $env:DB_PASSWORD
        $ErrorActionPreference = 'Continue'
        $clientArguments = @(
            '--protocol=tcp',
            "--host=$DatabaseHost",
            "--port=$DatabasePort",
            "--user=$DatabaseUsername",
            "--database=$DatabaseName"
        )
        if ($DatabaseHost -in @('localhost', '127.0.0.1', '::1')) {
            $clientArguments += '--skip-ssl'
        }
        $clientArguments += @('--batch', '--raw', '--skip-column-names', '--execute', $Sql)
        $output = @(& $DatabaseClientPath @clientArguments 2>&1)
        $exitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $oldPreference
        if ($null -eq $oldPassword) {
            Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
        }
        else {
            $env:MYSQL_PWD = $oldPassword
        }
    }

    [pscustomobject]@{
        ExitCode = $exitCode
        Output = @($output | ForEach-Object { [string]$_ })
    }
}

try {
    if ($SessionGraceWaitSeconds -gt 0) {
        Write-Host "Waiting $SessionGraceWaitSeconds seconds for room-session cleanup."
        Start-Sleep -Seconds $SessionGraceWaitSeconds
    }

    $quotedUserTable = ([string][char]96) + 'user' + ([string][char]96)
    $runIdForSql = $RunId
    $selectSql = "SELECT user_id, email FROM $quotedUserTable WHERE email LIKE CONCAT('playwright.', '$runIdForSql', '.%@example.com') ORDER BY user_id;"
    $selectResult = Invoke-QACleanupSql -Sql $selectSql
    foreach ($line in $selectResult.Output) { $cleanupOutput.Add($line) }
    if ($selectResult.ExitCode -ne 0) {
        throw "Current-run account selection failed with exit $($selectResult.ExitCode)."
    }

    $selectedRows = @($selectResult.Output | Where-Object { $_ -match '^\d+\tplaywright\.' })
    $accountCleanupFoundCount = $selectedRows.Count
    $escapedRunId = [regex]::Escape($RunId)
    foreach ($row in $selectedRows) {
        if ($row -notmatch ('^\d+\tplaywright\.' + $escapedRunId + '\.[^@]+@example\.com$')) {
            throw 'A selected account is outside the current QA run namespace.'
        }
    }

    if ($accountCleanupFoundCount -gt 0) {
        $transactionLines = @(
            'START TRANSACTION;'
            "CREATE TEMPORARY TABLE qa_test_users AS SELECT user_id FROM $quotedUserTable WHERE email LIKE CONCAT('playwright.', '$runIdForSql', '.%@example.com');"
            'DELETE rm FROM room_members rm JOIN qa_test_users qtu ON qtu.user_id = rm.user_id;'
            "DELETE gr FROM game_room gr JOIN qa_test_users qtu ON qtu.user_id = gr.host_user_id WHERE gr.title LIKE CONCAT('Playwright MVP %', '$runIdForSql', '%');"
            'DELETE us FROM user_stats us JOIN qa_test_users qtu ON qtu.user_id = us.user_id;'
            "DELETE u FROM $quotedUserTable u JOIN qa_test_users qtu ON qtu.user_id = u.user_id;"
            'COMMIT;'
        )
        $transactionResult = Invoke-QACleanupSql -Sql ($transactionLines -join [Environment]::NewLine)
        foreach ($line in $transactionResult.Output) { $cleanupOutput.Add($line) }
        if ($transactionResult.ExitCode -ne 0) {
            throw "Current-run account transaction failed with exit $($transactionResult.ExitCode); the client connection closed with the transaction open."
        }
    }

    $verifySql = "SELECT COUNT(*) FROM $quotedUserTable WHERE email LIKE CONCAT('playwright.', '$runIdForSql', '.%@example.com');"
    $verifyResult = Invoke-QACleanupSql -Sql $verifySql
    foreach ($line in $verifyResult.Output) { $cleanupOutput.Add($line) }
    if ($verifyResult.ExitCode -ne 0) {
        throw "Current-run account verification failed with exit $($verifyResult.ExitCode)."
    }
    $remainingText = @($verifyResult.Output | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^\d+$' } | Select-Object -Last 1)
    if ($remainingText.Count -ne 1) {
        throw 'Could not parse the remaining current-run account count.'
    }

    $accountCleanupRemainingCount = [int]$remainingText[0]
    $accountCleanupDeletedCount = $accountCleanupFoundCount - $accountCleanupRemainingCount
    if ($accountCleanupRemainingCount -ne 0 -or $accountCleanupDeletedCount -ne $accountCleanupFoundCount) {
        throw "Current-run cleanup left $accountCleanupRemainingCount matching account(s)."
    }
    $accountCleanupStatus = 'PASS'
}
catch {
    $cleanupOutput.Add($_.Exception.GetType().Name + ': ' + $_.Exception.Message)
    Write-Warning "Current-run account cleanup BLOCKED: $($_.Exception.GetType().Name): $($_.Exception.Message)"
}
finally {
    $utf8 = [Text.UTF8Encoding]::new($false)
    [IO.File]::WriteAllLines($logPath, $cleanupOutput, $utf8)
    $result = [ordered]@{
        Status = $accountCleanupStatus
        RunId = $RunId
        FoundCount = $accountCleanupFoundCount
        DeletedCount = $accountCleanupDeletedCount
        RemainingCount = $accountCleanupRemainingCount
        SelectedRows = @($selectedRows)
        Log = $logPath
    }
    [IO.File]::WriteAllText($resultPath, ($result | ConvertTo-Json -Depth 8), $utf8)
}

[pscustomobject]$result
