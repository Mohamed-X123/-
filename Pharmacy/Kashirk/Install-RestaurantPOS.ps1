$ErrorActionPreference = 'Stop'

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $arguments = '-NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $PSCommandPath
    $elevated = Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -Verb RunAs -Wait -PassThru
    exit $elevated.ExitCode
}

$sourceFiles = Join-Path $PSScriptRoot 'Files'
$serverExecutable = Join-Path $sourceFiles 'RestaurantPOS_Server.exe'
if (-not (Test-Path -LiteralPath $serverExecutable -PathType Leaf)) {
    throw 'ملفات البرنامج غير مكتملة. أعد فك ضغط حزمة التثبيت كاملة.'
}

$installDirectory = Join-Path $env:ProgramFiles 'RestaurantPOS'
$dataDirectory = Join-Path $env:ProgramData 'RestaurantPOS\Data'

New-Item -ItemType Directory -Force -Path $installDirectory, $dataDirectory | Out-Null
Copy-Item -Path (Join-Path $sourceFiles '*') -Destination $installDirectory -Recurse -Force

& "$env:SystemRoot\System32\icacls.exe" $dataDirectory '/grant' '*S-1-5-32-545:(OI)(CI)M' '/T' '/C' | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw 'تعذر ضبط صلاحيات مجلد بيانات النظام.'
}

Write-Host 'تم تثبيت النظام بنجاح.'
Write-Host "ملف تشغيل النظام بدون نافذة أوامر: $(Join-Path $installDirectory 'Run_RestaurantPOS.vbs')"
Write-Host "قاعدة بيانات هذا الجهاز: $dataDirectory"
Write-Host "النسخ الاحتياطية: $dataDirectory"
Write-Host 'بيانات المطعم محفوظة خارج مجلد البرنامج ولا تُستبدل عند تحديث ملفات التشغيل.'
Write-Host 'لتشغيل النظام بدون نافذة أوامر افتح Run_RestaurantPOS.vbs. ملف BAT قد يُظهر نافذة أوامر لحظية.'

$launch = Read-Host 'هل تريد تشغيل النظام الآن؟ (Y/N)'
if ($launch -eq 'Y' -or $launch -eq 'y' -or $launch -eq 'Yes' -or $launch -eq 'yes') {
    Start-Process -FilePath (Join-Path $installDirectory 'Run_RestaurantPOS.vbs') -WorkingDirectory $installDirectory
}
