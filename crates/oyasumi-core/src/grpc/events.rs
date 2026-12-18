use serde::{Deserialize, Serialize};

use super::models::oyasumi_core::AddNotificationRequest;

pub const ADD_NOTIFICATION_EVENT: &str = "add-notification-event";

/// A notification request delivered over the core gRPC endpoint.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct AddNotificationEvent(pub AddNotificationRequest);
