param(
    [Parameter(Mandatory = $true)]
    [string]$MachineId,

    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[A-Za-z0-9_-]{1,64}$')]
    [string]$RestaurantCode,

    [Parameter(Mandatory = $true)]
    [string]$ExpiresOn,

    [string]$PrivateKeyPath = (Join-Path $env:LOCALAPPDATA 'RestaurantPOS-Licensing\private-key.xml')
)

$ErrorActionPreference = 'Stop'

if ($MachineId -notmatch '^[A-Fa-f0-9]{64}$') {
    throw 'MachineId must be the 64-character ID shown in the activation screen.'
}

$parsedExpiration = [datetime]::MinValue
if (-not [datetime]::TryParseExact(
        $ExpiresOn,
        'yyyy-MM-dd',
        [Globalization.CultureInfo]::InvariantCulture,
        [Globalization.DateTimeStyles]::None,
        [ref]$parsedExpiration)) {
    throw 'ExpiresOn must use YYYY-MM-DD format.'
}
if ($parsedExpiration.Date -lt [datetime]::Today) {
    throw 'ExpiresOn cannot be earlier than today.'
}

if (-not (Test-Path -LiteralPath $PrivateKeyPath -PathType Leaf)) {
    throw "Private signing key not found: $PrivateKeyPath"
}

$payload = [ordered]@{
    version    = '1'
    mid        = $MachineId.ToUpperInvariant()
    restaurant = $RestaurantCode
    expires    = $parsedExpiration.ToString('yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture)
} | ConvertTo-Json -Compress

$utf8 = New-Object System.Text.UTF8Encoding($false)
$payloadBytes = $utf8.GetBytes($payload)
$rsa = New-Object System.Security.Cryptography.RSACryptoServiceProvider
try {
    $rsa.PersistKeyInCsp = $false
    $rsa.FromXmlString([IO.File]::ReadAllText($PrivateKeyPath))
    $signature = $rsa.SignData($payloadBytes, 'SHA256')
} finally {
    $rsa.Dispose()
}

$toBase64Url = {
    param([byte[]]$Bytes)
    [Convert]::ToBase64String($Bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

$licenseCode = (& $toBase64Url $payloadBytes) + '.' + (& $toBase64Url $signature)
Write-Output ''
Write-Output "Restaurant: $RestaurantCode"
Write-Output "Expires:    $($parsedExpiration.ToString('yyyy-MM-dd'))"
Write-Output 'License code:'
Write-Output $licenseCode
