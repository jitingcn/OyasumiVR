pub mod commands;
pub mod events;
pub mod models;

use std::{
    collections::HashMap,
    sync::LazyLock,
    time::{Duration, Instant},
};

use tokio::sync::Mutex;

use self::events::{LighthouseScanningStatusChangedEvent, LighthouseStatusChangedEvent};
use self::models::{
    DisabledLighthouse, LighthouseDeviceModel, LighthouseDeviceType, LighthouseError,
    LighthousePowerState, LighthouseStatus,
};

#[cfg(windows)]
use std::{
    collections::HashSet,
    sync::{
        Arc,
        atomic::{AtomicU32, Ordering},
    },
};

#[cfg(windows)]
use btleplug::{
    api::{
        Central, CentralEvent, CharPropFlags, Characteristic, Manager as _, Peripheral as _,
        ScanFilter, WriteType,
    },
    platform::{Adapter, Manager, Peripheral, PeripheralId},
};
#[cfg(windows)]
use futures_util::{StreamExt, future::join_all};
#[cfg(windows)]
use log::{debug, error, info, trace, warn};
#[cfg(windows)]
use tokio::time::sleep;
#[cfg(windows)]
use uuid::Uuid;

#[cfg(windows)]
use self::events::{
    LighthouseConnectsFailingEvent, LighthouseConnectsRecoveredEvent,
    LighthouseDeviceDiscoveredEvent, LighthouseDevicePowerStateChangedEvent,
};
#[cfg(windows)]
use self::models::LighthouseDevice;

#[cfg(windows)]
const LIGHTHOUSE_V1_PWR_SERVICE: Uuid = Uuid::from_u128(0x0000CB00_0000_1000_8000_00805F9B34FB);
#[cfg(windows)]
const LIGHTHOUSE_V1_PWR_CHARACTERISTIC: Uuid =
    Uuid::from_u128(0x0000CB01_0000_1000_8000_00805F9B34FB);
#[cfg(windows)]
const LIGHTHOUSE_V2_PWR_SERVICE: Uuid = Uuid::from_u128(0x00001523_1212_EFDE_1523_785FEABCD124);
#[cfg(windows)]
const LIGHTHOUSE_V2_PWR_CHARACTERISTIC: Uuid =
    Uuid::from_u128(0x00001525_1212_EFDE_1523_785FEABCD124);

static SCANNING: LazyLock<Mutex<bool>> = LazyLock::new(|| Mutex::new(false));
static STATUS: LazyLock<Mutex<LighthouseStatus>> =
    LazyLock::new(|| Mutex::new(LighthouseStatus::Uninitialized));
// Keyed by the peripheral ID as a string, with the type found when the station was first identified
static DISABLED_DEVICES: LazyLock<std::sync::Mutex<HashMap<String, LighthouseDeviceType>>> =
    LazyLock::new(|| std::sync::Mutex::new(HashMap::new()));

#[cfg(windows)]
static LIGHTHOUSE_DEVICES: LazyLock<Arc<Mutex<Vec<LighthouseDevice>>>> =
    LazyLock::new(|| Arc::new(Mutex::new(Vec::new())));
#[cfg(windows)]
static LIGHTHOUSE_DEVICE_POWER_STATES: LazyLock<Mutex<HashMap<String, LighthousePowerState>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
#[cfg(windows)]
static LIGHTHOUSE_DEVICE_V1_TIMEOUTS: LazyLock<Mutex<HashMap<String, u16>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
#[cfg(windows)]
static MANAGER: LazyLock<Mutex<Option<Manager>>> = LazyLock::new(Mutex::default);
#[cfg(windows)]
static ADAPTER: LazyLock<Mutex<Option<Adapter>>> = LazyLock::new(Mutex::default);
#[cfg(windows)]
static PROCESSING_DEVICES: LazyLock<Mutex<HashSet<PeripheralId>>> =
    LazyLock::new(|| Mutex::new(HashSet::new()));
// Per device: consecutive connect failures, and when the last one happened
#[cfg(windows)]
static CONNECT_BACKOFFS: LazyLock<std::sync::Mutex<HashMap<PeripheralId, (u32, Instant)>>> =
    LazyLock::new(|| std::sync::Mutex::new(HashMap::new()));
#[cfg(windows)]
static CONNECT_FAILURE_STREAK: AtomicU32 = AtomicU32::new(0);
// Like CONNECT_FAILURE_STREAK, but counts only failures to known stations that still advertise.
// A failure is counted and each event is sent while it is held, so a successful connect
// cannot land between a failure and its count, and the UI receives events in order.
#[cfg(windows)]
static VISIBLE_CONNECT_FAILURE_STREAK: LazyLock<Mutex<u32>> = LazyLock::new(|| Mutex::new(0));
#[cfg(windows)]
static LAST_ADVERTISEMENTS: LazyLock<std::sync::Mutex<HashMap<PeripheralId, Instant>>> =
    LazyLock::new(|| std::sync::Mutex::new(HashMap::new()));
#[cfg(windows)]
static RADIO_RECOVERY_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

#[cfg(windows)]
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
// A GATT call holds the device's op_lock, so it must not wait forever
#[cfg(windows)]
const GATT_TIMEOUT: Duration = Duration::from_secs(10);
const CONNECT_RETRY_COOLDOWN: Duration = Duration::from_secs(10);
const CONNECT_BACKOFF_MAX: Duration = Duration::from_secs(300);
// Failing connects to every device at once is the signature of a wedged stack
#[cfg(windows)]
const STUCK_STACK_THRESHOLD: u32 = 6;
const ADVERTISEMENT_MAX_AGE: Duration = Duration::from_secs(60);
#[cfg(windows)]
const RADIO_ON_ATTEMPTS: u32 = 3;

