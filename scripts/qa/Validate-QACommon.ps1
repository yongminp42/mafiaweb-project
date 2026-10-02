param(
    [Parameter(Mandatory = $true)][string]$ProjectPath,
    [Parameter(Mandatory = $true)][string]$ArtifactDirectory,
    [Parameter(Mandatory = $true)][string]$RunId
)

$ErrorActionPreference = 'Stop'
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
Import-Module $modulePath -Force

$unicodeDirectory = Join-Path $ArtifactDirectory 'PowerShell QA 한글 경로 with spaces'
New-Item -ItemType Directory -Force -Path $unicodeDirectory | Out-Null
$generatedScriptPath = Join-Path $unicodeDirectory 'UTF-8 BOM 확인 script.ps1'
$generatedScript = @'
param([Parameter(Mandatory = $true)][string]$OutputPath)
Write-Output "PowerShell 한국어·공백 경로 확인: $OutputPath"
Write-Output '인용부호 확인: "정상 처리"'
'@
$scriptWrite = Write-QAUtf8BomScript -Path $generatedScriptPath -Content $generatedScript
$scriptParse = Test-QAUtf8BomScript -Path $generatedScriptPath
$scriptOutput = @(& $generatedScriptPath -OutputPath $unicodeDirectory)
if (($scriptOutput -join "`n") -notmatch '한국어·공백 경로 확인' -or ($scriptOutput -join "`n") -notmatch '인용부호 확인: "정상 처리"') {
    throw "Generated Korean PowerShell script output was not decoded correctly: $($scriptOutput -join ' | ')"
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

$validation = [pscustomobject]@{
    Status = 'PASS'
    PowerShellVersion = $PSVersionTable.PSVersion.ToString()
    ModulePath = $modulePath
    ModuleBom = 'EF BB BF'
    ModuleParser = 'PASS'
    GeneratedScriptPath = $generatedScriptPath
    GeneratedScriptBom = $scriptWrite.Bom
    GeneratedScriptParser = $scriptParse.Parser
    KoreanOutput = ($scriptOutput -join "`n")
    WorkerProbe = $probe
}
$validationPath = Join-Path $unicodeDirectory ("powershell-validation-$RunId.json")
[System.IO.File]::WriteAllText(
    $validationPath,
    ($validation | ConvertTo-Json -Depth 10),
    (New-Object System.Text.UTF8Encoding($false))
)
Write-Output "PowerShell $($PSVersionTable.PSVersion) BOM/parser/한국어/worker-probe 검증: PASS"
Write-Output "Validation report: $validationPath"
