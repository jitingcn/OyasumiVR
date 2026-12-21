use std::ffi::{c_char, CString, OsStr};
use std::os::windows::ffi::OsStrExt;
use std::path::{Component, Path, PathBuf, Prefix};
use std::process::Command;
use std::ptr::{null, null_mut};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime};

use log::{info, warn};
use windows_sys::Win32::Foundation::{
    CloseHandle, FreeLibrary, GENERIC_READ, HANDLE, HMODULE, INVALID_HANDLE_VALUE,
};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ, OPEN_EXISTING,
};
use windows_sys::Win32::System::LibraryLoader::{
    GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32,
};
use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};
use windows_sys::Win32::UI::WindowsAndMessaging::{FindWindowW, PostMessageW, WM_APP};

use crate::afterburner::verify_msi_signature;
use crate::Models::{RtssStatus, SetMsiAfterburnerProfileError};

const DEFAULT_RTSS_DIR: &str = r"C:\Program Files (x86)\RivaTuner Statistics Server";
const RTSS_HOOKS_DLL: &str = "RTSSHooks64.dll";
const RTSS_EXE: &str = "RTSS.exe";
const WM_RTSS_UPDATESETTINGS: u32 = WM_APP + 100;
const MAX_FRAMERATE_LIMIT: u32 = 1000;

type LoadProfileFn = unsafe extern "C" fn(*const c_char);
type SaveProfileFn = unsafe extern "C" fn(*const c_char);
type GetProfilePropertyFn = unsafe extern "C" fn(*const c_char, *mut u8, u32) -> i32;
type SetProfilePropertyFn = unsafe extern "C" fn(*const c_char, *const u8, u32) -> i32;
type UpdateProfilesFn = unsafe extern "C" fn();

struct LoadedRtss {
    dll_path: PathBuf,
    module: HMODULE,
    load_profile: LoadProfileFn,
    save_profile: SaveProfileFn,
    get_profile_property: GetProfilePropertyFn,
    set_profile_property: SetProfilePropertyFn,
    update_profiles: UpdateProfilesFn,
}

// SAFETY: Access to `LoadedRtss` is strictly serialized through `RTSS_MODULE`'s `Mutex`, and
// Win32 `HMODULE` handles and exported function pointers are process-wide rather than thread-affine.
unsafe impl Send for LoadedRtss {}

impl Drop for LoadedRtss {
    fn drop(&mut self) {
        if !self.module.is_null() {
            // SAFETY: `self.module` was returned by `LoadLibraryExW` and is owned exclusively by this struct.
            unsafe {
                FreeLibrary(self.module);
            }
        }
    }
}

static RTSS_MODULE: LazyLock<Mutex<Option<LoadedRtss>>> = LazyLock::new(|| Mutex::new(None));

struct VerifiedDllCache {
    dll_path: PathBuf,
    len: u64,
    modified: SystemTime,
}

static VERIFIED_DLL_CACHE: LazyLock<Mutex<Option<VerifiedDllCache>>> =
    LazyLock::new(|| Mutex::new(None));

pub struct RtssProbeResult {
    pub status: RtssStatus,
    pub resolved_path: String,
    pub running: bool,
}

fn to_wide_null(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain(std::iter::once(0)).collect()
}

fn read_registry_install_path(subkey: &str) -> Option<PathBuf> {
    let wide_subkey = to_wide_null(subkey);
    let wide_value = to_wide_null("InstallPath");
    let mut byte_len: u32 = 0;

    // SAFETY: Queries required buffer size for a NUL-terminated UTF-16 registry string.
    let status = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            wide_subkey.as_ptr(),
            wide_value.as_ptr(),
            RRF_RT_REG_SZ,
            null_mut(),
            null_mut(),
            &mut byte_len,
        )
    };
    if status != 0 || byte_len < 2 {
        return None;
    }

    let mut buffer = vec![0u16; (byte_len as usize).div_ceil(2)];
    // SAFETY: `buffer` has at least `byte_len` bytes for `RegGetValueW`.
    let status = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            wide_subkey.as_ptr(),
            wide_value.as_ptr(),
            RRF_RT_REG_SZ,
            null_mut(),
            buffer.as_mut_ptr().cast(),
            &mut byte_len,
        )
    };
    if status != 0 {
        return None;
    }

    let end = buffer.iter().position(|&c| c == 0).unwrap_or(buffer.len());
    let raw = String::from_utf16_lossy(&buffer[..end]).trim().to_string();
    if raw.is_empty() {
        None
    } else {
        Some(PathBuf::from(raw))
    }
}

