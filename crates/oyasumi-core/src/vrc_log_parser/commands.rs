use log::info;
use std::sync::LazyLock;
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;

static CANCELLATION_TOKEN: LazyLock<Mutex<Option<CancellationToken>>> =
    LazyLock::new(Default::default);

pub async fn init_vrc_log_watcher() {
    info!("[Core] Initializing VRChat Log Watcher...");
    if let Some(token) = CANCELLATION_TOKEN.lock().await.take() {
        token.cancel();
    }
    let cancellation_token = super::start_log_locator_task();
    *CANCELLATION_TOKEN.lock().await = Some(cancellation_token);
}

pub async fn stop_vrc_log_watcher() {
    if let Some(token) = CANCELLATION_TOKEN.lock().await.take() {
        token.cancel();
    }
}
