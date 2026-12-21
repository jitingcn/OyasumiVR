use std::ffi::{CStr, CString, c_char, c_void};
use std::mem::{offset_of, size_of};
use std::path::Path;
use std::rc::Rc;
use std::sync::{Mutex, MutexGuard, TryLockError};

use libloading::Library;
#[cfg(windows)]
use windows::{Win32::Graphics::Direct3D11::ID3D11Texture2D, core::Interface};

mod anchor;
#[cfg(windows)]
mod d3d11;
mod dashboard;
mod input;

use super::{
    Config, ControllerRole, DashboardConfig, Geometry, Hit, HmdMatrix34, InputConfig,
    IntersectionParams, IntersectionResult, Matrix, OVERLAY_FLAG_IS_PREMULTIPLIED,
    OVERLAY_FLAG_SEND_DISCRETE_SCROLL, OVERLAY_INPUT_METHOD_MOUSE, OVERLAY_INPUT_METHOD_NONE, Ray,
    TRACKING_UNIVERSE_STANDING,
};
use anchor::Anchor;
#[cfg(windows)]
pub use d3d11::{D3d11Mirror, D3d11Uploader, create_d3d11_device};
use dashboard::Dashboard;
use input::{Input, TrackedPose};

const VR_APPLICATION_OVERLAY: i32 = 2;
const VR_EVENT_QUIT: u32 = 700;
const HMD: u32 = 0;
const MAX_TRACKED_DEVICES: usize = 64;
const STANDING: i32 = TRACKING_UNIVERSE_STANDING;
const INPUT_NONE: i32 = OVERLAY_INPUT_METHOD_NONE;
const IS_PREMULTIPLIED: i32 = OVERLAY_FLAG_IS_PREMULTIPLIED;
#[cfg(windows)]
const TEXTURE_DIRECTX: i32 = 0;
#[cfg(windows)]
const COLOR_SPACE_GAMMA: i32 = 1;

// ValveSoftware/openvr v2.12.14, src/openvr_api_public.cpp: exports are cdecl;
// VR_InitInternal returns a uint32_t token, not the flattened header's intptr_t.
type Init = unsafe extern "C" fn(*mut i32, i32) -> u32;
type Shutdown = unsafe extern "C" fn();
type GetInterface = unsafe extern "C" fn(*const c_char, *mut i32) -> *const c_void;

// https://github.com/ValveSoftware/openvr/blob/v2.12.14/headers/openvr_capi.h#L2878
// VR_IVRSystem_FnTable (023) and VR_IVROverlay_FnTable (028, L3082) use stdcall
// on Windows. Each skipped slot is one function pointer, with no C++ vptr.
type Slot = *const c_void;
#[repr(C)]
struct SystemTable {
    _before_dxgi: [Slot; 7],
    dxgi_output_info: unsafe extern "system" fn(*mut i32),
    _before_poses: [Slot; 3],
    poses: unsafe extern "system" fn(i32, f32, *mut TrackedPose, u32),
    _before_device_for_role: [Slot; 5],
    device_for_controller_role: unsafe extern "system" fn(i32) -> u32,
    controller_role: unsafe extern "system" fn(u32) -> i32,
    _before_poll: [Slot; 10],
    poll_next_event: unsafe extern "system" fn(*mut Event, u32) -> bool,
    _before_haptic: [Slot; 6],
    trigger_haptic_pulse: unsafe extern "system" fn(u32, u32, u16),
    _before_available: [Slot; 2],
    input_available: unsafe extern "system" fn() -> bool,
    _before_ack: [Slot; 4],
    acknowledge_quit_exiting: unsafe extern "system" fn(),
}

#[repr(C)]
struct OverlayTable {
    find: unsafe extern "system" fn(*const c_char, *mut u64) -> i32,
    create: unsafe extern "system" fn(*const c_char, *const c_char, *mut u64) -> i32,
    _create_subview: Slot,
    destroy: unsafe extern "system" fn(u64) -> i32,
    _before_flag: [Slot; 7],
    set_flag: unsafe extern "system" fn(u64, i32, bool) -> i32,
    _get_flag: Slot,
    get_flags: unsafe extern "system" fn(u64, *mut u32) -> i32,
    _before_alpha: [Slot; 2],
    set_alpha: unsafe extern "system" fn(u64, f32) -> i32,
    _before_sort: [Slot; 3],
    set_sort_order: unsafe extern "system" fn(u64, u32) -> i32,
    _get_sort_order: Slot,
    set_width: unsafe extern "system" fn(u64, f32) -> i32,
    _before_transform_type: [Slot; 9],
    get_transform_type: unsafe extern "system" fn(u64, *mut i32) -> i32,
    set_absolute: unsafe extern "system" fn(u64, i32, *const [[f32; 4]; 3]) -> i32,
    get_absolute: unsafe extern "system" fn(u64, *mut i32, *mut [[f32; 4]; 3]) -> i32,
    set_relative: unsafe extern "system" fn(u64, u32, *const [[f32; 4]; 3]) -> i32,
    _before_show: [Slot; 7],
    show: unsafe extern "system" fn(u64) -> i32,
    hide: unsafe extern "system" fn(u64) -> i32,
    visible: unsafe extern "system" fn(u64) -> bool,
    _before_poll: [Slot; 2],
    poll_overlay_event: unsafe extern "system" fn(u64, *mut Event, u32) -> bool,
    _get_input: Slot,
    set_input: unsafe extern "system" fn(u64, i32) -> i32,
    _get_mouse_scale: Slot,
    set_mouse_scale: unsafe extern "system" fn(u64, *const [f32; 2]) -> i32,
    compute_intersection:
        unsafe extern "system" fn(u64, *const IntersectionParams, *mut IntersectionResult) -> bool,
    _before_texture: [Slot; 6],
    set_texture: unsafe extern "system" fn(u64, *const Texture) -> i32,
    clear_texture: unsafe extern "system" fn(u64) -> i32,
    set_raw: unsafe extern "system" fn(u64, *mut c_void, u32, u32, u32) -> i32,
    set_from_file: unsafe extern "system" fn(u64, *const c_char) -> i32,
    _before_dashboard: [Slot; 3],
    create_dashboard:
        unsafe extern "system" fn(*const c_char, *const c_char, *mut u64, *mut u64) -> i32,
    dashboard_visible: unsafe extern "system" fn() -> bool,
    active_dashboard: unsafe extern "system" fn(u64) -> bool,
    _set_dashboard_scene_process: Slot,
    get_dashboard_scene_process: unsafe extern "system" fn(u64, *mut u32) -> i32,
    _show_dashboard: Slot,
    primary_device: unsafe extern "system" fn() -> u32,
    _show_keyboard: Slot,
    show_keyboard_for_overlay: unsafe extern "system" fn(
        u64,
        i32,
        i32,
        u32,
        *const c_char,
        u32,
        *const c_char,
        u64,
    ) -> i32,
    _get_keyboard_text: Slot,
    hide_keyboard: unsafe extern "system" fn(),
}

