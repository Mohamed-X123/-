[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
$targetB64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes('كاش'))
$target = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($targetB64))
Write-Host "Target is: [$target]"
$installed = [System.Drawing.Printing.PrinterSettings]::InstalledPrinters
Write-Host "Installed Printers:"
foreach ($p in $installed) {
    Write-Host "  [$p] (Length: $($p.Length))"
    for ($i = 0; $i -lt $p.Length; $i++) {
        Write-Host "    char $i : $([int][char]$p[$i]) '$($p[$i])'"
    }
}
Write-Host "Target chars:"
for ($i = 0; $i -lt $target.Length; $i++) {
    Write-Host "  char $i : $([int][char]$target[$i]) '$($target[$i])'"
}
$found = $installed | Where-Object { $_ -eq $target }
Write-Host "Found with -eq: [$found]"
$orig = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName
Write-Host "Default Printer: [$orig]"
