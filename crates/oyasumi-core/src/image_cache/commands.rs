pub async fn clean_image_cache(only_expired: bool) -> Result<(), String> {
    let mut guard = super::INSTANCE.lock().await;
    let Some(cache) = guard.as_mut() else {
        return Err("Image cache is not initialized".to_string());
    };
    cache.clean(only_expired).map_err(|error| error.to_string())
}
