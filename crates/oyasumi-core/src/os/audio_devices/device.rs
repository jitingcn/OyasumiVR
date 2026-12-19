use serde::{Deserialize, Serialize};

#[cfg(windows)]
use log::{error, info};
#[cfg(windows)]
use std::ptr::null_mut;
#[cfg(windows)]
use std::sync::Arc;
#[cfg(windows)]
use std::time::{Duration, Instant};
#[cfg(windows)]
use tokio::runtime::Handle;
#[cfg(windows)]
use tokio::sync::Mutex;
#[cfg(windows)]
use tokio::sync::mpsc::{Receiver, Sender, channel};
#[cfg(windows)]
use widestring::U16Str;
#[cfg(windows)]
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
#[cfg(windows)]
use windows::Win32::Media::Audio::Endpoints::{
    IAudioEndpointVolume, IAudioEndpointVolumeCallback, IAudioEndpointVolumeCallback_Impl,
    IAudioMeterInformation,
};
#[cfg(windows)]
use windows::Win32::Media::Audio::{
    AUDIO_VOLUME_NOTIFICATION_DATA, EDataFlow, IMMDevice, IMMEndpoint, eCapture, eRender,
};
#[cfg(windows)]
use windows::Win32::System::Com::StructuredStorage::PropVariantToBSTR;
#[cfg(windows)]
use windows::Win32::System::Com::{CLSCTX_ALL, STGM_READ};
#[cfg(windows)]
use windows::core::{Interface, PCWSTR, PWSTR};