#[repr(C)]
struct Texture {
    handle: *mut c_void,
    kind: i32,
    color_space: i32,
}

#[repr(C)]
#[derive(Default)]
struct Event {
    kind: u32,
    device: u32,
    age: f32,
    data: dashboard::EventData,
}

const _: () = {
    #[cfg(windows)]
    assert!(size_of::<Event>() == 64 && offset_of!(Event, data) == 16);
    #[cfg(target_os = "linux")]
    assert!(size_of::<Event>() == 60 && offset_of!(Event, data) == 12);
    assert!(size_of::<IntersectionParams>() == 28);
    assert!(offset_of!(IntersectionParams, direction) == 12);
    assert!(offset_of!(IntersectionParams, origin) == 24);
    assert!(size_of::<IntersectionResult>() == 36);
    assert!(offset_of!(IntersectionResult, normal) == 12);
    assert!(offset_of!(IntersectionResult, uv) == 24);
    assert!(offset_of!(IntersectionResult, distance) == 32);
    assert!(offset_of!(OverlayTable, find) == 0);
    assert!(offset_of!(OverlayTable, get_flags) == 13 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, set_alpha) == 16 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, set_sort_order) == 20 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, set_width) == 22 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, get_transform_type) == 32 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, set_absolute) == 33 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, get_absolute) == 34 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, compute_intersection) == 53 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, set_raw) == 62 * size_of::<Slot>());
    assert!(offset_of!(SystemTable, poses) == 11 * size_of::<Slot>());
    assert!(offset_of!(SystemTable, device_for_controller_role) == 17 * size_of::<Slot>());
    assert!(offset_of!(SystemTable, controller_role) == 18 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, primary_device) == 73 * size_of::<Slot>());
    assert!(offset_of!(SystemTable, trigger_haptic_pulse) == 36 * size_of::<Slot>());
    assert!(offset_of!(SystemTable, input_available) == 39 * size_of::<Slot>());
    assert!(offset_of!(SystemTable, poll_next_event) == 29 * size_of::<Slot>());
    assert!(offset_of!(SystemTable, acknowledge_quit_exiting) == 44 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, set_relative) == 35 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, set_texture) == 60 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, visible) == 45 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, poll_overlay_event) == 48 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, set_input) == 50 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, set_mouse_scale) == 52 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, set_from_file) == 63 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, create_dashboard) == 67 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, dashboard_visible) == 68 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, active_dashboard) == 69 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, get_dashboard_scene_process) == 71 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, show_keyboard_for_overlay) == 75 * size_of::<Slot>());
    assert!(offset_of!(OverlayTable, hide_keyboard) == 77 * size_of::<Slot>());
};

#[cfg(windows)]
type Submitted = ID3D11Texture2D;
#[cfg(target_os = "linux")]
type Submitted = ();

static OWNER: Mutex<()> = Mutex::new(());

fn acquire_owner() -> Result<MutexGuard<'static, ()>, String> {
    match OWNER.try_lock() {
        Ok(owner) => Ok(owner),
        Err(TryLockError::Poisoned(error)) => Ok(error.into_inner()),
        Err(TryLockError::WouldBlock) => Err("OpenVR client already in use".into()),
    }
}

fn openvr_library_name() -> &'static str {
    if cfg!(windows) {
        "openvr_api.dll"
    } else {
        "libopenvr_api.so"
    }
}

fn load_openvr_library(prefer_already_loaded: bool) -> Result<Library, String> {
    let name = openvr_library_name();
    let beside_exe = std::env::current_exe()
        .map_err(|e| format!("locate overlay executable: {e}"))?
        .with_file_name(name);
    if prefer_already_loaded {
        // SAFETY: Only loads the OpenVR shared library; caller keeps the handle alive.
        if let Ok(lib) = unsafe { Library::new(name) } {
            return Ok(lib);
        }
    }
    // SAFETY: Only the packaged OpenVR client is loaded, and the caller retains its handle.
    unsafe { Library::new(&beside_exe) }
        .or_else(|exe_err| {
            if prefer_already_loaded {
                Err(exe_err)
            } else {
                // SAFETY: Fallback to process/system search path for OpenVR client library.
                unsafe { Library::new(name) }.map_err(|_| exe_err)
            }
        })
        .map_err(|e| format!("load {}: {e}", beside_exe.display()))
}

fn query_interface(interface: GetInterface, version: &CStr) -> Result<*const c_void, String> {
    let mut error = 0;
    // SAFETY: Caller guarantees OpenVR is initialized; returned table lives until shutdown.
    let ptr = unsafe { interface(version.as_ptr(), &mut error) };
    if error != 0 || ptr.is_null() {
        return Err(format!(
            "OpenVR {version:?} unavailable (EVRInitError {error})"
        ));
    }
    Ok(ptr)
}

struct Session {
    _library: Library,
    shutdown: Shutdown,
    _owner: MutexGuard<'static, ()>,
}

impl Drop for Session {
    fn drop(&mut self) {
        // SAFETY: The library outlives this session's single successful initialization.
        unsafe { (self.shutdown)() };
    }
}

enum HostSession {
    Owned { _session: Session },
    Attached { _library: Library },
}

struct HostInner {
    _session: HostSession,
    system: *const SystemTable,
    api: *const OverlayTable,
}

