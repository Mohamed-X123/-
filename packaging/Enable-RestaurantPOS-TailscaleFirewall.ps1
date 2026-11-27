$ErrorActionPreference = 'Stop'

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Open PowerShell as administrator, then run this script again.'
}

$tailscaleCandidates = @(
    (Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Tailscale\tailscale.exe')
)
$tailscale = $tailscaleCandidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $tailscale) {
    throw 'Install and sign in to Tailscale on this computer before enabling private access.'
}

$addresses = @(& $tailscale ip -4)
if ($LASTEXITCODE -ne 0 -or $addresses.Count -eq 0) {
    throw 'Tailscale is not connected. Sign in, then run this script again.'
}

$address = [Net.IPAddress]::Parse($addresses[0].Trim())
$bytes = $address.GetAddressBytes()
if ($bytes.Length -ne 4 -or $bytes[0] -ne 100 -or $bytes[1] -lt 64 -or $bytes[1] -gt 127) {
    throw 'Tailscale returned an address outside its private IPv4 range.'
}

$ruleName = 'RestaurantPOS-Tailscale-3001'
Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule `
    -Name $ruleName `
    -DisplayName 'RestaurantPOS private Tailscale access' `
    -Direction Inbound `
    -Action Allow `
    -Protocol TCP `
    -LocalAddress $address.IPAddressToString `
    -LocalPort 3001 `
    -RemoteAddress '100.64.0.0/10' `
    -Profile Any | Out-Null

Write-Output "Private RestaurantPOS access enabled for Tailscale address $($address.IPAddressToString):3001."
