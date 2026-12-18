//! Runtime discovery and preloading for bundled native Windows DLLs.
//!
//! Paired with MSVC `/DELAYLOAD:steam_api64.dll` and `/DELAYLOAD:openvr_api.dll`,
//! this module preloads bundled DLLs from the executable directory or `resources/`
//! before any FFI entrypoint runs, and reports availability so callers skip
//! delay-loaded imports when a DLL is absent.

use std::path::{Path, PathBuf};

pub const STEAM_API_DLL: &str = "steam_api64.dll";
pub const OPENVR_API_DLL: &str = "openvr_api.dll";

/// Returns deduplicated candidate locations for a bundled native DLL in search order:
/// `<exe_dir>/<dll>`, `<exe_dir>/resources/<dll>`, `<cwd>/<dll>`, `<cwd>/resources/<dll>`.
pub fn candidate_dll_paths(
    exe_dir: Option<&Path>,
    cwd: Option<&Path>,
    dll_name: &str,
) -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    for base in [exe_dir, cwd].into_iter().flatten() {
        for path in [base.join(dll_name), base.join("resources").join(dll_name)] {
            if !candidates.contains(&path) {
                candidates.push(path);
            }
        }
    }
    candidates
}

#[cfg(windows)]
mod platform {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;
    use std::sync::OnceLock;

    use log::{debug, warn};

    use super::{OPENVR_API_DLL, STEAM_API_DLL, candidate_dll_paths};

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetModuleHandleW(lp_module_name: *const u16) -> isize;
        fn LoadLibraryW(lp_lib_file_name: *const u16) -> isize;
    }

    #[derive(Clone, Copy, Debug)]
    struct LoadedDlls {
        steam: bool,
        openvr: bool,
    }

    static LOADED_DLLS: OnceLock<LoadedDlls> = OnceLock::new();

    fn to_wide_null(value: &OsStr) -> Vec<u16> {
        value.encode_wide().chain(std::iter::once(0)).collect()
    }

    fn is_module_loaded(dll_name: &str) -> bool {
        let wide = to_wide_null(OsStr::new(dll_name));
        // SAFETY: `wide` is NUL-terminated UTF-16 valid for the duration of the call.
        unsafe { GetModuleHandleW(wide.as_ptr()) != 0 }
    }

    fn try_load_path(path: &Path) -> bool {
        let wide = to_wide_null(path.as_os_str());
        // SAFETY: `wide` is NUL-terminated UTF-16; the returned HMODULE stays pinned for process lifetime.
        unsafe { LoadLibraryW(wide.as_ptr()) != 0 }
    }

    fn try_load_by_name(dll_name: &str) -> bool {
        let wide = to_wide_null(OsStr::new(dll_name));
        // SAFETY: `wide` is NUL-terminated UTF-16; the returned HMODULE stays pinned for process lifetime.
        unsafe { LoadLibraryW(wide.as_ptr()) != 0 }
    }

    fn load_dll(dll_name: &str) -> bool {
        if is_module_loaded(dll_name) {
            return true;
        }
        let exe_dir = std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(Path::to_path_buf));
        let cwd = std::env::current_dir().ok();
        for candidate in candidate_dll_paths(exe_dir.as_deref(), cwd.as_deref(), dll_name) {
            if !candidate.is_file() {
                continue;
            }
            if dll_name == OPENVR_API_DLL
                && let Some(exe_dir) = exe_dir.as_deref()
            {
                let beside_exe = exe_dir.join(OPENVR_API_DLL);
                if !beside_exe.is_file() {
                    let _ = std::fs::copy(&candidate, &beside_exe);
                }
                if beside_exe.is_file() && try_load_path(&beside_exe) {
                    debug!("[Core] Loaded bundled DLL from {}", beside_exe.display());
                    return true;
                }
            }
            if try_load_path(&candidate) {
                debug!("[Core] Loaded bundled DLL from {}", candidate.display());
                return true;
            }
        }
        if try_load_by_name(dll_name) {
            debug!("[Core] Loaded {dll_name} from standard Windows search path");
            return true;
        }
        warn!(
            "[Core] Native DLL {dll_name} could not be found in executable dir, resources/, or PATH"
        );
        false
    }

    fn loaded() -> LoadedDlls {
        *LOADED_DLLS.get_or_init(|| LoadedDlls {
            steam: load_dll(STEAM_API_DLL),
            openvr: load_dll(OPENVR_API_DLL),
        })
    }

    pub fn ensure_bundled_dlls_loaded() {
        let _ = loaded();
    }

    pub fn is_steam_dll_available() -> bool {
        loaded().steam
    }

    pub fn is_openvr_dll_available() -> bool {
        loaded().openvr
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn ensure_bundled_dlls_loaded() {}

    pub fn is_steam_dll_available() -> bool {
        false
    }

    pub fn is_openvr_dll_available() -> bool {
        false
    }
}

pub use platform::{ensure_bundled_dlls_loaded, is_openvr_dll_available, is_steam_dll_available};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn candidate_dll_paths_orders_exe_before_cwd_and_deduplicates() {
        let exe_dir = Path::new("/app");
        let cwd = Path::new("/work");
        let paths = candidate_dll_paths(Some(exe_dir), Some(cwd), STEAM_API_DLL);
        assert_eq!(
            paths,
            vec![
                PathBuf::from("/app").join(STEAM_API_DLL),
                PathBuf::from("/app").join("resources").join(STEAM_API_DLL),
                PathBuf::from("/work").join(STEAM_API_DLL),
                PathBuf::from("/work").join("resources").join(STEAM_API_DLL),
            ]
        );

        let deduped = candidate_dll_paths(Some(exe_dir), Some(exe_dir), OPENVR_API_DLL);
        assert_eq!(
            deduped,
            vec![
                PathBuf::from("/app").join(OPENVR_API_DLL),
                PathBuf::from("/app").join("resources").join(OPENVR_API_DLL),
            ]
        );
    }

    #[test]
    fn ensure_bundled_dlls_loaded_is_idempotent() {
        ensure_bundled_dlls_loaded();
        ensure_bundled_dlls_loaded();
        let _ = is_steam_dll_available();
        let _ = is_openvr_dll_available();
    }
}