fn validate_width(meters: f32) -> Result<(), String> {
    if meters.is_finite() && meters > 0.0 {
        Ok(())
    } else {
        Err(format!("invalid OpenVR overlay width: {meters}"))
    }
}

fn validate_alpha(alpha: f32) -> Result<f32, String> {
    if alpha.is_finite() {
        Ok(alpha.clamp(0.0, 1.0))
    } else {
        Err(format!("invalid OpenVR overlay alpha: {alpha}"))
    }
}

fn validate_raw_buffer(
    pixels: &[u8],
    width: u32,
    height: u32,
    bytes_per_pixel: u32,
) -> Result<(), String> {
    let expected = width
        .checked_mul(height)
        .and_then(|count| count.checked_mul(bytes_per_pixel))
        .ok_or("OpenVR raw texture size overflow")?;
    if expected == 0 || expected as usize > isize::MAX as usize {
        return Err("invalid OpenVR raw texture dimensions".into());
    }
    if pixels.len() != expected as usize {
        return Err(format!(
            "expected {expected} raw texture bytes, got {}",
            pixels.len()
        ));
    }
    Ok(())
}

/// Multi-overlay OpenVR host that can either attach to an already-initialized OpenVR
/// process (without calling `VR_InitInternal` / `VR_ShutdownInternal`) or own a standalone
/// `VRApplication_Overlay` client.
pub struct MultiOverlayHost {
    inner: Rc<HostInner>,
}

impl MultiOverlayHost {
    /// Attach to an active OpenVR session in the current process without invoking
    /// `VR_InitInternal` or `VR_ShutdownInternal`.
    pub fn attach() -> Result<Self, String> {
        let library = load_openvr_library(true)?;
        // SAFETY: `VR_GetGenericInterface` matches openvr_api_public.cpp and lives while library is loaded.
        let interface = unsafe {
            *library
                .get::<GetInterface>(c"VR_GetGenericInterface".to_bytes_with_nul())
                .map_err(|e| e.to_string())?
        };
        let system = query_interface(interface, c"FnTable:IVRSystem_023")?.cast::<SystemTable>();
        let api = query_interface(interface, c"FnTable:IVROverlay_028")?.cast::<OverlayTable>();
        Ok(Self {
            inner: Rc::new(HostInner {
                _session: HostSession::Attached { _library: library },
                system,
                api,
            }),
        })
    }

    /// Initialize and own the process-wide OpenVR overlay client until this host and all
    /// created [`OverlaySurfaceHandle`]s are dropped.
    pub fn connect() -> Result<Self, String> {
        let owner = acquire_owner()?;
        let library = load_openvr_library(false)?;
        // SAFETY: These C exports match openvr_api_public.cpp and live until shutdown.
        let (init, shutdown, interface) = unsafe {
            (
                *library
                    .get::<Init>(c"VR_InitInternal".to_bytes_with_nul())
                    .map_err(|e| e.to_string())?,
                *library
                    .get::<Shutdown>(c"VR_ShutdownInternal".to_bytes_with_nul())
                    .map_err(|e| e.to_string())?,
                *library
                    .get::<GetInterface>(c"VR_GetGenericInterface".to_bytes_with_nul())
                    .map_err(|e| e.to_string())?,
            )
        };
        let mut error = 0;
        // SAFETY: This process owns the OpenVR client and supplies writable error storage.
        unsafe { init(&mut error, VR_APPLICATION_OVERLAY) };
        if error != 0 {
            return Err(format!(
                "OpenVR VR_InitInternal failed (EVRInitError {error})"
            ));
        }
        let session = Session {
            _library: library,
            shutdown,
            _owner: owner,
        };
        let system = query_interface(interface, c"FnTable:IVRSystem_023")?.cast::<SystemTable>();
        let api = query_interface(interface, c"FnTable:IVROverlay_028")?.cast::<OverlayTable>();
        Ok(Self {
            inner: Rc::new(HostInner {
                _session: HostSession::Owned { _session: session },
                system,
                api,
            }),
        })
    }

    /// Returns `true` if this host initialized OpenVR via [`Self::connect`] and owns shutdown.
    pub fn is_owned(&self) -> bool {
        matches!(self.inner._session, HostSession::Owned { .. })
    }

    /// Create a new overlay handle owned by the returned [`OverlaySurfaceHandle`].
    pub fn create_overlay(&self, key: &CStr, name: &CStr) -> Result<OverlaySurfaceHandle, String> {
        let mut handle = 0;
        // SAFETY: IVROverlay_028 matches OverlayTable; CreateOverlay borrows both NUL strings.
        check("CreateOverlay", unsafe {
            ((*self.inner.api).create)(key.as_ptr(), name.as_ptr(), &mut handle)
        })?;
        Ok(OverlaySurfaceHandle::new(Rc::clone(&self.inner), handle))
    }

    fn find_overlay(&self, key: &CStr) -> Option<u64> {
        let mut handle = 0;
        // SAFETY: IVROverlay_028 matches OverlayTable; FindOverlay borrows `key`.
        let found = unsafe { ((*self.inner.api).find)(key.as_ptr(), &mut handle) };
        (found == 0 && handle != 0).then_some(handle)
    }

    /// Checks for a listed, scene-independent dashboard tab without taking ownership.
    pub fn has_dashboard_tab(&self, key: &CStr) -> bool {
        const DASHBOARD_TAB: i32 = 5;
        const NO_DASHBOARD_TAB: u32 = 1 << 3;

        let Some(handle) = self.find_overlay(key) else {
            return false;
        };
        let mut transform = 0;
        let mut flags = 0;
        let mut scene_pid = 0;
        // SAFETY: HostInner retains IVROverlay_028; each getter writes one 32-bit value.
        unsafe {
            let api = &*self.inner.api;
            (api.get_transform_type)(handle, &mut transform) == 0
                && transform == DASHBOARD_TAB
                && (api.get_flags)(handle, &mut flags) == 0
                && flags & NO_DASHBOARD_TAB == 0
                && (api.get_dashboard_scene_process)(handle, &mut scene_pid) == 0
                && scene_pid == 0
        }
    }