#[cfg(windows)]
use super::super::events::{
    AudioDeviceUpdatedEvent, MicLevelEvent, MicrophoneActivityEvent, MicrophoneActivityMode,
};
#[cfg(windows)]
use super::wrappers::{
    AudioDeviceIAudioEndpointVolume, AudioDeviceIAudioEndpointVolumeCallback,
    AudioDeviceIAudioMeterInformation, AudioDeviceIMMDevice,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceDto {
    pub id: String,
    pub name: String,
    pub device_type: AudioDeviceType,
    pub volume: f32,
    pub mute: bool,
    pub default: bool,
    pub default_communications: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MicLevelReport {
    pub device_id: String,
    pub level: f32,
    pub active: bool,
}

#[derive(Debug, PartialEq, Eq, Clone, Copy, Serialize, Deserialize)]
pub enum AudioDeviceType {
    Capture,
    Render,
}

#[cfg(windows)]
impl AudioDeviceDto {
    pub async fn from(value: &AudioDevice) -> Self {
        AudioDeviceDto::from_state(&value.state).await
    }

    pub async fn from_state(value: &AudioDeviceState) -> Self {
        Self {
            id: value.id.clone(),
            name: value.name.clone(),
            device_type: value.device_type,
            volume: *value.volume.lock().await,
            mute: *value.mute.lock().await,
            default: *value.default.lock().await,
            default_communications: *value.default_communications.lock().await,
        }
    }
}

#[cfg(windows)]
struct Metering {
    task: tokio::task::JoinHandle<()>,
    threshold: f32,
    report_levels: bool,
    active: bool,
}

#[cfg(windows)]
impl Metering {
    fn report_level(&self, device_id: &str, level: f32) {
        if self.report_levels {
            MicLevelEvent(MicLevelReport {
                device_id: device_id.to_owned(),
                level,
                active: self.active,
            })
            .emit();
        }
    }

    fn set_active(&mut self, active: bool) {
        if self.active != active {
            self.active = active;
            MicrophoneActivityEvent {
                active,
                mode: MicrophoneActivityMode::Hardware,
            }
            .emit();
        }
    }
}

#[cfg(windows)]
pub struct AudioDeviceState {
    id: String,
    name: String,
    device_type: AudioDeviceType,
    volume: Mutex<f32>,
    mute: Mutex<bool>,
    default: Mutex<bool>,
    default_communications: Mutex<bool>,
    _mmdevice: Mutex<AudioDeviceIMMDevice>,
    endpoint_volume: Mutex<AudioDeviceIAudioEndpointVolume>,
    meter_information: Mutex<AudioDeviceIAudioMeterInformation>,
    metering: Mutex<Option<Metering>>,
    notification_client: Mutex<AudioDeviceIAudioEndpointVolumeCallback>,
}

#[cfg(windows)]
impl AudioDeviceState {
    pub async fn notify_device_changed(&self) {
        let device = AudioDeviceDto::from_state(self).await;
        AudioDeviceUpdatedEvent(device).emit();
    }
}

#[cfg(windows)]
#[allow(non_upper_case_globals)]
impl From<EDataFlow> for AudioDeviceType {
    fn from(value: EDataFlow) -> Self {
        match value {
            eCapture => AudioDeviceType::Capture,
            eRender => AudioDeviceType::Render,
            _ => panic!("Unknown audio device type"),
        }
    }
}

#[cfg(windows)]
impl From<AudioDeviceType> for EDataFlow {
    fn from(val: AudioDeviceType) -> Self {
        match val {
            AudioDeviceType::Capture => eCapture,
            AudioDeviceType::Render => eRender,
        }
    }
}

#[cfg(windows)]
pub struct AudioDevice {
    state: Arc<AudioDeviceState>,
}

#[cfg(windows)]
impl AudioDevice {
    pub fn new(mmdevice: IMMDevice) -> windows::core::Result<Self> {
        // SAFETY: `mmdevice` is a valid CoreAudio COM endpoint obtained from `MMDeviceEnumerator`
        // on an MTA-initialized thread.
        unsafe {
            let id = AudioDevice::get_id_from_mmdevice(&mmdevice)?;
            let properties = mmdevice.OpenPropertyStore(STGM_READ)?;
            let name = properties.GetValue(&PKEY_Device_FriendlyName)?;
            let name = U16Str::from_slice(&PropVariantToBSTR(&name)?).to_string_lossy();
            let endpoint_volume = mmdevice.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None)?;
            let (on_notify_tx, on_notify_rx) = channel::<()>(10);
            let notification_client = AudioDeviceVolumeNotificationClient::new(on_notify_tx)?;
            let notification_client: IAudioEndpointVolumeCallback = notification_client.into();
            endpoint_volume.RegisterControlChangeNotify(&notification_client)?;
            let endpoint = mmdevice
                .cast::<IMMEndpoint>()
                .expect("Could not get IMMEndpoint from IMMDevice");
            let flow = endpoint.GetDataFlow()?;
            let meter_information =
                mmdevice.Activate::<IAudioMeterInformation>(CLSCTX_ALL, None)?;
            let device = Self {
                state: Arc::new(AudioDeviceState {
                    id,
                    name,
                    device_type: flow.into(),
                    volume: Mutex::new(0.0),
                    mute: Mutex::new(false),
                    default: Mutex::new(false),
                    default_communications: Mutex::new(false),
                    _mmdevice: Mutex::new(AudioDeviceIMMDevice(mmdevice)),
                    endpoint_volume: Mutex::new(AudioDeviceIAudioEndpointVolume(endpoint_volume)),
                    meter_information: Mutex::new(AudioDeviceIAudioMeterInformation(
                        meter_information,
                    )),
                    metering: Mutex::new(None),
                    notification_client: Mutex::new(AudioDeviceIAudioEndpointVolumeCallback(
                        notification_client,
                    )),
                }),
            };
            device.process_notifications(on_notify_rx);
            Ok(device)
        }
    }

    fn process_notifications(&self, mut rx: Receiver<()>) {
        let state = self.state.clone();
        tokio::task::spawn(async move {
            while rx.recv().await.is_some() {
                let _ = AudioDevice::fetch_state(state.clone()).await;
            }
        });
    }

    pub fn get_id(&self) -> String {
        self.state.id.clone()
    }

    pub async fn set_default(&self, default: bool) {
        *self.state.default.lock().await = default;
    }

    pub async fn is_default(&self) -> bool {
        *self.state.default.lock().await
    }

    pub async fn set_default_communications(&self, default_communications: bool) {
        *self.state.default_communications.lock().await = default_communications;
    }

    pub fn get_device_type(&self) -> AudioDeviceType {
        self.state.device_type
    }

    pub async fn update_state(&self) -> windows::core::Result<()> {
        AudioDevice::fetch_state(self.state.clone()).await
    }

    pub async fn fetch_state(state: Arc<AudioDeviceState>) -> windows::core::Result<()> {
        let _ = AudioDevice::fetch_mute(state.clone(), false).await;
        let _ = AudioDevice::fetch_volume(state.clone(), false).await;
        state.notify_device_changed().await;
        Ok(())
    }

    pub async fn set_volume(&self, value: f32) -> windows::core::Result<()> {
        {
            let endpoint_volume = self.state.endpoint_volume.lock().await;
            // SAFETY: Valid COM `IAudioEndpointVolume` pointer guarded by mutex.
            unsafe {
                endpoint_volume
                    .0
                    .SetMasterVolumeLevelScalar(value, null_mut())?;
            }
            *self.state.volume.lock().await = value;
        }
        self.state.notify_device_changed().await;
        Ok(())
    }

    pub async fn set_mute(&self, mute: bool) -> windows::core::Result<()> {
        {
            let endpoint_volume = self.state.endpoint_volume.lock().await;
            // SAFETY: Valid COM `IAudioEndpointVolume` pointer guarded by mutex.
            unsafe { endpoint_volume.0.SetMute(mute, null_mut())? };
            *self.state.mute.lock().await = mute;
        }
        self.state.notify_device_changed().await;
        Ok(())
    }

    async fn fetch_volume(
        state: Arc<AudioDeviceState>,
        notify: bool,
    ) -> windows::core::Result<f32> {
        let volume = {
            let endpoint_volume = state.endpoint_volume.lock().await;
            // SAFETY: Valid COM `IAudioEndpointVolume` pointer guarded by mutex.
            unsafe { endpoint_volume.0.GetMasterVolumeLevelScalar()? }
        };
        *state.volume.lock().await = volume;
        if notify {
            state.notify_device_changed().await;
        }
        Ok(volume)
    }

    async fn fetch_mute(state: Arc<AudioDeviceState>, notify: bool) -> windows::core::Result<bool> {
        let value: bool = {
            let endpoint_volume = state.endpoint_volume.lock().await;
            // SAFETY: Valid COM `IAudioEndpointVolume` pointer guarded by mutex.
            unsafe { endpoint_volume.0.GetMute()?.into() }
        };
        *state.mute.lock().await = value;
        if notify {
            state.notify_device_changed().await;
        }
        Ok(value)
    }

    pub async fn enable_metering(&self, threshold: f32, report_levels: bool) {
        let mut metering = self.state.metering.lock().await;
        if let Some(current) = metering.as_mut() {
            current.threshold = threshold;
            current.report_levels = report_levels;
            return;
        }
        let state = self.state.clone();
        info!("[Core] Enabling audio metering for device '{}'", state.name);
        let task = tokio::spawn(async move {
            const SAMPLE_INTERVAL: Duration = Duration::from_millis(20);
            let mut last_activation = None;
            let mut meter_error_logged = false;
            loop {
                let peak_value = {
                    let meter = state.meter_information.lock().await;
                    // SAFETY: Valid COM `IAudioMeterInformation` pointer guarded by mutex.
                    unsafe { meter.0.GetPeakValue() }
                };
                let mut guard = state.metering.lock().await;
                let Some(current) = guard.as_mut() else {
                    break;
                };
                let value = match peak_value {
                    Ok(value) => {
                        meter_error_logged = false;
                        value
                    }
                    Err(e) => {
                        if !meter_error_logged {
                            meter_error_logged = true;
                            current.set_active(false);
                            current.report_level(&state.id, 0.0);
                            last_activation = None;
                            error!(
                                "[Core] Could not read the peak level of audio device '{}': {e:?}",
                                state.name
                            );
                        }
                        drop(guard);
                        tokio::time::sleep(SAMPLE_INTERVAL).await;
                        continue;
                    }
                };
                if value >= current.threshold {
                    last_activation = Some(Instant::now());
                }
                current.set_active(
                    last_activation.is_some_and(|at| at.elapsed() < Duration::from_secs(1)),
                );
                current.report_level(&state.id, value);
                drop(guard);
                tokio::time::sleep(SAMPLE_INTERVAL).await;
            }
        });
        *metering = Some(Metering {
            task,
            threshold,
            report_levels,
            active: false,
        });
    }

    pub async fn disable_metering(&self) {
        AudioDevice::_disable_metering(&self.state).await;
    }

    async fn _disable_metering(state: &AudioDeviceState) {
        let Some(mut current) = state.metering.lock().await.take() else {
            return;
        };
        info!(
            "[Core] Disabling audio metering for device '{}'",
            state.name
        );
        current.task.abort();
        current.set_active(false);
        let _ = current.task.await;
    }

    pub fn get_id_from_mmdevice(device: &IMMDevice) -> windows::core::Result<String> {
        // SAFETY: `device.GetId()` returns a COM-allocated null-terminated UTF-16 string.
        unsafe { AudioDevice::get_id_from_pwstr(&device.GetId()?) }
    }

    pub fn get_id_from_pcwstr(device_id: &PCWSTR) -> windows::core::Result<String> {
        if device_id.is_null() {
            return Ok(String::new());
        }
        // SAFETY: CoreAudio passes null-terminated UTF-16 device IDs to notification callbacks.
        unsafe { Ok(U16Str::from_slice(device_id.as_wide()).to_string_lossy()) }
    }

    pub fn get_id_from_pwstr(device_id: &PWSTR) -> windows::core::Result<String> {
        if device_id.is_null() {
            return Ok(String::new());
        }
        // SAFETY: CoreAudio returns null-terminated UTF-16 device IDs from `IMMDevice::GetId`.
        unsafe { Ok(U16Str::from_slice(device_id.as_wide()).to_string_lossy()) }
    }
}

#[cfg(windows)]
impl Drop for AudioDevice {
    fn drop(&mut self) {
        let state = self.state.clone();
        tokio::spawn(async move {
            AudioDevice::_disable_metering(&state).await;
            let endpoint_volume = state.endpoint_volume.lock().await;
            let notification_client = state.notification_client.lock().await;
            // SAFETY: Both COM pointers remain valid until `state` is dropped after this task ends.
            let _ = unsafe {
                endpoint_volume
                    .0
                    .UnregisterControlChangeNotify(&notification_client.0)
            };
        });
    }
}

#[cfg(windows)]
#[windows::core::implement(IAudioEndpointVolumeCallback)]
struct AudioDeviceVolumeNotificationClient {
    handle: Handle,
    channel: Sender<()>,
}

#[cfg(windows)]
impl AudioDeviceVolumeNotificationClient {
    fn new(channel: Sender<()>) -> windows::core::Result<Self> {
        Ok(Self {
            handle: Handle::current(),
            channel,
        })
    }
}

#[cfg(windows)]
impl IAudioEndpointVolumeCallback_Impl for AudioDeviceVolumeNotificationClient_Impl {
    #[allow(non_snake_case)]
    fn OnNotify(&self, _notify: *mut AUDIO_VOLUME_NOTIFICATION_DATA) -> windows::core::Result<()> {
        let tx = self.channel.clone();
        self.handle.spawn(async move {
            if let Err(e) = tx.send(()).await {
                error!("[Core] onNotify could not send channel notification: {e:?}");
            }
        });
        Ok(())
    }
}