async fn set_lighthouse_status(status: LighthouseStatus) {
    *STATUS.lock().await = status.clone();
    LighthouseStatusChangedEvent { status }.emit();
}

#[cfg_attr(not(windows), allow(dead_code))]
async fn set_scanning_status(scanning: bool) {
    *SCANNING.lock().await = scanning;
    LighthouseScanningStatusChangedEvent { scanning }.emit();
}

#[cfg_attr(not(windows), allow(dead_code))]
fn connect_backoff_delay(failures: u32) -> Duration {
    let factor = 1u32
        .checked_shl(failures.saturating_sub(1).min(5))
        .unwrap_or(u32::MAX);
    CONNECT_RETRY_COOLDOWN
        .saturating_mul(factor)
        .min(CONNECT_BACKOFF_MAX)
}

/// Stations that are off or out of range stop advertising, so their failures do not count.
#[cfg_attr(not(windows), allow(dead_code))]
fn counts_toward_stuck_stack(
    known: bool,
    last_advertisement: Option<Instant>,
    now: Instant,
) -> bool {
    known && last_advertisement.is_some_and(|at| now.duration_since(at) < ADVERTISEMENT_MAX_AGE)
}

#[cfg(windows)]
pub async fn init() {
    if cfg!(debug_assertions) && std::env::var_os("OYASUMIVR_DEV_NO_BLUETOOTH").is_some() {
        info!("[Core] Bluetooth is off for this dev instance");
        return;
    }

    let manager = match Manager::new().await {
        Ok(manager) => manager,
        Err(err) => {
            error!("[Core] Failed to initialize the bluetooth manager: {err}");
            set_lighthouse_status(LighthouseStatus::AdapterError).await;
            return;
        }
    };
    match manager.adapters().await {
        Ok(adapters) if !adapters.is_empty() => {
            *ADAPTER.lock().await = adapters.into_iter().next();
        }
        Ok(_) => {
            set_lighthouse_status(LighthouseStatus::NoAdapter).await;
            warn!("[Core] No bluetooth adapter was found. Disabling lighthouse module.");
            return;
        }
        Err(err) => {
            error!("[Core] Failed to list the bluetooth adapters: {err}");
            set_lighthouse_status(LighthouseStatus::AdapterError).await;
            return;
        }
    }
    *MANAGER.lock().await = Some(manager);
    set_lighthouse_status(LighthouseStatus::Ready).await;
    // Poll the status of connected lighthouses every few seconds in a separate task
    tokio::spawn(async move {
        loop {
            sleep(Duration::from_secs(2)).await;
            let devices = LIGHTHOUSE_DEVICES.lock().await.clone();
            // Polled together, so an unreachable device cannot hold up the others
            join_all(
                devices
                    .iter()
                    .map(|d| get_device_power_state(d.id.to_string())),
            )
            .await;
        }
    });
}

#[cfg(not(windows))]
pub async fn init() {
    set_lighthouse_status(LighthouseStatus::NoAdapter).await;
}

#[cfg(windows)]
async fn scan_adapter() -> Option<Adapter> {
    let mut adapter = ADAPTER.lock().await;
    if adapter.is_some() {
        return adapter.clone();
    }
    let manager_guard = MANAGER.lock().await;
    let manager = manager_guard.as_ref()?;
    match manager.adapters().await {
        Ok(adapters) => {
            *adapter = adapters.into_iter().next();
            adapter.clone()
        }
        Err(err) => {
            warn!("[Core] Failed to list the bluetooth adapters: {err}");
            None
        }
    }
}

#[cfg(windows)]
pub async fn start_scan(duration: Duration) {
    // Claim the scanning state, so two commands cannot open a window at the same time
    {
        let mut scanning_guard = SCANNING.lock().await;
        if *scanning_guard {
            warn!("[Core] Already scanning for lighthouse devices");
            return;
        }
        *scanning_guard = true;
    }
    LighthouseScanningStatusChangedEvent { scanning: true }.emit();
    let started = Instant::now();
    scan_for_devices(duration).await;
    // The UI schedules the next scan only after a window that lasts longer than its debounce
    sleep(duration.saturating_sub(started.elapsed())).await;
    set_scanning_status(false).await;
}

#[cfg(not(windows))]
pub async fn start_scan(_duration: Duration) {}

#[cfg(windows)]
async fn scan_for_devices(duration: Duration) {
    let Some(adapter) = scan_adapter().await else {
        return;
    };
    // Subscribing after the scan starts would miss the first advertisements
    let mut events = match adapter.events().await {
        Ok(events) => events,
        Err(err) => {
            warn!("[Core] Failed to listen for bluetooth adapter events: {err}");
            *ADAPTER.lock().await = None;
            return;
        }
    };
    if let Err(err) = adapter.start_scan(ScanFilter::default()).await {
        warn!("[Core] Failed to scan for lighthouse devices: {err}");
        let _ = adapter.stop_scan().await;
        *ADAPTER.lock().await = None;
        return;
    }
    let mut timer = std::pin::pin!(sleep(duration));
    loop {
        tokio::select! {
            _ = timer.as_mut() => {
                break;
            }
            event = events.next() => {
                let device_id = match event {
                    Some(CentralEvent::DeviceDiscovered(id) | CentralEvent::DeviceUpdated(id)) => id,
                    Some(_) => continue,
                    None => {
                        *ADAPTER.lock().await = None;
                        break;
                    }
                };
                LAST_ADVERTISEMENTS.lock().unwrap().insert(device_id.clone(), Instant::now());
                if let Ok(peripheral) = adapter.peripheral(&device_id).await {
                    tokio::spawn(handle_discovered_device(peripheral));
                }
            }
        }
    }
    if let Err(err) = adapter.stop_scan().await {
        warn!("[Core] Failed to stop scanning for lighthouse devices: {err}");
        *ADAPTER.lock().await = None;
    }
    // Known lighthouses retain their own peripheral handles.
    if let Err(err) = adapter.clear_peripherals().await {
        warn!("[Core] Failed to clear bluetooth scan results: {err}");
    }
    LAST_ADVERTISEMENTS
        .lock()
        .unwrap()
        .retain(|_, at| at.elapsed() < ADVERTISEMENT_MAX_AGE);
}

