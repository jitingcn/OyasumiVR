#Requires -Version 5.1
<#
.SYNOPSIS
    Builds and stages the OyasumiVR NSH 0.10.1 Windows distribution directory.
.DESCRIPTION
    Compiles the preserved Rust security sidecars (elevated sidecar and privileged
    launcher), builds the windowless VR overlay JS bundle, packages the NSH 0.10.1
    desktop binary for Windows, and stages required native DLLs and resources beside
    the packaged executable.
#>
[CmdletBinding()]
param(
    [string]$OutDir = "dist\windows",
    [switch]$SkipSidecars
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $RepoRoot

$NshExe = if (Get-Command nsh.exe -ErrorAction SilentlyContinue) {
    "nsh.exe"
} elseif (Test-Path "$env:USERPROFILE\.nsh\bin\nsh\bin\nsh.exe") {
    "$env:USERPROFILE\.nsh\bin\nsh\bin\nsh.exe"
} else {
    throw "nsh.exe not found in PATH or %USERPROFILE%\.nsh\bin\nsh\bin"
}

Write-Host "== Building VR Overlay JS bundle =="
& $NshExe build crates\oyasumi-vr-overlay\ui --out target\overlay-ui
if ($LASTEXITCODE -ne 0) { throw "VR overlay UI build failed" }

if (-not $SkipSidecars) {
    Write-Host "== Building preserved Rust sidecars =="
    cargo.exe build --release --manifest-path src-elevated-sidecar\Cargo.toml
    if ($LASTEXITCODE -ne 0) { throw "src-elevated-sidecar build failed" }

    cargo.exe build --release --manifest-path src-privileged-launcher\Cargo.toml
    if ($LASTEXITCODE -ne 0) { throw "src-privileged-launcher build failed" }
}

Write-Host "== Packaging NSH 0.10.1 Windows application =="
& $NshExe package . --target windows
if ($LASTEXITCODE -ne 0) { throw "nsh package --target windows failed" }

$StageDir = Join-Path $RepoRoot $OutDir
New-Item -ItemType Directory -Force -Path $StageDir | Out-Null

# Locate packaged NSH executable output
$PackagedCandidates = @(
    (Join-Path $RepoRoot ".nsh\out"),
    (Join-Path $RepoRoot "dist"),
    (Join-Path $RepoRoot "target\nsh"),
    (Join-Path $RepoRoot ".nsh\dist")
)
foreach ($candidate in $PackagedCandidates) {
    if (Test-Path $candidate) {
        Get-ChildItem -Path $candidate -Filter "*.exe" -Recurse -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -notlike "$StageDir*" } |
            ForEach-Object { Copy-Item $_.FullName -Destination $StageDir -Force }
    }
}

Write-Host "== Staging runtime DLLs, overlay bundle, resources, and sidecars =="
Copy-Item (Join-Path $RepoRoot "target\overlay-ui\bundle.js") (Join-Path $StageDir "overlay.js") -Force

foreach ($dll in @("resources\openvr_api.dll", "resources\steam_api64.dll")) {
    $src = Join-Path $RepoRoot $dll
    if (Test-Path $src) {
        Copy-Item $src -Destination $StageDir -Force
    }
}

$ResourcesDest = Join-Path $StageDir "resources"
if (Test-Path (Join-Path $RepoRoot "resources")) {
    Copy-Item (Join-Path $RepoRoot "resources") -Destination $ResourcesDest -Recurse -Force
}

$IconSrc = Join-Path $RepoRoot "assets\icon.png"
if (Test-Path $IconSrc) {
    New-Item -ItemType Directory -Force -Path $ResourcesDest | Out-Null
    Copy-Item $IconSrc -Destination (Join-Path $ResourcesDest "icon.png") -Force
}

if (-not $SkipSidecars) {
    $SidecarExe = Join-Path $RepoRoot "src-elevated-sidecar\target\release\oyasumivr-elevated-sidecar.exe"
    $LauncherExe = Join-Path $RepoRoot "src-privileged-launcher\target\release\oyasumivr-privileged-launcher.exe"
    if (Test-Path $SidecarExe) { Copy-Item $SidecarExe -Destination $StageDir -Force }
    if (Test-Path $LauncherExe) { Copy-Item $LauncherExe -Destination $StageDir -Force }
}

Write-Host "== Staged Windows distribution in $StageDir =="
Get-ChildItem -Path $StageDir | Select-Object Name, Length | Format-Table -AutoSize
