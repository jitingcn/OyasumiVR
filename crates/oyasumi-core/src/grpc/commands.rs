pub async fn get_core_grpc_port() -> Option<u32> {
    *super::SERVER_PORT.lock().await
}

pub async fn get_core_grpc_web_port() -> Option<u32> {
    *super::SERVER_WEB_PORT.lock().await
}