    /// Reuse an existing overlay with `key` if present, or create a new one.
    pub fn find_or_create_overlay(
        &self,
        key: &CStr,
        name: &CStr,
    ) -> Result<OverlaySurfaceHandle, String> {
        if let Some(handle) = self.find_overlay(key) {
            return Ok(OverlaySurfaceHandle::new(Rc::clone(&self.inner), handle));
        }
        self.create_overlay(key, name)
    }

    /// Create a SteamVR dashboard tab `(main, thumbnail)` with optional thumbnail PNG path.
    pub fn create_dashboard_overlay(
        &self,
        key: &CStr,
        name: &CStr,
        icon: Option<&Path>,
    ) -> Result<(OverlaySurfaceHandle, OverlaySurfaceHandle), String> {
        let mut main = 0;
        let mut thumbnail = 0;
        // SAFETY: OpenVR borrows both strings and writes two distinct overlay handles.
        check("CreateDashboardOverlay", unsafe {
            ((*self.inner.api).create_dashboard)(
                key.as_ptr(),
                name.as_ptr(),
                &mut main,
                &mut thumbnail,
            )
        })?;
        let main_handle = OverlaySurfaceHandle::new(Rc::clone(&self.inner), main);
        let thumb_handle = OverlaySurfaceHandle::new(Rc::clone(&self.inner), thumbnail);
        main_handle.set_flag(OVERLAY_FLAG_SEND_DISCRETE_SCROLL, true)?;
        main_handle.set_input_method(OVERLAY_INPUT_METHOD_MOUSE)?;
        main_handle.set_mouse_scale([1280.0, 720.0])?;
        if let Some(icon_path) = icon {
            let _ = thumb_handle.set_from_file(icon_path);
        }
        Ok((main_handle, thumb_handle))
    }

    /// Query the current HMD standing-universe pose when valid and connected.
    pub fn head_pose(&self) -> Option<HmdMatrix34> {
        let mut head = TrackedPose::default();
        // SAFETY: One pose slot requests device 0 (HMD) from the live IVRSystem table.
        unsafe { ((*self.inner.system).poses)(STANDING, 0.0, &mut head, 1) };
        head.matrix().copied()
    }

    /// Sample the head and both hands together in standing space, left hand first.
    pub fn dashboard_poses(&self) -> (Option<HmdMatrix34>, [Option<HmdMatrix34>; 2]) {
        // SAFETY: HostInner retains the live IVRSystem_023 table.
        let system = unsafe { &*self.inner.system };
        let indices = [ControllerRole::Left, ControllerRole::Right].map(|role| {
            // SAFETY: Both roles are valid OpenVR controller roles.
            unsafe { (system.device_for_controller_role)(role as i32) }
        });
        input::dashboard_poses(indices, |poses| {
            // SAFETY: The slice has exactly the requested number of writable pose slots.
            unsafe { (system.poses)(STANDING, 0.0, poses.as_mut_ptr(), poses.len() as u32) }
        })
    }

    pub fn is_dashboard_visible(&self) -> bool {
        // SAFETY: HostInner retains the live IVROverlay_028 table.
        unsafe { ((*self.inner.api).dashboard_visible)() }
    }

    pub fn is_input_available(&self) -> bool {
        // SAFETY: HostInner retains the live IVRSystem_023 table.
        unsafe { ((*self.inner.system).input_available)() }
    }

    pub fn primary_dashboard_device(&self) -> u32 {
        // SAFETY: HostInner retains the live IVROverlay_028 table.
        unsafe { ((*self.inner.api).primary_device)() }
    }

    pub fn controller_role(&self, device_index: u32) -> Option<ControllerRole> {
        // SAFETY: HostInner retains the live IVRSystem_023 table.
        match unsafe { ((*self.inner.system).controller_role)(device_index) } {
            1 => Some(ControllerRole::Left),
            2 => Some(ControllerRole::Right),
            _ => None,
        }
    }

    /// Trigger a legacy controller haptic pulse for the specified controller hand role.
    pub fn trigger_haptic_pulse(&self, role: ControllerRole, duration_micros: u16) {
        // SAFETY: IVRSystem_023 is live while HostInner is alive.
        let index = unsafe { ((*self.inner.system).device_for_controller_role)(role as i32) };
        if (1..MAX_TRACKED_DEVICES as u32).contains(&index) {
            // SAFETY: IVRSystem_023 is live and `index` is a valid non-HMD tracked device index.
            unsafe { ((*self.inner.system).trigger_haptic_pulse)(index, 0, duration_micros) };
        }
    }

    #[cfg(windows)]
    pub fn adapter_index(&self) -> Result<u32, String> {
        let mut index = -1;
        // SAFETY: IVRSystem_023 writes one signed adapter index, or -1 on error.
        unsafe { ((*self.inner.system).dxgi_output_info)(&mut index) };
        u32::try_from(index).map_err(|_| format!("OpenVR GetDXGIOutputInfo returned {index}"))
    }

    /// Poll OpenVR system events for `VREvent_Quit`. Only drains events on owned sessions
    /// so attached hosts do not consume events belonging to the parent OpenVR manager.
    pub fn poll_quit(&self) -> bool {
        if !self.is_owned() {
            return false;
        }
        let mut event = Event::default();
        // SAFETY: Event matches this platform's VREvent_t layout.
        unsafe {
            let system = &*self.inner.system;
            while (system.poll_next_event)(&mut event, size_of::<Event>() as u32) {
                if event.kind == VR_EVENT_QUIT {
                    (system.acknowledge_quit_exiting)();
                    return true;
                }
            }
        }
        false
    }
}

/// Owned handle to a single OpenVR overlay surface created through [`MultiOverlayHost`].
/// Automatically clears any retained texture and destroys the handle on drop.
pub struct OverlaySurfaceHandle {
    host: Rc<HostInner>,
    handle: u64,
    submitted: Option<Submitted>,
    mouse: dashboard::Mouse,
    keyboard: dashboard::Keyboard,
    destroyed: bool,
}

impl OverlaySurfaceHandle {
    fn new(host: Rc<HostInner>, handle: u64) -> Self {
        Self {
            host,
            handle,
            submitted: None,
            mouse: dashboard::Mouse::default(),
            keyboard: dashboard::Keyboard::default(),
            destroyed: false,
        }
    }

