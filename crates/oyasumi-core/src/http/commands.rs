pub async fn get_http_server_port() -> Option<u32> {
    *super::PORT.lock().await
}
