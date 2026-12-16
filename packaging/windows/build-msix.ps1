#Requires -Version 5
<#
.SYNOPSIS
    Builds the Microsoft Store MSIX package for FiveQThoughts from build\app\.

.PARAMETER IdentityName
    Package/Identity/Name from Microsoft Partner Center (default: DLSSoftwareBeratungGmbH.FiveQThoughts).

.PARAMETER SelfSign
    Creates a local self-signed certificate matching the manifest Publisher and signs the MSIX
    for local testing (Add-AppxPackage). Do NOT set for Partner Center uploads.

.PARAMETER SkipAppBuild
    Reuses existing build\app\ output instead of running build.ps1 first.
#>
param(
    [string]$IdentityName = "DLSSoftwareBeratungGmbH.FiveQThoughts",
    [switch]$SelfSign,
    [switch]$SkipAppBuild
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root       = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$BuildApp   = Join-Path $Root "build\app"
$DistDir    = Join-Path $Root "dist"
$MsixDir    = Join-Path $PSScriptRoot "msix"
$StagingDir = Join-Path $Root "build\msix-staging"
$IconPath   = Join-Path $Root "native\windows\FiveQThoughts.ico"

$RawVersion = (Get-Content (Join-Path $Root "VERSION") -Raw).Trim()
$Parts      = $RawVersion.Split('.')
while ($Parts.Count -lt 4) { $Parts += '0' }
$MsixVersion = ($Parts[0..3] -join '.')

Write-Host "`n=== FiveQThoughts MSIX Build v$MsixVersion ===" -ForegroundColor Cyan

# Locate Windows SDK makeappx.exe / signtool.exe
$SdkBin = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin\10.*" -Directory -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending |
    Where-Object { Test-Path (Join-Path $_.FullName "x64\makeappx.exe") } |
    Select-Object -First 1 -ExpandProperty FullName
if (-not $SdkBin) { throw "Windows SDK (makeappx.exe) not found." }
$MakeAppx = Join-Path $SdkBin "x64\makeappx.exe"
$SignTool = Join-Path $SdkBin "x64\signtool.exe"

if (-not $SkipAppBuild -or -not (Test-Path (Join-Path $BuildApp "FiveQThoughts.exe"))) {
    Write-Host "[1/3] Building FiveQThoughts app..." -ForegroundColor Yellow
    & powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "build.ps1") -SkipInstaller
    if ($LASTEXITCODE -ne 0) { throw "App build failed." }
}

Write-Host "[2/3] Preparing MSIX staging and Store icon assets..." -ForegroundColor Yellow
if (Test-Path $StagingDir) { Remove-Item -Recurse -Force $StagingDir }
New-Item -ItemType Directory -Force -Path $StagingDir, (Join-Path $StagingDir "Assets"), $DistDir | Out-Null

Copy-Item (Join-Path $BuildApp "*") $StagingDir -Recurse -Force

# Generate required Store PNG assets from the largest embedded PNG in FiveQThoughts.ico
Add-Type -AssemblyName System.Drawing
$icoBytes = [System.IO.File]::ReadAllBytes($IconPath)
$count = [BitConverter]::ToUInt16($icoBytes, 4)
$bestLen = 0; $bestOff = 0
for ($i = 0; $i -lt $count; $i++) {
    $entryOff = 6 + ($i * 16)
    $imgSize  = [BitConverter]::ToInt32($icoBytes, $entryOff + 8)
    $imgOff   = [BitConverter]::ToInt32($icoBytes, $entryOff + 12)
    # Check PNG magic header (89 50 4E 47)
    if ($imgSize -gt $bestLen -and $icoBytes[$imgOff] -eq 0x89 -and $icoBytes[$imgOff + 1] -eq 0x50) {
        $bestLen = $imgSize
        $bestOff = $imgOff
    }
}
if ($bestLen -gt 0) {
    $ms = New-Object System.IO.MemoryStream($icoBytes, $bestOff, $bestLen)
    $srcBmp = New-Object System.Drawing.Bitmap($ms)
} else {
    $icon = New-Object System.Drawing.Icon($IconPath, 48, 48)
    $srcBmp = $icon.ToBitmap()
    $icon.Dispose()
}

function Save-Asset([string]$Name, [int]$W, [int]$H) {
    $bmp = New-Object System.Drawing.Bitmap($W, $H, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $side = [Math]::Min($W, $H)
    $pad  = [int]([Math]::Round($side * 0.08))
    $draw = $side - 2 * $pad
    $x = [int](($W - $draw) / 2)
    $y = [int](($H - $draw) / 2)
    $g.DrawImage($srcBmp, $x, $y, $draw, $draw)
    $g.Dispose()
    $bmp.Save((Join-Path $StagingDir "Assets\$Name"), [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
}

Save-Asset "StoreLogo.png"        50  50
Save-Asset "Square44x44Logo.png"  44  44
Save-Asset "Square150x150Logo.png" 150 150
Save-Asset "Wide310x150Logo.png"  310 150
Save-Asset "LargeTile.png"        310 310
$srcBmp.Dispose()

$ManifestRaw = Get-Content (Join-Path $MsixDir "AppxManifest.xml") -Raw -Encoding UTF8
$ManifestOut = $ManifestRaw.Replace("__VERSION__", $MsixVersion).Replace("__IDENTITY_NAME__", $IdentityName)
[System.IO.File]::WriteAllText((Join-Path $StagingDir "AppxManifest.xml"), $ManifestOut, (New-Object System.Text.UTF8Encoding($false)))

Write-Host "[3/3] Packing MSIX with makeappx.exe..." -ForegroundColor Yellow
$OutMsix = Join-Path $DistDir "FiveQThoughts-$RawVersion-x64.msix"
if (Test-Path $OutMsix) { Remove-Item -Force $OutMsix }
& $MakeAppx pack /d $StagingDir /p $OutMsix /o
if ($LASTEXITCODE -ne 0) { throw "makeappx pack failed." }

if ($SelfSign) {
    $Publisher = "CN=59CD9267-1785-420B-87A0-6341E34851B2"
    $cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Subject -eq $Publisher } | Select-Object -First 1
    if (-not $cert) {
        $cert = New-SelfSignedCertificate -Type Custom -Subject $Publisher -KeyUsage DigitalSignature `
            -FriendlyName "FiveQThoughts Local Dev Cert" -CertStoreLocation "Cert:\CurrentUser\My" `
            -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
    }
    & $SignTool sign /fd SHA256 /sha1 $cert.Thumbprint $OutMsix
    if ($LASTEXITCODE -ne 0) { throw "signtool failed." }
}

Write-Host "`nDone: $OutMsix" -ForegroundColor Green