#[cfg(windows)]
pub async fn get_devices() -> Vec<LighthouseDeviceModel> {
    let devices = LIGHTHOUSE_DEVICES.lock().await.clone();
    let mut lighthouse_devices = Vec::with_capacity(devices.len());
    for d in devices {
        lighthouse_devices.push(map_discovered_device_to_lighthouse_device(d).await);
    }
    lighthouse_devices
}

#[cfg(not(windows))]
pub async fn get_devices() -> Vec<LighthouseDeviceModel> {
    Vec::new()
}

#[cfg(windows)]
pub async fn get_device_power_state(
    device_id: String,
) -> Result<(LighthousePowerState, Option<u16>), LighthouseError> {
    let device = get_device(device_id.clone())
        .await
        .ok_or(LighthouseError::DeviceNotFound)?;
    let value = {
        let op_lock = device.op_lock.clone();
        let _guard = op_lock.lock().await;
        let (peripheral, characteristic) = get_power_characteristic(device_id.clone()).await?;
        if !characteristic.properties.contains(CharPropFlags::READ) {
            return Err(LighthouseError::CharacteristicDoesNotSupportRead);
        }
        match with_gatt_timeout(peripheral.read(&characteristic)).await {
            Ok(value) => value,
            Err(err) => {
                // Drop the stale session so the next attempt rediscovers the services
                let _ = peripheral.disconnect().await;
                return Err(LighthouseError::FailedToReadCharacteristic(err));
            }
        }
    };
    let (state, v1_timeout) = match device.device_type {
        LighthouseDeviceType::LighthouseV1 => {
            if value.len() < 4 {
                return Err(LighthouseError::InvalidCharacteristicValue);
            }
            let state = u16::from_be_bytes([value[2], value[3]]);
            if state == 0 {
                (LighthousePowerState::On, Some(state))
            } else if state <= 10 {
                (LighthousePowerState::Sleep, Some(state))
            } else {
                (LighthousePowerState::Unknown, Some(state))
            }
        }
        LighthouseDeviceType::LighthouseV2 => {
            if value.is_empty() {
                return Err(LighthouseError::InvalidCharacteristicValue);
            }
            (
                match value[0] {
                    0x00 => LighthousePowerState::Sleep,
                    0x02 => LighthousePowerState::Standby,
                    0x0b => LighthousePowerState::On,
                    0x01 | 0x08 | 0x09 => LighthousePowerState::Booting,
                    _ => LighthousePowerState::Unknown,
                },
                None,
            )
        }
    };

    // Get currently known power state and timeout, and update atomically
    {
        let mut power_states_guard = LIGHTHOUSE_DEVICE_POWER_STATES.lock().await;
        let mut timeouts_guard = LIGHTHOUSE_DEVICE_V1_TIMEOUTS.lock().await;
        // set_disabled_devices clears this cache under the same lock, after marking the station
        if is_disabled(&device.id) {
            return Err(LighthouseError::DeviceDisabled);
        }

        let current_state = power_states_guard
            .get(&device_id)
            .cloned()
            .unwrap_or(LighthousePowerState::Unknown);
        let current_v1_timeout = timeouts_guard.get(&device_id).copied();

        let state_changed = current_state != state;
        let timeout_changed = current_v1_timeout != v1_timeout;

        if state_changed {
            power_states_guard.insert(device_id.clone(), state.clone());
        }

        if timeout_changed {
            if let Some(timeout) = v1_timeout {
                timeouts_guard.insert(device_id.clone(), timeout);
            } else {
                timeouts_guard.remove(&device_id);
            }
        }

        // Sent under the cache lock, so it cannot follow the Unknown that disabling sends
        if state_changed || timeout_changed {
            LighthouseDevicePowerStateChangedEvent {
                device_id: device_id.clone(),
                power_state: state.clone(),
                v1_timeout,
            }
            .emit();
        }
    }
    Ok((state, v1_timeout))
}

#[cfg(not(windows))]
pub async fn get_device_power_state(
    _device_id: String,
) -> Result<(LighthousePowerState, Option<u16>), LighthouseError> {
    Err(LighthouseError::DeviceNotFound)
}