    pub fn raw_handle(&self) -> u64 {
        self.handle
    }

    #[cfg(windows)]
    pub fn submitted_texture(&self) -> Option<&ID3D11Texture2D> {
        self.submitted.as_ref()
    }

    pub fn set_width(&self, meters: f32) -> Result<(), String> {
        validate_width(meters)?;
        // SAFETY: The handle is live while `self` is not destroyed and `host` stays alive.
        check("SetOverlayWidthInMeters", unsafe {
            ((*self.host.api).set_width)(self.handle, meters)
        })
    }

    pub fn set_alpha(&self, alpha: f32) -> Result<(), String> {
        let clamped = validate_alpha(alpha)?;
        // SAFETY: The handle is live and `host` owns the IVROverlay table reference.
        check("SetOverlayAlpha", unsafe {
            ((*self.host.api).set_alpha)(self.handle, clamped)
        })
    }

    pub fn set_sort_order(&self, sort_order: u32) -> Result<(), String> {
        // SAFETY: The handle is live and `host` retains the IVROverlay table.
        check("SetOverlaySortOrder", unsafe {
            ((*self.host.api).set_sort_order)(self.handle, sort_order)
        })
    }

    pub fn set_flag(&self, flag: i32, enabled: bool) -> Result<(), String> {
        // SAFETY: The handle is live and `host` retains the IVROverlay table.
        check("SetOverlayFlag", unsafe {
            ((*self.host.api).set_flag)(self.handle, flag, enabled)
        })
    }

    pub fn set_premultiplied(&self, enabled: bool) -> Result<(), String> {
        self.set_flag(IS_PREMULTIPLIED, enabled)
    }

    pub fn set_input_method(&self, method: i32) -> Result<(), String> {
        // SAFETY: The handle is live and `host` retains the IVROverlay table.
        check("SetOverlayInputMethod", unsafe {
            ((*self.host.api).set_input)(self.handle, method)
        })
    }

    pub fn set_mouse_scale(&self, scale: [f32; 2]) -> Result<(), String> {
        if !scale[0].is_finite() || !scale[1].is_finite() || scale[0] <= 0.0 || scale[1] <= 0.0 {
            return Err(format!("invalid OpenVR mouse scale: {scale:?}"));
        }
        // SAFETY: `scale` has the exact layout of `HmdVector2_t`.
        check("SetOverlayMouseScale", unsafe {
            ((*self.host.api).set_mouse_scale)(self.handle, &scale)
        })
    }

    pub fn set_transform_absolute(
        &self,
        origin: i32,
        transform: &HmdMatrix34,
    ) -> Result<(), String> {
        // SAFETY: `transform` matches `HmdMatrix34_t` and is borrowed only for this call.
        check("SetOverlayTransformAbsolute", unsafe {
            ((*self.host.api).set_absolute)(self.handle, origin, transform)
        })
    }

    pub fn get_transform_absolute(&self) -> Result<(i32, HmdMatrix34), String> {
        let mut origin = STANDING;
        let mut transform = [[0.0f32; 4]; 3];
        // SAFETY: Writable origin and `HmdMatrix34_t` storage for the call duration.
        check("GetOverlayTransformAbsolute", unsafe {
            ((*self.host.api).get_absolute)(self.handle, &mut origin, &mut transform)
        })?;
        Ok((origin, transform))
    }

    pub fn set_transform_tracked_device_relative(
        &self,
        device_index: u32,
        transform: &HmdMatrix34,
    ) -> Result<(), String> {
        // SAFETY: `transform` matches `HmdMatrix34_t` and is borrowed only for this call.
        check("SetOverlayTransformTrackedDeviceRelative", unsafe {
            ((*self.host.api).set_relative)(self.handle, device_index, transform)
        })
    }

    pub fn compute_intersection(&self, params: &IntersectionParams) -> Option<IntersectionResult> {
        let mut results = IntersectionResult::default();
        // SAFETY: `IntersectionParams` and `IntersectionResult` match OpenVR C ABI layouts.
        let hit =
            unsafe { ((*self.host.api).compute_intersection)(self.handle, params, &mut results) };
        hit.then_some(results)
    }

    #[cfg(windows)]
    pub fn set_texture(&mut self, texture: ID3D11Texture2D) -> Result<(), String> {
        let raw = Texture {
            handle: texture.as_raw(),
            kind: TEXTURE_DIRECTX,
            color_space: COLOR_SPACE_GAMMA,
        };
        // SAFETY: Retain `texture` in `self.submitted` until replaced or cleared.
        check("SetOverlayTexture", unsafe {
            ((*self.host.api).set_texture)(self.handle, &raw)
        })?;
        self.submitted = Some(texture);
        Ok(())
    }

    pub fn set_raw(
        &mut self,
        pixels: &[u8],
        width: u32,
        height: u32,
        bytes_per_pixel: u32,
    ) -> Result<(), String> {
        validate_raw_buffer(pixels, width, height, bytes_per_pixel)?;
        // SAFETY: SetOverlayRaw synchronously reads `width * height * bytes_per_pixel` bytes.
        check("SetOverlayRaw", unsafe {
            ((*self.host.api).set_raw)(
                self.handle,
                pixels.as_ptr() as *mut c_void,
                width,
                height,
                bytes_per_pixel,
            )
        })?;
        #[cfg(target_os = "linux")]
        {
            self.submitted = Some(());
        }
        #[cfg(windows)]
        {
            self.submitted = None;
        }
        Ok(())
    }

    pub fn set_from_file(&self, path: &Path) -> Result<(), String> {
        let c_path = CString::new(path.to_string_lossy().as_bytes())
            .map_err(|e| format!("overlay file path: {e}"))?;
        // SAFETY: `c_path` is NUL-terminated and lives through the synchronous call.
        check("SetOverlayFromFile", unsafe {
            ((*self.host.api).set_from_file)(self.handle, c_path.as_ptr())
        })
    }

