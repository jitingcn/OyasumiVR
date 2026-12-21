use crate::Models::{
    NvmlDevice, NvmlSetGpuLockedClocksError, NvmlSetPowerManagementLimitError, NvmlStatus,
};
use log::{error, info};
use nvml_wrapper::{
    enum_wrappers::device::Clock,
    enums::device::{DeviceArchitecture, GpuLockedClocksSetting},
    error::NvmlError,
    Nvml,
};
use std::ffi::c_void;
use std::sync::LazyLock;
use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};

/// NVML reserves `nvmlClockLimitId_t` symbolic values starting at `0xffffff00`.
const NVML_CLOCK_LIMIT_RESERVED_START: u32 = 0xffff_ff00;
const NVML_SUCCESS: u32 = 0;
const NVML_ERROR_INSUFFICIENT_SIZE: u32 = 7;

type NvmlGetSupportedGraphicsClocksFn =
    unsafe extern "C" fn(*mut c_void, u32, *mut u32, *mut u32) -> u32;

static NVML: LazyLock<Result<Nvml, NvmlStatus>> = LazyLock::new(init);

/// An absolute path to `nvml.dll` in the Windows system directory, as Windows reports it.
fn nvml_path() -> Option<std::path::PathBuf> {
    use windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW;

    // A short buffer is answered with the length needed, so this asks at most twice.
    let mut buffer = vec![0u16; 260];
    let mut written =
        unsafe { GetSystemDirectoryW(buffer.as_mut_ptr(), buffer.len() as u32) } as usize;
    if written > buffer.len() {
        buffer = vec![0u16; written];
        written = unsafe { GetSystemDirectoryW(buffer.as_mut_ptr(), buffer.len() as u32) } as usize;
    }
    if written == 0 || written > buffer.len() {
        return None;
    }
    Some(std::path::PathBuf::from(String::from_utf16_lossy(&buffer[..written])).join("nvml.dll"))
}

fn init() -> Result<Nvml, NvmlStatus> {
    let Some(path) = nvml_path() else {
        error!("[NVML] Could not determine the system directory");
        return Err(NvmlStatus::LibLoadingError);
    };
    info!("[NVML] Initializing NVML from {}", path.display());
    Nvml::builder()
        .lib_path(path.as_os_str())
        .init()
        .map_err(|err| {
            error!("[NVML] Could not initialize NVML: {err}");
            match err {
                nvml_wrapper::error::NvmlError::DriverNotLoaded => NvmlStatus::DriverNotLoaded,
                nvml_wrapper::error::NvmlError::LibloadingError(_) => NvmlStatus::LibLoadingError,
                nvml_wrapper::error::NvmlError::NoPermission => NvmlStatus::NoPermission,
                _ => NvmlStatus::NvmlUnknownError,
            }
        })
}

pub fn nvml_status() -> NvmlStatus {
    match &*NVML {
        Ok(_) => NvmlStatus::InitComplete,
        Err(status) => *status,
    }
}

pub fn nvml_get_devices() -> Vec<NvmlDevice> {
    let Ok(nvml) = &*NVML else {
        return Vec::new();
    };
    let count = match nvml.device_count() {
        Ok(count) => count,
        Err(err) => {
            error!("[NVML] Could not count devices: {err}");
            return Vec::new();
        }
    };
    let mut gpus = Vec::with_capacity(count as usize);
    for n in 0..count {
        let device = match nvml.device_by_index(n) {
            Ok(device) => device,
            Err(err) => {
                error!(
                    "[NVML] Could not access GPU at index {} due to an error: {:#?}",
                    n, err
                );
                continue;
            }
        };
        let (Ok(uuid), Ok(name)) = (device.uuid(), device.name()) else {
            error!("[NVML] Could not identify GPU at index {n}");
            continue;
        };
        let constraints = device.power_management_limit_constraints().ok();
        let (min_graphics_clock_mhz, max_graphics_clock_mhz) = graphics_clock_bounds(&device);
        let current_graphics_clock_mhz = device.clock_info(Clock::Graphics).unwrap_or(0);
        let supports_clock_locking =
            device_supports_clock_locking(&device, min_graphics_clock_mhz, max_graphics_clock_mhz);
        gpus.push(NvmlDevice {
            uuid,
            name,
            power_limit: device.power_management_limit().unwrap_or(0),
            min_power_limit: constraints.as_ref().map(|c| c.min_limit).unwrap_or(0),
            max_power_limit: constraints.as_ref().map(|c| c.max_limit).unwrap_or(0),
            default_power_limit: device.power_management_limit_default().unwrap_or(0),
            min_graphics_clock_mhz,
            max_graphics_clock_mhz,
            current_graphics_clock_mhz,
            supports_clock_locking,
        });
    }
    gpus
}

