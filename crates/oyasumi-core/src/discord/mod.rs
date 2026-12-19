pub mod commands;

#[cfg(windows)]
mod platform {
    use std::{
        sync::LazyLock,
        time::{Duration, SystemTime},
    };

    use discord_sdk as ds;
    use log::error;
    use tokio::{
        sync::{mpsc, oneshot},
        time::{sleep, timeout},
    };

    pub const APP_ID: ds::AppId = 1223302812021035169;
    const RPC_TIMEOUT: Duration = Duration::from_secs(4);

    #[derive(PartialEq)]
    struct Activity {
        details: String,
        state: String,
        asset: String,
        asset_label: Option<String>,
    }

    type Request = (Option<Activity>, oneshot::Sender<bool>);
    static REQUESTS: LazyLock<mpsc::Sender<Request>> = LazyLock::new(|| {
        let (tx, rx) = mpsc::channel(1);
        tokio::spawn(run(rx));
        tx
    });

    async fn request(activity: Option<Activity>) -> bool {
        let (tx, rx) = oneshot::channel();
        if REQUESTS.send((activity, tx)).await.is_err() {
            return false;
        }
        rx.await.unwrap_or(false)
    }

    pub async fn clear_activity() -> bool {
        request(None).await
    }

    pub async fn update_activity(
        details: String,
        state: String,
        asset: String,
        asset_label: Option<String>,
    ) -> bool {
        request(Some(Activity {
            details,
            state,
            asset,
            asset_label,
        }))
        .await
    }

    async fn run(mut requests: mpsc::Receiver<Request>) {
        while let Some((activity, reply)) = requests.recv().await {
            let _ = reply.send(false);
            let Some(mut desired) = activity else {
                continue;
            };
            let mut started = SystemTime::now();
            let mut connecting = std::pin::pin!(connect(false));
            let mut client: Option<Client> = None;
            loop {
                tokio::select! {
                    biased;
                    request = requests.recv() => {
                        let Some((activity, reply)) = request else { return };
                        let Some(activity) = activity else {
                            let ok = match &client {
                                Some(client) => client.clear().await,
                                None => false,
                            };
                            let _ = reply.send(ok);
                            break;
                        };
                        if desired == activity {
                            let _ = reply.send(client.is_some());
                            continue;
                        }
                        if desired.asset != activity.asset {
                            started = SystemTime::now();
                        }
                        desired = activity;
                        let ok = match &client {
                            Some(client) => client.publish(&desired, started).await,
                            None => false,
                        };
                        let _ = reply.send(ok);
                        if !ok && client.is_some() {
                            client = None;
                            connecting.set(connect(true));
                        }
                    }
                    connected = &mut connecting, if client.is_none() => {
                        if connected.publish(&desired, started).await {
                            client = Some(connected);
                        } else {
                            connecting.set(connect(true));
                        }
                    }
                    () = async { client.as_mut().unwrap().disconnected().await }, if client.is_some() => {
                        client = None;
                        connecting.set(connect(true));
                    }
                }
            }
        }
    }

    struct Client {
        discord: ds::Discord,
        user: ds::wheel::UserSpoke,
        runtime: Option<tokio::runtime::Runtime>,
    }

    impl Client {
        async fn disconnected(&mut self) {
            while self.user.0.changed().await.is_ok() {
                if matches!(*self.user.0.borrow(), ds::wheel::UserState::Disconnected(_)) {
                    break;
                }
            }
        }

        async fn clear(&self) -> bool {
            matches!(
                timeout(RPC_TIMEOUT, self.discord.clear_activity()).await,
                Ok(Ok(_))
            )
        }

        async fn publish(&self, activity: &Activity, started: SystemTime) -> bool {
            let rp = ds::activity::ActivityBuilder::default()
                .details(activity.details.as_str())
                .state(activity.state.as_str())
                .assets(
                    ds::activity::Assets::default()
                        .large(activity.asset.as_str(), activity.asset_label.clone()),
                )
                .button(ds::activity::Button {
                    label: "OyasumiVR".to_owned(),
                    url: "https://store.steampowered.com/app/2538150/OyasumiVR__VR_Sleeping_Utilities/"
                        .to_owned(),
                })
                .start_timestamp(started);
            matches!(
                timeout(RPC_TIMEOUT, self.discord.update_activity(rp)).await,
                Ok(Ok(_))
            )
        }
    }

    impl Drop for Client {
        fn drop(&mut self) {
            if let Some(runtime) = self.runtime.take() {
                runtime.shutdown_background();
            }
        }
    }

    async fn connect(retry: bool) -> Client {
        if retry {
            sleep(Duration::from_secs(5)).await;
        }
        loop {
            match make_client() {
                Ok(mut client) => {
                    while client.user.0.changed().await.is_ok() {
                        if matches!(*client.user.0.borrow(), ds::wheel::UserState::Connected(_)) {
                            return client;
                        }
                    }
                }
                Err(err) => error!("[Core] Could not initialize Discord SDK: {err}"),
            }
            sleep(Duration::from_secs(5)).await;
        }
    }

    fn make_client() -> Result<Client, String> {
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
            ds::Discord::new(
                ds::DiscordApp::PlainId(APP_ID),
                ds::Subscriptions::ACTIVITY,
                Box::new(handler),
            )
        };
        match discord {
            Ok(discord) => Ok(Client {
                discord,
                user: wheel.user(),
                runtime: Some(runtime),
            }),
            Err(err) => {
                runtime.shutdown_background();
                Err(format!("failed to create Discord client: {err}"))
            }
        }
    }
}

#[cfg(not(windows))]
mod platform {
    pub const APP_ID: i64 = 1223302812021035169;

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

pub use platform::{APP_ID, clear_activity, update_activity};
