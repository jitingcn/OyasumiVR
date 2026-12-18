use serde::{Deserialize, Serialize};

use super::models::{GestureDetected, OVRDevice, OpenVRStatus, SleepDetectorStateReport};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenVRInputEvent {
    pub action: String,
    pub pressed: bool,
    pub time_ago: f32,
    pub device: Option<OVRDevice>,
}

impl OpenVRInputEvent {
    pub const NAME: &'static str = "open-vr-input-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OvrStatusUpdateEvent(pub OpenVRStatus);

impl OvrStatusUpdateEvent {
    pub const NAME: &'static str = "ovr-status-update-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OvrDeviceUpdateEvent {
    pub device: OVRDevice,
}

impl OvrDeviceUpdateEvent {
    pub const NAME: &'static str = "ovr-device-update-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SleepDetectorStateReportEvent(pub SleepDetectorStateReport);

impl SleepDetectorStateReportEvent {
    pub const NAME: &'static str = "sleep-detector-state-report-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GestureDetectedEvent(pub GestureDetected);

impl GestureDetectedEvent {
    pub const NAME: &'static str = "gesture-detected-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OvrAnalogGainUpdateEvent(pub f32);

impl OvrAnalogGainUpdateEvent {
    pub const NAME: &'static str = "ovr-analog-gain-update-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OvrOverlayInteractEvent {
    pub left_down: bool,
    pub right_down: bool,
}

impl OvrOverlayInteractEvent {
    pub const NAME: &'static str = "ovr-overlay-interact-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OvrIndicatePresenceEvent {
    pub device_ids: Vec<u32>,
}

impl OvrIndicatePresenceEvent {
    pub const NAME: &'static str = "ovr-indicate-presence-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}