fn nvml_module_handle() -> windows_sys::Win32::Foundation::HMODULE {
    static WIDE_NAME: &[u16] = &[
        b'n' as u16,
        b'v' as u16,
        b'm' as u16,
        b'l' as u16,
        b'.' as u16,
        b'd' as u16,
        b'l' as u16,
        b'l' as u16,
        0,
    ];
    // SAFETY: Queries already-loaded `nvml.dll` module handle with a static NUL-terminated UTF-16 name.
    unsafe { GetModuleHandleW(WIDE_NAME.as_ptr()) }
}

fn nvml_has_locked_clocks_symbols() -> bool {
    let module = nvml_module_handle();
    if module.is_null() {
        return false;
    }
    // SAFETY: `module` is an active loaded `nvml.dll` handle and names are NUL-terminated ASCII.
    unsafe {
        GetProcAddress(module, b"nvmlDeviceSetGpuLockedClocks\0".as_ptr()).is_some()
            && GetProcAddress(module, b"nvmlDeviceResetGpuLockedClocks\0".as_ptr()).is_some()
    }
}

/// Properly handles `NVML_ERROR_INSUFFICIENT_SIZE` without `nvml-wrapper 0.13.0`'s 128-entry truncation.
fn supported_graphics_clocks_full(
    device: &nvml_wrapper::Device<'_>,
    for_mem_clock: u32,
) -> Option<Vec<u32>> {
    let module = nvml_module_handle();
    let proc = if module.is_null() {
        None
    } else {
        // SAFETY: `module` is the loaded `nvml.dll` module; symbol name is NUL-terminated ASCII.
        unsafe { GetProcAddress(module, b"nvmlDeviceGetSupportedGraphicsClocks\0".as_ptr()) }
    };
    let Some(proc) = proc else {
        return device.supported_graphics_clocks(for_mem_clock).ok();
    };
    // SAFETY: `nvmlDeviceGetSupportedGraphicsClocks` matches NVML's documented C ABI signature.
    let func: NvmlGetSupportedGraphicsClocksFn = unsafe { std::mem::transmute(proc) };
    // SAFETY: The raw `nvmlDevice_t` handle remains valid for the borrow lifetime of `device`.
    let raw_handle = unsafe { device.handle() }.cast::<c_void>();

    let mut capacity: usize = 256;
    for _ in 0..4 {
        let mut clocks = vec![0u32; capacity];
        let mut count = capacity as u32;
        // SAFETY: `clocks` has `count` writable `u32` slots and `raw_handle` is a valid NVML device.
        let status = unsafe { func(raw_handle, for_mem_clock, &mut count, clocks.as_mut_ptr()) };
        if status == NVML_SUCCESS {
            clocks.truncate((count as usize).min(clocks.len()));
            return Some(clocks);
        }
        if status == NVML_ERROR_INSUFFICIENT_SIZE {
            let needed = (count as usize).max(capacity.saturating_mul(2));
            if needed <= capacity || needed > 65_536 {
                return None;
            }
            capacity = needed;
            continue;
        }
        return None;
    }
    None
}

fn device_supports_clock_locking(
    device: &nvml_wrapper::Device<'_>,
    min_graphics_clock_mhz: u32,
    max_graphics_clock_mhz: u32,
) -> bool {
    if min_graphics_clock_mhz == 0 || max_graphics_clock_mhz <= min_graphics_clock_mhz {
        return false;
    }
    if !nvml_has_locked_clocks_symbols() {
        return false;
    }
    // `nvmlDeviceSetGpuLockedClocks` requires Volta or newer architecture.
    if let Ok(arch) = device.architecture() {
        if matches!(
            arch,
            DeviceArchitecture::Kepler | DeviceArchitecture::Maxwell | DeviceArchitecture::Pascal
        ) {
            return false;
        }
    }
    true
}

fn graphics_clock_bounds(device: &nvml_wrapper::Device<'_>) -> (u32, u32) {
    let mut min_clock = u32::MAX;
    let mut max_clock = device.max_clock_info(Clock::Graphics).unwrap_or(0);
    if let Ok(mem_clocks) = device.supported_memory_clocks() {
        for mem_clock in mem_clocks {
            if let Some(gfx_clocks) = supported_graphics_clocks_full(device, mem_clock) {
                for clock in gfx_clocks {
                    if clock > 0 {
                        min_clock = min_clock.min(clock);
                        max_clock = max_clock.max(clock);
                    }
                }
            }
        }
    }
    if min_clock == u32::MAX || max_clock == 0 {
        return (0, max_clock);
    }
    (min_clock, max_clock)
}

pub fn nvml_set_power_management_limit(
    uuid: String,
    limit: u32,
) -> Result<(), NvmlSetPowerManagementLimitError> {
    let nvml = NVML
        .as_ref()
        .map_err(|_| NvmlSetPowerManagementLimitError::DeviceAccessError)?;

    let mut device = match nvml.device_by_uuid(uuid.as_str()) {
        Ok(device) => device,
        Err(err) => {
            error!(
                "[NVML] Could not access GPU (uuid:{:#?}) due to an error: {:#?}",
                uuid, err
            );
            return Err(NvmlSetPowerManagementLimitError::DeviceAccessError);
        }
    };

    if let Err(err) = device.set_power_management_limit(limit) {
        error!(
            "[NVML] Could not set power limit for GPU (uuid:{:#?}) due to an error: {:#?}",
            uuid, err
        );
        return Err(NvmlSetPowerManagementLimitError::DeviceSetPowerLimitError);
    }

    Ok(())
}

