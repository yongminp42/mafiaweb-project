param(
    [string]$ProjectPath = (Get-Location).Path,
    [string]$OutputPath,
    [string]$ClientPath
)
$ErrorActionPreference = 'Stop'
$ProjectPath = [IO.Path]::GetFullPath($ProjectPath)
Import-Module (Join-Path $ProjectPath 'scripts/qa/QA.Common.psm1') -Force
$client = Resolve-QADatabaseClient -ProjectPath $ProjectPath -ClientPath $ClientPath
$properties = [IO.File]::ReadAllText((Join-Path $ProjectPath 'src/main/resources/application.properties'))
$url = $env:SPRING_DATASOURCE_URL
if (-not $url) { $url = [regex]::Match($properties, '(?m)^spring\.datasource\.url=([^\r\n]+)').Groups[1].Value }
$endpoint = [regex]::Match($url, '^jdbc:mariadb://(localhost|127\.0\.0\.1|\[::1\]):(\d+)/([A-Za-z0-9_]+)(?:\?.*)?$')
if (-not $endpoint.Success) { throw 'Only an explicitly configured loopback MariaDB endpoint is supported; no connection made.' }
$dbHost = $endpoint.Groups[1].Value.Trim('[', ']')
$dbPort = [int]$endpoint.Groups[2].Value
$schema = $endpoint.Groups[3].Value
$username = if ($env:SPRING_DATASOURCE_USERNAME) { $env:SPRING_DATASOURCE_USERNAME } else { $env:DB_USERNAME }
$password = if ($null -ne $env:SPRING_DATASOURCE_PASSWORD) { $env:SPRING_DATASOURCE_PASSWORD } else { $env:DB_PASSWORD }
if (-not $username -or $null -eq $password) { throw 'Datasource credentials must be supplied through environment variables; none are logged.' }
if (-not $OutputPath) {
    $date = Get-Date -Format 'yyyy-MM-dd'
    $OutputPath = Join-Path $ProjectPath "output/test_output/$date/nickname-inspection-$(Get-Date -Format 'HHmmss-fff')/inspection.json"
}
$OutputPath = [IO.Path]::GetFullPath($OutputPath)
if (Test-Path -LiteralPath $OutputPath) { throw 'Refusing to overwrite an existing diagnostic report.' }
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($OutputPath)) | Out-Null

# The SQL is fixed. No caller SQL, row edits, DDL or Flyway repair is accepted.
# Password exists only in the child environment; parent MYSQL_PWD is never changed.
function Invoke-ReadOnlySnapshot([string]$SelectSql) {
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $client
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $arguments = @('--no-defaults', '--protocol=tcp', '--skip-ssl', '--skip-reconnect', '--connect-timeout=5', '--batch', '--raw', '--skip-column-names', '--default-character-set=utf8mb4', "--host=$dbHost", "--port=$dbPort", "--user=$username", "--database=$schema")
    $info.Arguments = (($arguments | ForEach-Object {
        ConvertTo-QAWindowsArgument -Value ([string]$_)
    }) -join ' ')
    $info.EnvironmentVariables['MYSQL_PWD'] = $password
    $process = [Diagnostics.Process]::new()
    $process.StartInfo = $info
    $started = $false
    try {
        if (-not $process.Start()) { throw 'Read-only client did not start.' }
        $started = $true
        $stdoutTask = $process.StandardOutput.ReadToEndAsync()
        $stderrTask = $process.StandardError.ReadToEndAsync()
        $process.StandardInput.WriteLine("START TRANSACTION READ ONLY;`n$SelectSql`nCOMMIT;")
        $process.StandardInput.Close()
        if (-not $process.WaitForExit(30000)) { $process.Kill(); $process.WaitForExit(); throw 'Read-only diagnostic timed out.' }
        $stdout = $stdoutTask.GetAwaiter().GetResult()
        $null = $stderrTask.GetAwaiter().GetResult() # Never echo database errors or query data.
        if ($process.ExitCode -ne 0) { throw "Read-only diagnostic failed (client exit $($process.ExitCode)); sensitive database output withheld." }
        foreach ($line in ($stdout -split '\r?\n')) {
            if ($line.Trim()) { $line | ConvertFrom-Json }
        }
    } finally {
        if ($started -and -not $process.HasExited) { $process.Kill(); $process.WaitForExit() }
        $info.EnvironmentVariables.Remove('MYSQL_PWD')
        $process.Dispose()
    }
}

$metadataSql = @'
SELECT JSON_OBJECT('kind','server','version',VERSION(),'schema',DATABASE());
SELECT JSON_OBJECT('kind','column','type',COLUMN_TYPE,'nullable',IS_NULLABLE,'collation',COLLATION_NAME) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='user' AND COLUMN_NAME='user_name';
SELECT JSON_OBJECT('kind','index','name',INDEX_NAME,'nonUnique',NON_UNIQUE,'position',SEQ_IN_INDEX,'column',COLUMN_NAME,'prefix',SUB_PART) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='user' ORDER BY INDEX_NAME,SEQ_IN_INDEX;
SELECT JSON_OBJECT('kind','historyTable','present',COUNT(*)) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='flyway_schema_history';
SELECT JSON_OBJECT('kind','duplicateGroup','groupId',MIN(user_id),'memberCount',COUNT(*),'binaryVariants',COUNT(DISTINCT HEX(user_name))) FROM `user` GROUP BY user_name HAVING COUNT(*)>1 ORDER BY MIN(user_id);
SELECT JSON_OBJECT('kind','candidate','groupId',d.group_id,'userId',u.user_id,'decision','KEEP_OR_RENAME_UNDECIDED','renameOption',CONCAT('rename-',u.user_id),'optionAvailable',NOT EXISTS(SELECT 1 FROM `user` x WHERE x.user_id<>u.user_id AND x.user_name=CONCAT('rename-',u.user_id))) FROM `user` u JOIN (SELECT user_name,MIN(user_id) group_id FROM `user` GROUP BY user_name HAVING COUNT(*)>1) d ON u.user_name=d.user_name ORDER BY d.group_id,u.user_id;
'@
$snapshot = @(Invoke-ReadOnlySnapshot $metadataSql)
$historyPresent = @($snapshot | Where-Object kind -eq 'historyTable')[0].present -gt 0
$history = @()
if ($historyPresent) {
    $history = @(Invoke-ReadOnlySnapshot @'
SELECT JSON_OBJECT('kind','migration','rank',installed_rank,'version',version,'type',type,'script',script,'checksum',checksum,'installedOn',installed_on,'success',success) FROM flyway_schema_history ORDER BY installed_rank;
'@)
}
$report = [ordered]@{
    status = 'READ_ONLY_COMPLETE'
    observedAt = (Get-Date).ToString('o')
    endpoint = "$dbHost`:$dbPort/$schema"
    mutationsExecuted = $false
    nicknamePlaintextSelected = $false
    snapshot = $snapshot
    history = $history
    caveats = @('Metadata/data and history are separate read-only snapshots; recheck before any later approved operation.', 'groupId is an opaque grouping key, not a selected nickname owner.', 'Rename options are dry-run possibilities only; no keeper, consent or data policy has been selected.')
}
$stream = [IO.File]::Open($OutputPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
try {
    $bytes = [Text.UTF8Encoding]::new($false).GetBytes(($report | ConvertTo-Json -Depth 12))
    $stream.Write($bytes, 0, $bytes.Length)
} finally { $stream.Dispose() }
Write-Output "Read-only nickname/Flyway inspection complete. Report: $OutputPath"
