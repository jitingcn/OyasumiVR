use serde::{Deserialize, Serialize};

use super::models::{LighthouseDeviceModel, LighthousePowerState, LighthouseStatus};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LighthouseScanningStatusChangedEvent {
    pub scanning: bool,
}

impl LighthouseScanningStatusChangedEvent {
    pub const NAME: &'static str = "lighthouse-scanning-status-changed-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LighthouseStatusChangedEvent {
    pub status: LighthouseStatus,
}

impl LighthouseStatusChangedEvent {
    pub const NAME: &'static str = "lighthouse-status-changed-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LighthouseDeviceDiscoveredEvent {
    pub device: LighthouseDeviceModel,
}

impl LighthouseDeviceDiscoveredEvent {
    pub const NAME: &'static str = "lighthouse-device-discovered-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LighthouseDevicePowerStateChangedEvent {
    pub device_id: String,
    pub power_state: LighthousePowerState,
    pub v1_timeout: Option<u16>,
}

impl LighthouseDevicePowerStateChangedEvent {
    pub const NAME: &'static str = "lighthouse-device-power-state-changed-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LighthouseConnectsFailingEvent;

impl LighthouseConnectsFailingEvent {
    pub const NAME: &'static str = "lighthouse-connects-failing-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LighthouseConnectsRecoveredEvent;

impl LighthouseConnectsRecoveredEvent {
    pub const NAME: &'static str = "lighthouse-connects-recovered-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}
