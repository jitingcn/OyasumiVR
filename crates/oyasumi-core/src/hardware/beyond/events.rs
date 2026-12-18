use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BigscreenBeyondConnectedEvent(pub bool);

impl BigscreenBeyondConnectedEvent {
    pub const NAME: &'static str = "bigscreen-beyond-connected-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}
