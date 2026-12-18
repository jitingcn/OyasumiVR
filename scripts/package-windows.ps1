#Requires -Version 5.1
<#
.SYNOPSIS
    Builds and stages the OyasumiVR NSH 0.10.1 Windows distribution directory.
.DESCRIPTION
    Compiles the preserved Rust security sidecars (elevated sidecar and privileged
    launcher), builds the windowless VR overlay JS bundle, packages the NSH 0.10.1
    desktop binary for Windows, and stages the complete packaged NSH app directory,
    required native DLLs, overlay bundle, resources, and sidecars into their
    runtime-expected locations.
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

if (-not $env:PROTOC -and -not (Get-Command protoc.exe -ErrorAction SilentlyContinue)) {
    $FindVendoredProtoc = {
        Get-ChildItem -Path "$env:USERPROFILE\.cargo\registry\src" `
            -Filter "protoc.exe" -Recurse -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -like "*protoc-bin-vendored-win32*" } |
            Select-Object -First 1
    }
    $VendoredProtoc = & $FindVendoredProtoc
    if (-not $VendoredProtoc) {
        Write-Host "== Fetching workspace crates to obtain vendored protoc.exe =="
        cargo.exe fetch --manifest-path Cargo.toml
        if ($LASTEXITCODE -ne 0) { throw "cargo fetch failed while locating vendored protoc.exe" }
        $VendoredProtoc = & $FindVendoredProtoc
    }
    if ($VendoredProtoc) {
        $env:PROTOC = $VendoredProtoc.FullName
    } elseif (-not $SkipSidecars) {
        throw "protoc.exe not found on PATH and vendored protoc.exe could not be located"
    }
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

$PkgOut = Join-Path $RepoRoot "target\nsh-windows-pkg"
if (Test-Path $PkgOut) {
    Remove-Item -Path $PkgOut -Recurse -Force
}

Write-Host "== Packaging NSH 0.10.1 Windows application =="
& $NshExe package . --target windows --out $PkgOut
if ($LASTEXITCODE -ne 0) { throw "nsh package --target windows failed" }

$AppBundleDir = Join-Path $PkgOut "OyasumiVR"
if (-not (Test-Path (Join-Path $AppBundleDir "OyasumiVR.exe"))) {
    throw "Expected packaged app directory at $AppBundleDir"
}

$StageDir = Join-Path $RepoRoot $OutDir
if (Test-Path $StageDir) {
    Remove-Item -Path $StageDir -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $StageDir | Out-Null

Write-Host "== Staging complete NSH app directory, DLLs, overlay bundle, and resources =="
Copy-Item (Join-Path $AppBundleDir "*") -Destination $StageDir -Recurse -Force
Copy-Item (Join-Path $RepoRoot "target\overlay-ui\bundle.js") (Join-Path $StageDir "overlay.js") -Force

foreach ($dll in @("resources\openvr_api.dll", "resources\steam_api64.dll")) {
    $src = Join-Path $RepoRoot $dll
    if (Test-Path $src) {
        Copy-Item $src -Destination $StageDir -Force
    }
}

$ResourcesDest = Join-Path $StageDir "resources"
New-Item -ItemType Directory -Force -Path $ResourcesDest | Out-Null
if (Test-Path (Join-Path $RepoRoot "resources")) {
    Copy-Item (Join-Path $RepoRoot "resources\*") -Destination $ResourcesDest -Recurse -Force
}

$IconSrc = Join-Path $RepoRoot "assets\icon.png"
if (Test-Path $IconSrc) {
    Copy-Item $IconSrc -Destination (Join-Path $ResourcesDest "icon.png") -Force
}

if (-not $SkipSidecars) {
    $SidecarDir = Join-Path $ResourcesDest "elevated-sidecar"
    $LauncherDir = Join-Path $ResourcesDest "privileged-launcher"
    New-Item -ItemType Directory -Force -Path $SidecarDir, $LauncherDir | Out-Null

    $SidecarExe = Join-Path $RepoRoot "src-elevated-sidecar\target\release\oyasumivr-elevated-sidecar.exe"
    $SidecarSig = "$SidecarExe.minisig"
    $LauncherExe = Join-Path $RepoRoot "src-privileged-launcher\target\release\oyasumivr-privileged-launcher.exe"

    if (Test-Path $SidecarExe) { Copy-Item $SidecarExe -Destination $SidecarDir -Force }
    if ($env:TAURI_SIGNING_PRIVATE_KEY -and (Test-Path $SidecarExe) -and -not (Test-Path $SidecarSig)) {
        Write-Host "== Signing elevated sidecar with tools/sign-elevated-sidecar =="
        cargo.exe run --release --manifest-path tools\sign-elevated-sidecar\Cargo.toml -- $SidecarExe
        if ($LASTEXITCODE -ne 0) { throw "sign-elevated-sidecar failed" }
    }
    if (Test-Path $SidecarSig) {
        Copy-Item $SidecarSig -Destination $SidecarDir -Force
    } else {
        Write-Warning "No .minisig signature beside elevated sidecar. Signed release builds require TAURI_SIGNING_PRIVATE_KEY."
    }
    if (Test-Path $LauncherExe) { Copy-Item $LauncherExe -Destination $LauncherDir -Force }
}

Write-Host "== Staged Windows distribution in $StageDir =="
Get-ChildItem -Path $StageDir | Select-Object Mode, Name, Length | Format-Table -AutoSize