fn is_local_drive_path(path: &Path) -> bool {
    if !path.is_absolute() {
        return false;
    }
    matches!(
        path.components().next(),
        Some(Component::Prefix(prefix))
            if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
    )
}

fn strip_verbatim_prefix(path: PathBuf) -> PathBuf {
    let raw = path.to_string_lossy();
    if let Some(stripped) = raw.strip_prefix(r"\\?\") {
        if !stripped.starts_with("UNC\\") {
            return PathBuf::from(stripped);
        }
    }
    path
}

fn normalize_rtss_dir(raw_path: &Path) -> Option<PathBuf> {
    if !is_local_drive_path(raw_path) {
        return None;
    }
    let dir = if raw_path.is_dir() {
        raw_path.to_path_buf()
    } else {
        let name = raw_path.file_name()?.to_str()?;
        if name.eq_ignore_ascii_case(RTSS_EXE) || name.eq_ignore_ascii_case(RTSS_HOOKS_DLL) {
            raw_path.parent()?.to_path_buf()
        } else {
            return None;
        }
    };
    let canonical = dir.canonicalize().ok().map(strip_verbatim_prefix)?;
    is_local_drive_path(&canonical).then_some(canonical)
}

fn dll_in_dir(raw_path: &Path) -> Option<PathBuf> {
    let dir = normalize_rtss_dir(raw_path)?;
    let dll_path = dir.join(RTSS_HOOKS_DLL);
    if !dll_path.is_file() {
        return None;
    }
    let canonical = dll_path.canonicalize().ok().map(strip_verbatim_prefix)?;
    is_local_drive_path(&canonical).then_some(canonical)
}

fn resolve_rtss_dll(install_path: &str) -> Result<PathBuf, RtssStatus> {
    let trimmed = install_path.trim().trim_matches('"');
    if !trimmed.is_empty() {
        let path = Path::new(trimmed);
        return dll_in_dir(path).ok_or_else(|| {
            warn!("[RTSS] Could not resolve local {RTSS_HOOKS_DLL} from {trimmed:?}");
            RtssStatus::NotFound
        });
    }

    let candidates = [
        read_registry_install_path(r"SOFTWARE\WOW6432Node\Unwinder\RTSS"),
        read_registry_install_path(r"SOFTWARE\Unwinder\RTSS"),
        Some(PathBuf::from(DEFAULT_RTSS_DIR)),
    ];
    candidates
        .into_iter()
        .flatten()
        .find_map(|candidate| dll_in_dir(&candidate))
        .ok_or_else(|| {
            warn!("[RTSS] Could not auto-detect {RTSS_HOOKS_DLL}");
            RtssStatus::NotFound
        })
}

/// Keeps `dll_path` open with `FILE_SHARE_READ` only (denying write/delete/rename) so the file
/// cannot be swapped between Authenticode signature verification and `LoadLibraryExW`.
struct ReadOnlyFileLock(HANDLE);

impl ReadOnlyFileLock {
    fn acquire(path: &Path) -> Result<Self, RtssStatus> {
        let wide = to_wide_null(path);
        // SAFETY: `wide` is NUL-terminated UTF-16; returns a valid handle or `INVALID_HANDLE_VALUE`.
        let handle = unsafe {
            CreateFileW(
                wide.as_ptr(),
                GENERIC_READ,
                FILE_SHARE_READ,
                null(),
                OPEN_EXISTING,
                FILE_ATTRIBUTE_NORMAL,
                null_mut(),
            )
        };
        if handle == INVALID_HANDLE_VALUE || handle.is_null() {
            warn!("[RTSS] Could not lock {} for verification", path.display());
            return Err(RtssStatus::InvalidExecutable);
        }
        Ok(Self(handle))
    }
}

