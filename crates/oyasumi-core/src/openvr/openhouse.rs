const DOORMAN_DONGLE_PREFIX: &str = "OHDG-";

#[cfg_attr(not(windows), allow(dead_code))]
pub(super) fn is_doorman_dongle(dongle_id: &str) -> bool {
    dongle_id.starts_with(DOORMAN_DONGLE_PREFIX)
}

#[cfg(windows)]
unsafe fn interface_table<T: Copy>(version: &[u8]) -> Result<T, String> {
    use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};
    use windows::core::{s, w};

    // SAFETY: `openvr_api.dll` is loaded while `OVR_CONTEXT` is active.
    let module = unsafe { GetModuleHandleW(w!("openvr_api.dll")) }.map_err(|e| e.to_string())?;
    // SAFETY: Looking up the exported `VR_GetGenericInterface` symbol in `openvr_api.dll`.
    let address = unsafe { GetProcAddress(module, s!("VR_GetGenericInterface")) }
        .ok_or("Missing VR_GetGenericInterface")?;
    // SAFETY: `VR_GetGenericInterface` uses the C ABI `(const char*, EVRInitError*) -> void*`.
    let get = unsafe {
        std::mem::transmute::<
            unsafe extern "system" fn() -> isize,
            unsafe extern "C" fn(*const i8, *mut i32) -> *mut std::ffi::c_void,
        >(address)
    };
    let mut name = b"FnTable:".to_vec();
    name.extend_from_slice(version);
    let mut error = 0;
    // SAFETY: `name` is null-terminated (OpenVR version constants include a trailing NUL).
    let table = unsafe { get(name.as_ptr().cast(), &mut error) };
    if error != 0 || table.is_null() {
        return Err(format!("OpenVR interface error {error}"));
    }
    // SAFETY: OpenVR returned a non-null function table matching the requested `version`.
    Ok(unsafe { table.cast::<T>().read() })
}

/// Sends openhouse's `"poweroff"` debug request to the tracked device and accepts only `"ok"`.
#[cfg(windows)]
pub(super) async fn power_off_device(device_index: u32) -> Result<(), String> {
    use raphii_openvr_rs as ovr;

    let context_guard = super::OVR_CONTEXT.lock().await;
    if context_guard.is_none() {
        return Err(String::from("OPENVR_NOT_INITIALIZED"));
    }
    // SAFETY: `OVR_CONTEXT` is initialized and locked, and `IVRDebug_Version` matches `VR_IVRDebug_FnTable`.
    let debug: ovr::raw::VR_IVRDebug_FnTable =
        unsafe { interface_table(ovr::raw::IVRDebug_Version)? };
    let driver_debug_request = debug
        .DriverDebugRequest
        .ok_or("Missing DriverDebugRequest")?;
    let mut response = [0u8; 512];
    // SAFETY: `response` is a writable 512-byte buffer matching the passed length.
    unsafe {
        driver_debug_request(
            device_index,
            c"poweroff".as_ptr().cast_mut(),
            response.as_mut_ptr().cast(),
            response.len() as u32,
        );
    }
    parse_power_off_response(&response)
}

#[cfg(not(windows))]
pub(super) async fn power_off_device(_device_index: u32) -> Result<(), String> {
    Err("windows-only".to_string())
}

#[cfg_attr(not(windows), allow(dead_code))]
fn parse_power_off_response(response: &[u8]) -> Result<(), String> {
    let length = response
        .iter()
        .position(|byte| *byte == 0)
        .unwrap_or(response.len());
    let reply = String::from_utf8_lossy(&response[..length]);
    if reply == "ok" {
        Ok(())
    } else if reply.is_empty() {
        Err(String::from("EMPTY_RESPONSE"))
    } else {
        Err(reply.into_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::parse_power_off_response;

    #[test]
    fn power_off_response_accepts_only_ok() {
        assert_eq!(parse_power_off_response(b"ok\0trailing"), Ok(()));
        assert_eq!(
            parse_power_off_response(b"not a device that can be powered off\0"),
            Err("not a device that can be powered off".into())
        );
        assert_eq!(
            parse_power_off_response(b"\0"),
            Err("EMPTY_RESPONSE".into())
        );
    }
}
