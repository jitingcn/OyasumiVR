#[cfg(not(windows))]
use super::device::AudioDeviceDto;

#[cfg(windows)]
mod platform {
    use std::sync::Arc;

    use futures_util::future::join_all;
    use log::error;
    use tokio::runtime::Handle;
    use tokio::sync::Mutex;
    use tokio::sync::mpsc::{Receiver, Sender, channel};
    use windows::Win32::Media::Audio::{
        DEVICE_STATE, DEVICE_STATE_ACTIVE, EDataFlow, ERole, IMMDeviceEnumerator,
        IMMNotificationClient, IMMNotificationClient_Impl, MMDeviceEnumerator, eAll, eCapture,
        eCommunications, eMultimedia, eRender,
    };
    use windows::Win32::System::Com::{
        CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
    };
    use windows::core::PCWSTR;

    use super::super::super::events::AudioDevicesUpdatedEvent;
    use super::super::device::{AudioDevice, AudioDeviceDto, AudioDeviceType};
    use super::super::wrappers::{
        AudioDeviceManagerIMMDeviceEnumerator, AudioDeviceManagerIMMNotificationClient,
    };

    #[derive(Debug)]
    enum DeviceNotification {
        Added,
        Removed { device_id: String },
        StateChanged { device_id: String, state: u32 },
        DefaultDeviceChanged { flow: EDataFlow },
        PropertyValueChanged { device_id: String },
    }

    pub struct AudioDeviceManagerState {
        devices: Mutex<Vec<AudioDevice>>,
        enumerator: Mutex<AudioDeviceManagerIMMDeviceEnumerator>,
        mic_activity_device_id: Mutex<Option<String>>,
        mic_activity_enabled: Mutex<bool>,
        mic_level_reporting_enabled: Mutex<bool>,
        mic_activation_threshold: Mutex<f32>,
        _notification_client: Mutex<AudioDeviceManagerIMMNotificationClient>,
    }

    impl AudioDeviceManagerState {
        pub async fn notify_devices_changed(&self) {
            let devices = self.get_devices().await;
            AudioDevicesUpdatedEvent(devices).emit();
        }

        pub async fn get_devices(&self) -> Vec<AudioDeviceDto> {
            let devices = self.devices.lock().await;
            let futures: Vec<_> = devices.iter().map(AudioDeviceDto::from).collect();
            join_all(futures).await
        }

        pub async fn evaluate_capture_device_metering(&self) {
            let devices = self.devices.lock().await;
            let report_levels = *self.mic_level_reporting_enabled.lock().await;
            let enabled = report_levels || *self.mic_activity_enabled.lock().await;
            let device_id = self.mic_activity_device_id.lock().await;
            let mut selected = None;
            for device in devices.iter() {
                if device.get_device_type() != AudioDeviceType::Capture {
                    continue;
                }
                let matches = enabled
                    && match device_id.as_deref() {
                        Some("DEFAULT") => device.is_default().await,
                        Some(id) => device.get_id() == id,
                        None => false,
                    };
                if matches {
                    selected = Some(device);
                } else {
                    device.disable_metering().await;
                }
            }
            if let Some(device) = selected {
                let threshold = *self.mic_activation_threshold.lock().await;
                device.enable_metering(threshold, report_levels).await;
            }
        }
    }

    pub struct AudioDeviceManager {
        state: Arc<AudioDeviceManagerState>,
    }