pub fn nvml_set_gpu_locked_clocks(
    uuid: String,
    min_clock_mhz: u32,
    max_clock_mhz: u32,
) -> Result<(), NvmlSetGpuLockedClocksError> {
    if !is_valid_numeric_clock_range(min_clock_mhz, max_clock_mhz) {
        error!(
            "[NVML] Invalid locked clock range ({min_clock_mhz}..={max_clock_mhz} MHz) for GPU ({uuid})"
        );
        return Err(NvmlSetGpuLockedClocksError::DeviceSetLockedClocksError);
    }

    let nvml = NVML
        .as_ref()
        .map_err(|_| NvmlSetGpuLockedClocksError::DeviceAccessError)?;

    let mut device = match nvml.device_by_uuid(uuid.as_str()) {
        Ok(device) => device,
        Err(err) => {
            error!(
                "[NVML] Could not access GPU (uuid:{:#?}) for clock lock: {:#?}",
                uuid, err
            );
            return Err(NvmlSetGpuLockedClocksError::DeviceAccessError);
        }
    };

    if let Err(err) = device.set_gpu_locked_clocks(GpuLockedClocksSetting::Numeric {
        min_clock_mhz,
        max_clock_mhz,
    }) {
        error!(
            "[NVML] Could not lock clocks ({min_clock_mhz}..={max_clock_mhz} MHz) for GPU (uuid:{:#?}): {:#?}",
            uuid, err
        );
        return match err {
            NvmlError::NotSupported | NvmlError::FailedToLoadSymbol(_) => {
                Err(NvmlSetGpuLockedClocksError::Unsupported)
            }
            _ => Err(NvmlSetGpuLockedClocksError::DeviceSetLockedClocksError),
        };
    }

    info!("[NVML] Locked GPU ({uuid}) graphics clocks to {min_clock_mhz}..={max_clock_mhz} MHz");
    Ok(())
}

fn is_valid_numeric_clock_range(min_clock_mhz: u32, max_clock_mhz: u32) -> bool {
    max_clock_mhz > 0
        && min_clock_mhz <= max_clock_mhz
        && min_clock_mhz < NVML_CLOCK_LIMIT_RESERVED_START
        && max_clock_mhz < NVML_CLOCK_LIMIT_RESERVED_START
}

pub fn nvml_reset_gpu_locked_clocks(uuid: String) -> Result<(), NvmlSetGpuLockedClocksError> {
    let nvml = NVML
        .as_ref()
        .map_err(|_| NvmlSetGpuLockedClocksError::DeviceAccessError)?;

    let mut device = match nvml.device_by_uuid(uuid.as_str()) {
        Ok(device) => device,
        Err(err) => {
            error!(
                "[NVML] Could not access GPU (uuid:{:#?}) for clock reset: {:#?}",
                uuid, err
            );
            return Err(NvmlSetGpuLockedClocksError::DeviceAccessError);
        }
    };

    if let Err(err) = device.reset_gpu_locked_clocks() {
        error!(
            "[NVML] Could not reset locked clocks for GPU (uuid:{:#?}): {:#?}",
            uuid, err
        );
        return match err {
            NvmlError::NotSupported | NvmlError::FailedToLoadSymbol(_) => {
                Err(NvmlSetGpuLockedClocksError::Unsupported)
            }
            _ => Err(NvmlSetGpuLockedClocksError::DeviceSetLockedClocksError),
        };
    }

    info!("[NVML] Reset locked graphics clocks for GPU ({uuid})");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_and_nvml_reserved_clock_ranges() {
        assert!(is_valid_numeric_clock_range(210, 450));
        assert!(is_valid_numeric_clock_range(210, 210));
        assert!(!is_valid_numeric_clock_range(0, 0));
        assert!(!is_valid_numeric_clock_range(500, 450));
        assert!(!is_valid_numeric_clock_range(210, 0xffff_ff00));
        assert!(!is_valid_numeric_clock_range(0xffff_ffff, 0xffff_ffff));
    }

    #[test]
    #[ignore = "requires local NVIDIA GPU with NVML driver"]
    fn probe_local_nvml_devices_readonly() {
        assert_eq!(nvml_status(), NvmlStatus::InitComplete);
        let devices = nvml_get_devices();
        assert!(!devices.is_empty(), "expected at least one NVIDIA GPU");
        for dev in &devices {
            println!(
                "GPU={} power={}..={}W (default={}W) clocks={}..={}MHz (current={}MHz) lock={}",
                dev.name,
                dev.min_power_limit / 1000,
                dev.max_power_limit / 1000,
                dev.default_power_limit / 1000,
                dev.min_graphics_clock_mhz,
                dev.max_graphics_clock_mhz,
                dev.current_graphics_clock_mhz,
                dev.supports_clock_locking
            );
        }
    }
}