    pub fn clear_texture(&mut self) -> Result<(), String> {
        #[cfg(target_os = "linux")]
        if self.submitted.is_none() {
            return Ok(());
        }
        // SAFETY: Only release `self.submitted` once OpenVR reports ClearOverlayTexture succeeded.
        check("ClearOverlayTexture", unsafe {
            ((*self.host.api).clear_texture)(self.handle)
        })?;
        self.submitted = None;
        Ok(())
    }

    pub fn show(&mut self) -> Result<(), String> {
        // SAFETY: The handle is live and owned by `self`.
        check("ShowOverlay", unsafe {
            ((*self.host.api).show)(self.handle)
        })
    }

    pub fn hide(&mut self) -> Result<(), String> {
        // SAFETY: The handle is live and owned by `self`.
        check("HideOverlay", unsafe {
            ((*self.host.api).hide)(self.handle)
        })
    }

    pub fn is_visible(&self) -> bool {
        // SAFETY: The handle is live and owned by `self`.
        unsafe { ((*self.host.api).visible)(self.handle) }
    }

    pub fn is_active_dashboard(&self) -> bool {
        // SAFETY: The handle is live and owned by `self`.
        unsafe { ((*self.host.api).active_dashboard)(self.handle) }
    }

    /// Poll normalized mouse/scroll input, forwarding keyboard text and `None` on dismissal.
    pub fn poll_dashboard_input(
        &mut self,
        open: bool,
        scale: [f32; 2],
        mut keyboard_input: impl FnMut(Option<&str>),
    ) -> (Option<Ray>, f32) {
        // SAFETY: `host.api` remains live through polling.
        let api = unsafe { &*self.host.api };
        self.mouse.poll(api, self.handle, open, scale, |event| {
            self.keyboard.input(event, &mut keyboard_input);
        })
    }

    pub fn show_keyboard(&mut self, password: bool) -> Result<(), String> {
        self.hide_keyboard();
        // SAFETY: The host retains the table for the lifetime of this handle.
        let api = unsafe { &*self.host.api };
        self.keyboard.show(api, self.handle, password)
    }

    pub fn hide_keyboard(&mut self) {
        // SAFETY: The overlay and host are still live.
        self.keyboard.hide(unsafe { &*self.host.api });
    }

    /// Explicitly clear any bound texture and destroy the OpenVR overlay handle.
    pub fn destroy(mut self) -> Result<(), String> {
        self.hide_keyboard();
        let _ = self.clear_texture();
        self.destroyed = true;
        // SAFETY: `self.host` outlives the handle destruction.
        check("DestroyOverlay", unsafe {
            ((*self.host.api).destroy)(self.handle)
        })
    }
}

impl Drop for OverlaySurfaceHandle {
    fn drop(&mut self) {
        if self.destroyed {
            return;
        }
        self.hide_keyboard();
        let _ = self.clear_texture();
        // SAFETY: `self.host` drops after this `Drop::drop` finishes.
        unsafe {
            ((*self.host.api).destroy)(self.handle);
        }
    }
}

pub struct Overlay {
    _session: Session,
    system: *const SystemTable,
    api: *const OverlayTable,
    input: Option<Input>,
    geometry: Option<Geometry>,
    anchor: Anchor,
    handle: u64,
    shown: bool,
    submitted: Option<Submitted>,
    pixels: [u32; 2],
    bytes: usize,
    #[cfg(windows)]
    uploader: Option<d3d11::Uploader>,
    dashboard: Option<Dashboard>,
}

fn check(operation: &str, error: i32) -> Result<(), String> {
    if error == 0 {
        Ok(())
    } else {
        Err(format!(
            "OpenVR {operation} failed (EVROverlayError {error})"
        ))
    }
}

impl Overlay {
    /// Owns the process-wide OpenVR client until drop.
    pub fn connect(config: Config<'_>, geometry: Geometry, pinned: bool) -> Result<Self, String> {
        let [width, height] = config.pixels;
        let bytes = width
            .checked_mul(height)
            .and_then(|pixels| pixels.checked_mul(4))
            .ok_or("OpenVR texture size overflow")?;
        if bytes == 0 || bytes as usize > isize::MAX as usize {
            return Err("invalid OpenVR texture dimensions".into());
        }
        geometry.validate()?;
        // VR_ShutdownInternal invalidates every interface table in the process.
        let owner = acquire_owner()?;
        let library = load_openvr_library(false)?;
        // SAFETY: These C exports match openvr_api_public.cpp and live until shutdown.
        let (init, shutdown, interface) = unsafe {
            (
                *library
                    .get::<Init>(c"VR_InitInternal".to_bytes_with_nul())
                    .map_err(|e| e.to_string())?,
                *library
                    .get::<Shutdown>(c"VR_ShutdownInternal".to_bytes_with_nul())
                    .map_err(|e| e.to_string())?,
                *library
                    .get::<GetInterface>(c"VR_GetGenericInterface".to_bytes_with_nul())
                    .map_err(|e| e.to_string())?,
            )
        };
        let mut error = 0;
        // SAFETY: This process owns the OpenVR client and supplies writable error storage.
        unsafe { init(&mut error, VR_APPLICATION_OVERLAY) };
        if error != 0 {
            return Err(format!(
                "OpenVR VR_InitInternal failed (EVRInitError {error})"
            ));
        }
        let session = Session {
            _library: library,
            _owner: owner,
            shutdown,
        };
        let table = |version: &CStr| {
            let mut error = 0;
            // SAFETY: OpenVR is initialized; the returned table is valid until shutdown.
            let ptr = unsafe { interface(version.as_ptr(), &mut error) };
            if error != 0 || ptr.is_null() {
                return Err(format!(
                    "OpenVR {version:?} unavailable (EVRInitError {error})"
                ));
            }
            Ok(ptr)
        };
        let system = table(c"FnTable:IVRSystem_023")?.cast::<SystemTable>();
        let api = table(c"FnTable:IVROverlay_028")?.cast::<OverlayTable>();
        if let Some(tab) = &config.dashboard {
            let applications =
                table(c"FnTable:IVRApplications_007")?.cast::<dashboard::Applications>();
            // SAFETY: The applications table belongs to the initialized session.
            unsafe { &*applications }.identify(tab)?;
        }
        let input = config.input.and_then(|actions| {
            table(c"FnTable:IVRInput_010")
                .and_then(|ptr| {
                    // SAFETY: The session owns IVRInput_010 through the last pointer sample.
                    unsafe { Input::connect(ptr.cast(), actions) }
                })
                .inspect_err(|error| eprintln!("OpenVR controller input unavailable: {error}"))
                .ok()
        });
        let mut handle = 0;
        // SAFETY: IVROverlay_028 matches OverlayTable; CreateOverlay borrows both strings.
        check("CreateOverlay", unsafe {
            ((*api).create)(config.key.as_ptr(), config.name.as_ptr(), &mut handle)
        })?;
        let mut overlay = Self {
            _session: session,
            system,
            api,
            input,
            geometry: None,
            anchor: Anchor::default(),
            handle,
            shown: false,
            submitted: None,
            pixels: config.pixels,
            bytes: bytes as usize,
            #[cfg(windows)]
            uploader: None,
            dashboard: None,
        };
        // SAFETY: The overlay owns the handle and session.
        unsafe {
            let api = &*api;
            check("SetOverlayInputMethod", (api.set_input)(handle, INPUT_NONE))?;
            check(
                "SetOverlayFlag",
                (api.set_flag)(handle, IS_PREMULTIPLIED, true),
            )?;
        }
        overlay.apply_geometry(geometry, pinned)?;
        if let Some(tab) = config.dashboard {
            // SAFETY: Both dashboard handles are destroyed before the session shuts down.
            overlay.dashboard = Dashboard::create(unsafe { &*api }, tab, config.pixels)
                .inspect_err(|error| eprintln!("OpenVR dashboard unavailable: {error}"))
                .ok();
        }
        Ok(overlay)
    }