impl Drop for ReadOnlyFileLock {
    fn drop(&mut self) {
        if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
            // SAFETY: Handle was returned by `CreateFileW` and is owned exclusively by this guard.
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
}

fn map_signature_error(err: SetMsiAfterburnerProfileError) -> RtssStatus {
    match err {
        SetMsiAfterburnerProfileError::ExeNotFound => RtssStatus::NotFound,
        SetMsiAfterburnerProfileError::ExeUnverifiable
        | SetMsiAfterburnerProfileError::ExeNotSigned
        | SetMsiAfterburnerProfileError::ExeSignatureDisallowedNonEmbedded
        | SetMsiAfterburnerProfileError::ExeSignatureDisallowedNoIssuer
        | SetMsiAfterburnerProfileError::ExeSignatureDisallowedNoSubject
        | SetMsiAfterburnerProfileError::ExeSignatureDisallowedNoMatch => {
            RtssStatus::InvalidSignature
        }
        _ => RtssStatus::InvalidExecutable,
    }
}

fn file_fingerprint(path: &Path) -> Option<(u64, SystemTime)> {
    let meta = std::fs::metadata(path).ok()?;
    let modified = meta.modified().ok()?;
    Some((meta.len(), modified))
}

fn verify_binary_signature_locked(path: &Path) -> Result<ReadOnlyFileLock, RtssStatus> {
    let lock = ReadOnlyFileLock::acquire(path)?;
    let path_str = path.to_str().ok_or(RtssStatus::InvalidExecutable)?;
    verify_msi_signature(path_str).map_err(map_signature_error)?;
    Ok(lock)
}

fn verify_dll_signature_for_status(dll_path: &Path) -> Result<(), RtssStatus> {
    let fingerprint = file_fingerprint(dll_path);
    if let Some((len, modified)) = fingerprint {
        let guard = VERIFIED_DLL_CACHE
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(cached) = guard.as_ref() {
            if cached.dll_path == dll_path && cached.len == len && cached.modified == modified {
                return Ok(());
            }
        }
    }
    let _lock = verify_binary_signature_locked(dll_path)?;
    if let Some((len, modified)) = file_fingerprint(dll_path) {
        let mut guard = VERIFIED_DLL_CACHE
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *guard = Some(VerifiedDllCache {
            dll_path: dll_path.to_path_buf(),
            len,
            modified,
        });
    }
    Ok(())
}

fn verify_and_load_dll(dll_path: &Path) -> Result<LoadedRtss, RtssStatus> {
    let _file_lock = verify_binary_signature_locked(dll_path)?;
    if let Some((len, modified)) = file_fingerprint(dll_path) {
        let mut guard = VERIFIED_DLL_CACHE
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *guard = Some(VerifiedDllCache {
            dll_path: dll_path.to_path_buf(),
            len,
            modified,
        });
    }

    let wide_path = to_wide_null(dll_path);
    // SAFETY: `wide_path` is NUL-terminated UTF-16; `_file_lock` prevents file modification or
    // rename between signature verification and `LoadLibraryExW`; `LOAD_LIBRARY_SEARCH_SYSTEM32`
    // restricts transitive loads to System32.
    let module =
        unsafe { LoadLibraryExW(wide_path.as_ptr(), null_mut(), LOAD_LIBRARY_SEARCH_SYSTEM32) };
    if module.is_null() {
        warn!("[RTSS] LoadLibraryExW failed for {}", dll_path.display());
        return Err(RtssStatus::InvalidExecutable);
    }

    let resolve = |name: &'static [u8]| -> Result<*const (), RtssStatus> {
        // SAFETY: `module` is a valid loaded DLL handle and `name` is a NUL-terminated ASCII symbol.
        let proc = unsafe { GetProcAddress(module, name.as_ptr()) };
        match proc {
            Some(f) => Ok(f as *const ()),
            None => {
                warn!(
                    "[RTSS] Missing required export {:?} in {}",
                    std::str::from_utf8(&name[..name.len() - 1]).unwrap_or("?"),
                    dll_path.display()
                );
                Err(RtssStatus::InvalidExecutable)
            }
        }
    };

    let result = (|| -> Result<LoadedRtss, RtssStatus> {
        let load_ptr = resolve(b"LoadProfile\0")?;
        let save_ptr = resolve(b"SaveProfile\0")?;
        let get_ptr = resolve(b"GetProfileProperty\0")?;
        let set_ptr = resolve(b"SetProfileProperty\0")?;
        let update_ptr = resolve(b"UpdateProfiles\0")?;
        // SAFETY: Export signatures match RTSS SDK `RTSSHooksInterface.h` (`extern "C"` ABI).
        Ok(LoadedRtss {
            dll_path: dll_path.to_path_buf(),
            module,
            load_profile: unsafe { std::mem::transmute::<*const (), LoadProfileFn>(load_ptr) },
            save_profile: unsafe { std::mem::transmute::<*const (), SaveProfileFn>(save_ptr) },
            get_profile_property: unsafe {
                std::mem::transmute::<*const (), GetProfilePropertyFn>(get_ptr)
            },
            set_profile_property: unsafe {
                std::mem::transmute::<*const (), SetProfilePropertyFn>(set_ptr)
            },
            update_profiles: unsafe {
                std::mem::transmute::<*const (), UpdateProfilesFn>(update_ptr)
            },
        })
    })();