    impl AudioDeviceManager {
        pub async fn create() -> Result<Self, String> {
            // SAFETY: Initializes COM in MTA mode and creates the system `MMDeviceEnumerator`.
            let manager = unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED).ok();
                let enumerator: IMMDeviceEnumerator =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                        .map_err(|e| e.to_string())?;
                let (refresh_tx, refresh_rx) = channel::<DeviceNotification>(10);
                let notification_client = AudioDeviceManagerNotificationClient::new(refresh_tx);
                let notification_client: IMMNotificationClient = notification_client.into();
                enumerator
                    .RegisterEndpointNotificationCallback(&notification_client)
                    .map_err(|e| e.to_string())?;
                let manager = Self {
                    state: Arc::new(AudioDeviceManagerState {
                        enumerator: Mutex::new(AudioDeviceManagerIMMDeviceEnumerator(enumerator)),
                        devices: Mutex::default(),
                        mic_activity_enabled: Mutex::new(false),
                        mic_level_reporting_enabled: Mutex::new(false),
                        mic_activation_threshold: Mutex::new(0.04),
                        mic_activity_device_id: Mutex::default(),
                        _notification_client: Mutex::new(AudioDeviceManagerIMMNotificationClient(
                            notification_client,
                        )),
                    }),
                };
                manager.process_events(refresh_rx);
                manager
            };
            Ok(manager)
        }

        pub async fn get_devices(&self) -> Vec<AudioDeviceDto> {
            self.state.get_devices().await
        }

        pub async fn set_mic_activity_device_id(&self, device_id: Option<String>) {
            *self.state.mic_activity_device_id.lock().await = device_id;
            self.state.evaluate_capture_device_metering().await;
        }

        pub async fn set_mic_level_reporting_enabled(&self, enabled: bool) {
            *self.state.mic_level_reporting_enabled.lock().await = enabled;
            self.state.evaluate_capture_device_metering().await;
        }

        pub async fn set_mic_activation_threshold(&self, value: f32) {
            *self.state.mic_activation_threshold.lock().await = value;
            self.state.evaluate_capture_device_metering().await;
        }

        pub async fn set_mic_activity_enabled(&self, enabled: bool) {
            *self.state.mic_activity_enabled.lock().await = enabled;
            self.state.evaluate_capture_device_metering().await;
        }

        async fn process_event(
            state: Arc<AudioDeviceManagerState>,
            mut notification: DeviceNotification,
        ) {
            loop {
                match notification {
                    DeviceNotification::Added => {
                        if let Err(e) =
                            AudioDeviceManager::_refresh_audio_devices(state.clone()).await
                        {
                            error!("[Core] Could not refresh audio devices: {e:?}");
                        }
                        break;
                    }
                    DeviceNotification::Removed { device_id } => {
                        let mut devices = state.devices.lock().await;
                        if let Some(index) = devices
                            .iter()
                            .position(|device| device.get_id() == device_id)
                        {
                            devices[index].disable_metering().await;
                            devices.remove(index);
                        }
                        drop(devices);
                        AudioDeviceManager::determine_all_default_devices(&state).await;
                        state.evaluate_capture_device_metering().await;
                        break;
                    }
                    DeviceNotification::StateChanged {
                        device_id,
                        state: device_state,
                    } => {
                        let known_device = state
                            .devices
                            .lock()
                            .await
                            .iter()
                            .any(|device| device.get_id() == device_id);
                        let is_active = device_state == DEVICE_STATE_ACTIVE.0;
                        if is_active && !known_device {
                            notification = DeviceNotification::Added;
                            continue;
                        } else if !is_active && known_device {
                            notification = DeviceNotification::Removed { device_id };
                            continue;
                        }
                        break;
                    }
                    DeviceNotification::DefaultDeviceChanged { flow } => {
                        if (flow == eAll || flow == eRender)
                            && let Err(e) = AudioDeviceManager::determine_default_devices(
                                state.as_ref(),
                                AudioDeviceType::Render,
                                false,
                            )
                            .await
                        {
                            error!("[Core] Could not determine default render devices: {e:?}");
                        }
                        if (flow == eAll || flow == eCapture)
                            && let Err(e) = AudioDeviceManager::determine_default_devices(
                                state.as_ref(),
                                AudioDeviceType::Capture,
                                false,
                            )
                            .await
                        {
                            error!("[Core] Could not determine default capture devices: {e:?}");
                        }
                        state.notify_devices_changed().await;
                        state.evaluate_capture_device_metering().await;
                        break;
                    }
                    DeviceNotification::PropertyValueChanged { device_id } => {
                        let devices = state.devices.lock().await;
                        if let Some(device) =
                            devices.iter().find(|device| device.get_id() == device_id)
                            && let Err(e) = device.update_state().await
                        {
                            error!("[Core] Could not fetch state: {e:?}");
                        }
                        break;
                    }
                }
            }
        }

        fn process_events(&self, mut rx: Receiver<DeviceNotification>) {
            let state = self.state.clone();
            tokio::task::spawn(async move {
                while let Some(notification) = rx.recv().await {
                    AudioDeviceManager::process_event(state.clone(), notification).await;
                }
            });
        }

        async fn determine_all_default_devices(state: &AudioDeviceManagerState) {
            if let Err(e) = AudioDeviceManager::determine_default_devices(
                state,
                AudioDeviceType::Capture,
                false,
            )
            .await
            {
                error!("[Core] Could not determine default capture devices: {e:?}");
            }
            if let Err(e) =
                AudioDeviceManager::determine_default_devices(state, AudioDeviceType::Render, false)
                    .await
            {
                error!("[Core] Could not determine default render devices: {e:?}");
            }
            state.notify_devices_changed().await;
        }

        async fn determine_default_devices(
            state: &AudioDeviceManagerState,
            device_type: AudioDeviceType,
            notify: bool,
        ) -> windows::core::Result<()> {
            let (default_device, default_communications_device) = {
                let enumerator = state.enumerator.lock().await;
                // SAFETY: Valid COM `IMMDeviceEnumerator` guarded by mutex.
                unsafe {
                    let default_device = enumerator
                        .0
                        .GetDefaultAudioEndpoint(device_type.into(), eMultimedia)
                        .ok()
                        .and_then(|d| AudioDevice::get_id_from_mmdevice(&d).ok());
                    let default_communications_device = enumerator
                        .0
                        .GetDefaultAudioEndpoint(device_type.into(), eCommunications)
                        .ok()
                        .and_then(|d| AudioDevice::get_id_from_mmdevice(&d).ok());
                    (default_device, default_communications_device)
                }
            };
            let devices = state.devices.lock().await;
            let filtered: Vec<&AudioDevice> = devices
                .iter()
                .filter(|device| device.get_device_type() == device_type)
                .collect();
            if let Some(device_id) = default_device {
                for device in &filtered {
                    device.set_default(device_id == device.get_id()).await;
                }
            }
            if let Some(device_id) = default_communications_device {
                for device in &filtered {
                    device
                        .set_default_communications(device_id == device.get_id())
                        .await;
                }
            }
            drop(devices);
            if notify {
                state.notify_devices_changed().await;
            }
            Ok(())
        }

        pub async fn refresh_audio_devices(&self) -> Result<(), String> {
            AudioDeviceManager::_refresh_audio_devices(self.state.clone())
                .await
                .map_err(|e| e.to_string())
        }

        async fn _refresh_audio_devices(
            state: Arc<AudioDeviceManagerState>,
        ) -> windows::core::Result<()> {
            let new_devices = {
                let enumerator = state.enumerator.lock().await;
                // SAFETY: Valid COM `IMMDeviceEnumerator` guarded by mutex.
                unsafe {
                    let collection = enumerator.0.EnumAudioEndpoints(eAll, DEVICE_STATE_ACTIVE)?;
                    let count = collection.GetCount()?;
                    let mut devices = Vec::with_capacity(count as usize);
                    for i in 0..count {
                        match collection.Item(i) {
                            Ok(device) => match AudioDevice::new(device) {
                                Ok(device) => devices.push(device),
                                Err(err) => error!("Could not get audio endpoint: {err:?}"),
                            },
                            Err(err) => error!("Could not get audio endpoint: {err:?}"),
                        }
                    }
                    devices
                }
            };
            let mut devices = state.devices.lock().await;
            for device in devices.iter() {
                device.disable_metering().await;
            }
            devices.clear();
            devices.extend(new_devices);
            for device in devices.iter() {
                let _ = device.update_state().await;
            }
            drop(devices);
            AudioDeviceManager::determine_all_default_devices(&state).await;
            state.evaluate_capture_device_metering().await;
            Ok(())
        }

        pub async fn set_volume(&self, device_id: String, volume: f32) -> Result<(), String> {
            let locked_devices = self.state.devices.lock().await;
            let Some(device) = locked_devices
                .iter()
                .find(|device| device.get_id() == device_id)
            else {
                error!("[Core] Attempted setting volume for unknown device: {device_id}");
                return Err(String::from("DEVICE_NOT_FOUND"));
            };
            device.set_volume(volume).await.map_err(|e| {
                error!("[Core] Could not set volume for audio device ({device_id}): {e:?}");
                format!("{e:?}")
            })
        }

        pub async fn set_mute(&self, device_id: String, mute: bool) -> Result<(), String> {
            let locked_devices = self.state.devices.lock().await;
            let Some(device) = locked_devices
                .iter()
                .find(|device| device.get_id() == device_id)
            else {
                error!("[Core] Attempted setting mute state for unknown device: {device_id}");
                return Err(String::from("DEVICE_NOT_FOUND"));
            };
            device.set_mute(mute).await.map_err(|e| {
                error!("[Core] Could not set mute state for audio device ({device_id}): {e:?}");
                format!("{e:?}")
            })
        }
    }

    #[windows::core::implement(IMMNotificationClient)]
    struct AudioDeviceManagerNotificationClient {
        refresh_tx: Sender<DeviceNotification>,
        handle: Handle,
    }

    impl AudioDeviceManagerNotificationClient {
        fn new(refresh_tx: Sender<DeviceNotification>) -> Self {
            Self {
                refresh_tx,
                handle: Handle::current(),
            }
        }
    }

    impl IMMNotificationClient_Impl for AudioDeviceManagerNotificationClient_Impl {
        #[allow(non_snake_case)]
        fn OnDeviceStateChanged(
            &self,
            pwstrdeviceid: &PCWSTR,
            dwnewstate: DEVICE_STATE,
        ) -> windows::core::Result<()> {
            let device_id = AudioDevice::get_id_from_pcwstr(pwstrdeviceid).unwrap_or_default();
            let tx = self.refresh_tx.clone();
            self.handle.spawn(async move {
                if let Err(e) = tx
                    .send(DeviceNotification::StateChanged {
                        device_id,
                        state: dwnewstate.0,
                    })
                    .await
                {
                    error!(
                        "[Core] OnDeviceStateChanged could not send channel notification: {e:?}"
                    );
                }
            });
            Ok(())
        }

        #[allow(non_snake_case)]
        fn OnDeviceAdded(&self, _pwstrdeviceid: &PCWSTR) -> windows::core::Result<()> {
            let tx = self.refresh_tx.clone();
            self.handle.spawn(async move {
                if let Err(e) = tx.send(DeviceNotification::Added).await {
                    error!("[Core] OnDeviceAdded could not send channel notification: {e:?}");
                }
            });
            Ok(())
        }

        #[allow(non_snake_case)]
        fn OnDeviceRemoved(&self, pwstrdeviceid: &PCWSTR) -> windows::core::Result<()> {
            let device_id = AudioDevice::get_id_from_pcwstr(pwstrdeviceid).unwrap_or_default();
            let tx = self.refresh_tx.clone();
            self.handle.spawn(async move {
                if let Err(e) = tx.send(DeviceNotification::Removed { device_id }).await {
                    error!("[Core] OnDeviceRemoved could not send channel notification: {e:?}");
                }
            });
            Ok(())
        }

        #[allow(non_snake_case)]
        fn OnDefaultDeviceChanged(
            &self,
            flow: EDataFlow,
            _role: ERole,
            _pwstrdeviceid: &PCWSTR,
        ) -> windows::core::Result<()> {
            let tx = self.refresh_tx.clone();
            self.handle.spawn(async move {
                if let Err(e) = tx
                    .send(DeviceNotification::DefaultDeviceChanged { flow })
                    .await
                {
                    error!(
                        "[Core] OnDefaultDeviceChanged could not send channel notification: {e:?}"
                    );
                }
            });
            Ok(())
        }

        #[allow(non_snake_case)]
        fn OnPropertyValueChanged(
            &self,
            pwstrdeviceid: &PCWSTR,
            _key: &windows::Win32::Foundation::PROPERTYKEY,
        ) -> windows::core::Result<()> {
            let device_id = AudioDevice::get_id_from_pcwstr(pwstrdeviceid).unwrap_or_default();
            let tx = self.refresh_tx.clone();
            self.handle.spawn(async move {
                if let Err(e) = tx
                    .send(DeviceNotification::PropertyValueChanged { device_id })
                    .await
                {
                    error!(
                        "[Core] OnPropertyValueChanged could not send channel notification: {e:?}"
                    );
                }
            });
            Ok(())
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::AudioDeviceDto;

    pub struct AudioDeviceManager;

    impl AudioDeviceManager {
        pub async fn create() -> Result<Self, String> {
            Ok(Self)
        }

        pub async fn refresh_audio_devices(&self) -> Result<(), String> {
            Ok(())
        }

        pub async fn get_devices(&self) -> Vec<AudioDeviceDto> {
            Vec::new()
        }

        pub async fn set_volume(&self, _device_id: String, _volume: f32) -> Result<(), String> {
            Err("windows-only".to_string())
        }

        pub async fn set_mute(&self, _device_id: String, _mute: bool) -> Result<(), String> {
            Err("windows-only".to_string())
        }

        pub async fn set_mic_activity_device_id(&self, _device_id: Option<String>) {}

        pub async fn set_mic_activation_threshold(&self, _value: f32) {}

        pub async fn set_mic_activity_enabled(&self, _enabled: bool) {}

        pub async fn set_mic_level_reporting_enabled(&self, _enabled: bool) {}
    }
}

pub use platform::AudioDeviceManager;
