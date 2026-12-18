use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SteamworksReadyEvent(pub bool);

impl SteamworksReadyEvent {
    pub const NAME: &'static str = "steamworks-ready-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}