    pub fn place(&mut self, geometry: Geometry, pinned: bool) -> Result<(), String> {
        geometry.validate()?;
        self.apply_geometry(geometry, pinned)
    }

    fn apply_geometry(&mut self, next: Geometry, pinned: bool) -> Result<(), String> {
        if self.geometry.is_none_or(|g| g.width != next.width) {
            // SAFETY: The session owns the handle and IVROverlay table.
            check("SetOverlayWidthInMeters", unsafe {
                ((*self.api).set_width)(self.handle, next.width)
            })?;
            // Picking must reflect a successful resize even if the transform fails.
            if let Some(current) = &mut self.geometry {
                current.width = next.width;
                current.height = next.height;
            }
        }
        let release = self.anchor.pinned() && !pinned;
        if release || self.geometry.is_none_or(|g| g.y != next.y || g.z != next.z) {
            let transform = [
                [1.0, 0.0, 0.0, 0.0],
                [0.0, 1.0, 0.0, next.y],
                [0.0, 0.0, 1.0, next.z],
            ];
            // SAFETY: The handle is live. The matrix matches HmdMatrix34_t.
            check("SetOverlayTransformTrackedDeviceRelative", unsafe {
                ((*self.api).set_relative)(self.handle, HMD, &transform)
            })?;
            self.anchor.reset();
        }
        self.anchor.set_enabled(pinned);
        self.geometry = Some(next);
        Ok(())
    }

    pub fn has_input(&self) -> bool {
        self.input.is_some()
    }

    /// Refresh actions before sampling rays. Returns true on a fresh menu press.
    pub fn poll_input(&self) -> bool {
        self.input
            .as_ref()
            .is_some_and(|input| input.menu_pressed())
    }

    pub fn pulse(&self, hand: usize, click: bool) {
        if let Some(input) = &self.input {
            input.pulse(hand, click);
        }
    }

    pub fn dashboard_visible(&self) -> bool {
        // SAFETY: The session owns IVROverlay_028.
        unsafe { ((*self.api).dashboard_visible)() }
    }

    /// Whether this is the selected tab. A selected tab can be hidden with the dashboard.
    pub fn dashboard_active(&self) -> bool {
        self.dashboard.as_ref().is_some_and(|dashboard| {
            // SAFETY: The session owns the main dashboard handle.
            unsafe { ((*self.api).active_dashboard)(dashboard.main) }
        })
    }

    pub fn dashboard_hand(&self) -> Option<usize> {
        // SAFETY: Both interfaces belong to this session. Ignore mouse and gaze input.
        match unsafe { ((*self.system).controller_role)(((*self.api).primary_device)()) } {
            1 => Some(0),
            2 => Some(1),
            _ => None,
        }
    }

    pub fn dashboard_ray(&mut self, open: bool) -> Option<Ray> {
        self.dashboard_input(open).0
    }

    /// Poll once per tick. Positive wheel deltas scroll up at the returned ray.
    pub fn dashboard_input(&mut self, open: bool) -> (Option<Ray>, f32) {
        let Some(tab) = &mut self.dashboard else {
            return (None, 0.0);
        };
        // SAFETY: The table stays live through event polling.
        tab.input(unsafe { &*self.api }, open)
    }

    /// The hit test receives normalized coordinates with the origin at top left.
    pub fn pointers(&mut self, hit: impl Fn([f32; 2]) -> Hit) -> Option<[Option<Ray>; 2]> {
        let input = self.input.as_ref()?;
        let mut head = TrackedPose::default();
        // SAFETY: The session owns both tables. One pose requests only device 0 (HMD).
        unsafe {
            let api = &*self.api;
            let system = &*self.system;
            if !(api.visible)(self.handle)
                || (api.dashboard_visible)()
                || !(system.input_available)()
            {
                self.anchor.cancel_drag();
                return None;
            }
            (system.poses)(STANDING, 0.0, &mut head, 1);
            self.anchor
                .sample(input, &head, self.geometry?, api, self.handle, hit)
        }
    }

    #[cfg(windows)]
    pub fn adapter_index(&self) -> Result<u32, String> {
        let mut index = -1;
        // SAFETY: IVRSystem_023 writes a single signed adapter index, or -1 on error.
        unsafe { ((*self.system).dxgi_output_info)(&mut index) };
        u32::try_from(index).map_err(|_| format!("OpenVR GetDXGIOutputInfo returned {index}"))
    }

    pub fn pixels(&self) -> [u32; 2] {
        self.pixels
    }

