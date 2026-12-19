use crate::Models::{NvmlDevice, NvmlSetPowerManagementLimitError, NvmlStatus};
use log::{error, info};
use nvml_wrapper::Nvml;
use std::sync::LazyLock;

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
        gpus.push(NvmlDevice {
            uuid,
            name,
            power_limit: device.power_management_limit().unwrap_or(0),
            min_power_limit: constraints.as_ref().map(|c| c.min_limit).unwrap_or(0),
            max_power_limit: constraints.as_ref().map(|c| c.max_limit).unwrap_or(0),
            default_power_limit: device.power_management_limit_default().unwrap_or(0),
        });
    }
    gpus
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
