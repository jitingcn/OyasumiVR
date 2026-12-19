pub mod commands;
pub mod events;
pub mod models;
mod vrchat;

use std::{
    net::{Ipv4Addr, UdpSocket},
    sync::LazyLock,
};

use events::{OscMessageReceivedEvent, VrcOscAddressChangedEvent, VrcOscQueryAddressChangedEvent};
use log::{error, info, warn};
use models::{OSCMessage, OSCValue};
use rosc::{OscPacket, OscType};
use tokio::sync::Mutex;

pub static OSC_SEND_SOCKET: LazyLock<Mutex<Option<UdpSocket>>> = LazyLock::new(Default::default);
pub static OSC_RECEIVE_ADDRESS_WHITELIST: LazyLock<Mutex<Vec<String>>> =
    LazyLock::new(Default::default);
pub static VRC_OSC_ADDRESS: LazyLock<Mutex<Option<String>>> = LazyLock::new(|| Mutex::new(None));
pub static VRC_OSCQUERY_ADDRESS: LazyLock<Mutex<Option<String>>> =
    LazyLock::new(|| Mutex::new(None));

pub async fn init() {
    *OSC_SEND_SOCKET.lock().await = match UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)) {
        Ok(s) => Some(s),
        Err(err) => {
            error!("[Core] Could not initialize send socket for OSC module: {err}");
            return;
        }
    };
    spawn_oscquery_client_task().await;
}

async fn spawn_oscquery_client_task() {
    tokio::spawn(async {
        loop {
            tokio::time::sleep(tokio::time::Duration::from_secs(5)).await;
            let mut oscquery_addr = oyasumivr_oscquery::client::get_vrchat_oscquery_address().await;
            if let Some((host, port)) = oscquery_addr.clone() {
                let response = reqwest::get(format!("http://{host}:{port}/?HOST_INFO")).await;
                if response.as_ref().is_err_and(|_| true)
                    || response.as_ref().is_ok_and(|r| r.status() != 200)
                {
                    oscquery_addr = None;
                }
            }
            let osc_addr = if oscquery_addr.is_some() {
                oyasumivr_oscquery::client::get_vrchat_osc_address().await
            } else {
                None
            };
            set_vr_chat_osc_query_address(oscquery_addr).await;
            set_vr_chat_osc_address(osc_addr).await;
        }
    });
}

async fn receive_packets(socket: tokio::net::UdpSocket) {
    let mut buf = [0u8; rosc::decoder::MTU];
    loop {
        let size = match socket.recv(&mut buf).await {
            Ok(size) => size,
            Err(err) => {
                error!("[Core] Error receiving on OSC socket: {err}");
                return;
            }
        };
        let msg = match rosc::decoder::decode_udp(&buf[..size]) {
            Ok((_, OscPacket::Message(msg))) => msg,
            Ok((_, OscPacket::Bundle(_))) => continue,
            Err(err) => {
                warn!("[Core] Expected OSC packet, but UDP packet was malformed: {err}");
                continue;
            }
        };
        vrchat::process_event(&msg).await;
        if !OSC_RECEIVE_ADDRESS_WHITELIST
            .lock()
            .await
            .contains(&msg.addr)
        {
            continue;
        }
        OscMessageReceivedEvent(OSCMessage {
            address: msg.addr,
            values: msg
                .args
                .into_iter()
                .map(|value| match value {
                    OscType::Int(v) => OSCValue {
                        kind: "int".into(),
                        value: Some(v.to_string()),
                    },
                    OscType::Float(v) => OSCValue {
                        kind: "float".into(),
                        value: Some(v.to_string()),
                    },
                    OscType::String(v) => OSCValue {
                        kind: "string".into(),
                        value: Some(v),
                    },
                    OscType::Bool(v) => OSCValue {
                        kind: "bool".into(),
                        value: Some(v.to_string()),
                    },
                    _ => OSCValue {
                        kind: "unsupported".into(),
                        value: None,
                    },
                })
                .collect(),
        })
        .emit();
    }
}

pub async fn set_vr_chat_osc_query_address(addr: Option<(String, u16)>) {
    let address = addr.map(|(host, port)| format!("{host}:{port}"));
    let current_address = VRC_OSCQUERY_ADDRESS.lock().await.clone();

    if current_address != address {
        match (&current_address, &address) {
            (_, Some(addr)) => info!("[Core] Found VRChat OSCQuery address on {addr}"),
            (Some(addr), None) => info!("[Core] Lost VRChat OSCQuery address {addr}"),
            (None, None) => {}
        }
        *VRC_OSCQUERY_ADDRESS.lock().await = address.clone();
        VrcOscQueryAddressChangedEvent(address).emit();
    }
}

pub async fn set_vr_chat_osc_address(addr: Option<(String, u16)>) {
    let address = addr.map(|(host, port)| format!("{host}:{port}"));
    let current_address = VRC_OSC_ADDRESS.lock().await.clone();

    if current_address != address {
        match (&current_address, &address) {
            (_, Some(addr)) => info!("[Core] Found VRChat OSC address on {addr}"),
            (Some(addr), None) => info!("[Core] Lost VRChat OSC address {addr}"),
            (None, None) => {}
        }
        *VRC_OSC_ADDRESS.lock().await = address.clone();
        VrcOscAddressChangedEvent(address).emit();
    }
}
