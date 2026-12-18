use std::time::Duration;

use super::models::{
    DisabledLighthouse, LighthouseDeviceModel, LighthouseError, LighthousePowerState,
    LighthouseStatus,
};

pub async fn lighthouse_start_scan(duration: u64) {
    tokio::spawn(super::start_scan(Duration::from_secs(duration)));
}

pub async fn lighthouse_get_devices() -> Vec<LighthouseDeviceModel> {
    super::get_devices().await
}

pub async fn lighthouse_set_device_power_state(
    device_id: String,
    power_state: LighthousePowerState,
    v1_timeout: Option<u16>,
    v1_identifier: Option<u32>,
) -> Result<(), LighthouseError> {
    super::set_device_power_state(device_id, power_state, v1_timeout, v1_identifier).await
}

pub async fn lighthouse_get_device_power_state(
    device_id: String,
) -> Result<(LighthousePowerState, Option<u16>), LighthouseError> {
    super::get_device_power_state(device_id).await
}

pub async fn lighthouse_get_status() -> LighthouseStatus {
    super::STATUS.lock().await.clone()
}

pub async fn lighthouse_get_scanning_status() -> bool {
    *super::SCANNING.lock().await
}

pub async fn lighthouse_reset() {
    super::reset().await
}

pub async fn lighthouse_restart_bluetooth_radio() -> Result<(), String> {
    super::restart_bluetooth_radio().await
}

pub async fn lighthouse_set_disabled_devices(devices: Vec<DisabledLighthouse>) {
    super::set_disabled_devices(devices).await
}