    if result.is_err() {
        // SAFETY: Free `module` on symbol-resolution failure so handles do not leak.
        unsafe {
            FreeLibrary(module);
        }
    }
    result
}

fn find_rtss_window() -> windows_sys::Win32::Foundation::HWND {
    let title_short = to_wide_null("RTSS");
    // SAFETY: `title_short` is a NUL-terminated UTF-16 string.
    let hwnd = unsafe { FindWindowW(null(), title_short.as_ptr()) };
    if !hwnd.is_null() {
        return hwnd;
    }
    let title_long = to_wide_null("RivaTuner Statistics Server");
    // SAFETY: `title_long` is a NUL-terminated UTF-16 string.
    unsafe { FindWindowW(null(), title_long.as_ptr()) }
}

fn is_rtss_running() -> bool {
    !find_rtss_window().is_null()
}

fn notify_rtss_ui() {
    let hwnd = find_rtss_window();
    if !hwnd.is_null() {
        // SAFETY: Posts RTSS's standard `WM_RTSS_UPDATESETTINGS` refresh message to the RTSS window.
        unsafe {
            PostMessageW(hwnd, WM_RTSS_UPDATESETTINGS, 0, 0);
        }
    }
}

fn is_windows_reserved_device_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name);
    let upper = stem.to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

fn validate_profile_name(profile: &str) -> Result<CString, RtssStatus> {
    let trimmed = profile.trim();
    if trimmed.is_empty() {
        return Ok(CString::new("").expect("empty profile has no NUL"));
    }
    if trimmed.len() > 255
        || !trimmed.is_ascii()
        || trimmed.bytes().any(|b| b < 0x20 || b == 0x7f)
        || trimmed.ends_with('.')
        || trimmed.contains("..")
        || trimmed
            .chars()
            .any(|c| matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'))
        || is_windows_reserved_device_name(trimmed)
    {
        warn!("[RTSS] Rejected invalid profile name: {trimmed:?}");
        return Err(RtssStatus::InvalidProfile);
    }
    CString::new(trimmed).map_err(|_| RtssStatus::InvalidProfile)
}

fn with_loaded_rtss<T>(
    install_path: &str,
    f: impl FnOnce(&LoadedRtss) -> Result<T, RtssStatus>,
) -> Result<(PathBuf, T), RtssStatus> {
    let dll_path = resolve_rtss_dll(install_path)?;
    let mut guard = RTSS_MODULE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let needs_load = guard
        .as_ref()
        .map(|loaded| loaded.dll_path != dll_path)
        .unwrap_or(true);
    if needs_load {
        *guard = None;
        let loaded = verify_and_load_dll(&dll_path)?;
        info!("[RTSS] Verified and loaded {}", dll_path.display());
        *guard = Some(loaded);
    }
    let loaded = guard.as_ref().ok_or(RtssStatus::UnknownError)?;
    let value = f(loaded)?;
    Ok((dll_path, value))
}

pub fn get_rtss_status(install_path: &str) -> RtssProbeResult {
    let running = is_rtss_running();
    let probe = if running {
        with_loaded_rtss(install_path, |_| Ok(())).map(|(dll_path, ())| dll_path)
    } else {
        resolve_rtss_dll(install_path).and_then(|dll_path| {
            verify_dll_signature_for_status(&dll_path)?;
            Ok(dll_path)
        })
    };
    match probe {
        Ok(dll_path) => {
            let resolved_exe = dll_path
                .parent()
                .map(|dir| dir.join(RTSS_EXE))
                .filter(|p| p.is_file())
                .unwrap_or(dll_path);
            RtssProbeResult {
                status: if running {
                    RtssStatus::Ready
                } else {
                    RtssStatus::NotRunning
                },
                resolved_path: resolved_exe.to_string_lossy().into_owned(),
                running,
            }
        }
        Err(status) => RtssProbeResult {
            status,
            resolved_path: String::new(),
            running,
        },
    }
}

pub fn start_rtss(install_path: &str) -> RtssProbeResult {
    if is_rtss_running() {
        return get_rtss_status(install_path);
    }

    let dll_path = match resolve_rtss_dll(install_path) {
        Ok(path) => path,
        Err(status) => {
            return RtssProbeResult {
                status,
                resolved_path: String::new(),
                running: false,
            };
        }
    };
    let Some(dir) = dll_path.parent() else {
        return RtssProbeResult {
            status: RtssStatus::InvalidExecutable,
            resolved_path: String::new(),
            running: false,
        };
    };
    let raw_exe = dir.join(RTSS_EXE);
    if !raw_exe.is_file() {
        warn!(
            "[RTSS] Could not find {RTSS_EXE} beside {}",
            dll_path.display()
        );
        return RtssProbeResult {
            status: RtssStatus::NotFound,
            resolved_path: String::new(),
            running: false,
        };
    }
    let Ok(exe_path) = raw_exe.canonicalize().map(strip_verbatim_prefix) else {
        return RtssProbeResult {
            status: RtssStatus::InvalidExecutable,
            resolved_path: String::new(),
            running: false,
        };
    };
    if !is_local_drive_path(&exe_path) {
        return RtssProbeResult {
            status: RtssStatus::InvalidExecutable,
            resolved_path: String::new(),
            running: false,
        };
    }

    // Hold a read-only share lock on RTSS.exe across signature verification and process spawn.
    let exe_lock = match verify_binary_signature_locked(&exe_path) {
        Ok(lock) => lock,
        Err(status) => {
            return RtssProbeResult {
                status,
                resolved_path: String::new(),
                running: false,
            };
        }
    };

    let spawn_result = Command::new(&exe_path).current_dir(dir).spawn();
    drop(exe_lock);
    if let Err(err) = spawn_result {
        warn!("[RTSS] Could not launch {}: {err}", exe_path.display());
        return RtssProbeResult {
            status: RtssStatus::InvalidExecutable,
            resolved_path: exe_path.to_string_lossy().into_owned(),
            running: false,
        };
    }
    info!("[RTSS] Launched verified {}", exe_path.display());

    let deadline = Instant::now() + Duration::from_secs(5);
    while !is_rtss_running() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(150));
    }
    get_rtss_status(install_path)
}

