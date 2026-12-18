//! OyasumiVR windowless NSH 0.10.0 VR overlays (Dashboard, Tooltip, Notifications,
//! Mic Mute Indicator, Splash, and Windows SteamVR Dashboard desktop mirror).

pub mod desktop_mirror;
pub mod image_loader;
pub mod math;
pub mod mic_mute;
pub mod notifications;
pub mod runtime;

use serde::{Deserialize, Serialize};
use tokio::sync::watch;

pub use desktop_mirror::{DesktopFrame, DesktopMirror};
#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
pub use image_loader::{decode_png, decode_svg, decode_svg_scaled, load_image};
pub use math::{
    HmdMatrix34, Mat4, Quat, Vec3, dashboard_target_transform, in_quad, inv_lerp_clamped, lerp,
    lerp_clamped, lerp_rigid, mic_mute_transform, notification_target_transform,
    pointer_dot_transform, splash_target_transform, tooltip_transform, tooltip_width_meters,
};
pub use mic_mute::{MicIcon, MicMuteFrame, MicMuteIndicatorState};
pub use notifications::{
    DEFAULT_NOTIFICATION_DURATION, NotificationFrameUpdate, NotificationItem,
    NotificationOverlayController, NotificationQueue, generate_uuid_v4,
};
pub use runtime::{
    ControllerRole, DashboardOverlayState, DashboardPhase, OverlayCommand, OverlayHostNotification,
    OverlayHostPayload, OverlayRuntime, OverlayRuntimeConfig, OverlayRuntimeHandle,
    OverlayRuntimeSnapshot, SplashFrameUpdate, SplashOverlayState, TooltipFrameUpdate,
    TooltipOverlayState, command_channel, controller_ray_origin_direction, overlay_hit_transform,
};
#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
pub use runtime::{JsOverlayPanel, controller_ray_params};

/// Snapshot pushed in-process from desktop/core state to all VR overlays via `watch`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OverlayAppState {
    pub sleep_mode: bool,
    pub vrc_status: String,
    pub vrc_username: String,
    pub locale: String,
    pub sleep_preparation_available: bool,
    pub sleep_preparation_timed_out: bool,
    pub system_mic_muted: bool,
    #[serde(alias = "brightnessState")]
    pub brightness: OverlayBrightnessState,
    #[serde(alias = "cctState")]
    pub cct: OverlayCctState,
    pub settings: OverlayMicIndicatorSettings,
    pub automations: serde_json::Value,
    pub device_info: serde_json::Value,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OverlayBrightnessState {
    pub advanced_mode: bool,
    pub brightness: f64,
    pub hardware_brightness: f64,
    pub software_brightness: f64,
    pub brightness_transitioning: bool,
    pub hardware_brightness_transitioning: bool,
    pub software_brightness_transitioning: bool,
    pub brightness_transition_target: f64,
    pub hardware_brightness_transition_target: f64,
    pub software_brightness_transition_target: f64,
    pub hardware_brightness_available: bool,
    pub hardware_min_brightness: f64,
    pub hardware_max_brightness: f64,
}

impl Default for OverlayBrightnessState {
    fn default() -> Self {
        Self {
            advanced_mode: false,
            brightness: 100.0,
            hardware_brightness: 100.0,
            software_brightness: 100.0,
            brightness_transitioning: false,
            hardware_brightness_transitioning: false,
            software_brightness_transitioning: false,
            brightness_transition_target: 100.0,
            hardware_brightness_transition_target: 100.0,
            software_brightness_transition_target: 100.0,
            hardware_brightness_available: false,
            hardware_min_brightness: 20.0,
            hardware_max_brightness: 160.0,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OverlayCctState {
    pub enabled: bool,
    pub value: u32,
    pub min: u32,
    pub max: u32,
    pub transitioning: bool,
    pub transition_target: u32,
}

impl Default for OverlayCctState {
    fn default() -> Self {
        Self {
            enabled: false,
            value: 6600,
            min: 1000,
            max: 10000,
            transitioning: false,
            transition_target: 6600,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OverlayMicIndicatorSettings {
    pub enabled: bool,
    pub opacity: f64,
    pub fadeout: bool,
    pub voice_activation_mode: String,
}

impl Default for OverlayMicIndicatorSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            opacity: 100.0,
            fadeout: true,
            voice_activation_mode: "VRCHAT".into(),
        }
    }
}

/// Shared watch channel pairing the host state writer with VR overlay readers.
pub fn state_channel() -> (
    watch::Sender<OverlayAppState>,
    watch::Receiver<OverlayAppState>,
) {
    watch::channel(OverlayAppState::default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn state_channel_propagates_latest_snapshot() {
        let (tx, rx) = state_channel();
        let next = OverlayAppState {
            sleep_mode: true,
            locale: "ja".into(),
            ..Default::default()
        };
        tx.send(next.clone()).expect("send state");
        assert_eq!(*rx.borrow(), next);
    }
}
