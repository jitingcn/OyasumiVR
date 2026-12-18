//! Microphone mute indicator overlay state machine matching
//! OyasumiVR's upstream `MicMuteIndicatorOverlay.cs`.

use std::ffi::CStr;
use std::time::Instant;

use crate::OverlayAppState;
use crate::image_loader::{ASSET_MIC_MUTE_PNG, ASSET_MIC_UNMUTE_PNG};
use crate::math::{HmdMatrix34, in_quad, inv_lerp_clamped, mic_mute_transform};

pub const MIC_MUTE_OVERLAY_KEY: &CStr = c"co.raphii.oyasumivr:MicMuteIndicatorOverlay";
pub const MIC_MUTE_OVERLAY_NAME: &CStr = c"OyasumiVR Mic Mute Indicator Overlay";
pub const MIC_MUTE_BASE_SCALE: f32 = 0.088;
pub const MIC_MUTE_INITIAL_WIDTH: f32 = 0.1;

const FADEOUT_START_MS: f32 = 3500.0;
const FADEOUT_END_MS: f32 = 6000.0;
const STATE_CHANGE_PULSE_START_MS: f32 = 200.0;
const STATE_CHANGE_PULSE_END_MS: f32 = 350.0;
const MIC_ACTIVITY_PULSE_START_MS: f32 = 0.0;
const MIC_ACTIVITY_PULSE_END_MS: f32 = 100.0;
const SCALE_PULSE_EXTRA: f32 = 0.25;
const SCALE_EPSILON: f32 = 0.001;
const UNMUTED_OPACITY_FACTOR: f64 = 0.1;

/// Which microphone icon bitmap should be displayed.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum MicIcon {
    Muted,
    Unmuted,
}

impl MicIcon {
    pub const fn png_bytes(self) -> &'static [u8] {
        match self {
            Self::Muted => ASSET_MIC_MUTE_PNG,
            Self::Unmuted => ASSET_MIC_UNMUTE_PNG,
        }
    }

    #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
    pub fn decode_pixmap(self) -> Result<tiny_skia::Pixmap, String> {
        crate::image_loader::decode_png(self.png_bytes())
    }
}

/// Output produced by [`MicMuteIndicatorState::evaluate`] for one overlay frame.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MicMuteFrame {
    pub icon: MicIcon,
    pub icon_changed: bool,
    pub alpha: f32,
    pub width_meters: Option<f32>,
}

/// Pure state machine matching `MicMuteIndicatorOverlay.cs`.
#[derive(Clone, Debug)]
pub struct MicMuteIndicatorState {
    enabled: bool,
    muted: bool,
    rendered_muted: Option<bool>,
    mic_active: bool,
    max_opacity: f64,
    fadeout: bool,
    last_state_change: Option<Instant>,
    last_presence_indication: Option<Instant>,
    last_mic_activity_change: Option<Instant>,
    last_set_scale: f32,
    last_presence_devices: Vec<u32>,
}

impl Default for MicMuteIndicatorState {
    fn default() -> Self {
        Self::new()
    }
}

impl MicMuteIndicatorState {
    pub fn new() -> Self {
        Self {
            enabled: false,
            muted: true,
            rendered_muted: None,
            mic_active: false,
            max_opacity: 100.0,
            fadeout: false,
            last_state_change: None,
            last_presence_indication: None,
            last_mic_activity_change: None,
            last_set_scale: 0.0,
            last_presence_devices: Vec::new(),
        }
    }

    /// Head-relative transform for this overlay (HMD tracked device 0).
    pub fn head_relative_transform() -> HmdMatrix34 {
        mic_mute_transform()
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled
    }

    pub fn is_muted(&self) -> bool {
        self.muted
    }

    pub fn is_mic_active(&self) -> bool {
        self.mic_active
    }

    /// Reset cached GPU icon/width tracking after OpenVR handle recreation.
    pub fn reset_uploaded_state(&mut self) {
        self.rendered_muted = None;
        self.last_set_scale = 0.0;
    }

    /// Apply a fresh [`OverlayAppState`] snapshot. Returns `Some(enabled)` when overlay
    /// visibility changes so the runtime can call `show()` / `hide()`.
    pub fn apply_app_state(&mut self, state: &OverlayAppState, now: Instant) -> Option<bool> {
        if state.system_mic_muted != self.muted {
            self.muted = state.system_mic_muted;
            self.last_state_change = Some(now);
        }
        self.max_opacity = state.settings.opacity.clamp(0.0, 100.0);
        self.fadeout = state.settings.fadeout;
        if state.settings.enabled != self.enabled {
            self.enabled = state.settings.enabled;
            Some(self.enabled)
        } else {
            None
        }
    }

    /// Record whether voice activity is currently detected on the microphone.
    pub fn set_microphone_active(&mut self, active: bool, now: Instant) {
        if active != self.mic_active {
            self.last_mic_activity_change = Some(now);
        }
        self.mic_active = active;
    }

    /// Trigger a presence indication pulse (resets the fadeout timer).
    pub fn indicate_presence(&mut self, now: Instant) {
        self.last_presence_indication = Some(now);
    }