pub fn get_rtss_frame_limit(install_path: &str, profile: &str) -> Result<u32, RtssStatus> {
    let profile_cstr = validate_profile_name(profile)?;
    let (_, limit) = with_loaded_rtss(install_path, |rtss| {
        let mut raw_limit: u32 = 0;
        let mut denominator: u32 = 1;
        // SAFETY: All calls are serialized under `RTSS_MODULE`, C strings are NUL-terminated, and
        // output buffers match their `u32` byte size.
        let ok = unsafe {
            (rtss.load_profile)(profile_cstr.as_ptr());
            let limit_ok = (rtss.get_profile_property)(
                c"FramerateLimit".as_ptr(),
                (&mut raw_limit as *mut u32).cast::<u8>(),
                std::mem::size_of::<u32>() as u32,
            );
            let denom_ok = (rtss.get_profile_property)(
                c"FramerateLimitDenominator".as_ptr(),
                (&mut denominator as *mut u32).cast::<u8>(),
                std::mem::size_of::<u32>() as u32,
            );
            if denom_ok == 0 || denominator == 0 {
                denominator = 1;
            }
            limit_ok != 0
        };
        if !ok {
            return Err(RtssStatus::InvalidExecutable);
        }
        Ok(if raw_limit == 0 {
            0
        } else {
            raw_limit / denominator.max(1)
        })
    })?;
    Ok(limit)
}

