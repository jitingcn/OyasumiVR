pub mod commands;

use bytes::Bytes;
use http_body_util::Full;
use hyper::{Method, Request, Response, body::Incoming, server::conn::http1, service::service_fn};
use hyper_util::rt::TokioIo;
use log::{error, info};
use std::{convert::Infallible, net::SocketAddr, sync::LazyLock};
use tokio::{net::TcpListener, sync::Mutex};

pub const CORE_HTTP_DEV_PORT: u16 = 5177;

/// Body type used for all responses served by the main HTTP server.
pub type ResBody = Full<Bytes>;

pub static PORT: LazyLock<Mutex<Option<u32>>> = LazyLock::new(Default::default);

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

pub async fn init() -> u16 {
    let port = if is_core_dev_mode() {
        CORE_HTTP_DEV_PORT
    } else {
        0
    };
    init_on_port(port).await
}

pub async fn init_on_port(port: u16) -> u16 {
    info!("[Core] Starting HTTP server...");
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = match TcpListener::bind(addr).await {
        Ok(listener) => listener,
        Err(e) => {
            error!("[Core] Failed to bind HTTP server on {addr}: {e}");
            return 0;
        }
    };
    let local_port = match listener.local_addr() {
        Ok(addr) => addr.port(),
        Err(e) => {
            error!("[Core] Failed to read HTTP server port: {e}");
            return 0;
        }
    };
    *PORT.lock().await = Some(u32::from(local_port));
    info!("[Core] Started HTTP server on port {local_port}");
    tokio::spawn(async move {
        loop {
            let stream = match listener.accept().await {
                Ok((stream, _)) => stream,
                Err(e) => {
                    error!("[Core] HTTP server error: {e}");
                    tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                    continue;
                }
            };
            tokio::spawn(async move {
                if let Err(e) = http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), service_fn(request_handler))
                    .await
                {
                    error!("[Core] HTTP server error: {e}");
                }
            });
        }
    });
    local_port
}

async fn request_handler(req: Request<Incoming>) -> Result<Response<ResBody>, Infallible> {
    let path = req.uri().path();
    // GET /image_cache/get
    if req.method() == Method::GET && path == "/image_cache/get" {
        let image_cache = { super::image_cache::INSTANCE.lock().await.clone() };
        let Some(image_cache) = image_cache else {
            return Ok(Response::builder()
                .status(503)
                .body("Image cache not initialized".into())
                .expect("valid static response"));
        };
        return image_cache.handle_request(req).await;
    }
    // GET /font/<font_file>
    if req.method() == Method::GET && path.starts_with("/font/") {
        return handle_font_request(path).await;
    }
    response_404()
}

fn response_404() -> Result<Response<ResBody>, Infallible> {
    Ok(Response::builder()
        .status(404)
        .body("OyasumiVR Main HTTP Server".into())
        .expect("valid static response"))
}

async fn handle_font_request(path: &str) -> Result<Response<ResBody>, Infallible> {
    let font_name = path.strip_prefix("/font/").unwrap_or_default();
    if !font_name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
        || !font_name.ends_with(".woff2")
        || font_name.contains("..")
    {
        return Ok(Response::builder()
            .status(400)
            .header("Access-Control-Allow-Origin", "*")
            .body("Requested invalid font".into())
            .expect("valid static response"));
    }
    let font_path = format!("resources/fonts/{font_name}");
    if !std::path::Path::new(&font_path).exists() {
        return Ok(Response::builder()
            .status(404)
            .header("Access-Control-Allow-Origin", "*")
            .body("Requested font does not exist".into())
            .expect("valid static response"));
    }
    let font_data = match std::fs::read(font_path) {
        Ok(data) => data,
        Err(_) => {
            return Ok(Response::builder()
                .status(500)
                .header("Access-Control-Allow-Origin", "*")
                .body("Requested font could not be served".into())
                .expect("valid static response"));
        }
    };
    Ok(Response::builder()
        .status(200)
        .header("Content-Type", "font/woff2")
        .header("Access-Control-Allow-Origin", "*")
        .body(font_data.into())
        .expect("valid static response"))
}