#[cfg(windows)]
pub async fn set_device_power_state(
    device_id: String,
    state: LighthousePowerState,
    v1_timeout: Option<u16>,
    v1_identifier: Option<u32>,
) -> Result<(), LighthouseError> {
    let device = get_device(device_id.clone())
        .await
        .ok_or(LighthouseError::DeviceNotFound)?;
    let op_lock = device.op_lock.clone();
    let guard = op_lock.lock().await;
    let (peripheral, characteristic) = get_power_characteristic(device_id.clone()).await?;
    match device.device_type {
        LighthouseDeviceType::LighthouseV1 => match state {
            LighthousePowerState::On => {
                // Ignore identifier and timeout so the base station stays on indefinitely
                let payload = [
                    0x12, 0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x00, 0x00,
                    0x00,
                ];
                let result = with_gatt_timeout(peripheral.write(
                    &characteristic,
                    &payload,
                    WriteType::WithResponse,
                ))
                .await;
                if let Err(e) = result {
                    error!(
                        "[Core] Failed to power on lighthouse device ({}) : {}",
                        device.device_name, e
                    );
                    let _ = peripheral.disconnect().await;
                    return Err(LighthouseError::FailedToWriteCharacteristic(e));
                }
            }
            LighthousePowerState::Sleep | LighthousePowerState::Standby => {
                let mut payload = [
                    0x12, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
                    0x00,
                ];
                let identifier = v1_identifier.unwrap_or(0xffffffff);
                payload[4..8].copy_from_slice(&identifier.to_le_bytes());
                let mut timeout = v1_timeout.unwrap_or(1);
                // Without an identifier, switch command to 0x1201 (60 sec default)
                if identifier == 0xffffffff {
                    payload[1] = 0x01;
                    timeout = 60;
                }
                payload[2..4].copy_from_slice(&timeout.to_be_bytes());
                let result = with_gatt_timeout(peripheral.write(
                    &characteristic,
                    &payload,
                    WriteType::WithResponse,
                ))
                .await;
                if let Err(e) = result {
                    error!(
                        "[Core] Failed to power off lighthouse device ({}) : {}",
                        device.device_name, e
                    );
                    let _ = peripheral.disconnect().await;
                    return Err(LighthouseError::FailedToWriteCharacteristic(e));
                }
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
            LighthousePowerState::Booting | LighthousePowerState::Unknown => {
                warn!("[Core] Attempted to set lighthouse device power to an invalid state");
            }
        },
        LighthouseDeviceType::LighthouseV2 => {
            let value = match state {
                LighthousePowerState::Sleep => Some(0x00),
                LighthousePowerState::Standby => Some(0x02),
                LighthousePowerState::On => Some(0x01),
                LighthousePowerState::Booting | LighthousePowerState::Unknown => {
                    warn!("[Core] Attempted to set lighthouse device power to an invalid state");
                    None
                }
            };
            if let Some(value) = value
                && let Err(e) = write_v2_power(&peripheral, &characteristic, value).await
            {
                error!(
                    "[Core] Failed to set the power state of lighthouse device ({}) : {}",
                    device.device_name, e
                );
                let _ = peripheral.disconnect().await;
                return Err(LighthouseError::FailedToWriteCharacteristic(e));
            }
        }
    }
    drop(guard);
    let _ = get_device_power_state(device_id).await;
    Ok(())
}

#[cfg(not(windows))]
pub async fn set_device_power_state(
    _device_id: String,
    _state: LighthousePowerState,
    _v1_timeout: Option<u16>,
    _v1_identifier: Option<u32>,
) -> Result<(), LighthouseError> {
    Err(LighthouseError::DeviceNotFound)
}

#[cfg(windows)]
async fn handle_discovered_device(device: Peripheral) {
    let device_id = device.id();

    {
        let mut processing_devices_guard = PROCESSING_DEVICES.lock().await;
        if !processing_devices_guard.insert(device_id.clone()) {
            return;
        }
    }
    if !identify_discovered_device(&device, &device_id).await {
        // Held in PROCESSING_DEVICES meanwhile, so further advertisements are ignored
        sleep(CONNECT_RETRY_COOLDOWN).await;
    }
    PROCESSING_DEVICES.lock().await.remove(&device_id);
}

#[cfg(windows)]
async fn identify_discovered_device(device: &Peripheral, device_id: &PeripheralId) -> bool {
    {
        let lighthouse_devices_guard = LIGHTHOUSE_DEVICES.lock().await;
        if lighthouse_devices_guard.iter().any(|d| d.id.eq(device_id)) {
            return true;
        }
    }
    let device_name = match device.properties().await {
        Ok(Some(properties)) => properties.local_name.unwrap_or_default(),
        Ok(None) => return true,
        Err(err) => {
            trace!("[Core] Failed to get properties of discovered device: {err}");
            return true;
        }
    };
    if (!device_name.starts_with("LHB-") && !device_name.starts_with("HTC BS"))
        || device_name == "LHB-00000000"
    {
        return true;
    }
    let disabled_type = DISABLED_DEVICES
        .lock()
        .unwrap()
        .get(&device_id.to_string())
        .cloned();
    let device_type = match disabled_type {
        Some(device_type) => device_type,
        None => match discover_device_type(device, &device_name).await {
            Some(device_type) => device_type,
            None => return false,
        },
    };
    let discovered_device = LighthouseDevice {
        id: device_id.clone(),
        device_name: device_name.clone(),
        device_type: device_type.clone(),
        bt_device: device.clone(),
        op_lock: Arc::new(Mutex::new(())),
    };
    {
        let mut lighthouse_devices_guard = LIGHTHOUSE_DEVICES.lock().await;
        if lighthouse_devices_guard.iter().any(|d| d.id.eq(device_id)) {
            return true;
        }
        lighthouse_devices_guard.push(discovered_device.clone());
    }
    if is_disabled(device_id) {
        let _ = device.disconnect().await;
    }
    LighthouseDeviceDiscoveredEvent {
        device: map_discovered_device_to_lighthouse_device(discovered_device).await,
    }
    .emit();
    info!("[Core] Discovered {device_type:#?} device: {device_name}");
    true
}

/// Connects and reads the services. Returns None, disconnected, when the device is not a lighthouse.
#[cfg(windows)]
async fn discover_device_type(
    device: &Peripheral,
    device_name: &str,
) -> Option<LighthouseDeviceType> {
    if let Err(err) = ensure_connected(device, device_name).await {
        if !matches!(err, LighthouseError::ConnectBackoff) {
            warn!("[Core] Failed to connect to discovered device ({device_name}): {err:?}");
        }
        let _ = device.disconnect().await;
        return None;
    }
    let services = device.services();
    if services
        .iter()
        .any(|service| service.uuid.eq(&LIGHTHOUSE_V1_PWR_SERVICE))
    {
        return Some(LighthouseDeviceType::LighthouseV1);
    }
    if services
        .iter()
        .any(|service| service.uuid.eq(&LIGHTHOUSE_V2_PWR_SERVICE))
    {
        return Some(LighthouseDeviceType::LighthouseV2);
    }
    warn!("[Core] Discovered device does not contain a lighthouse control service: {device_name}");
    let _ = device.disconnect().await;
    None
}

/// Replaces the set of stations this PC must never connect to.
/// Waits for each disabled station's operation in progress, then releases its connection.
#[cfg(windows)]
pub async fn set_disabled_devices(devices: Vec<DisabledLighthouse>) {
    let disabled: HashMap<String, LighthouseDeviceType> =
        devices.into_iter().map(|d| (d.id, d.device_type)).collect();
    let disabled_ids: HashSet<String> = disabled.keys().cloned().collect();
    *DISABLED_DEVICES.lock().unwrap() = disabled;

    let known = LIGHTHOUSE_DEVICES.lock().await.clone();
    for device in known
        .iter()
        .filter(|d| disabled_ids.contains(&d.id.to_string()))
    {
        let _guard = device.op_lock.lock().await;
        if device.bt_device.is_connected().await.unwrap_or(false) {
            let _ = device.bt_device.disconnect().await;
        }
    }

    let mut cleared = Vec::new();
    {
        let mut power_states = LIGHTHOUSE_DEVICE_POWER_STATES.lock().await;
        for id in &disabled_ids {
            if power_states
                .remove(id)
                .is_some_and(|s| s != LighthousePowerState::Unknown)
            {
                cleared.push(id.clone());
            }
        }
        LIGHTHOUSE_DEVICE_V1_TIMEOUTS
            .lock()
            .await
            .retain(|id, _| !disabled_ids.contains(id));
        for device_id in cleared {
            LighthouseDevicePowerStateChangedEvent {
                device_id,
                power_state: LighthousePowerState::Unknown,
                v1_timeout: None,
            }
            .emit();
        }
    }
}

#[cfg(not(windows))]
pub async fn set_disabled_devices(devices: Vec<DisabledLighthouse>) {
    let disabled: HashMap<String, LighthouseDeviceType> =
        devices.into_iter().map(|d| (d.id, d.device_type)).collect();
    *DISABLED_DEVICES.lock().unwrap() = disabled;
}

#[cfg(windows)]
fn is_disabled(device_id: &PeripheralId) -> bool {
    DISABLED_DEVICES
        .lock()
        .unwrap()
        .contains_key(&device_id.to_string())
}

#[cfg(windows)]
async fn get_device(device_id: String) -> Option<LighthouseDevice> {
    let devices = LIGHTHOUSE_DEVICES.lock().await;
    devices
        .iter()
        .find(|device| device.id.to_string().eq(&device_id))
        .cloned()
}

#[cfg(windows)]
async fn write_v2_power(
    peripheral: &Peripheral,
    characteristic: &Characteristic,
    value: u8,
) -> Result<(), btleplug::Error> {
    with_gatt_timeout(peripheral.write(characteristic, &[value], WriteType::WithoutResponse)).await
}

#[cfg(windows)]
async fn with_gatt_timeout<T>(
    operation: impl std::future::Future<Output = btleplug::Result<T>>,
) -> btleplug::Result<T> {
    tokio::time::timeout(GATT_TIMEOUT, operation)
        .await
        .unwrap_or(Err(btleplug::Error::TimedOut(GATT_TIMEOUT)))
}

#[cfg(windows)]
async fn ensure_connected(device: &Peripheral, device_name: &str) -> Result<(), LighthouseError> {
    let device_id = device.id();
    if is_disabled(&device_id) {
        if device.is_connected().await.unwrap_or(false) {
            let _ = device.disconnect().await;
        }
        return Err(LighthouseError::DeviceDisabled);
    }
    if device.is_connected().await.unwrap_or(false) {
        return Ok(());
    }
    if !backoff_elapsed(&device_id) {
        return Err(LighthouseError::ConnectBackoff);
    }
    debug!("[Core] Connecting to lighthouse device: {device_name}");
    // The cached service handles are invalid after a reconnect, so drop them first
    let _ = device.disconnect().await;
    match device.connect_with_timeout(CONNECT_TIMEOUT).await {
        Ok(()) => {
            CONNECT_BACKOFFS.lock().unwrap().remove(&device_id);
            CONNECT_FAILURE_STREAK.store(0, Ordering::Relaxed);
            reset_visible_failure_streak().await;
        }
        Err(err) => {
            register_connect_failure(&device_id, device_name, &err).await;
            return Err(LighthouseError::FailedToConnect(err));
        }
    }
    if let Err(err) = device.discover_services_with_timeout(CONNECT_TIMEOUT).await {
        let _ = device.disconnect().await;
        return Err(LighthouseError::FailedToGetServices(err));
    }
    if is_disabled(&device_id) {
        let _ = device.disconnect().await;
        return Err(LighthouseError::DeviceDisabled);
    }
    Ok(())
}

#[cfg(windows)]
fn backoff_elapsed(device_id: &PeripheralId) -> bool {
    let backoffs = CONNECT_BACKOFFS.lock().unwrap();
    match backoffs.get(device_id) {
        Some((failures, last_failure)) => {
            last_failure.elapsed() >= connect_backoff_delay(*failures)
        }
        None => true,
    }
}

#[cfg(windows)]
async fn register_connect_failure(
    device_id: &PeripheralId,
    device_name: &str,
    err: &btleplug::Error,
) {
    {
        let mut backoffs = CONNECT_BACKOFFS.lock().unwrap();
        let entry = backoffs
            .entry(device_id.clone())
            .or_insert((0, Instant::now()));
        entry.0 += 1;
        entry.1 = Instant::now();
    }

    let streak = CONNECT_FAILURE_STREAK.fetch_add(1, Ordering::Relaxed) + 1;
    if streak == STUCK_STACK_THRESHOLD {
        warn!(
            "[Core] {streak} lighthouse connects failed in a row, the last to {device_name}: {err}. If the base stations are on and in range, the Windows Bluetooth stack may be stuck: turn Bluetooth off and on, or restart the PC."
        );
    }

    let mut visible_streak = VISIBLE_CONNECT_FAILURE_STREAK.lock().await;
    let known = LIGHTHOUSE_DEVICES
        .lock()
        .await
        .iter()
        .any(|d| d.id == *device_id);
    let last_advertisement = LAST_ADVERTISEMENTS.lock().unwrap().get(device_id).copied();
    if !counts_toward_stuck_stack(known, last_advertisement, Instant::now()) {
        return;
    }
    *visible_streak += 1;
    if *visible_streak == STUCK_STACK_THRESHOLD {
        LighthouseConnectsFailingEvent.emit();
    }
}

#[cfg(windows)]
async fn reset_visible_failure_streak() {
    let mut visible_streak = VISIBLE_CONNECT_FAILURE_STREAK.lock().await;
    *visible_streak = 0;
    LighthouseConnectsRecoveredEvent.emit();
}

/// Turns every Bluetooth radio off and back on, which drops every Bluetooth device on the PC.
/// Clears the connect backoffs afterwards, so the stations are retried right away.
#[cfg(windows)]
pub async fn restart_bluetooth_radio() -> Result<(), String> {
    warn!("[Core] Restarting the bluetooth radio");
    let result = tokio::task::spawn_blocking(|| {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|err| format!("failed to start a runtime: {err}"))?;
        runtime.block_on(cycle_bluetooth_radio())
    })
    .await
    .map_err(|err| err.to_string())?;
    CONNECT_BACKOFFS.lock().unwrap().clear();
    if result.is_ok() {
        info!("[Core] Restarted the bluetooth radio");
    }
    result
}