pub fn set_rtss_frame_limit(
    install_path: &str,
    profile: &str,
    framerate_limit: u32,
) -> Result<(), RtssStatus> {
    let profile_cstr = validate_profile_name(profile)?;
    let clamped_limit = framerate_limit.min(MAX_FRAMERATE_LIMIT);
    if !is_rtss_running() {
        warn!("[RTSS] Refusing to apply frame limit because RTSS is not running");
        return Err(RtssStatus::NotRunning);
    }

    with_loaded_rtss(install_path, |rtss| {
        // SAFETY: All calls are serialized under `RTSS_MODULE`, C strings are NUL-terminated, and
        // input/output buffers match their `u32` byte size.
        let ok = unsafe {
            (rtss.load_profile)(profile_cstr.as_ptr());

            let mut denominator: u32 = 1;
            let has_denom = (rtss.get_profile_property)(
                c"FramerateLimitDenominator".as_ptr(),
                (&mut denominator as *mut u32).cast::<u8>(),
                std::mem::size_of::<u32>() as u32,
            ) != 0;

            let mut target_value = clamped_limit;
            if clamped_limit > 0 && has_denom && denominator > 1 {
                let unit_denom: u32 = 1;
                let reset_ok = (rtss.set_profile_property)(
                    c"FramerateLimitDenominator".as_ptr(),
                    (&unit_denom as *const u32).cast::<u8>(),
                    std::mem::size_of::<u32>() as u32,
                );
                if reset_ok == 0 {
                    target_value = clamped_limit.saturating_mul(denominator);
                }
            }

            let set_ok = (rtss.set_profile_property)(
                c"FramerateLimit".as_ptr(),
                (&target_value as *const u32).cast::<u8>(),
                std::mem::size_of::<u32>() as u32,
            );
            if set_ok != 0 {
                (rtss.save_profile)(profile_cstr.as_ptr());
                (rtss.update_profiles)();
            }
            set_ok != 0
        };

        if !ok {
            return Err(RtssStatus::InvalidExecutable);
        }
        Ok(())
    })?;

    notify_rtss_ui();
    info!(
        "[RTSS] Set FramerateLimit for profile '{}' to {} FPS",
        if profile.trim().is_empty() {
            "Global"
        } else {
            profile.trim()
        },
        clamped_limit
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_profile_names() {
        assert!(validate_profile_name("").is_ok());
        assert!(validate_profile_name("VRChat.exe").is_ok());
        assert!(validate_profile_name("  Resonite.exe  ").is_ok());
        assert_eq!(
            validate_profile_name("../evil.exe").unwrap_err(),
            RtssStatus::InvalidProfile
        );
        assert_eq!(
            validate_profile_name(r"C:\Games\VRChat.exe").unwrap_err(),
            RtssStatus::InvalidProfile
        );
        assert_eq!(
            validate_profile_name("sub/VRChat.exe").unwrap_err(),
            RtssStatus::InvalidProfile
        );
        assert_eq!(
            validate_profile_name("bad\0name.exe").unwrap_err(),
            RtssStatus::InvalidProfile
        );
        assert_eq!(
            validate_profile_name("游戏.exe").unwrap_err(),
            RtssStatus::InvalidProfile
        );
        assert_eq!(
            validate_profile_name("CON.exe").unwrap_err(),
            RtssStatus::InvalidProfile
        );
        assert_eq!(
            validate_profile_name("VRChat.exe.").unwrap_err(),
            RtssStatus::InvalidProfile
        );
        assert_eq!(
            validate_profile_name("VRChat?.exe").unwrap_err(),
            RtssStatus::InvalidProfile
        );
    }

    #[test]
    fn rejects_relative_and_unc_rtss_paths() {
        assert!(!is_local_drive_path(Path::new("RTSS.exe")));
        assert!(!is_local_drive_path(Path::new(r"..\RTSS")));
        assert!(!is_local_drive_path(Path::new(
            r"\\server\share\RivaTuner Statistics Server\RTSS.exe"
        )));
        assert!(is_local_drive_path(Path::new(
            r"C:\Program Files (x86)\RivaTuner Statistics Server\RTSS.exe"
        )));
        assert_eq!(
            resolve_rtss_dll(r"..\RTSS").unwrap_err(),
            RtssStatus::NotFound
        );
        assert_eq!(
            resolve_rtss_dll(r"\\server\share\RivaTuner Statistics Server\RTSS.exe").unwrap_err(),
            RtssStatus::NotFound
        );
    }

    #[test]
    #[ignore = "requires local Windows RTSS installation"]
    fn probe_local_rtss_installation_readonly() {
        let probe = get_rtss_status("");
        println!(
            "RTSS probe: status={:?}, running={}, resolved_path={}",
            probe.status, probe.running, probe.resolved_path
        );
        assert!(
            probe.status == RtssStatus::Ready || probe.status == RtssStatus::NotRunning,
            "unexpected RTSS probe status: {:?}",
            probe.status
        );
        let global_limit = get_rtss_frame_limit("", "").expect("read Global FramerateLimit");
        println!("RTSS Global FramerateLimit={global_limit}");
    }
}
