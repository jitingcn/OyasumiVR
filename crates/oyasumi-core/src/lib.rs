//! Tauri-free core library for OyasumiVR.
//!
//! Coordinates hardware, OpenVR, OSC, Lighthouse, Steam Frame, audio, power,
//! store safety, VRChat log parsing, Discord/VRCX, and Elevated Sidecar gRPC.

pub mod events;

pub use events::{CoreEvent, emit_event, subscribe_events};

/// Current build version shared across Rust and TSX layers.
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Frame helper version embedded at build time from `src-frame-helper/Cargo.toml`.
pub const FRAME_HELPER_VERSION: &str = env!("FRAME_HELPER_VERSION");

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum BuildFlavour {
    Dev,
    Standalone,
    Steam,
}

pub const BUILD_FLAVOUR: BuildFlavour = BuildFlavour::Dev;

#[allow(deprecated)]
pub fn install_tls_provider() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn event_bus_delivers_serialized_payloads() {
        let mut rx = subscribe_events();
        emit_event("test:ping", &serde_json::json!({ "ok": true }));
        let ev = rx.try_recv().expect("event received");
        assert_eq!(ev.name, "test:ping");
        assert_eq!(ev.payload["ok"], true);
    }
}
