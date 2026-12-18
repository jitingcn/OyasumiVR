#[cfg(windows)]
use std::sync::Arc;

#[cfg(windows)]
use btleplug::platform::{Peripheral, PeripheralId};
use serde::{Deserialize, Serialize, Serializer, ser::SerializeStruct};
#[cfg(windows)]
use tokio::sync::Mutex;

#[cfg(windows)]
pub type BleError = btleplug::Error;
#[cfg(not(windows))]
pub type BleError = String;

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum LighthouseStatus {
    Uninitialized,
    NoAdapter,
    AdapterError,
    Ready,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum LighthousePowerState {
    Unknown,
    Sleep,
    Standby,
    Booting,
    On,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum LighthouseDeviceType {
    LighthouseV1, // V1 Base Station (HTC)
    LighthouseV2, // V2 Base Station (Valve)
}

#[derive(Debug)]
pub enum LighthouseError {
    DeviceNotFound,
    DeviceDisabled,
    ConnectBackoff,
    FailedToConnect(BleError),
    FailedToGetServices(BleError),
    ServiceNotFound,
    CharacteristicNotFound,
    FailedToReadCharacteristic(BleError),
    FailedToWriteCharacteristic(BleError),
    InvalidCharacteristicValue,
    CharacteristicDoesNotSupportRead,
}

/// The shape [`LighthouseError`] serializes to.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SerializedLighthouseError {
    pub error: String,
    pub message: Option<String>,
}

impl Serialize for LighthouseError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        let mut error = serializer.serialize_struct("SerializedLighthouseError", 2)?;
        match self {
            LighthouseError::DeviceNotFound => {
                error.serialize_field("error", "DeviceNotFound")?;
                error.serialize_field("message", &None::<String>)?;
            }
            LighthouseError::DeviceDisabled => {
                error.serialize_field("error", "DeviceDisabled")?;
                error.serialize_field("message", &None::<String>)?;
            }
            LighthouseError::ConnectBackoff => {
                error.serialize_field("error", "ConnectBackoff")?;
                error.serialize_field("message", &None::<String>)?;
            }
            LighthouseError::FailedToConnect(e) => {
                error.serialize_field("error", "FailedToConnect")?;
                error.serialize_field("message", &Some(e.to_string()))?;
            }
            LighthouseError::FailedToGetServices(e) => {
                error.serialize_field("error", "FailedToGetServices")?;
                error.serialize_field("message", &Some(e.to_string()))?;
            }
            LighthouseError::ServiceNotFound => {
                error.serialize_field("error", "ServiceNotFound")?;
                error.serialize_field("message", &None::<String>)?;
            }
            LighthouseError::CharacteristicNotFound => {
                error.serialize_field("error", "CharacteristicNotFound")?;
                error.serialize_field("message", &None::<String>)?;
            }
            LighthouseError::FailedToReadCharacteristic(e) => {
                error.serialize_field("error", "FailedToReadCharacteristic")?;
                error.serialize_field("message", &Some(e.to_string()))?;
            }
            LighthouseError::FailedToWriteCharacteristic(e) => {
                error.serialize_field("error", "FailedToWriteCharacteristic")?;
                error.serialize_field("message", &Some(e.to_string()))?;
            }
            LighthouseError::InvalidCharacteristicValue => {
                error.serialize_field("error", "InvalidCharacteristicValue")?;
                error.serialize_field("message", &None::<String>)?;
            }
            LighthouseError::CharacteristicDoesNotSupportRead => {
                error.serialize_field("error", "CharacteristicCoesNotSupportRead")?;
                error.serialize_field("message", &None::<String>)?;
            }
        }
        error.end()
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LighthouseDeviceModel {
    pub id: String,
    pub device_name: String,
    pub power_state: LighthousePowerState,
    pub device_type: LighthouseDeviceType,
    pub v1_timeout: Option<u16>,
}

/// A base station the user disabled on this PC. OyasumiVR never connects to it.
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DisabledLighthouse {
    pub id: String,
    pub device_type: LighthouseDeviceType,
}

#[cfg(windows)]
#[derive(Debug, Clone)]
pub struct LighthouseDevice {
    pub id: PeripheralId,
    pub bt_device: Peripheral,
    pub device_name: String,
    pub device_type: LighthouseDeviceType,
    /// Reconnecting closes the GATT handles, so operations on one device must not overlap
    pub op_lock: Arc<Mutex<()>>,
}