#[cfg(not(windows))]
pub async fn restart_bluetooth_radio() -> Result<(), String> {
    Err("windows-only".to_string())
}

#[cfg(windows)]
async fn cycle_bluetooth_radio() -> Result<(), String> {
    let _guard = RADIO_RECOVERY_LOCK.lock().await;
    request_radio_access().await?;
    let listing = list_bluetooth_radios().await?;
    let mut failures = Vec::new();
    for radio in &listing.radios {
        if let Err(err) = cycle_radio(radio).await {
            failures.push(err);
        }
    }
    if !listing.complete {
        failures.push(String::from("bluetooth radio enumeration was incomplete"));
    }
    if failures.is_empty() {
        Ok(())
    } else {
        Err(failures.join("; "))
    }
}

#[cfg(windows)]
struct BluetoothRadioListing {
    radios: Vec<BluetoothRadio>,
    complete: bool,
}

#[cfg(windows)]
struct BluetoothRadio {
    name: String,
    radio: windows::Devices::Radios::Radio,
}

#[cfg(windows)]
async fn request_radio_access() -> Result<(), String> {
    use windows::Devices::Radios::{Radio, RadioAccessStatus};

    let access = Radio::RequestAccessAsync()
        .map_err(|e| e.to_string())?
        .await
        .map_err(|e| e.to_string())?;
    if access == RadioAccessStatus::Allowed {
        Ok(())
    } else {
        Err(format!("radio access was refused ({access:?})"))
    }
}

