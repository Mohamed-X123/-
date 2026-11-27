[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Robust Base64 Printer Resolution
$targetB64 = '2YPYp9i0'
$target = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($targetB64))
Write-Host "Target resolved to: [$target]"

$installed = [System.Drawing.Printing.PrinterSettings]::InstalledPrinters
Write-Host "Installed Printers count: $($installed.Count)"
foreach ($pr in $installed) {
    Write-Host "Checking installed printer: [$pr] vs target: [$target]"
    if ($pr -eq $target) { Write-Host "MATCH with -eq!" }
}

$found = $installed | Where-Object { $_ -eq $target }
Write-Host "1. Found with -eq: [$found]"

if (-not $found) { 
    $found = $installed | Where-Object { $_.Trim().ToLower() -eq $target.Trim().ToLower() } 
    Write-Host "2. Found with Trim.ToLower: [$found]"
}
if (-not $found) { 
    $found = $installed | Where-Object { $_ -like ('*' + $target + '*') -or $target -like ('*' + $_ + '*') } | Select-Object -First 1 
    Write-Host "3. Found with -like: [$found]"
}
if (-not $found) {
  $isKitchenReq = ($target -match 'مطبخ|kitchen|cook')
  Write-Host "isKitchenReq: $isKitchenReq"
  if ($isKitchenReq) {
    $found = $installed | Where-Object { $_ -match 'مطبخ|kitchen' } | Select-Object -First 1
  } else {
    $winDef = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName
    Write-Host "winDef: [$winDef]"
    if ($winDef -and $winDef -notmatch 'مطبخ|kitchen') { $found = $winDef }
    if (-not $found) { $found = $installed | Where-Object { $_ -notmatch 'مطبخ|kitchen|PDF|XPS|Fax' } | Select-Object -First 1 }
  }
}
Write-Host "Final Found before default: [$found]"
if (-not $found) { $found = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName }
Write-Host "Final Found: [$found]"

$orig = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName
Write-Host "Original default printer: [$orig]"
Write-Host "Will swap: $(($orig -and $orig -ne $found))"
