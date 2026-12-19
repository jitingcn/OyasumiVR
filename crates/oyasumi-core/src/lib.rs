//! Tauri-free core library for OyasumiVR.
//!
//! Coordinates hardware, OpenVR, OSC, Lighthouse, Steam Frame, audio, power,
//! store safety, VRChat log parsing, Discord/VRCX, and Elevated Sidecar gRPC.

pub mod events;
pub mod services_mod;
pub mod vr_devices_mod;
pub mod win_dlls;

pub use events::{CoreEvent, emit_event, subscribe_events};
pub use services_mod::{
    cn_compliance, debug_report, discord, elevated_sidecar, grpc, http, http_client, image_cache,
    log_utils, migrations, notifications, secrets, store_safety, telemetry, time_utils,
    vrc_log_parser, vrcx,
};
pub use vr_devices_mod::{hardware, lighthouse, openvr, os, osc, steam, steam_frame};

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

/// Current build version shared across Rust and TSX layers.
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Frame helper version embedded at build time from `src-frame-helper/Cargo.toml`.
pub const FRAME_HELPER_VERSION: &str = env!("FRAME_HELPER_VERSION");

/// Short build revision embedded at build time (`OYASUMI_BUILD_ID` or `git rev-parse --short HEAD`).
pub const BUILD_ID: &str = env!("OYASUMI_BUILD_ID");

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum BuildFlavour {
    Dev,
    Standalone,
    Steam,
}

pub const BUILD_FLAVOUR: BuildFlavour = match env!("OYASUMI_BUILD_FLAVOUR").as_bytes() {
    b"Dev" => BuildFlavour::Dev,
    b"Standalone" => BuildFlavour::Standalone,
    b"Steam" => BuildFlavour::Steam,
    _ => panic!("invalid resources/build-flavour"),
};

#[allow(deprecated)]
pub fn install_tls_provider() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

/// Resolves a bundled file under `resources/`, preferring the directory beside
/// the current executable before falling back to the current working directory.
pub fn resolve_resource_path(rel: impl AsRef<Path>) -> PathBuf {
    let rel = rel.as_ref();
    if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        let beside_exe = dir.join("resources").join(rel);
        if beside_exe.exists() {
            return beside_exe;
        }
    }
    PathBuf::from("resources").join(rel)
}

static RUNTIME_INITIALIZED: AtomicBool = AtomicBool::new(false);

/// Starts background core services once per process (idempotent).
pub async fn init_core_runtime() {
    win_dlls::ensure_bundled_dlls_loaded();
    if RUNTIME_INITIALIZED.swap(true, Ordering::AcqRel) {
        return;
    }
    install_tls_provider();
    migrations::run_migrations().await;

    if let Ok(log_dir) = store_safety::default_app_log_dir() {
        log_utils::init(log_dir).await;
    }
    if let Ok(data_dir) = store_safety::default_app_data_dir() {
        image_cache::init(data_dir.join("image_cache")).await;
    }

    steam::init().await;
    http::init().await;
    let _ = grpc::init_server().await;
    osc::init().await;
    openvr::init().await;
    os::init_sound_playback().await;
    os::init_audio_device_manager().await;
    drop(tokio::spawn(lighthouse::init()));
    hardware::init().await;
    elevated_sidecar::init().await;
    discord::init().await;

    // Emit minute-boundary ticks for time-based sleep automations.
    tokio::spawn(async {
        loop {
            let now = chrono::Utc::now();
            let secs = u64::from(60u32.saturating_sub(now.timestamp().rem_euclid(60) as u32));
            let wait = if secs == 0 { 60 } else { secs };
            tokio::time::sleep(Duration::from_secs(wait)).await;
            emit_event("CronMinuteStartEvent", &serde_json::json!({}));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn event_bus_delivers_serialized_payloads() {
        let mut rx = subscribe_events();
        emit_event("test:ping", &serde_json::json!({ "ok": true }));
        let mut matched = None;
        while let Ok(ev) = rx.try_recv() {
            if ev.name == "test:ping" {
                matched = Some(ev);
                break;
            }
        }
        let ev = matched.expect("event received");
        assert_eq!(ev.name, "test:ping");
        assert_eq!(ev.payload["ok"], true);
    }

    #[test]
    fn resolve_resource_path_falls_back_to_relative_resources_dir() {
        let missing = resolve_resource_path("nonexistent_test_asset_9d2f.bin");
        assert_eq!(
            missing,
            PathBuf::from("resources").join("nonexistent_test_asset_9d2f.bin")
        );
    }
}
