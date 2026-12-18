pub mod commands;
pub mod models;

use log::warn;
use models::*;
use std::env;
use std::sync::{LazyLock, Mutex};

pub static VRCX_NOTIFICATION_SENDER: LazyLock<Mutex<NotificationSender>> =
    LazyLock::new(Mutex::default);

pub fn pipe_path_for_username(username: &str) -> String {
    let hash = username.chars().map(|x| x as u32).sum::<u32>();
    format!(r"\\.\pipe\vrcx-ipc-{hash}")
}

#[cfg(windows)]
fn get_pipe_path() -> String {
    let username = env::var("username").unwrap_or_else(|err| {
        warn!("[Core] failed getting 'username' environment variable: {err:?}");
        String::new()
    });
    pipe_path_for_username(&username)
}

#[cfg(windows)]
#[derive(Default)]
pub struct NotificationSender {
    pub(crate) sender: Option<named_pipe::PipeClient>,
}

#[cfg(windows)]
impl NotificationSender {
    pub fn connect(&mut self) -> Result<(), VrcxNotificationSenderError> {
        use std::time::Duration;

        let mut sender = named_pipe::PipeClient::connect_ms(
            get_pipe_path(),
            Duration::from_millis(10).as_millis() as u32,
        )
        .map_err(|_| VrcxNotificationSenderError::UnableToConnect)?;
        sender.set_write_timeout(Some(Duration::from_millis(100)));
        sender.set_read_timeout(Some(Duration::from_millis(100)));
        self.sender = Some(sender);
        Ok(())
    }

    pub fn send_msg(&mut self, msg: String) -> Result<(), VrcxNotificationSenderError> {
        use std::io::Write;

        if let Some(sender) = &mut self.sender {
            let payload = VrcxMsg {
                type_: EventType::VrcxMessage,
                msg_type: Some(MessageType::External),
                data: Some(msg),
                notify: false,
                user_id: None,
                display_name: Some("OyasumiVR".to_string()),
            };
            let serialized = serde_json::to_string(&payload)
                .map_err(|_| VrcxNotificationSenderError::SendFailed)?;
            if let Err(err) = sender.write(format!("{serialized}\0").as_bytes()) {
                return match err.kind() {
                    std::io::ErrorKind::BrokenPipe => {
                        self.sender = None;
                        Err(VrcxNotificationSenderError::NotConnected)
                    }
                    _ => Err(VrcxNotificationSenderError::SendFailed),
                };
            }
            Ok(())
        } else {
            Err(VrcxNotificationSenderError::NotConnected)
        }
    }

    pub fn is_connected(&self) -> bool {
        self.sender.is_some()
    }
}

#[cfg(not(windows))]
#[derive(Default)]
pub struct NotificationSender;

#[cfg(not(windows))]
impl NotificationSender {
    pub fn connect(&mut self) -> Result<(), VrcxNotificationSenderError> {
        let _ = &env::var("USER").unwrap_or_else(|err| {
            warn!("[Core] failed getting 'USER' environment variable: {err:?}");
            String::new()
        });
        Err(VrcxNotificationSenderError::UnableToConnect)
    }

    pub fn send_msg(&mut self, _msg: String) -> Result<(), VrcxNotificationSenderError> {
        Err(VrcxNotificationSenderError::NotConnected)
    }

    pub fn is_connected(&self) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pipe_path_hashes_username_codepoints() {
        let expected_hash: u32 = "Alice".chars().map(|c| c as u32).sum();
        assert_eq!(
            pipe_path_for_username("Alice"),
            format!(r"\\.\pipe\vrcx-ipc-{expected_hash}")
        );
    }

    #[test]
    fn vrcx_message_serializes_with_expected_field_names() {
        let msg = VrcxMsg {
            type_: EventType::VrcxMessage,
            msg_type: Some(MessageType::External),
            data: Some("Sleep mode enabled".to_string()),
            user_id: None,
            display_name: Some("OyasumiVR".to_string()),
            notify: false,
        };
        assert_eq!(
            serde_json::to_value(msg).unwrap(),
            serde_json::json!({
                "type": "VrcxMessage",
                "MsgType": "External",
                "Data": "Sleep mode enabled",
                "UserId": null,
                "DisplayName": "OyasumiVR",
                "notify": false,
            })
        );
    }
}
