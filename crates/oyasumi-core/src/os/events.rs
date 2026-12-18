use serde::{Deserialize, Serialize};

use super::audio_devices::device::{AudioDeviceDto, MicLevelReport};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VrchatProcessActiveEvent(pub bool);

impl VrchatProcessActiveEvent {
    pub const NAME: &'static str = "vrchat-process-active-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MicLevelEvent(pub MicLevelReport);

impl MicLevelEvent {
    pub const NAME: &'static str = "mic-level-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioDeviceUpdatedEvent(pub AudioDeviceDto);

impl AudioDeviceUpdatedEvent {
    pub const NAME: &'static str = "audio-device-updated-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioDevicesUpdatedEvent(pub Vec<AudioDeviceDto>);

impl AudioDevicesUpdatedEvent {
    pub const NAME: &'static str = "audio-devices-updated-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum MicrophoneActivityMode {
    Hardware,
    #[serde(rename = "VRChat")]
    VrChat,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MicrophoneActivityEvent {
    pub active: bool,
    pub mode: MicrophoneActivityMode,
}

impl MicrophoneActivityEvent {
    pub const NAME: &'static str = "microphone-activity-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}
