use std::sync::{LazyLock, atomic::AtomicBool};

#[cfg(windows)]
use std::sync::atomic::Ordering;

#[cfg(windows)]
use hidapi::{HidApi, HidDevice};
#[cfg(windows)]
use log::{error, info, warn};
#[cfg(windows)]
use tokio::sync::Mutex;

#[cfg(windows)]
use events::BigscreenBeyondConnectedEvent;

pub mod commands;
#[cfg(windows)]
mod detector;
pub mod events;

#[cfg(windows)]
const BIGSCREEN_VID: u16 = 0x35bd;
#[cfg(windows)]
const BEYOND_PID: u16 = 0x0101;

static BSB_CONNECTED: LazyLock<AtomicBool> = LazyLock::new(|| AtomicBool::new(false));
#[cfg(windows)]
static BSB_DEVICE: LazyLock<Mutex<Option<HidDevice>>> = LazyLock::new(|| Mutex::new(None));

#[cfg(windows)]
pub async fn init() {
    tokio::spawn(async move {
        let mut api = match HidApi::new() {
            Ok(a) => a,
            Err(e) => {
                error!("[Core] Failed to initialize HIDAPI: {e}");
                return;
            }
        };
        if let Err(e) = api.refresh_devices() {
            error!("[Core][Beyond] Could not refresh device list: {e}");
            return;
        }
        for device_info in api.device_list() {
            if device_info.vendor_id() == BIGSCREEN_VID && device_info.product_id() == BEYOND_PID {
                on_bsb_plugged(&api).await;
                break;
            }
        }
        let mut detector = detector::PnPDetector::start();
        loop {
            let Some(event) = detector.recv().await else {
                warn!("[Core][Beyond] PnP detector task terminated");
                return;
            };
            match event {
                detector::PnPDetectorEvent::Plug { device_ref } => {
                    if device_ref.vid == BIGSCREEN_VID && device_ref.pid == BEYOND_PID {
                        on_bsb_plugged(&api).await;
                    }
                }
                detector::PnPDetectorEvent::Unplug { device_ref } => {
                    if device_ref.vid == BIGSCREEN_VID && device_ref.pid == BEYOND_PID {
                        on_bsb_unplugged().await;
                    }
                }
            }
        }
    });
}

#[cfg(not(windows))]
pub async fn init() {}

#[cfg(windows)]
async fn on_bsb_plugged(api: &HidApi) {
    let device = match api.open(BIGSCREEN_VID, BEYOND_PID) {
        Ok(d) => d,
        Err(e) => {
            error!("[Core][Beyond] Could not open device for Bigscreen Beyond: {e}");
            return;
        }
    };
    *BSB_DEVICE.lock().await = Some(device);
    BSB_CONNECTED.store(true, Ordering::Relaxed);
    info!("[Core] Bigscreen Beyond connected");
    BigscreenBeyondConnectedEvent(true).emit();
}

#[cfg(windows)]
async fn on_bsb_unplugged() {
    *BSB_DEVICE.lock().await = None;
    BSB_CONNECTED.store(false, Ordering::Relaxed);
    info!("[Core] Bigscreen Beyond disconnected");
    BigscreenBeyondConnectedEvent(false).emit();
}

#[cfg(windows)]
pub fn set_led_color(device: &HidDevice, r: u8, g: u8, b: u8) -> Result<(), String> {
    match device.send_feature_report(&[0, 0x4c, r, g, b]) {
        Ok(_) => Ok(()),
        Err(e) => {
            error!("[Core][Beyond] Could not send data to Bigscreen Beyond: {e}");
            Ok(())
        }
    }
}

#[cfg(windows)]
pub fn set_fan_speed(device: &HidDevice, speed: u8) -> Result<(), String> {
    if speed > 100 {
        error!(
            "[Core][Beyond] Attempted to set fan speed of Bigscreen Beyond to an out of bounds value: {speed}"
        );
        return Err("OUT_OF_BOUNDS".to_string());
    }
    match device.send_feature_report(&[0, 0x46, speed]) {
        Ok(_) => Ok(()),
        Err(e) => {
            error!("[Core][Beyond] Could not send data to Bigscreen Beyond: {e}");
            Ok(())
        }
    }
}

#[cfg(windows)]
pub fn set_brightness(device: &HidDevice, brightness: u16) -> Result<(), String> {
    if brightness >= 0x0400 {
        error!(
            "[Core][Beyond] Attempted to set brightness of Bigscreen Beyond to an out of bounds value: {brightness}"
        );
        return Err("OUT_OF_BOUNDS".to_string());
    }
    match device.send_feature_report(&[
        0,
        0x49,
        ((brightness >> 8) & 0xff) as u8,
        (brightness & 0xff) as u8,
    ]) {
        Ok(_) => Ok(()),
        Err(e) => {
            error!("[Core][Beyond] Could not send data to Bigscreen Beyond: {e}");
            Ok(())
        }
    }
}
