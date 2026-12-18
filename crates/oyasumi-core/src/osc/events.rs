use serde::{Deserialize, Serialize};

use super::models::OSCMessage;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VrcOscAddressChangedEvent(pub Option<String>);

impl VrcOscAddressChangedEvent {
    pub const NAME: &'static str = "vrc-osc-address-changed-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VrcOscQueryAddressChangedEvent(pub Option<String>);

impl VrcOscQueryAddressChangedEvent {
    pub const NAME: &'static str = "vrc-osc-query-address-changed-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OscMessageReceivedEvent(pub OSCMessage);

impl OscMessageReceivedEvent {
    pub const NAME: &'static str = "osc-message-received-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}
