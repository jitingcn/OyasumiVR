#Requires -Version 5.1
<#
.SYNOPSIS
    Builds and packages the OyasumiVR NSH 0.10.1 Windows distribution, zip archive, and installer.
.DESCRIPTION
    Compiles the preserved Rust security sidecars (elevated sidecar and privileged
    launcher), builds the windowless VR overlay JS bundle, packages the NSH 0.10.1
    desktop binary for Windows into OutDir (default .nsh\out), stages required native
    DLLs, overlay bundle, resources, and sidecars directly into OutDir\OyasumiVR,
    rebuilds OyasumiVR.zip and OyasumiVR-setup.exe (via Inno Setup ISCC.exe), and
    verifies all required runtime files and archive entries.
#>
[CmdletBinding()]
param(
    [string]$OutDir = ".nsh\out",
    [ValidateSet("Dev", "Standalone", "Steam")]
    [string]$Flavour,
    [switch]$SkipSidecars
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $RepoRoot

if ($Flavour) {
    node scripts/set-flavour.js $Flavour
    if ($LASTEXITCODE -ne 0) { throw "Could not select $Flavour" }
}
$Flavour = (Get-Content -LiteralPath resources\build-flavour -Raw).Trim()
if ($Flavour -cnotin @("Dev", "Standalone", "Steam")) { throw "Invalid resources/build-flavour" }
$Shippable = $Flavour -ne "Dev"
if ($Shippable -and ($SkipSidecars -or [string]::IsNullOrWhiteSpace($env:TAURI_SIGNING_PRIVATE_KEY))) {
    throw "$Flavour requires signed sidecars. Set TAURI_SIGNING_PRIVATE_KEY and omit -SkipSidecars."
}
$Config = Get-Content -LiteralPath nsh.json -Raw | ConvertFrom-Json
if ($Flavour -eq "Standalone") {
    if ($Config.updater.github -cne "Raphiiko/OyasumiVR" -or [string]::IsNullOrWhiteSpace($Config.updater.publicKey)) {
        throw "Run scripts/set-flavour.js Standalone with NSH_UPDATE_PUBLIC_KEY set."
    }
} elseif ($Config.updater) {
    throw "Unexpected updater configuration for $Flavour. Run scripts/set-flavour.js $Flavour."
}
$AppKey = "steam.overlay.2538150-$($Flavour.ToUpperInvariant())"
$Manifest = Get-Content -LiteralPath resources\manifest.vrmanifest -Raw | ConvertFrom-Json
if ($Manifest.applications[0].app_key -cne $AppKey) { throw "OpenVR manifest does not match $Flavour" }
foreach ($profile in Get-ChildItem resources\input\default_*.json) {
    if ((Get-Content -LiteralPath $profile.FullName -Raw | ConvertFrom-Json).app_key -cne $AppKey) {
        throw "$profile does not match $Flavour"
    }
}
$UpdateArchive = "OyasumiVR-$($Config.version)-windows-x86_64.zip"

$DelayLoadArgs = @(
    "-C", "link-arg=/DELAYLOAD:steam_api64.dll",
    "-C", "link-arg=/DELAYLOAD:openvr_api.dll",
    "-C", "link-arg=delayimp.lib",
    "-C", "link-arg=/IGNORE:4199"
)
$DelayLoadFlags = $DelayLoadArgs -join " "
if (-not [string]::IsNullOrWhiteSpace($env:CARGO_ENCODED_RUSTFLAGS)) {
    if ($env:CARGO_ENCODED_RUSTFLAGS -notlike "*DELAYLOAD:steam_api64.dll*") {
        $sep = [char]0x1F
        $env:CARGO_ENCODED_RUSTFLAGS = "$($env:CARGO_ENCODED_RUSTFLAGS)$sep$($DelayLoadArgs -join $sep)"
    }
} elseif (-not [string]::IsNullOrWhiteSpace($env:RUSTFLAGS)) {
    if ($env:RUSTFLAGS -notlike "*DELAYLOAD:steam_api64.dll*") {
        $env:RUSTFLAGS = "$($env:RUSTFLAGS) $DelayLoadFlags"
    }
} elseif ([string]::IsNullOrWhiteSpace($env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS)) {
    $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS = $DelayLoadFlags
} elseif ($env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS -notlike "*DELAYLOAD:steam_api64.dll*") {
    $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS = "$($env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS) $DelayLoadFlags"
}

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

$StageRoot = if ([System.IO.Path]::IsPathRooted($OutDir)) {
    $OutDir
} else {
    Join-Path $RepoRoot $OutDir
}
New-Item -ItemType Directory -Force -Path $StageRoot | Out-Null
foreach ($ownedItem in @("OyasumiVR", "OyasumiVR.zip", $UpdateArchive, "OyasumiVR-setup.exe", "OyasumiVR.iss", "Output")) {
    $ownedPath = Join-Path $StageRoot $ownedItem
    if (Test-Path -LiteralPath $ownedPath) {
        Remove-Item -LiteralPath $ownedPath -Recurse -Force
    }
}

node scripts/prepare-steamvr-host.js
if ($LASTEXITCODE -ne 0) { throw "Could not prepare the NSH SteamVR renderer" }

Write-Host "== Packaging NSH 0.10.1 Windows application into $StageRoot =="
& $NshExe package . --target windows --out $StageRoot
if ($LASTEXITCODE -ne 0) { throw "nsh package --target windows failed" }

$ResolvedStageRoot = (Resolve-Path -LiteralPath $StageRoot).Path
$SetupExe = Join-Path $ResolvedStageRoot "OyasumiVR-setup.exe"
$UpdateZip = Join-Path $ResolvedStageRoot $UpdateArchive
if (Test-Path -LiteralPath $UpdateZip) {
    Remove-Item -LiteralPath $UpdateZip -Force
}
if (Test-Path -LiteralPath $SetupExe) {
    # Remove the pre-staging installer generated by `nsh package` so an installer
    # without bundled DLLs/resources can never survive if ISCC.exe is unavailable.
    Remove-Item -LiteralPath $SetupExe -Force
}
$AppDir = Join-Path $ResolvedStageRoot "OyasumiVR"
if (-not (Test-Path -LiteralPath (Join-Path $AppDir "OyasumiVR.exe") -PathType Leaf)) {
    throw "Expected packaged app directory at $AppDir"
}

Write-Host "== Staging DLLs, overlay bundle, resources, and sidecars into $AppDir =="
$OverlayBundleSrc = Join-Path $RepoRoot "target\overlay-ui\bundle.js"
if (-not (Test-Path -LiteralPath $OverlayBundleSrc -PathType Leaf)) {
    throw "Missing VR overlay bundle at $OverlayBundleSrc"
}
Copy-Item -LiteralPath $OverlayBundleSrc -Destination (Join-Path $AppDir "overlay.js") -Force

foreach ($dllRel in @("resources\openvr_api.dll", "resources\steam_api64.dll")) {
    $dllSrc = Join-Path $RepoRoot $dllRel
    if (-not (Test-Path -LiteralPath $dllSrc -PathType Leaf)) {
        throw "Required native DLL missing: $dllSrc"
    }
    Copy-Item -LiteralPath $dllSrc -Destination $AppDir -Force
}

$ResourcesDest = Join-Path $AppDir "resources"
New-Item -ItemType Directory -Force -Path $ResourcesDest | Out-Null
$ResourcesSrc = Join-Path $RepoRoot "resources"
if (Test-Path -LiteralPath $ResourcesSrc) {
    Get-ChildItem -LiteralPath $ResourcesSrc | Where-Object {
        $_.Name -notin @("elevated-sidecar", "privileged-launcher")
    } | Copy-Item -Destination $ResourcesDest -Recurse -Force
}

$IconSrc = Join-Path $RepoRoot "assets\icon.png"
if (Test-Path -LiteralPath $IconSrc -PathType Leaf) {
    Copy-Item -LiteralPath $IconSrc -Destination (Join-Path $ResourcesDest "icon.png") -Force
}

if (-not $SkipSidecars) {
    $SidecarDir = Join-Path $ResourcesDest "elevated-sidecar"
    $LauncherDir = Join-Path $ResourcesDest "privileged-launcher"
    New-Item -ItemType Directory -Force -Path $SidecarDir, $LauncherDir | Out-Null

    $SidecarSource = Join-Path $RepoRoot "src-elevated-sidecar\target\release\oyasumivr-elevated-sidecar.exe"
    $SidecarExe = Join-Path $SidecarDir "oyasumivr-elevated-sidecar.exe"
    $LauncherExe = Join-Path $RepoRoot "src-privileged-launcher\target\release\oyasumivr-privileged-launcher.exe"

    Copy-Item -LiteralPath $SidecarSource -Destination $SidecarExe -Force
    if ($Shippable -or $env:TAURI_SIGNING_PRIVATE_KEY) {
        Write-Host "== Signing staged elevated sidecar for $Flavour =="
        cargo.exe run --release --manifest-path tools\sign-elevated-sidecar\Cargo.toml -- `
            "--flavour=$Flavour" "--public-key=src-shared-rust/elevated-sidecar-signing.pub" $SidecarExe
        if ($LASTEXITCODE -ne 0) { throw "sign-elevated-sidecar failed" }
    }

    if (-not (Test-Path -LiteralPath $LauncherExe -PathType Leaf)) {
        throw "Missing privileged launcher binary: $LauncherExe"
    }
    Copy-Item -LiteralPath $LauncherExe -Destination $LauncherDir -Force
}

Write-Host "== Rebuilding OyasumiVR.zip from staged directory =="
$ZipPath = Join-Path $ResolvedStageRoot "OyasumiVR.zip"
if (Test-Path -LiteralPath $ZipPath) {
    Remove-Item -LiteralPath $ZipPath -Force
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory(
    (Resolve-Path -LiteralPath $AppDir).Path,
    $ZipPath,
    [System.IO.Compression.CompressionLevel]::Optimal,
    $true
)

$LegacyOutputDir = Join-Path $ResolvedStageRoot "Output"
if (Test-Path -LiteralPath $LegacyOutputDir) {
    Remove-Item -LiteralPath $LegacyOutputDir -Recurse -Force
}

$IsccExe = $null
$IsccCmd = Get-Command ISCC.exe -ErrorAction SilentlyContinue
if ($IsccCmd) {
    $IsccExe = $IsccCmd.Source
} else {
    foreach ($candidate in @(
        (Join-Path $env:LOCALAPPDATA "Programs\Inno Setup 6\ISCC.exe"),
        (Join-Path $env:USERPROFILE "AppData\Local\Programs\Inno Setup 6\ISCC.exe"),
        (Join-Path ${env:ProgramFiles(x86)} "Inno Setup 6\ISCC.exe"),
        (Join-Path $env:ProgramFiles "Inno Setup 6\ISCC.exe")
    )) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            $IsccExe = $candidate
            break
        }
    }
}

$IssPath = Join-Path $ResolvedStageRoot "OyasumiVR.iss"
if (-not $SkipSidecars) {
    if (-not (Select-String -LiteralPath $IssPath -Pattern '^PrivilegesRequired=lowest$' -Quiet)) {
        throw "Sidecar cleanup requires a per-user Inno Setup installer."
    }
    Add-Content -LiteralPath $IssPath -Encoding UTF8 -Value @'

[Code]
<event('CurUninstallStepChanged')>
procedure CleanupPrivilegedLauncher(Step: TUninstallStep);
var
  I, ExitCode: Integer;
  Sidecar: String;
begin
  if Step <> usUninstall then Exit;
  for I := 1 to ParamCount do
    if (CompareText(ParamStr(I), '/UPDATE') = 0) or
       (CompareText(ParamStr(I), '/REINSTALL') = 0) then Exit;
  Sidecar := ExpandConstant('{app}\resources\elevated-sidecar\oyasumivr-elevated-sidecar.exe');
  if not Exec(Sidecar, '--uninstall', '', SW_HIDE, ewWaitUntilTerminated, ExitCode) or
     (ExitCode <> 0) then
    Log(Format('Privileged launcher cleanup failed (%d)', [ExitCode]));
end;
'@
}
if ($IsccExe) {
    if (-not (Test-Path -LiteralPath $IssPath -PathType Leaf)) {
        throw "Expected Inno Setup script at $IssPath"
    }
    Write-Host "== Recompiling OyasumiVR-setup.exe with Inno Setup =="
    & $IsccExe "/O$ResolvedStageRoot" $IssPath
    if ($LASTEXITCODE -ne 0) { throw "ISCC.exe failed compiling $IssPath" }
} else {
    Write-Warning "ISCC.exe not found; OyasumiVR-setup.exe was omitted (pre-staging installer removed)."
}

Write-Host "== Verifying packaged files and archive entries =="
$RequiredFiles = @(
    "OyasumiVR.exe",
    "steam_api64.dll",
    "openvr_api.dll",
    "overlay.js",
    "resources\manifest.vrmanifest",
    "resources\input\action_manifest.json"
)
if (-not $SkipSidecars) {
    $RequiredFiles += @(
        "resources\elevated-sidecar\oyasumivr-elevated-sidecar.exe",
        "resources\privileged-launcher\oyasumivr-privileged-launcher.exe"
    )
}
if ($Shippable) {
    $RequiredFiles += "resources\elevated-sidecar\oyasumivr-elevated-sidecar.exe.minisig"
}
foreach ($rel in $RequiredFiles) {
    $full = Join-Path $AppDir $rel
    if (-not (Test-Path -LiteralPath $full -PathType Leaf) -or (Get-Item -LiteralPath $full).Length -le 0) {
        throw "Verification failed: missing or empty packaged file $full"
    }
}

$RequiredZipEntries = $RequiredFiles | ForEach-Object { "OyasumiVR/" + $_.Replace('\', '/') }
$Archive = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
try {
    $EntrySet = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
    foreach ($entry in $Archive.Entries) {
        [void]$EntrySet.Add($entry.FullName.Replace('\', '/'))
    }
    foreach ($req in $RequiredZipEntries) {
        if (-not $EntrySet.Contains($req)) {
            throw "Verification failed: $ZipPath is missing entry '$req'"
        }
    }
} finally {
    $Archive.Dispose()
}

if ($IsccExe) {
    $SetupExe = Join-Path $ResolvedStageRoot "OyasumiVR-setup.exe"
    if (-not (Test-Path -LiteralPath $SetupExe -PathType Leaf) -or (Get-Item -LiteralPath $SetupExe).Length -le 0) {
        throw "Verification failed: missing or empty installer $SetupExe"
    }
}

if ($Flavour -eq "Standalone") {
    Copy-Item -LiteralPath $ZipPath -Destination $UpdateZip
}

Write-Host "== Packaged Windows distribution in $ResolvedStageRoot =="
Get-ChildItem -Path $AppDir | Select-Object Mode, Name, Length | Format-Table -AutoSize
