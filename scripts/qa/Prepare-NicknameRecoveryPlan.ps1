param(
    [Parameter(Mandatory)][string]$InspectionPath,
    [Parameter(Mandatory)][string]$OutputPath
)
$ErrorActionPreference = 'Stop'
$inspection = Get-Content -LiteralPath $InspectionPath -Raw | ConvertFrom-Json
if ($inspection.status -ne 'READ_ONLY_COMPLETE' -or $inspection.mutationsExecuted -ne $false) {
    throw 'Expected a completed read-only inspection.'
}
if (Test-Path -LiteralPath $OutputPath) { throw 'Refusing to overwrite a recovery plan.' }
$groups = @($inspection.snapshot | Where-Object kind -eq 'duplicateGroup')
$candidates = @($inspection.snapshot | Where-Object kind -eq 'candidate')
$alternatives = foreach ($group in $groups) {
    $members = @($candidates | Where-Object groupId -eq $group.groupId)
    if ($members.Count -ne $group.memberCount) { throw 'Incomplete member snapshot; rerun diagnostics.' }
    foreach ($keeper in $members) {
        [ordered]@{
            groupId = $group.groupId
            hypotheticalKeeperId = $keeper.userId
            approved = $false
            hypotheticalRenames = @($members | Where-Object userId -ne $keeper.userId | ForEach-Object {
                [ordered]@{ userId = $_.userId; option = $_.renameOption; availableAtInspection = $_.optionAvailable }
            })
        }
    }
}
$plan = [ordered]@{
    status = 'DRY_RUN_POLICY_REQUIRED'
    basedOn = [IO.Path]::GetFullPath($InspectionPath)
    observedAt = $inspection.observedAt
    applySupported = $false
    alternatives = @($alternatives)
    failedVersions = @($inspection.history | Where-Object success -eq 0 | ForEach-Object version)
    sequence = @(
        'Confirm each account owner and select one keeper per group, or explicitly approve another policy.',
        'Obtain a recoverable backup and an approved maintenance window; freeze nickname writes.',
        'Recheck schema/history/collation and every candidate against fresh data.',
        'Prepare narrowly scoped, reviewed changes by user ID; preserve all accounts and references.',
        'Review failed-history handling separately. This script does not repair or edit Flyway history.',
        'Apply original immutable V2 only after data/history prerequisites are approved and resolved.',
        'Validate unique enforcement and run a separately requested Full QA with a new Run ID.'
    )
    risks = @('No keeper policy has been approved.', 'Rename options may collide after the snapshot.', 'A new V3 cannot bypass a failed V2.', 'MariaDB DDL is not safely undone with a normal data transaction rollback.', 'A restore or Flyway history maintenance needs a separate approved operational plan.')
}
$target = [IO.Path]::GetFullPath($OutputPath)
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
$stream = [IO.File]::Open($target, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
try {
    $bytes = [Text.UTF8Encoding]::new($false).GetBytes(($plan | ConvertTo-Json -Depth 12))
    $stream.Write($bytes, 0, $bytes.Length)
} finally { $stream.Dispose() }
Write-Output "Dry-run alternatives prepared; no database connection or apply action: $target"
