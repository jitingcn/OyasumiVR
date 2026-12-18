use log::debug;

use super::VRCX_NOTIFICATION_SENDER;
use super::models::VrcxNotificationSenderError;

pub async fn vrcx_log(msg: String) -> bool {
    let mut sender = match VRCX_NOTIFICATION_SENDER.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    if !sender.is_connected() && sender.connect().is_err() {
        debug!("[VRCX] failed to connect to VRCX");
        return false;
    }
    if let Err(err) = sender.send_msg(msg.clone()) {
        match err {
            VrcxNotificationSenderError::NotConnected => {
                if sender.connect().is_err() {
                    debug!("[VRCX] failed to connect to VRCX");
                    return false;
                }
                if sender.send_msg(msg).is_err() {
                    debug!("[VRCX] failed to send message to VRCX");
                    return false;
                }
            }
            VrcxNotificationSenderError::SendFailed
            | VrcxNotificationSenderError::UnableToConnect => {
                debug!("[VRCX] failed to send message to VRCX");
                return false;
            }
        }
    }
    true
}