#[cfg(windows)]
async fn list_bluetooth_radios() -> Result<BluetoothRadioListing, String> {
    use windows::Devices::Enumeration::DeviceInformation;
    use windows::Devices::Radios::{Radio, RadioKind};

    let selector = Radio::GetDeviceSelector().map_err(|e| e.to_string())?;
    let devices = DeviceInformation::FindAllAsyncAqsFilter(&selector)
        .map_err(|e| e.to_string())?
        .await
        .map_err(|e| e.to_string())?;
    let count = devices.Size().map_err(|e| e.to_string())?;
    let mut radios = Vec::new();
    let mut complete = true;
    for index in 0..count {
        let device = match devices.GetAt(index) {
            Ok(device) => device,
            Err(err) => {
                warn!("[Core] Failed to inspect a radio while listing bluetooth radios: {err}");
                complete = false;
                continue;
            }
        };
        let id = match device.Id() {
            Ok(id) => id,
            Err(err) => {
                warn!("[Core] Failed to read a radio device id: {err}");
                complete = false;
                continue;
            }
        };
        let operation = match Radio::FromIdAsync(&id) {
            Ok(operation) => operation,
            Err(err) => {
                warn!("[Core] Failed to open a radio by device id: {err}");
                complete = false;
                continue;
            }
        };
        let radio = match operation.await {
            Ok(radio) => radio,
            Err(err) => {
                warn!("[Core] Failed to open a radio by device id: {err}");
                complete = false;
                continue;
            }
        };
        let kind = match radio.Kind() {
            Ok(kind) => kind,
            Err(err) => {
                warn!("[Core] Failed to inspect an opened radio: {err}");
                complete = false;
                continue;
            }
        };
        if kind != RadioKind::Bluetooth {
            continue;
        }
        radios.push(BluetoothRadio {
            name: radio_name(&radio),
            radio,
        });
    }
    Ok(BluetoothRadioListing { radios, complete })
}

