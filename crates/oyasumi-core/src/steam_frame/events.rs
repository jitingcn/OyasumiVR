use serde::Serialize;

use super::models::{FadeEnded, Stage, State};

#[derive(Debug, Clone, Serialize)]
pub struct SteamFrameFadeEndedEvent(pub FadeEnded);

impl SteamFrameFadeEndedEvent {
    pub const NAME: &'static str = "steam-frame-fade-ended-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamFrameSetupStageEvent {
    pub attempt_id: String,
    pub stage: Stage,
}

impl SteamFrameSetupStageEvent {
    pub const NAME: &'static str = "steam-frame-setup-stage-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct SteamFrameConnectionStateEvent(pub State);

impl SteamFrameConnectionStateEvent {
    pub const NAME: &'static str = "steam-frame-connection-state-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}
