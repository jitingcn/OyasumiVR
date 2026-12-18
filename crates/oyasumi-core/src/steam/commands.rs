#[cfg(windows)]
pub async fn steam_active() -> bool {
    super::STEAMWORKS_CLIENT.lock().await.is_some()
}

#[cfg(not(windows))]
pub async fn steam_active() -> bool {
    false
}

#[cfg(windows)]
pub async fn steam_achievement_get(achievement_id: String) -> Result<bool, String> {
    let mut client_guard = super::STEAMWORKS_CLIENT.lock().await;
    let Some(client) = client_guard.as_mut() else {
        return Err("CLIENT_NOT_INITIALIZED".to_string());
    };
    let stats = client.user_stats();
    let achievement = stats.achievement(achievement_id.as_str());
    match achievement.get() {
        Ok(status) => Ok(status),
        Err(_) => Err("FAILED_TO_GET_STATUS".to_string()),
    }
}

#[cfg(not(windows))]
pub async fn steam_achievement_get(_achievement_id: String) -> Result<bool, String> {
    Err("windows-only".to_string())
}

#[cfg(windows)]
pub async fn steam_achievement_set(achievement_id: String, unlocked: bool) -> Result<(), String> {
    let mut client_guard = super::STEAMWORKS_CLIENT.lock().await;
    let Some(client) = client_guard.as_mut() else {
        return Err("CLIENT_NOT_INITIALIZED".to_string());
    };
    let stats = client.user_stats();
    let achievement = stats.achievement(achievement_id.as_str());
    let status = match achievement.get() {
        Ok(status) => status,
        Err(_) => return Err("FAILED_TO_GET_STATUS".to_string()),
    };
    if status == unlocked {
        return Ok(());
    }
    if unlocked {
        if achievement.set().is_err() {
            return Err("FAILED_TO_SET_STATUS".to_string());
        }
    } else if achievement.clear().is_err() {
        return Err("FAILED_TO_SET_STATUS".to_string());
    }
    match stats.store_stats() {
        Ok(_) => Ok(()),
        Err(_) => Err("FAILED_TO_STORE_STATS".to_string()),
    }
}

#[cfg(not(windows))]
pub async fn steam_achievement_set(_achievement_id: String, _unlocked: bool) -> Result<(), String> {
    Err("windows-only".to_string())
}