    /// Process active device IDs from `/actions/hidden/in/IndicatePresence`, triggering a
    /// presence pulse whenever any newly active device appears (matches C# `OnInputActionsChanged`).
    pub fn update_presence_devices(&mut self, device_ids: &[u32], now: Instant) {
        if device_ids
            .iter()
            .any(|id| !self.last_presence_devices.contains(id))
        {
            self.last_presence_indication = Some(now);
        }
        self.last_presence_devices.clear();
        self.last_presence_devices.extend_from_slice(device_ids);
    }

    /// Evaluate the current frame's icon, opacity, and width update.
    /// Returns `None` while the indicator is disabled.
    pub fn evaluate(&mut self, now: Instant) -> Option<MicMuteFrame> {
        if !self.enabled {
            return None;
        }
        let elapsed_ms = |since: Option<Instant>| -> f32 {
            since.map_or(f32::INFINITY, |at| {
                now.saturating_duration_since(at).as_secs_f64() as f32 * 1000.0
            })
        };
        let time_since_state = elapsed_ms(self.last_state_change);
        let time_since_presence = elapsed_ms(self.last_presence_indication);
        let time_since_activity = elapsed_ms(self.last_mic_activity_change);

        let icon_changed = self.rendered_muted != Some(self.muted);
        if icon_changed {
            self.rendered_muted = Some(self.muted);
        }
        let icon = if self.muted {
            MicIcon::Muted
        } else {
            MicIcon::Unmuted
        };

        // Opacity curve matching MicMuteIndicatorOverlay.cs lines 164-181.
        let effective_max = self.max_opacity
            * if self.muted {
                1.0
            } else {
                UNMUTED_OPACITY_FACTOR
            };
        let alpha = if self.mic_active && !self.muted {
            (self.max_opacity / 100.0) as f32
        } else if self.fadeout {
            let time_since = time_since_presence
                .min(time_since_state)
                .min(time_since_activity);
            let opacity_factor = in_quad(inv_lerp_clamped(
                FADEOUT_START_MS,
                FADEOUT_END_MS,
                time_since,
            ));
            ((effective_max / 100.0) * (1.0 - f64::from(opacity_factor))) as f32
        } else {
            (effective_max / 100.0) as f32
        }
        .clamp(0.0, 1.0);

        // Scale pulses matching MicMuteIndicatorOverlay.cs lines 183-201.
        let scale_state_change_factor = in_quad(inv_lerp_clamped(
            STATE_CHANGE_PULSE_START_MS,
            STATE_CHANGE_PULSE_END_MS,
            time_since_state,
        ));
        let mut scale_activity_change_factor = 1.0f32;
        if !self.muted {
            let factor = in_quad(inv_lerp_clamped(
                MIC_ACTIVITY_PULSE_START_MS,
                MIC_ACTIVITY_PULSE_END_MS,
                time_since_activity,
            ));
            if self.mic_active {
                scale_activity_change_factor = 1.0 - factor;
            }
        }
        let scale_factor = scale_state_change_factor.min(scale_activity_change_factor);
        let scale = ((1.0 - scale_factor) * SCALE_PULSE_EXTRA + 1.0) * MIC_MUTE_BASE_SCALE;
        let width_meters = if (self.last_set_scale - scale).abs() > SCALE_EPSILON {
            self.last_set_scale = scale;
            Some(scale)
        } else {
            None
        };

        Some(MicMuteFrame {
            icon,
            icon_changed,
            alpha,
            width_meters,
        })
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    fn approx(a: f32, b: f32) -> bool {
        (a - b).abs() < 1e-4
    }

    fn app_state(enabled: bool, muted: bool, opacity: f64, fadeout: bool) -> OverlayAppState {
        OverlayAppState {
            system_mic_muted: muted,
            settings: crate::OverlayMicIndicatorSettings {
                enabled,
                opacity,
                fadeout,
                ..Default::default()
            },
            ..Default::default()
        }
    }

    #[test]
    fn disabled_indicator_produces_no_frames_until_enabled() {
        let t0 = Instant::now();
        let mut mic = MicMuteIndicatorState::new();
        assert!(mic.evaluate(t0).is_none());
        assert_eq!(
            mic.apply_app_state(&app_state(true, true, 80.0, false), t0),
            Some(true)
        );
        let frame = mic.evaluate(t0).unwrap();
        assert_eq!(frame.icon, MicIcon::Muted);
        assert!(frame.icon_changed);
        assert!(approx(frame.alpha, 0.8));
        assert!(approx(frame.width_meters.unwrap(), MIC_MUTE_BASE_SCALE));

        // Second evaluation with no changes does not re-upload icon or width.
        let frame2 = mic.evaluate(t0 + Duration::from_millis(16)).unwrap();
        assert!(!frame2.icon_changed);
        assert!(frame2.width_meters.is_none());
    }

    #[test]
    fn fadeout_follows_in_quad_between_3500ms_and_6000ms_and_resets_on_presence() {
        let t0 = Instant::now();
        let mut mic = MicMuteIndicatorState::new();
        // Transition muted true -> false -> true so last_state_change = t0.
        mic.apply_app_state(&app_state(true, false, 100.0, true), t0);
        mic.apply_app_state(&app_state(true, true, 100.0, true), t0);

        // Before 3500ms: full opacity.
        let f0 = mic.evaluate(t0 + Duration::from_millis(3500)).unwrap();
        assert!(approx(f0.alpha, 1.0));

        // Midpoint 4750ms -> t = 0.5 -> InQuad(0.5) = 0.25 -> opacity = 0.75.
        let f_mid = mic.evaluate(t0 + Duration::from_millis(4750)).unwrap();
        assert!(approx(f_mid.alpha, 0.75));

        // At 6000ms -> completely faded out.
        let f_end = mic.evaluate(t0 + Duration::from_millis(6000)).unwrap();
        assert!(approx(f_end.alpha, 0.0));

        // Rising edge on IndicatePresence restores full opacity.
        let t_presence = t0 + Duration::from_millis(7000);
        mic.update_presence_devices(&[1], t_presence);
        let f_back = mic
            .evaluate(t_presence + Duration::from_millis(100))
            .unwrap();
        assert!(approx(f_back.alpha, 1.0));

        // Holding the same device ID must NOT retrigger presence pulse.
        mic.update_presence_devices(&[1], t_presence + Duration::from_millis(5000));
        let f_still_fading = mic
            .evaluate(t_presence + Duration::from_millis(6000))
            .unwrap();
        assert!(approx(f_still_fading.alpha, 0.0));
    }

    #[test]
    fn state_change_pulse_expands_scale_over_200_to_350ms() {
        let t0 = Instant::now();
        let mut mic = MicMuteIndicatorState::new();
        // Default muted is true; switching to unmuted starts state-change pulse.
        mic.apply_app_state(&app_state(true, false, 100.0, false), t0);

        // Within 0..200ms: peak scale = 1.25 * 0.088 = 0.11m.
        let peak = mic.evaluate(t0 + Duration::from_millis(100)).unwrap();
        assert!(approx(
            peak.width_meters.unwrap(),
            1.25 * MIC_MUTE_BASE_SCALE
        ));
        // Unmuted idle opacity is 10% of max_opacity.
        assert!(approx(peak.alpha, 0.1));

        // At 275ms (midpoint of 200..350ms): InQuad(0.5) = 0.25 -> scale = (0.75 * 0.25 + 1) * 0.088.
        let mid = mic.evaluate(t0 + Duration::from_millis(275)).unwrap();
        assert!(approx(
            mid.width_meters.unwrap(),
            (0.75 * 0.25 + 1.0) * MIC_MUTE_BASE_SCALE
        ));

        // At 350ms: back to base scale 0.088m.
        let done = mic.evaluate(t0 + Duration::from_millis(350)).unwrap();
        assert!(approx(done.width_meters.unwrap(), MIC_MUTE_BASE_SCALE));
    }

    #[test]
    fn mic_activity_while_unmuted_forces_full_opacity_and_pulses_scale_over_0_to_100ms() {
        let t0 = Instant::now();
        let mut mic = MicMuteIndicatorState::new();
        mic.apply_app_state(&app_state(true, false, 90.0, true), t0);
        // Settle past state-change pulse and fadeout.
        let t_talk = t0 + Duration::from_secs(10);
        mic.evaluate(t_talk);
        mic.set_microphone_active(true, t_talk);

        // At 50ms into talking: InQuad(0.5) = 0.25 -> activity factor = 0.75 -> scale = (0.25*0.25 + 1)*0.088.
        let f_50 = mic.evaluate(t_talk + Duration::from_millis(50)).unwrap();
        assert!(approx(f_50.alpha, 0.9));
        assert!(approx(
            f_50.width_meters.unwrap(),
            (0.25 * 0.25 + 1.0) * MIC_MUTE_BASE_SCALE
        ));

        // At 100ms+: peak speaking scale = 1.25 * 0.088m and full opacity even with fadeout enabled.
        let f_100 = mic.evaluate(t_talk + Duration::from_millis(100)).unwrap();
        assert!(approx(f_100.alpha, 0.9));
        assert!(approx(
            f_100.width_meters.unwrap(),
            1.25 * MIC_MUTE_BASE_SCALE
        ));

        // Stopping speech returns immediately to base scale and unmuted 0.1x opacity.
        let t_quiet = t_talk + Duration::from_millis(500);
        mic.set_microphone_active(false, t_quiet);
        let f_quiet = mic.evaluate(t_quiet).unwrap();
        assert!(approx(f_quiet.alpha, 0.09));
        assert!(approx(f_quiet.width_meters.unwrap(), MIC_MUTE_BASE_SCALE));
    }

    #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
    #[test]
    fn embedded_mic_icons_decode_to_valid_pixmaps() {
        let muted = MicIcon::Muted.decode_pixmap().unwrap();
        let unmuted = MicIcon::Unmuted.decode_pixmap().unwrap();
        assert!(muted.width() > 0 && muted.height() > 0);
        assert!(unmuted.width() > 0 && unmuted.height() > 0);
    }
}