#[cfg(windows)]
async fn cycle_radio(radio: &BluetoothRadio) -> Result<(), String> {
    use windows::Devices::Radios::{RadioAccessStatus, RadioState};

    let BluetoothRadio { name, radio } = radio;
    match radio.State() {
        Ok(RadioState::On) => {}
        Ok(RadioState::Off | RadioState::Disabled) => return Ok(()),
        Ok(RadioState::Unknown) => {
            warn!("[Core] The '{name}' radio reports an unknown state, cycling it")
        }
        Ok(state) => {
            warn!("[Core] The '{name}' radio reports an unrecognized state ({state:?}), cycling it")
        }
        Err(err) => {
            return Err(format!(
                "failed to read the state of the '{name}' radio: {err}"
            ));
        }
    }
    let probe = match radio.SetStateAsync(RadioState::On) {
        Ok(operation) => operation.await.map_err(|e| e.to_string())?,
        Err(err) => return Err(err.to_string()),
    };
    if probe != RadioAccessStatus::Allowed {
        return Err(format!(
            "turning the '{name}' radio back on was refused before cycling ({probe:?})"
        ));
    }
    let status = match radio.SetStateAsync(RadioState::Off) {
        Ok(operation) => operation.await.map_err(|e| e.to_string())?,
        Err(err) => return Err(err.to_string()),
    };
    if status != RadioAccessStatus::Allowed {
        return Err(format!(
            "turning the '{name}' radio off was refused ({status:?})"
        ));
    }
    sleep(Duration::from_secs(3)).await;
    match radio.State() {
        Ok(RadioState::Off) => {}
        Ok(state) => warn!(
            "[Core] The '{name}' radio still reports {state:?} after being turned off, restoring it"
        ),
        Err(err) => {
            warn!("[Core] Failed to read the '{name}' radio state after turning it off: {err}")
        }
    }
    restore_radio_on(radio)
        .await
        .map_err(|err| format!("the '{name}' radio {err}"))
}

#[cfg(windows)]
fn radio_name(radio: &windows::Devices::Radios::Radio) -> String {
    radio
        .Name()
        .ok()
        .and_then(|name| {
            let name = name.to_string();
            (!name.is_empty()).then_some(name)
        })
        .unwrap_or_else(|| String::from("bluetooth radio"))
}

#[cfg(windows)]
async fn restore_radio_on(radio: &windows::Devices::Radios::Radio) -> Result<(), String> {
    use windows::Devices::Radios::{RadioAccessStatus, RadioState};

    for attempt in 1..=RADIO_ON_ATTEMPTS {
        if attempt > 1 {
            sleep(Duration::from_secs(3)).await;
        }
        let operation = match radio.SetStateAsync(RadioState::On) {
            Ok(operation) => operation,
            Err(err) => {
                warn!(
                    "[Core] Failed to request turning the bluetooth radio back on (attempt {attempt}/{RADIO_ON_ATTEMPTS}): {err}"
                );
                continue;
            }
        };
        let status = match operation.await {
            Ok(status) => status,
            Err(err) => {
                warn!(
                    "[Core] Turning the bluetooth radio back on failed (attempt {attempt}/{RADIO_ON_ATTEMPTS}): {err}"
                );
                continue;
            }
        };
        if status != RadioAccessStatus::Allowed {
            warn!(
                "[Core] Turning the bluetooth radio back on was refused (attempt {attempt}/{RADIO_ON_ATTEMPTS}): {status:?}"
            );
            continue;
        }
        sleep(Duration::from_secs(5)).await;
        match radio.State() {
            Ok(RadioState::On) => return Ok(()),
            Ok(state) => warn!(
                "[Core] The bluetooth radio still reports {state:?} after being turned back on (attempt {attempt}/{RADIO_ON_ATTEMPTS})"
            ),
            Err(err) => warn!(
                "[Core] Failed to read the bluetooth radio state after re-enabling it (attempt {attempt}/{RADIO_ON_ATTEMPTS}): {err}"
            ),
        }
    }
    Err("could not be turned back on".to_string())
}

