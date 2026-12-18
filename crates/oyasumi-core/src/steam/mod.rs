pub mod commands;
pub mod events;

#[cfg(windows)]
use std::sync::LazyLock;

#[cfg(windows)]
use events::SteamworksReadyEvent;
#[cfg(windows)]
use log::{error, warn};
#[cfg(windows)]
use steamworks::{AppId, CallbackHandle, Client, UserStatsReceived};
#[cfg(windows)]
use tokio::sync::Mutex;

#[cfg(windows)]
pub const STEAM_APP_ID: AppId = AppId(2538150);

#[cfg(windows)]
pub static STEAMWORKS_CLIENT: LazyLock<Mutex<Option<Client>>> = LazyLock::new(Mutex::default);
#[cfg(windows)]
pub static STEAMWORKS_USER_STATS_FETCHED: LazyLock<Mutex<bool>> =
    LazyLock::new(|| Mutex::new(false));

#[cfg(windows)]
pub async fn init() {
    if crate::BUILD_FLAVOUR != crate::BuildFlavour::Steam
        && crate::BUILD_FLAVOUR != crate::BuildFlavour::Dev
    {
        return;
    }
    crate::win_dlls::ensure_bundled_dlls_loaded();
    if !crate::win_dlls::is_steam_dll_available() {
        warn!("[Core] steam_api64.dll is unavailable; Steamworks integration disabled.");
        return;
    }
    let client = match Client::init_app(STEAM_APP_ID) {
        Ok(client) => client,
        Err(e) => {
            error!(
                "[Core] Failed to initialize Steamworks client. Steam-related functionality will be disabled. {e:#?}"
            );
            return;
        }
    };
    *STEAMWORKS_CLIENT.lock().await = Some(client);
    crate::cn_compliance::set_steamworks_active(true);
    SteamworksReadyEvent(true).emit();
    tokio::spawn(async {
        let _cb: CallbackHandle = {
            let mut client_guard = STEAMWORKS_CLIENT.lock().await;
            let Some(client) = client_guard.as_mut() else {
                error!(
                    "[Core] Steamworks client was expected, but could not be found. Steam-related functionality will likely not be available. Please file a bug report!"
                );
                return;
            };
            let cb = client.register_callback(|stats: UserStatsReceived| match stats.result {
                Ok(_) => {
                    tokio::spawn(async {
                        *STEAMWORKS_USER_STATS_FETCHED.lock().await = true;
                    });
                }
                Err(e) => {
                    error!("[Core] Failed to fetch user stats from Steamworks: {e:#?}");
                }
            });
            let steam_id = client.user().steam_id().raw();
            client.user_stats().request_user_stats(steam_id);
            cb
        };
        loop {
            {
                let mut client_guard = STEAMWORKS_CLIENT.lock().await;
                if let Some(client) = client_guard.as_mut() {
                    client.run_callbacks();
                }
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
    });
}

#[cfg(not(windows))]
pub async fn init() {}
