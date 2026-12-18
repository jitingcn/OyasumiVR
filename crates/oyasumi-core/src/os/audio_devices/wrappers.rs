use windows::Win32::Media::Audio::Endpoints::{
    IAudioEndpointVolume, IAudioEndpointVolumeCallback, IAudioMeterInformation,
};
use windows::Win32::Media::Audio::{IMMDevice, IMMDeviceEnumerator, IMMNotificationClient};

#[derive(Debug)]
#[allow(dead_code)]
pub struct AudioDeviceIMMDevice(pub IMMDevice);

// SAFETY: COM interfaces are initialized with `COINIT_MULTITHREADED` and synchronized via `Mutex`.
unsafe impl Send for AudioDeviceIMMDevice {}

#[derive(Debug)]
pub struct AudioDeviceIAudioEndpointVolume(pub IAudioEndpointVolume);

// SAFETY: COM interfaces are initialized with `COINIT_MULTITHREADED` and synchronized via `Mutex`.
unsafe impl Send for AudioDeviceIAudioEndpointVolume {}

#[derive(Debug)]
pub struct AudioDeviceIAudioMeterInformation(pub IAudioMeterInformation);

// SAFETY: COM interfaces are initialized with `COINIT_MULTITHREADED` and synchronized via `Mutex`.
unsafe impl Send for AudioDeviceIAudioMeterInformation {}

#[derive(Debug)]
pub struct AudioDeviceManagerIMMDeviceEnumerator(pub IMMDeviceEnumerator);

// SAFETY: COM interfaces are initialized with `COINIT_MULTITHREADED` and synchronized via `Mutex`.
unsafe impl Send for AudioDeviceManagerIMMDeviceEnumerator {}

#[derive(Debug)]
#[allow(dead_code)]
pub struct AudioDeviceManagerIMMNotificationClient(pub IMMNotificationClient);

// SAFETY: COM interfaces are initialized with `COINIT_MULTITHREADED` and synchronized via `Mutex`.
unsafe impl Send for AudioDeviceManagerIMMNotificationClient {}

#[derive(Debug)]
pub struct AudioDeviceIAudioEndpointVolumeCallback(pub IAudioEndpointVolumeCallback);

// SAFETY: COM callback interface is initialized in MTA and synchronized via `Mutex`.
unsafe impl Send for AudioDeviceIAudioEndpointVolumeCallback {}
