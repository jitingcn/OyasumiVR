# OyasumiVR NSH 0.10.1 Rewrite Architecture & Execution Plan

## Summary of Updates from Legacy v0.9.0 Plan
1. **NSH `0.10.1` (`b799cb0`) & Rust `1.100.0` (Edition 2024):** Replaces NSH v0.9.0 targets and upgrades `rust-toolchain.toml` from `1.97.1` to `1.100.0`. Close-to-tray uses `Application.setQuitMode("explicit")` from `nsh/desktop`, and derived state uses `computed()` from `nsh`. `#6408/#6409` in `0.10.1` fixes computed reactivity notifications natively without needing a reactivity patch.
2. **Reuse `nsh-overlay` + `openvr-overlay` Instead of New `nsh-platform-wgpu`:** Reuses the local battle-tested NSH `0.10.0` windowless renderer (`crates/nsh-overlay`) and OpenVR overlay library (`crates/openvr-overlay`) from `slimevr-rust`. Adds `EventKind::Touch` responder drag support to `nsh-overlay` for VR `<Slider>` dragging, SVG rasterization via `resvg`, and a single-context OpenVR multi-overlay manager (`crates/oyasumi-vr-overlay`) hosting all 5 VR overlays plus the Windows D3D11 WGC SteamVR Dashboard mirror tab.
3. **Behavioral Parity & Store Compatibility:** Keeps hardware, OpenVR, OSC, Lighthouse BLE, CoreAudio, Windows power, Steam Frame SSH/WSS, VRChat log watcher, Discord, VRCX, HTTP image cache, DPAPI secrets, `store_safety`, and Elevated Sidecar gRPC in pure Tauri-free Rust (`crates/oyasumi-core` + `ext/oyasumi-native`). Ports all ~80 domain/automation services, all 11 store migration suites, and 13-locale ICU MessageFormat i18n into framework-free reactive TypeScript (`src/`), guaranteeing existing `settings.dat` compatibility.
4. **Security Boundary Preserved:** `src-elevated-sidecar`, `src-privileged-launcher`, `src-frame-helper`, `src-shared-rust`, `src-memory-watch`, `tools/sign-elevated-sidecar`, and `proto/elevated-sidecar.proto` remain untouched.
5. **Legacy Removed:** `src-ui`, `src-overlay-ui`, `src-overlay-sidecar`, `src-grpc-web-client`, `src-shared-ts`, `proto/overlay-sidecar.proto`, Tauri/WebView2, CefSharp/.NET, Angular, and Dear ImGui/Vulkan notice dependencies are removed.

## Converged Workspace Structure
- `App.tsx`, `App.test.tsx`, `nsh.json`, `theme.json`, `DESIGN.md` — Desktop NSH 0.10.0 entry
- `src/ui/` — Shared styled NSH 0.10.0 component library built on `nsh/base` and `nsh/base/plot`
- `src/i18n/` — 13-locale reactive ICU MessageFormat engine (`assets/i18n/*.json`)
- `src/models/`, `src/migrations/`, `src/utils/` — Domain schemas, OSC script parser/compiler, store migrations
- `src/services/` — Reactive automation, VRChat API/WebSocket, OSC, MQTT, Pulsoid, brightness/CCT, and hardware services
- `src/shell/`, `src/pages/` — Desktop chrome, sidebar navigation, and all 30 desktop routes
- `crates/oyasumi-core/` — Pure Rust hardware, OpenVR, OSC, Lighthouse, Steam Frame, Audio, Store Safety, and Elevated Sidecar gRPC
- `crates/nsh-overlay/`, `crates/openvr-overlay/`, `crates/oyasumi-vr-overlay/` — Windowless NSH VR overlays + `crates/oyasumi-vr-overlay/ui/` TSX bundle + Windows D3D11 SteamVR Dashboard mirror
- `ext/oyasumi-native/` — `#[native_module("oyasumi-native")]` NSH bridge & zero-IPC overlay state sync
- `src-elevated-sidecar/`, `src-privileged-launcher/`, `src-frame-helper/`, `src-shared-rust/`, `src-memory-watch/`, `tools/sign-elevated-sidecar/` — Preserved helper crates

## Parallel Execution Waves
- **Wave 0:** Repo setup, asset staging, legacy removal, workspace scaffold, verification levers (`scripts/verify.sh`, `scripts/check_ui_hygiene.py`).
- **Wave 1 (5 parallel slices):** `1A` VR/hardware Rust (`oyasumi-core`), `1B` sidecars/storage/integrations Rust (`oyasumi-core`), `1C` `nsh-overlay` drag + `openvr-overlay` + `oyasumi-vr-overlay` Rust, `1D` `src/ui/` + `src/i18n/` + `theme.json`, `1E` `src/models/` + `src/migrations/` + `src/utils/`.
- **Wave 2 (4 parallel slices):** `2A` foundation + sleep/display services, `2B` hardware/system/tray/hotkey services, `2C` VRChat/OSC/MQTT/Pulsoid/monitors services, `2D` `crates/oyasumi-vr-overlay/ui/` NSH bundle + PNG snapshot tests.
- **Wave 3 (5 parallel slices):** `3A` desktop shell + Overview + Sleep Detection, `3B` Device Manager + Display/HMD/Resolution/Chaperone/Frame Limiter, `3C` Power + GPU + Shutdown + Audio/Mic + Nightmare + Run, `3D` OSC + Sleep Animations + VRChat Status/Invites/Join/Mic/Avatar/Group, `3E` 8 Settings pages + About + Translation Loader/Editor.
- **Wave 4:** Root wiring, Linux full gate (`scripts/verify.sh --all`), native Windows verification & packaging (`D:\oyasumivr-win`), audit log check, and independent review.