#[cfg(windows)]
async fn get_power_characteristic(
    device_id: String,
) -> Result<(Peripheral, Characteristic), LighthouseError> {
    let device = get_device(device_id)
        .await
        .ok_or(LighthouseError::DeviceNotFound)?;
    ensure_connected(&device.bt_device, &device.device_name).await?;
    let (service_uuid, characteristic_uuid) = match device.device_type {
        LighthouseDeviceType::LighthouseV1 => {
            (LIGHTHOUSE_V1_PWR_SERVICE, LIGHTHOUSE_V1_PWR_CHARACTERISTIC)
        }
        LighthouseDeviceType::LighthouseV2 => {
            (LIGHTHOUSE_V2_PWR_SERVICE, LIGHTHOUSE_V2_PWR_CHARACTERISTIC)
        }
    };
    let service = match device
        .bt_device
        .services()
        .into_iter()
        .find(|service| service.uuid.eq(&service_uuid))
    {
        Some(service) => service,
        None => {
            let _ = device.bt_device.disconnect().await;
            return Err(LighthouseError::ServiceNotFound);
        }
    };
    let characteristic = match service
        .characteristics
        .into_iter()
        .find(|characteristic| characteristic.uuid.eq(&characteristic_uuid))
    {
        Some(characteristic) => characteristic,
        None => {
            let _ = device.bt_device.disconnect().await;
            return Err(LighthouseError::CharacteristicNotFound);
        }
    };
    Ok((device.bt_device, characteristic))
}

#[cfg(windows)]
async fn map_discovered_device_to_lighthouse_device(d: LighthouseDevice) -> LighthouseDeviceModel {
    let power_state = LIGHTHOUSE_DEVICE_POWER_STATES
        .lock()
        .await
        .get(&d.id.to_string())
        .cloned()
        .unwrap_or(LighthousePowerState::Unknown);
    let v1_timeout = LIGHTHOUSE_DEVICE_V1_TIMEOUTS
        .lock()
        .await
        .get(&d.id.to_string())
        .copied();
    let ld = LighthouseDeviceModel {
        id: d.id.to_string(),
        device_name: d.device_name,
        power_state,
        device_type: d.device_type,
        v1_timeout,
    };
    if ld.device_type == LighthouseDeviceType::LighthouseV1 {
        info!("LD: {ld:?}");
    }
    ld
}

#[cfg(windows)]
pub async fn reset() {
    loop {
        let scanning_guard = SCANNING.lock().await;
        if !*scanning_guard {
            break;
        }
        drop(scanning_guard);
        sleep(Duration::from_millis(100)).await;
    }
    {
        let devices_guard = LIGHTHOUSE_DEVICES.lock().await;
        for device in devices_guard.iter() {
            let _ = device.bt_device.disconnect().await;
        }
    }
    LIGHTHOUSE_DEVICES.lock().await.clear();
    LIGHTHOUSE_DEVICE_POWER_STATES.lock().await.clear();
    LIGHTHOUSE_DEVICE_V1_TIMEOUTS.lock().await.clear();
    PROCESSING_DEVICES.lock().await.clear();
    CONNECT_BACKOFFS.lock().unwrap().clear();
    CONNECT_FAILURE_STREAK.store(0, Ordering::Relaxed);
    reset_visible_failure_streak().await;
}

#[cfg(not(windows))]
pub async fn reset() {}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[tokio::test(start_paused = true)]
    #[ignore = "requires an enabled Bluetooth adapter"]
    async fn scan_windows_reuse_adapter_and_clear_results() {
        *MANAGER.lock().await = Some(Manager::new().await.unwrap());
        let adapter = scan_adapter().await.expect("Bluetooth adapter required");
        let marker = PeripheralId::from(btleplug::api::BDAddr::from([2, 0, 0, 0, 0, 1]));

        for _ in 0..3 {
            scan_for_devices(Duration::from_millis(1)).await;
            assert!(ADAPTER.lock().await.is_some());
            assert!(adapter.peripheral(&marker).await.is_err());
            adapter.add_peripheral(&marker).await.unwrap();
            let cached = scan_adapter().await.unwrap();
            assert!(cached.peripheral(&marker).await.is_ok());
        }

        *ADAPTER.lock().await = None;
        let replacement = scan_adapter().await.unwrap();
        adapter.add_peripheral(&marker).await.unwrap();
        assert!(replacement.peripheral(&marker).await.is_err());
        *ADAPTER.lock().await = None;
        *MANAGER.lock().await = None;
    }

    #[cfg(windows)]
    #[tokio::test(start_paused = true)]
    async fn gatt_operation_that_never_completes_times_out() {
        let result = with_gatt_timeout(std::future::pending::<btleplug::Result<()>>()).await;
        assert!(matches!(result, Err(btleplug::Error::TimedOut(t)) if t == GATT_TIMEOUT));
    }

    #[test]
    fn connect_backoff_grows_and_caps() {
        assert_eq!(connect_backoff_delay(1), Duration::from_secs(10));
        assert_eq!(connect_backoff_delay(2), Duration::from_secs(20));
        assert_eq!(connect_backoff_delay(3), Duration::from_secs(40));
        assert_eq!(connect_backoff_delay(6), CONNECT_BACKOFF_MAX);
        assert_eq!(connect_backoff_delay(60), CONNECT_BACKOFF_MAX);
    }

    #[test]
    fn only_known_advertising_stations_count_toward_stuck_stack() {
        let now = Instant::now() + Duration::from_secs(120);
        let recent = Some(now - Duration::from_secs(5));
        let stale = Some(now - ADVERTISEMENT_MAX_AGE);
        assert!(counts_toward_stuck_stack(true, recent, now));
        assert!(!counts_toward_stuck_stack(true, stale, now));
        assert!(!counts_toward_stuck_stack(true, None, now));
        assert!(!counts_toward_stuck_stack(false, recent, now));
    }
}
