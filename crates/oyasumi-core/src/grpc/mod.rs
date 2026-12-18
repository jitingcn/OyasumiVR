use log::{error, info};
use models::oyasumi_core::oyasumi_core_server::OyasumiCoreServer;
use server::OyasumiCoreServerImpl;
use std::{net::SocketAddr, sync::LazyLock};
use tokio::sync::Mutex;
use tokio_stream::wrappers::TcpListenerStream;
use tonic::transport::Server;

pub mod commands;
pub mod events;
mod server;

pub const CORE_GRPC_DEV_PORT: u16 = 5176;

pub mod models {
    pub mod oyasumi_core {
        tonic::include_proto!("oyasumi_core");
    }

    pub mod elevated_sidecar {
        tonic::include_proto!("oyasumi_elevated_sidecar");
    }
}

pub static SERVER_PORT: LazyLock<Mutex<Option<u32>>> = LazyLock::new(Default::default);
pub static SERVER_WEB_PORT: LazyLock<Mutex<Option<u32>>> = LazyLock::new(Default::default);

fn is_core_dev_mode() -> bool {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--core-mode=dev" || arg == "-c=dev" {
            return true;
        }
        if (arg == "--core-mode" || arg == "-c") && args.next().as_deref() == Some("dev") {
            return true;
        }
    }
    false
}

pub async fn init_server() -> u16 {
    let port = if is_core_dev_mode() {
        CORE_GRPC_DEV_PORT
    } else {
        0
    };
    init_server_on_port(port).await
}

pub async fn init_server_on_port(port: u16) -> u16 {
    info!("[Core] Starting gRPC server");
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    info!("[Core] Starting gRPC server on {addr}");
    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(listener) => listener,
        Err(e) => {
            error!("[Core] Failed to bind gRPC server: {e}");
            return 0;
        }
    };
    let server =
        Server::builder().add_service(OyasumiCoreServer::new(OyasumiCoreServerImpl::default()));
    let port = match listener.local_addr() {
        Ok(addr) => addr.port(),
        Err(e) => {
            error!("[Core] Failed to get gRPC server port: {e}");
            return 0;
        }
    };
    info!("[Core] gRPC server listening on port {port}");
    *SERVER_PORT.lock().await = Some(u32::from(port));
    tokio::spawn(async move {
        let stream = TcpListenerStream::new(listener);
        if let Err(e) = server.serve_with_incoming(stream).await {
            error!("[Core] Failed to start gRPC server: {e}");
        }
    });
    port
}

pub async fn init_web_server() -> u16 {
    info!("[Core] Starting gRPC-Web server");
    let addr = SocketAddr::from(([127, 0, 0, 1], 0));
    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(listener) => listener,
        Err(e) => {
            error!("[Core] Failed to bind gRPC-Web server: {e}");
            return 0;
        }
    };
    let server = Server::builder()
        .accept_http1(true)
        .add_service(OyasumiCoreServer::new(OyasumiCoreServerImpl::default()));
    let port = match listener.local_addr() {
        Ok(addr) => addr.port(),
        Err(e) => {
            error!("[Core] Failed to get gRPC-Web server port: {e}");
            return 0;
        }
    };
    info!("[Core] gRPC-Web server listening on port {port}");
    *SERVER_WEB_PORT.lock().await = Some(u32::from(port));
    tokio::spawn(async move {
        let stream = TcpListenerStream::new(listener);
        if let Err(e) = server.serve_with_incoming(stream).await {
            error!("[Core] Failed to start gRPC-Web server: {e}");
        }
    });
    port
}
