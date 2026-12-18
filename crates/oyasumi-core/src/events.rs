//! Core runtime event bus shared across all `oyasumi-core` subsystems and `oyasumi-native`.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::OnceLock;
use tokio::sync::broadcast;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CoreEvent {
    pub name: String,
    pub payload: Value,
}

static EVENT_BUS: OnceLock<broadcast::Sender<CoreEvent>> = OnceLock::new();

pub fn event_sender() -> &'static broadcast::Sender<CoreEvent> {
    EVENT_BUS.get_or_init(|| broadcast::channel(512).0)
}

pub fn subscribe_events() -> broadcast::Receiver<CoreEvent> {
    event_sender().subscribe()
}

pub fn emit_event<T: Serialize>(name: impl Into<String>, payload: &T) {
    if let Ok(value) = serde_json::to_value(payload) {
        let _ = event_sender().send(CoreEvent {
            name: name.into(),
            payload: value,
        });
    }
}
