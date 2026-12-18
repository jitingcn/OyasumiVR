pub mod commands;

#[cfg(windows)]
mod platform {
    use std::{
        sync::LazyLock,
        time::{Duration, SystemTime},
    };

    pub use discord_sdk as ds;
    use log::error;
    use tokio::{sync::Mutex, time::timeout};

    pub const APP_ID: ds::AppId = 1223302812021035169;

    static DISCORD_ACTIVE: LazyLock<Mutex<bool>> = LazyLock::new(|| Mutex::new(false));
    static DISCORD_CLIENT: LazyLock<Mutex<Option<Client>>> = LazyLock::new(Default::default);
    static LAST_ACTIVITY_UPDATE: LazyLock<Mutex<Option<ActivityUpdate>>> =
        LazyLock::new(Default::default);

    pub async fn init() {
        tokio::task::spawn(async {
            loop {
                {
                    let res = is_discord_ipc_pipe_open();
                    let mut discord_active = DISCORD_ACTIVE.lock().await;
                    if *discord_active != res {
                        *discord_active = res;
                        drop(discord_active);
                        if res {
                            on_discord_started().await;
                        } else {
                            on_discord_stopped().await;
                        }
                    }
                }
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        });
    }

    /// Whether any Discord client (Stable, PTB, Canary) serves RPC, found by name in the pipe list.
    /// Opening a pipe to check it would take one of Discord's connection slots.
    fn is_discord_ipc_pipe_open() -> bool {
        std::fs::read_dir(r"\\.\pipe\")
            .map(|pipes| {
                pipes.flatten().any(|pipe| {
                    pipe.file_name()
                        .to_string_lossy()
                        .starts_with("discord-ipc-")
                })
            })
            .unwrap_or(false)
    }

    pub async fn on_discord_started() {
        tokio::time::sleep(Duration::from_secs(10)).await;
        let client = match make_client(ds::Subscriptions::ACTIVITY).await {
            Ok(client) => Some(client),
            Err(err) => {
                error!("[Core] Could not initialize Discord SDK: {err}");
                None
            }
        };
        {
            *DISCORD_ACTIVE.lock().await = client.is_some();
            *DISCORD_CLIENT.lock().await = client;
        }
        {
            let last_activity_update = LAST_ACTIVITY_UPDATE.lock().await.clone();
            if let Some(last_activity_update) = last_activity_update {
                let _ = update_activity(
                    last_activity_update.details,
                    last_activity_update.state,
                    last_activity_update.asset,
                    last_activity_update.asset_label,
                )
                .await;
            }
        }
    }

    pub async fn on_discord_stopped() {
        DISCORD_CLIENT.lock().await.take();
        *DISCORD_ACTIVE.lock().await = false;
    }

    #[derive(Clone)]
    struct ActivityUpdate {
        details: String,
        state: String,
        asset: String,
        asset_label: Option<String>,
    }

    pub async fn clear_activity() -> bool {
        *LAST_ACTIVITY_UPDATE.lock().await = None;
        let client_guard = match timeout(Duration::from_secs(2), DISCORD_CLIENT.lock()).await {
            Ok(res) => res,
            Err(_) => return false,
        };
        let Some(client) = client_guard.as_ref() else {
            return false;
        };

        match timeout(Duration::from_secs(4), client.discord.clear_activity()).await {
            Ok(res) => {
                if let Err(err) = res {
                    drop(client_guard);
                    match err {
                        ds::Error::NoConnection
                        | ds::Error::TimedOut
                        | ds::Error::Close(_)
                        | ds::Error::CorruptConnection => on_discord_stopped().await,
                        _ => {}
                    }
                    false
                } else {
                    true
                }
            }
            Err(_) => {
                drop(client_guard);
                on_discord_stopped().await;
                false
            }
        }
    }

    pub async fn update_activity(
        details: String,
        state: String,
        asset: String,
        asset_label: Option<String>,
    ) -> bool {
        *LAST_ACTIVITY_UPDATE.lock().await = Some(ActivityUpdate {
            details: details.clone(),
            state: state.clone(),
            asset: asset.clone(),
            asset_label: asset_label.clone(),
        });
        let client_guard = match timeout(Duration::from_secs(2), DISCORD_CLIENT.lock()).await {
            Ok(res) => res,
            Err(_) => return false,
        };
        let Some(client) = client_guard.as_ref() else {
            return false;
        };
        let rp = ds::activity::ActivityBuilder::default()
            .details(details.as_str())
            .state(state.as_str())
            .assets(ds::activity::Assets::default().large(asset.as_str(), asset_label))
            .button(ds::activity::Button {
                label: "OyasumiVR".to_owned(),
                url: "https://store.steampowered.com/app/2538150/OyasumiVR__VR_Sleeping_Utilities/"
                    .to_owned(),
            })
            .start_timestamp(SystemTime::now());

        match timeout(Duration::from_secs(4), client.discord.update_activity(rp)).await {
            Ok(res) => {
                if let Err(err) = res {
                    drop(client_guard);
                    match err {
                        ds::Error::NoConnection
                        | ds::Error::TimedOut
                        | ds::Error::Close(_)
                        | ds::Error::CorruptConnection => on_discord_stopped().await,
                        _ => {}
                    }
                    false
                } else {
                    true
                }
            }
            Err(_) => {
                drop(client_guard);
                on_discord_stopped().await;
                false
            }
        }
    }

    struct Client {
        pub discord: ds::Discord,
        runtime: Option<tokio::runtime::Runtime>,
    }

    impl Drop for Client {
        fn drop(&mut self) {
            if let Some(runtime) = self.runtime.take() {
                runtime.shutdown_background();
            }
        }
    }

    async fn make_client(subs: ds::Subscriptions) -> Result<Client, String> {
        let (wheel, handler) = ds::wheel::Wheel::new(Box::new(|err| {
            error!("[Core] Could not initialize Discord SDK Client: {err}");
        }));

        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(1)
            .thread_name("discord")
            .enable_all()
            .build()
            .map_err(|err| format!("failed to create Discord runtime: {err}"))?;
        let discord = {
            let _runtime_guard = runtime.enter();
            ds::Discord::new(ds::DiscordApp::PlainId(APP_ID), subs, Box::new(handler))
        };
        let discord = match discord {
            Ok(discord) => discord,
            Err(err) => {
                runtime.shutdown_background();
                return Err(format!("failed to create Discord client: {err}"));
            }
        };
        let client = Client {
            discord,
            runtime: Some(runtime),
        };

        let mut user = wheel.user();
        user.0
            .changed()
            .await
            .map_err(|err| format!("failed to get user state: {err}"))?;
        let _user = match &*user.0.borrow() {
            ds::wheel::UserState::Connected(user) => user.clone(),
            ds::wheel::UserState::Disconnected(err) => {
                return Err(format!("failed to connect to Discord: {err}"));
            }
        };

        Ok(client)
    }
}

#[cfg(not(windows))]
mod platform {
    pub const APP_ID: i64 = 1223302812021035169;

    pub async fn init() {}

    pub async fn clear_activity() -> bool {
        false
    }

    pub async fn update_activity(
        _details: String,
        _state: String,
        _asset: String,
        _asset_label: Option<String>,
    ) -> bool {
        false
    }
}

pub use platform::{APP_ID, clear_activity, init, update_activity};
