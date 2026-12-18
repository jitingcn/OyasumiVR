use log::warn;
use std::net::UdpSocket;

pub const XSOVERLAY_DEFAULT_ADDR: &str = "127.0.0.1:42069";

pub fn send_xsoverlay_to(message: &[u8], addr: &str) -> std::io::Result<usize> {
    let socket = UdpSocket::bind("0.0.0.0:0")?;
    let _ = socket.set_broadcast(true);
    socket.send_to(message, addr)
}

pub async fn xsoverlay_send_message(message: Vec<u8>) {
    if let Err(e) = send_xsoverlay_to(&message, XSOVERLAY_DEFAULT_ADDR) {
        warn!("[Core] Could not send XSOverlay UDP notification: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sends_udp_payload_to_target_socket() {
        let receiver = UdpSocket::bind("127.0.0.1:0").unwrap();
        receiver
            .set_read_timeout(Some(std::time::Duration::from_secs(2)))
            .unwrap();
        let addr = receiver.local_addr().unwrap().to_string();

        let payload = br#"{"messageType":1,"title":"OyasumiVR"}"#;
        let sent = send_xsoverlay_to(payload, &addr).unwrap();
        assert_eq!(sent, payload.len());

        let mut buf = [0u8; 256];
        let (received, _) = receiver.recv_from(&mut buf).unwrap();
        assert_eq!(&buf[..received], payload);
    }
}
