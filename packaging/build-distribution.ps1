param(
    [string]$OutputDirectory = (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist')
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$releaseName = 'RestaurantPOS-Installer-{0}.zip' -f (Get-Date -Format 'yyyyMMdd-HHmmss')
$stageRoot = Join-Path $env:TEMP ('RestaurantPOS-Release-' + [Guid]::NewGuid().ToString('N'))
$filesRoot = Join-Path $stageRoot 'Files'

$excludedFiles = @(
    'alldata.json',
    'ngrok.exe',
    'RestaurantPOS_Server_NEW.exe',
    'activation_system.js',
    'auth-che0ck.js',
    'New Text Document.txt',
    'server_err.txt',
    'server_log.txt',
    'server_out.txt',
    'shutdown.log',
    'settings_dump.json',
    'pos_database.db',
    'pos_database.db-shm',
    'pos_database.db-wal',
    'pos_database_backup.db',
    'System_Backup_Latest.json',
    'activation.js',
    'license.js',
    'license-server.txt',
    'render.yaml'
)
$builtExecutablePaths = @(
    (Join-Path $projectRoot 'cpp_server\build-vs\Release\RestaurantPOS_Server.exe'),
    (Join-Path $projectRoot 'cpp_server\build\RestaurantPOS_Server.exe')
)
$latestSource = Get-ChildItem (Join-Path $projectRoot 'cpp_server\src'), (Join-Path $projectRoot 'cpp_server\include') -Recurse -File |
    Where-Object { $_.Extension -in @('.c', '.cpp', '.h') } |
    Sort-Object LastWriteTimeUtc -Descending |
    Select-Object -First 1
$builtExecutable = $builtExecutablePaths |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
    ForEach-Object { Get-Item -LiteralPath $_ } |
    Sort-Object LastWriteTimeUtc -Descending |
    Select-Object -First 1

if (-not $builtExecutable -or $builtExecutable.LastWriteTimeUtc -lt $latestSource.LastWriteTimeUtc) {
    throw 'The C++ server binary is missing or stale. Build cpp_server with the Windows Release preset before packaging.'
}

New-Item -ItemType Directory -Force -Path $filesRoot, $OutputDirectory | Out-Null
try {
    $runtimeExtensions = @('.html', '.css', '.js', '.png', '.jpg', '.jpeg', '.ico', '.mp3', '.woff', '.woff2')
    $runtimeJsonFiles = @('manifest.json', 'customer-manifest.json', 'client-release.flag')
    foreach ($file in Get-ChildItem -LiteralPath $projectRoot -Force -File) {
        if ($excludedFiles -contains $file.Name) { continue }
        if ($file.Name -like 'Msaber_Backup_*') { continue }
        if ($file.Name -like 'System_Backup_*') { continue }
        if ($file.Extension -in @('.db', '.sqlite', '.sqlite3', '.xml', '.pem', '.key', '.pfx', '.p12', '.log', '.tmp', '.bak', '.ps1', '.bat', '.vbs', '.lnk')) { continue }
        if ($file.Name -in @('public_menu_server.js', 'app.js.map', 'activation.js', 'license.js', 'public-menu-server.js', 'activation_system.js', 'auth-che0ck.js')) { continue }
        if ($file.Extension -in $runtimeExtensions -or
            $file.Name -in $runtimeJsonFiles -or
            ($file.Name -eq 'RestaurantPOS_Server.exe' -and $builtExecutable)) {
            if ($file.Name -eq 'RestaurantPOS_Server.exe' -and $builtExecutable) {
                Copy-Item -LiteralPath $builtExecutable.FullName -Destination (Join-Path $filesRoot $file.Name)
            } else {
                Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $filesRoot $file.Name)
            }
        }
    }
    Set-Content -LiteralPath (Join-Path $filesRoot 'client-release.flag') `
        -Value 'restaurant-pos-client-release-v1' -Encoding ASCII
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Run_RestaurantPOS.bat') `
        -Destination (Join-Path $filesRoot 'Run_RestaurantPOS.bat')
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Run_RestaurantPOS.vbs') `
        -Destination (Join-Path $filesRoot 'Run_RestaurantPOS.vbs')
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Enable-RestaurantPOS-TailscaleFirewall.ps1') `
        -Destination (Join-Path $filesRoot 'Enable-RestaurantPOS-TailscaleFirewall.ps1')

    $fontDirectory = Join-Path $projectRoot 'lib'
    if (Test-Path -LiteralPath $fontDirectory -PathType Container) {
        $assets = @(Get-ChildItem -LiteralPath $fontDirectory -File -Recurse |
            Where-Object { $_.Name -ne 'activation_system.js' })
        $collisions = @($assets | Where-Object { Test-Path -LiteralPath (Join-Path $filesRoot $_.Name) })
        if ($collisions.Count -gt 0) {
            throw ('Flattening lib would overwrite files: ' + (($collisions | ForEach-Object Name) -join ', '))
        }
        foreach ($asset in $assets) {
            Copy-Item -LiteralPath $asset.FullName -Destination (Join-Path $filesRoot $asset.Name)
        }
    }

    $assetReplacements = @(
        @('lib/fontawesome/css/all.min.css', 'all.min.css'),
        @('lib/google-fonts/cairo.css', 'cairo.css'),
        @('lib/chartjs/chart.umd.min.js', 'chart.umd.min.js'),
        @('lib/fontawesome.min.css', 'all.min.css'),
        @('lib\fontawesome\css\all.min.css', 'all.min.css'),
        @('lib\google-fonts\cairo.css', 'cairo.css'),
        @('lib\chartjs\chart.umd.min.js', 'chart.umd.min.js'),
        @('lib\fontawesome.min.css', 'all.min.css'),
        @('../webfonts/', '')
    )
    $textFiles = Get-ChildItem -LiteralPath $filesRoot -File -Recurse |
        Where-Object { $_.Extension -in @('.html', '.css', '.js') }
    foreach ($file in $textFiles) {
        $text = [IO.File]::ReadAllText($file.FullName)
        $updated = [regex]::Replace($text, '<script\s+src="(?:\./)?(?:activation|license)\.js"></script>\s*', '')
        foreach ($replacement in $assetReplacements) {
            $updated = $updated.Replace($replacement[0], $replacement[1])
        }
        if ($updated -cne $text) {
            [IO.File]::WriteAllText($file.FullName, $updated, (New-Object System.Text.UTF8Encoding($false)))
        }
    }

    $requiredFiles = @('RestaurantPOS_Server.exe', 'Run_RestaurantPOS.bat', 'Run_RestaurantPOS.vbs', 'Enable-RestaurantPOS-TailscaleFirewall.ps1', 'client-release.flag', 'login.html', 'api.js', 'mobile-fixes.css', 'POS.ico', 'all.min.css', 'cairo.css', 'chart.umd.min.js', 'fa-brands-400.woff2', 'fa-regular-400.woff2', 'fa-solid-900.woff2')
    foreach ($requiredFile in $requiredFiles) {
        if (-not (Test-Path -LiteralPath (Join-Path $filesRoot $requiredFile) -PathType Leaf)) {
            throw "Required runtime file is missing: $requiredFile"
        }
    }
    if (Get-ChildItem -LiteralPath $filesRoot -Filter 'pos_database.db*' -File) {
        throw 'A development database was included in the release staging directory.'
    }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Install-RestaurantPOS.ps1') -Destination $stageRoot
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Install_RestaurantPOS.bat') -Destination $stageRoot
    $instructions = @'
تثبيت نظام المطعم
=================

1. فك ضغط ملف الحزمة بالكامل في مجلد على جهاز المطعم.
2. لتشغيل النظام من دون نافذة أوامر افتح Run_RestaurantPOS.vbs داخل مجلد Files. ملف Run_RestaurantPOS.bat متاح أيضًا لكنه قد يُظهر نافذة أوامر لحظية.
3. اختيارياً، شغّل Install_RestaurantPOS.bat للتثبيت ووافق على رسالة صلاحيات Windows؛ بعد التثبيت افتح Run_RestaurantPOS.vbs من Program Files\RestaurantPOS.
4. شاشة تفعيل الجهاز غير مطلوبة في هذه النسخة. شغّل النظام مباشرة بعد التثبيت.

عند التشغيل مباشرة من مجلد Files، تُحفظ قاعدة البيانات والنسخ الاحتياطية
مباشرة داخل Files؛ سيظهر ملف System_Backup_Latest.json بعد أول عملية نسخ.
عند اختيار التثبيت، تُحفظ قاعدة البيانات والنسخ الاحتياطية مباشرة في
C:\ProgramData\RestaurantPOS\Data. لا تنسخ قاعدة بيانات مطعم إلى مطعم آخر.
احتفظ بنسخة احتياطية من مجلد البيانات قبل إعادة تثبيت Windows أو نقل الجهاز.

عند فتح الموقع من Vercel أو فتح HTML مباشرة، اختر مجلد Files عند أول حفظ
للسماح للمتصفح بكتابة System_Backup_Latest.json مباشرة في المجلد نفسه.
النسخ التلقائي حسب المدة يعمل ما دامت صفحة النظام مفتوحة في المتصفح؛ البيانات
المحفوظة هي بيانات هذا المتصفح فقط ولا تتصل بقاعدة POS على جهاز المطعم.

تتضمن الحزمة ملفات الواجهة التي يحتاجها البرنامج للتشغيل مباشرة داخل Files من
دون مجلدات فرعية؛ ملفات C++ ومجلد البناء وقاعدة بيانات التطوير والمفاتيح
الخاصة غير مضمنة. استخدم Run_RestaurantPOS.vbs لتشغيل النظام دون إظهار نافذة
الأوامر.

الوصول الخاص من الهاتف بدون اشتراك استضافة
------------------------------------------
- ثبّت Tailscale على جهاز النظام والهاتف، وسجّل الجهازين في الحساب الشخصي نفسه.
- شغّل Run_RestaurantPOS.bat. عند اتصال Tailscale، افتح من الهاتف
  http://<عنوان-Tailscale>:3001/login.html. العنوان يطبعه ملف التشغيل.
- أول مرة فقط: شغّل Enable-RestaurantPOS-TailscaleFirewall.ps1 كمسؤول.
  القاعدة تسمح بالاتصال من عناوين Tailscale الخاصة فقط.
- لا تفتح المنفذ في الراوتر ولا تشارك حساب Tailscale مع أشخاص غير موثوقين.
- يجب أن يبقى جهاز النظام متصلًا بالإنترنت ومشغّلًا. قاعدة البيانات والنسخ
  الاحتياطية تبقى على جهاز النظام، ولا تُرفع إلى GitHub أو Vercel.
- هذا الإعداد لا يفرض رسوم استضافة شهرية؛ الوصول يعتمد على توفر الإنترنت
  وخدمة Tailscale المجانية وشبكتك الخاصة.
'@
    Set-Content -LiteralPath (Join-Path $stageRoot 'اقرأني-قبل-التثبيت.txt') -Value $instructions -Encoding UTF8

    $archive = Join-Path $OutputDirectory $releaseName
    Compress-Archive -Path (Join-Path $stageRoot '*') -DestinationPath $archive -CompressionLevel Optimal
    Write-Output "Distribution package created: $archive"
} finally {
    if (Test-Path -LiteralPath $stageRoot -PathType Container) {
        Remove-Item -LiteralPath $stageRoot -Recurse -Force
    }
}
