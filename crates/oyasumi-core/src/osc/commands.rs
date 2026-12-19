use std::{
    net::{Ipv4Addr, SocketAddr},
    time::Duration,
};

use log::{debug, error, info};
use rosc::{OscMessage, OscPacket, OscType, encoder};
use serde::{Deserialize, Serialize};
use tokio::{net::UdpSocket, sync::Mutex, task::JoinHandle};

use super::OSC_SEND_SOCKET;

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub enum SupportedOscType {
    Int,
    Float,
    Boolean,
    String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OSCMethod {
    pub address: String,
    pub ad_type: OSCMethodAccessType,
    pub value_type: Option<OSCMethodValueType>,
    pub value: Option<String>,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
pub enum OSCMethodAccessType {
    Write,
    Read,
    ReadWrite,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
pub enum OSCMethodValueType {
    Bool,
    Int,
    Float,
    String,
}

impl From<OSCMethod> for oyasumivr_oscquery::OSCMethod {
    fn from(method: OSCMethod) -> Self {
        use oyasumivr_oscquery::{OSCMethodAccessType as Access, OSCMethodValueType as Value};
        Self {
            address: method.address,
            ad_type: match method.ad_type {
                OSCMethodAccessType::Write => Access::Write,
                OSCMethodAccessType::Read => Access::Read,
                OSCMethodAccessType::ReadWrite => Access::ReadWrite,
            },
            value_type: method.value_type.map(|value_type| match value_type {
                OSCMethodValueType::Bool => Value::Bool,
                OSCMethodValueType::Int => Value::Int,
                OSCMethodValueType::Float => Value::Float,
                OSCMethodValueType::String => Value::String,
            }),
            value: method.value,
            description: method.description,
        }
    }
}

static RECEIVER: Mutex<Option<JoinHandle<()>>> = Mutex::const_new(None);

pub async fn get_vrchat_osc_address() -> Option<String> {
    super::VRC_OSC_ADDRESS.lock().await.clone()
}

pub async fn get_vrchat_oscquery_address() -> Option<String> {
    super::VRC_OSCQUERY_ADDRESS.lock().await.clone()
}

pub async fn stop_osc_server() {
    let mut receiver = RECEIVER.lock().await;
    stop_server(&mut receiver).await;
}

async fn stop_receiver(task: JoinHandle<()>) {
    task.abort();
    if let Err(err) = task.await
        && !err.is_cancelled()
    {
        error!("[Core] OSC receiver failed: {err}");
    }
}

async fn stop_server(receiver: &mut Option<JoinHandle<()>>) {
    if let Some(task) = receiver.take() {
        info!("[Core] Stopping OSC server");
        stop_receiver(task).await;
        if let Err(err) = oyasumivr_oscquery::server::deinit().await {
            error!("[Core] Could not terminate OSCQuery server: {err:#?}");
        }
        if let Err(err) = oyasumivr_oscquery::client::deinit().await {
            error!("[Core] Could not terminate OSCQuery client: {err:#?}");
        }
    }
}

pub async fn start_osc_server() -> Option<(String, String)> {
    info!("[Core] Starting OSC server");
    let mut receiver = RECEIVER.lock().await;
    stop_server(&mut receiver).await;
    let receive_socket = match UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).await {
        Ok(s) => s,
        Err(err) => {
            error!(
                "[Core] Could not initialize receive socket for OSC module (socket init): {err}"
            );
            return None;
        }
    };
    let local_addr = match receive_socket.local_addr() {
        Ok(addr) => addr,
        Err(err) => {
            error!("[Core] Could not inspect OSC receive socket address: {err}");
            return None;
        }
    };
    let osc_addr_string = local_addr.to_string();
    let osc_addr_port = local_addr.port();
    info!("[Core] OSC server listening on {osc_addr_string}");
    *receiver = Some(tokio::spawn(super::receive_packets(receive_socket)));

    let osc_query_addr_string =
        match oyasumivr_oscquery::server::init("OyasumiVR", osc_addr_port).await {
            Ok((addr, port)) => {
                info!("[Core] OSCQuery server listening on {addr}:{port}");
                format!("{addr}:{port}")
            }
            Err(e) => {
                error!("[Core] Failed to start OSCQuery server: {e:#?}");
                stop_server(&mut receiver).await;
                return None;
            }
        };
    oyasumivr_oscquery::server::receive_vrchat_avatar_parameters().await;
    if let Err(e) = oyasumivr_oscquery::server::advertise().await {
        error!("[Core] Failed to advertise OSCQuery server: {e:#?}");
        stop_server(&mut receiver).await;
        return None;
    }
    match oyasumivr_oscquery::client::init().await {
        Ok(_) => {
            info!("[Core] OSCQuery client initialized");
        }
        Err(e) => {
            error!("[Core] Failed to initialize OSCQuery client: {e:#?}");
            stop_server(&mut receiver).await;
            return None;
        }
    }
    Some((osc_addr_string, osc_query_addr_string))
}

pub async fn add_osc_method(method: OSCMethod) {
    oyasumivr_oscquery::server::add_osc_method(method.into()).await;
}

pub async fn set_osc_method_value(address: String, value: String) {
    oyasumivr_oscquery::server::set_osc_method_value(address, Some(value)).await;
}

pub async fn osc_send_command(
    addr: String,
    osc_addr: String,
    types: Vec<SupportedOscType>,
    values: Vec<String>,
) -> Result<bool, String> {
    debug!("[Core] Sending OSC command (address={osc_addr}, types={types:?}, values={values:?})");

    let mut data = Vec::with_capacity(types.len().min(values.len()));

    for (osc_type, value) in types.into_iter().zip(values) {
        let osc_value = match osc_type {
            SupportedOscType::Int => value
                .parse::<i32>()
                .map(OscType::Int)
                .map_err(|_| String::from("INVALID_INT_VALUE"))?,
            SupportedOscType::Float => value
                .parse::<f32>()
                .map(OscType::Float)
                .map_err(|_| String::from("INVALID_FLOAT_VALUE"))?,
            SupportedOscType::Boolean => value
                .parse::<bool>()
                .map(OscType::Bool)
                .map_err(|_| String::from("INVALID_BOOL_VALUE"))?,
            SupportedOscType::String => OscType::String(value),
        };
        data.push(osc_value);
    }

    osc_send(addr, osc_addr, data).await
}

pub async fn osc_valid_addr(addr: String) -> bool {
    resolve_osc_address(&addr).await.is_ok()
}

pub async fn set_osc_receive_address_whitelist(whitelist: Vec<String>) {
    *super::OSC_RECEIVE_ADDRESS_WHITELIST.lock().await = whitelist;
}

async fn resolve_osc_address(addr: &str) -> Result<SocketAddr, String> {
    tokio::time::timeout(Duration::from_secs(5), tokio::net::lookup_host(addr))
        .await
        .ok()
        .and_then(Result::ok)
        .and_then(|mut addresses| addresses.find(SocketAddr::is_ipv4))
        .ok_or_else(|| "INVALID_ADDRESS".to_string())
}

async fn osc_send(addr: String, osc_addr: String, data: Vec<OscType>) -> Result<bool, String> {
    let to_addr = resolve_osc_address(&addr).await?;

    let socket_guard = OSC_SEND_SOCKET.lock().await;
    let Some(socket) = socket_guard.as_ref() else {
        return Err(String::from("NO_SOCKET"));
    };
    let msg_buf = encoder::encode(&OscPacket::Message(OscMessage {
        addr: osc_addr.clone(),
        args: data.clone(),
    }))
    .map_err(|_| String::from("ENCODING_ERROR"))?;
    if socket.send_to(&msg_buf, to_addr).is_err() {
        error!(
            "[Core] Failed to send OSC message (addr={addr}, osc_addr={osc_addr}, data={data:?})"
        );
        return Err(String::from("SENDING_ERROR"));
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn resolves_ipv4_hosts_and_rejects_invalid_addresses() {
        for host in ["127.0.0.1", "localhost"] {
            assert!(osc_valid_addr(format!("{host}:9000")).await);
            let address = resolve_osc_address(&format!("{host}:9000")).await.unwrap();
            assert_eq!(
                address.ip(),
                std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST)
            );
        }
        #[cfg(windows)]
        assert!(osc_valid_addr(format!("{}:9000", std::env::var("COMPUTERNAME").unwrap())).await);
        for addr in [
            "no-port",
            "invalid host:9000",
            "[::1]:9000",
            "localhost:65536",
            "oyasumivr-no-such-host.invalid:9000",
        ] {
            assert!(!osc_valid_addr(addr.into()).await);
        }
    }

    #[tokio::test]
    async fn receiver_filters_packets_and_releases_idle_port_on_stop() {
        let socket = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let addr = socket.local_addr().unwrap();
        let sender = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let mut events = crate::events::subscribe_events();
        set_osc_receive_address_whitelist(vec!["/allowed".into()]).await;
        let task = tokio::spawn(super::super::receive_packets(socket));
        sender.send_to(b"invalid", addr).await.unwrap();
        for path in ["/ignored", "/allowed"] {
            let packet = OscPacket::Message(OscMessage {
                addr: path.into(),
                args: vec![OscType::String("hello".into()), OscType::Bool(true)],
            });
            let bytes = encoder::encode(&packet).unwrap();
            sender.send_to(&bytes, addr).await.unwrap();
        }
        let received = tokio::time::timeout(Duration::from_secs(2), async {
            loop {
                let event = events.recv().await.unwrap();
                if event.name == "osc-message-received-event" {
                    break event.payload;
                }
            }
        })
        .await;
        set_osc_receive_address_whitelist(vec![]).await;
        tokio::time::timeout(Duration::from_secs(2), stop_receiver(task))
            .await
            .expect("an idle receive must not block shutdown");
        let _rebound = UdpSocket::bind(addr).await.unwrap();
        assert_eq!(
            received.unwrap(),
            serde_json::json!({
                "address": "/allowed",
                "values": [
                    {"kind": "string", "value": "hello"},
                    {"kind": "bool", "value": "true"}
                ]
            })
        );
    }

    #[tokio::test]
    async fn sends_a_loopback_packet_with_a_bounded_timeout() {
        let receiver = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let receiver_port = receiver.local_addr().unwrap().port();
        let receiver_task = tokio::spawn(async move {
            let mut buffer = [0; 128];
            let (size, _) = receiver.recv_from(&mut buffer).await.unwrap();
            buffer[..size].to_vec()
        });
        *OSC_SEND_SOCKET.lock().await = Some(std::net::UdpSocket::bind("127.0.0.1:0").unwrap());
        let result = osc_send(
            format!("127.0.0.1:{receiver_port}"),
            "/oyasumi/test".into(),
            vec![OscType::Int(7)],
        )
        .await;
        *OSC_SEND_SOCKET.lock().await = None;
        assert_eq!(result, Ok(true));
        let received = tokio::time::timeout(Duration::from_secs(2), receiver_task)
            .await
            .expect("the loopback packet must arrive")
            .unwrap();
        let (_, packet) = rosc::decoder::decode_udp(&received).unwrap();
        assert_eq!(
            packet,
            OscPacket::Message(OscMessage {
                addr: "/oyasumi/test".into(),
                args: vec![OscType::Int(7)]
            })
        );
    }
}