    fn validate_rgba(&self, image: &[u8]) -> Result<(), String> {
        if image.len() != self.bytes {
            return Err(format!(
                "expected {} RGBA bytes, got {}",
                self.bytes,
                image.len()
            ));
        }
        Ok(())
    }

    /// Submit a tightly packed premultiplied RGBA8 frame at [`Self::pixels`] resolution.
    pub fn submit_rgba(&mut self, rgba: &mut [u8], dashboard: bool) -> Result<(), String> {
        #[cfg(windows)]
        let rgba = {
            self.validate_rgba(rgba)?;
            let uploader = match &mut self.uploader {
                Some(uploader) => uploader,
                None => {
                    let device = create_d3d11_device(self.adapter_index()?)?;
                    self.uploader
                        .insert(d3d11::Uploader::new(device, self.pixels))
                }
            };
            let tab = self
                .dashboard
                .as_ref()
                .and_then(|tab| tab.submitted.as_ref());
            // SAFETY: The uploader and byte count share the immutable config dimensions.
            unsafe { uploader.upload(rgba, [self.submitted.as_ref(), tab])? }
        };
        self.submit(rgba, dashboard)
    }

    /// Submit premultiplied pixels to the floating panel or dashboard tab. Use a D3D11
    /// texture on the SteamVR adapter on Windows, or tightly packed RGBA8 on Linux.
    pub fn submit(
        &mut self,
        #[cfg(windows)] image: ID3D11Texture2D,
        #[cfg(target_os = "linux")] image: &mut [u8],
        dashboard: bool,
    ) -> Result<(), String> {
        #[cfg(target_os = "linux")]
        self.validate_rgba(image)?;
        let (handle, submitted) = if dashboard {
            let tab = self
                .dashboard
                .as_mut()
                .ok_or("OpenVR dashboard unavailable")?;
            (tab.main, &mut tab.submitted)
        } else {
            (self.handle, &mut self.submitted)
        };
        // SAFETY: The session owns the API and both overlay handles.
        let api = unsafe { &*self.api };
        #[cfg(windows)]
        {
            let texture = Texture {
                handle: image.as_raw(),
                kind: TEXTURE_DIRECTX,
                color_space: COLOR_SPACE_GAMMA,
            };
            // SAFETY: Retain the D3D11 texture until replacement or ClearOverlayTexture.
            check("SetOverlayTexture", unsafe {
                (api.set_texture)(handle, &texture)
            })?;
            *submitted = Some(image);
        }
        #[cfg(target_os = "linux")]
        {
            let [width, height] = self.pixels;
            // SAFETY: SetOverlayRaw reads one tightly packed RGBA image during this call.
            check("SetOverlayRaw", unsafe {
                (api.set_raw)(handle, image.as_mut_ptr().cast(), width, height, 4)
            })?;
            *submitted = Some(());
        }
        if !dashboard && !self.shown {
            // SAFETY: The floating handle has a submitted frame.
            check("ShowOverlay", unsafe { (api.show)(handle) })?;
            self.shown = true;
        }
        Ok(())
    }

    /// Clear submitted images without unregistering the tab or losing its world anchor.
    pub fn hide(&mut self) {
        self.anchor.cancel_drag();
        // SAFETY: The session owns both handles. Retain each texture until OpenVR releases it.
        unsafe {
            let api = &*self.api;
            if self.shown && (api.hide)(self.handle) == 0 {
                self.shown = false;
            }
            let clear = |handle, submitted: &mut Option<Submitted>| {
                if submitted.is_some() && (api.clear_texture)(handle) == 0 {
                    *submitted = None;
                }
            };
            clear(self.handle, &mut self.submitted);
            if let Some(tab) = &mut self.dashboard {
                clear(tab.main, &mut tab.submitted);
            }
        }
        #[cfg(windows)]
        {
            self.uploader = None;
        }
    }

    pub fn quit_requested(&self) -> bool {
        let mut event = Event::default();
        // SAFETY: Event matches this platform's VREvent_t layout.
        unsafe {
            let system = &*self.system;
            while (system.poll_next_event)(&mut event, size_of::<Event>() as u32) {
                if event.kind == VR_EVENT_QUIT {
                    (system.acknowledge_quit_exiting)();
                    return true;
                }
            }
        }
        false
    }
}

impl Drop for Overlay {
    fn drop(&mut self) {
        self.hide();
        // SAFETY: Session drops after all handles are destroyed.
        unsafe {
            let api = &*self.api;
            if let Some(tab) = &self.dashboard {
                tab.destroy(api);
            }
            (api.destroy)(self.handle);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_width_alpha_and_raw_buffers() {
        assert!(validate_width(0.45).is_ok());
        assert!(validate_width(0.0).is_err());
        assert!(validate_width(-1.0).is_err());
        assert!(validate_width(f32::NAN).is_err());
        assert!(validate_width(f32::INFINITY).is_err());

        assert_eq!(validate_alpha(0.5), Ok(0.5));
        assert_eq!(validate_alpha(-0.5), Ok(0.0));
        assert_eq!(validate_alpha(1.5), Ok(1.0));
        assert!(validate_alpha(f32::NAN).is_err());

        let buf = vec![0u8; 4 * 4 * 4];
        assert!(validate_raw_buffer(&buf, 4, 4, 4).is_ok());
        assert!(validate_raw_buffer(&buf[..12], 4, 4, 4).is_err());
        assert!(validate_raw_buffer(&[], 0, 4, 4).is_err());
        assert!(validate_raw_buffer(&buf, u32::MAX, 2, 4).is_err());
    }

    #[test]
    fn attach_without_openvr_library_fails_cleanly_without_panicking() {
        let result = MultiOverlayHost::attach();
        assert!(result.is_err());
    }

    #[test]
    fn intersection_defaults_to_standing_forward_ray() {
        let params = IntersectionParams::default();
        assert_eq!(params.source, [0.0, 0.0, 0.0]);
        assert_eq!(params.direction, [0.0, 0.0, -1.0]);
        assert_eq!(params.origin, TRACKING_UNIVERSE_STANDING);
        assert_eq!(ControllerRole::Left as i32, 1);
        assert_eq!(ControllerRole::Right as i32, 2);
    }
}
