//! Native Shell 0.10.0 extension (`oyasumi-native`) bridging TSX screens to `oyasumi-core`
//! and in-process VR overlays.

use nsh_core::element::{JsObject, module, native_module};

/// Basic runtime metadata exposed to TSX at startup.
#[derive(Debug, Clone, Default, PartialEq, Eq, JsObject)]
pub struct AppRuntimeInfo {
    /// Semantic version string (`Cargo.toml`).
    pub version: String,
    /// Build flavour (`Dev`, `Standalone`, or `Steam`).
    pub flavour: String,
    /// Bundled Steam Frame helper crate version.
    pub frame_helper_version: String,
    /// Operating system identifier (`windows` or `linux`).
    pub os: String,
}

/// Primary NSH native module for OyasumiVR commands, event streaming, and overlay sync.
#[derive(Debug)]
#[module]
pub struct OyasumiNative;

#[module]
impl OyasumiNative {
    /// Returns build metadata and host platform identity.
    pub fn runtime_info() -> AppRuntimeInfo {
        let flavour = match oyasumi_core::BUILD_FLAVOUR {
            oyasumi_core::BuildFlavour::Dev => "Dev",
            oyasumi_core::BuildFlavour::Standalone => "Standalone",
            oyasumi_core::BuildFlavour::Steam => "Steam",
        };
        AppRuntimeInfo {
            version: oyasumi_core::APP_VERSION.to_string(),
            flavour: flavour.to_string(),
            frame_helper_version: oyasumi_core::FRAME_HELPER_VERSION.to_string(),
            os: std::env::consts::OS.to_string(),
        }
    }
}

/// Registers the `oyasumi-native` exports imported by TSX screens.
#[native_module("oyasumi-native")]
fn native(registry: &mut nsh_core::element::Registry) {
    oyasumi_core::install_tls_provider();
    registry.module::<OyasumiNative>();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_info_reports_version() {
        let info = OyasumiNative::runtime_info();
        assert_eq!(info.version, oyasumi_core::APP_VERSION);
        assert_eq!(info.flavour, "Dev");
    }
}
