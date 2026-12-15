param([Parameter(Mandatory=$true)][ValidateSet('prepare','recover','verify')][string]$Phase)
$ErrorActionPreference='Stop'
$Root='C:\AI_MATCHLAB_REBOOT_TEST'
$Node='C:\Program Files\nodejs\node.exe'
$PackageRoot=Split-Path -Parent $PSScriptRoot
$Entry=Join-Path $PackageRoot 'tools\isolated-reboot-qualification.mjs'
$Boot=(Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime().ToString('o')
if (!(Test-Path -LiteralPath $Node -PathType Leaf)) { throw 'NODE_MISSING' }
$Manifest=Get-Content -LiteralPath (Join-Path $PackageRoot 'package-hashes.json') -Raw | ConvertFrom-Json
foreach($Item in $Manifest){
 $File=Join-Path $PackageRoot $Item.path
 if((Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash -ne $Item.sha256){throw 'PACKAGE_HASH_MISMATCH'}
}
$Result=& $Node $Entry $Phase $Root $Boot
if($LASTEXITCODE -ne 0){throw 'HARNESS_FAILED'}
$Result
if($Phase -eq 'prepare'){
 $Task='AI_MATCHLAB_ISOLATED_REBOOT_20261215'
 if(Get-ScheduledTask -TaskName $Task -ErrorAction SilentlyContinue){throw 'TASK_EXISTS'}
 $Action=New-ScheduledTaskAction -Execute 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe' -Argument ('-NoProfile -NonInteractive -File "'+$PSCommandPath+'" -Phase recover') 
 $Trigger=New-ScheduledTaskTrigger -AtStartup
 $Principal=New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
 $Settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
 Register-ScheduledTask -TaskName $Task -Action $Action -Trigger $Trigger -Principal $Principal -Settings $Settings -ErrorAction Stop | Out-Null
 Write-Output 'STARTUP_TASK_REGISTERED'
}
