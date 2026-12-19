//! Windows.Graphics.Capture D3D11 mirror of the OyasumiVR NSH desktop window
//! (`NshWindow` / `"OyasumiVR"`) with SteamVR dashboard pointer, wheel and keyboard input.
//!
//! On non-Windows targets (or without the `panel` feature), provides a compile-clean stub
//! returning a recoverable error on open.

#[cfg(any(test, all(windows, feature = "panel")))]
fn virtual_key(text: &str) -> Option<usize> {
    Some(match text {
        "\x08" => 0x08,
        "\t" => 0x09,
        "\r" | "\n" | "\r\n" => 0x0d,
        "\x1b[F" => 0x23,
        "\x1b[H" => 0x24,
        "\x1b[D" => 0x25,
        "\x1b[A" => 0x26,
        "\x1b[C" => 0x27,
        "\x1b[B" => 0x28,
        "\x7f" | "\x1b[3~" => 0x2e,
        _ => return None,
    })
}

#[test]
fn steamvr_editing_keys_do_not_turn_into_text() {
    assert_eq!(virtual_key("\x08"), Some(8));
    assert_eq!(virtual_key("\x1b[3~"), Some(46));
    assert_eq!(virtual_key("\x1b[D"), Some(37));
    assert_eq!(virtual_key("\r\n"), Some(13));
    assert_eq!(virtual_key("文"), None);
}

/// Tightly packed RGBA8 client-area frame captured from the desktop OyasumiVR window.
#[derive(Debug)]
pub struct DesktopFrame<'a> {
    pub size: [u32; 2],
    pub rgba: &'a [u8],
}

#[cfg(any(test, all(windows, feature = "panel")))]
mod gpu {
    use std::time::{Duration, Instant};

    #[derive(Default)]
    pub(super) struct Retry {
        next: Option<Instant>,
        delay: Duration,
    }

    impl Retry {
        pub(super) fn ready(&self, now: Instant) -> bool {
            self.next.is_none_or(|at| now >= at)
        }

        pub(super) fn failed(&mut self, now: Instant) {
            self.delay = (self.delay * 2).clamp(Duration::from_secs(1), Duration::from_secs(60));
            self.next = Some(now + self.delay);
        }
    }

    #[test]
    fn transient_failure_retries_quickly_but_persistent_failures_back_off() {
        let mut retry = Retry::default();
        let now = Instant::now();
        retry.failed(now);
        assert!(!retry.ready(now + Duration::from_millis(16)));
        let second = now + Duration::from_secs(1);
        assert!(retry.ready(second));
        retry.failed(second);
        assert!(!retry.ready(second + Duration::from_secs(1)));
        assert!(retry.ready(second + Duration::from_secs(2)));
    }
}

#[cfg(all(windows, feature = "panel"))]
mod platform {
    use std::mem::size_of;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};

    use openvr_overlay::{D3d11Mirror, D3d11Uploader, OverlaySurfaceHandle};
    use windows::Foundation::TypedEventHandler;
    use windows::Graphics::Capture::{
        Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureItem,
        GraphicsCaptureSession,
    };
    use windows::Graphics::DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat};
    use windows::Graphics::SizeInt32;
    use windows::Win32::Foundation::*;
    use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
    use windows::Win32::Graphics::Direct3D11::*;
    use windows::Win32::Graphics::Dwm::{
        DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute,
    };
    use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
    use windows::Win32::Graphics::Dxgi::IDXGIDevice;
    use windows::Win32::Graphics::Gdi::ClientToScreen;
    use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
    use windows::Win32::System::Diagnostics::ToolHelp::*;
    use windows::Win32::System::Threading::*;
    use windows::Win32::System::WinRT::Direct3D11::{
        CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess,
    };
    use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
    use windows::Win32::System::WinRT::{
        RO_INIT_MULTITHREADED, RO_INIT_SINGLETHREADED, RoInitialize, RoUninitialize,
    };
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationValuePattern,
        TreeScope_Descendants, UIA_EditControlTypeId, UIA_HasKeyboardFocusPropertyId,
        UIA_ValuePatternId,
    };
    use windows::Win32::UI::Controls::WM_MOUSELEAVE;
    use windows::Win32::UI::HiDpi::*;
    use windows::Win32::UI::WindowsAndMessaging::*;
    use windows::core::{Error, Interface, PCWSTR, PWSTR, Result as WinResult, factory, w};

    use super::DesktopFrame;

    const FORMAT: DirectXPixelFormat = DirectXPixelFormat::B8G8R8A8UIntNormalized;

    struct Handle(HANDLE);

    impl Drop for Handle {
        fn drop(&mut self) {
            // SAFETY: Only owned snapshot and process handles enter this wrapper.
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }

    fn parent_pid() -> WinResult<u32> {
        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        // SAFETY: The sized output and snapshot remain live throughout enumeration.
        unsafe {
            let snapshot = Handle(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)?);
            Process32FirstW(snapshot.0, &mut entry)?;
            while entry.th32ProcessID != std::process::id() {
                Process32NextW(snapshot.0, &mut entry)?;
            }
        }
        Ok(entry.th32ParentProcessID)
    }

    fn image_path(process: HANDLE) -> WinResult<Vec<u16>> {
        let mut path = vec![0u16; 32768];
        let mut len = path.len() as u32;
        // SAFETY: `len` counts writable UTF-16 code units, matching `path.len()`.
        unsafe {
            QueryFullProcessImageNameW(
                process,
                PROCESS_NAME_WIN32,
                PWSTR(path.as_mut_ptr()),
                &mut len,
            )?;
        }
        path.truncate(len as usize);
        Ok(path)
    }

    fn created_time(process: HANDLE) -> WinResult<u64> {
        let mut times = [FILETIME::default(); 4];
        let [start, exit, kernel, user] = &mut times;
        // SAFETY: Four distinct FILETIME outputs and a queryable process handle.
        unsafe { GetProcessTimes(process, start, exit, kernel, user)? };
        Ok((u64::from(start.dwHighDateTime) << 32) | u64::from(start.dwLowDateTime))
    }

    struct Target {
        process: Handle,
        pid: u32,
        hwnd: HWND,
    }

    impl Target {
        fn is_capturable_window(hwnd: HWND) -> bool {
            // SAFETY: Win32 visibility, DWM cloak, and client rect queries accept live HWNDs.
            unsafe {
                if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                    return false;
                }
                let mut cloaked = 0u32;
                if DwmGetWindowAttribute(
                    hwnd,
                    DWMWA_CLOAKED,
                    (&raw mut cloaked).cast(),
                    size_of::<u32>() as u32,
                )
                .is_err()
                    || cloaked != 0
                {
                    return false;
                }
                let mut rect = RECT::default();
                if GetClientRect(hwnd, &mut rect).is_err() {
                    return false;
                }
                rect.right > rect.left && rect.bottom > rect.top
            }
        }

        fn window_title_equals(hwnd: HWND, expected: &str) -> bool {
            let mut buf = [0u16; 128];
            // SAFETY: `buf` provides writable UTF-16 storage for GetWindowTextW.
            let len = unsafe { GetWindowTextW(hwnd, &mut buf) };
            len > 0
                && buf[..len as usize]
                    .iter()
                    .copied()
                    .eq(expected.encode_utf16())
        }

        fn find(pid: u32) -> WinResult<Self> {
            // SAFETY: FindWindowExW searches top-level windows using a static NUL-terminated class name.
            unsafe {
                let process = Handle(OpenProcess(
                    PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                    false,
                    pid,
                )?);
                let mut after = None;
                let mut fallback = None;
                loop {
                    let hwnd = match FindWindowExW(None, after, w!("NshWindow"), PCWSTR::null()) {
                        Ok(hwnd) => hwnd,
                        Err(err) => {
                            if let Some(hwnd) = fallback {
                                return Ok(Self { process, pid, hwnd });
                            }
                            return Err(err);
                        }
                    };
                    after = Some(hwnd);
                    let mut owner = 0;
                    GetWindowThreadProcessId(hwnd, Some(&mut owner));
                    if owner != pid
                        || GetWindow(hwnd, GW_OWNER).is_ok()
                        || !Self::is_capturable_window(hwnd)
                    {
                        continue;
                    }
                    if Self::window_title_equals(hwnd, "OyasumiVR") {
                        return Ok(Self { process, pid, hwnd });
                    }
                    if fallback.is_none() {
                        fallback = Some(hwnd);
                    }
                }
            }
        }

        fn open(pid: u32) -> WinResult<Self> {
            let current_pid = std::process::id();
            if pid == current_pid {
                return Self::find(pid);
            }
            if pid != parent_pid()? {
                return Err(Error::new(
                    E_ACCESSDENIED,
                    "Desktop PID is neither the current process nor the overlay parent",
                ));
            }
            let target = Self::find(pid)?;
            // SAFETY: Pseudo-handle is valid for the lifetime of this process.
            let current = unsafe { GetCurrentProcess() };
            if created_time(target.process.0)? > created_time(current)?
                || image_path(target.process.0)? != image_path(current)?
            {
                return Err(Error::new(E_ACCESSDENIED, "Desktop process changed"));
            }
            Ok(target)
        }

        fn owns_window(&self) -> bool {
            let mut pid = 0;
            // SAFETY: Both Win32 calls handle stale HWNDs or exited processes gracefully.
            unsafe {
                GetWindowThreadProcessId(self.hwnd, Some(&mut pid));
                pid == self.pid && WaitForSingleObject(self.process.0, 0) == WAIT_TIMEOUT
            }
        }

        fn visible(&self) -> WinResult<()> {
            let mut cloaked = 0u32;
            // SAFETY: DWMWA_CLOAKED writes one DWORD into `cloaked`.
            unsafe {
                if self.owns_window()
                    && IsWindowVisible(self.hwnd).as_bool()
                    && !IsIconic(self.hwnd).as_bool()
                {
                    DwmGetWindowAttribute(
                        self.hwnd,
                        DWMWA_CLOAKED,
                        (&raw mut cloaked).cast(),
                        size_of::<u32>() as u32,
                    )?;
                    if cloaked == 0 {
                        return Ok(());
                    }
                }
            }
            Err(Error::new(E_FAIL, "OyasumiVR window is unavailable"))
        }
    }

    struct Apartment;

    impl Drop for Apartment {
        fn drop(&mut self) {
            // SAFETY: Balances the single successful RoInitialize on this thread after WinRT fields drop.
            unsafe { RoUninitialize() };
        }
    }

    struct PhysicalPixels(DPI_AWARENESS_CONTEXT);

    impl PhysicalPixels {
        fn enter() -> WinResult<Self> {
            // SAFETY: Thread-local DPI awareness change restored on drop.
            let old =
                unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
            if old.0.is_null() {
                return Err(Error::from_thread());
            }
            Ok(Self(old))
        }
    }

    impl Drop for PhysicalPixels {
        fn drop(&mut self) {
            // SAFETY: Restores the previous context returned by SetThreadDpiAwarenessContext.
            unsafe { SetThreadDpiAwarenessContext(self.0) };
        }
    }

    struct Client {
        offset: [i32; 2],
        size: [u32; 2],
        region: D3D11_BOX,
    }

    impl Client {
        fn measure(hwnd: HWND, frame: SizeInt32) -> WinResult<Self> {
            let _dpi = PhysicalPixels::enter()?;
            let mut bounds = RECT::default();
            let mut client = RECT::default();
            let mut origin = POINT::default();
            // SAFETY: Output structs match their Win32 types and remain live through each call.
            unsafe {
                GetClientRect(hwnd, &mut client)?;
                ClientToScreen(hwnd, &mut origin).ok()?;
                DwmGetWindowAttribute(
                    hwnd,
                    DWMWA_EXTENDED_FRAME_BOUNDS,
                    (&raw mut bounds).cast(),
                    size_of::<RECT>() as u32,
                )?;
                if bounds.right - bounds.left != frame.Width
                    || bounds.bottom - bounds.top != frame.Height
                {
                    GetWindowRect(hwnd, &mut bounds)?;
                }
            }
            let x = origin.x - bounds.left;
            let y = origin.y - bounds.top;
            let left = x.max(0);
            let top = y.max(0);
            let right = (x + client.right).min(frame.Width);
            let bottom = (y + client.bottom).min(frame.Height);
            if right <= left || bottom <= top {
                return Err(Error::new(E_FAIL, "Empty desktop client area"));
            }
            Ok(Self {
                offset: [left - x, top - y],
                size: [(right - left) as u32, (bottom - top) as u32],
                region: D3D11_BOX {
                    left: left as u32,
                    top: top as u32,
                    right: right as u32,
                    bottom: bottom as u32,
                    front: 0,
                    back: 1,
                },
            })
        }

        fn point(&self, [x, y]: [f32; 2]) -> POINT {
            let pixel = |t: f32, n: u32| {
                let clamped = t.clamp(0.0, 1.0);
                ((clamped * n as f32) as u32).min(n.saturating_sub(1)) as i32
            };
            POINT {
                x: self.offset[0] + pixel(x, self.size[0]),
                y: self.offset[1] + pixel(y, self.size[1]),
            }
        }
    }

    struct Editor {
        element: IUIAutomationElement,
        value: IUIAutomationValuePattern,
        password: bool,
        check_at: Instant,
    }

    impl Editor {
        fn at(hwnd: HWND, mut point: POINT, now: Instant) -> WinResult<Option<Self>> {
            let _dpi = PhysicalPixels::enter()?;
            // NSH renders windowless RichEdit fields. Search the captured HWND, not the
            // foreground app or the window currently covering the desktop coordinates.
            // SAFETY: RoInitialize lives through all UIA calls and interface drops.
            unsafe {
                ClientToScreen(hwnd, &mut point).ok()?;
                let automation: IUIAutomation =
                    CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
                let root = automation.ElementFromHandle(hwnd)?;
                let focus = automation
                    .CreatePropertyCondition(UIA_HasKeyboardFocusPropertyId, &true.into())?;
                let element = root.FindFirst(TreeScope_Descendants, &focus)?;
                if element.CurrentControlType()? != UIA_EditControlTypeId {
                    return Ok(None);
                }
                let bounds = element.CurrentBoundingRectangle()?;
                if !(bounds.left..bounds.right).contains(&point.x)
                    || !(bounds.top..bounds.bottom).contains(&point.y)
                {
                    return Ok(None);
                }
                let editor = Self {
                    value: element.GetCurrentPatternAs(UIA_ValuePatternId)?,
                    password: element.CurrentIsPassword()?.as_bool(),
                    element,
                    check_at: now + Duration::from_millis(250),
                };
                Ok(editor.editable()?.then_some(editor))
            }
        }

        fn editable(&self) -> WinResult<bool> {
            // SAFETY: The retained interfaces refer only to the field that opened the keyboard.
            unsafe {
                Ok(self.element.CurrentHasKeyboardFocus()?.as_bool()
                    && self.element.CurrentIsEnabled()?.as_bool()
                    && !self.element.CurrentIsOffscreen()?.as_bool()
                    && !self.value.CurrentIsReadOnly()?.as_bool()
                    && self.element.CurrentIsPassword()?.as_bool() == self.password)
            }
        }
    }

    pub struct DesktopMirror {
        target: Target,
        session: GraphicsCaptureSession,
        pool: Direct3D11CaptureFramePool,
        pool_size: SizeInt32,
        item: GraphicsCaptureItem,
        closed: Arc<AtomicBool>,
        token: i64,
        device: ID3D11Device,
        context: ID3D11DeviceContext,
        capture_device: IDirect3DDevice,
        staging: Option<([u32; 2], ID3D11Texture2D)>,
        converter: Option<D3d11Mirror>,
        gpu_retry: super::gpu::Retry,
        uploader: Option<D3d11Uploader>,
        client: Option<Client>,
        rgba: Vec<u8>,
        down: bool,
        hovering: bool,
        last_pos: Option<POINT>,
        keyboard_click: Option<POINT>,
        editor: Option<Editor>,
        _apartment: Apartment,
    }

    impl DesktopMirror {
        pub fn open_current_process() -> Result<Self, String> {
            Self::open_pid(std::process::id())
        }

        pub fn open_pid(pid: u32) -> Result<Self, String> {
            Target::open(pid)
                .and_then(|target| Self::start(target, None))
                .map_err(|e| e.to_string())
        }

        pub fn open_for_overlay(pid: u32, uploader: &D3d11Uploader) -> Result<Self, String> {
            let target = Target::open(pid).map_err(|e| e.to_string())?;
            let mut mirror = match Self::start(target, Some(uploader)) {
                Ok(mirror) => mirror,
                Err(err) => {
                    let mut mirror = Self::open_pid(pid)?;
                    mirror.defer_gpu(err);
                    mirror
                }
            };
            mirror.uploader = Some(uploader.clone_for_pixels([1, 1])?);
            Ok(mirror)
        }

        fn defer_gpu(&mut self, error: impl std::fmt::Display) {
            log::debug!("desktop GPU path unavailable, using readback: {error}");
            self.gpu_retry.failed(Instant::now());
        }

        fn capture_device(device: &ID3D11Device) -> WinResult<IDirect3DDevice> {
            let dxgi: IDXGIDevice = device.cast()?;
            // SAFETY: `dxgi` belongs to the live BGRA-capable D3D11 capture device.
            unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi)? }.cast()
        }

        fn prepare_gpu(&mut self) -> WinResult<()> {
            let uploader = self.uploader.as_ref().ok_or(E_POINTER)?;
            let converter = D3d11Mirror::new(uploader)?;
            if self.device != *uploader.device() {
                let capture = Self::capture_device(uploader.device())?;
                self.pool.Recreate(&capture, FORMAT, 2, self.pool_size)?;
                self.capture_device = capture;
                self.device = uploader.device().clone();
                self.context = uploader.context().clone();
                self.staging = None;
            }
            self.converter = Some(converter);
            Ok(())
        }

        fn start(target: Target, uploader: Option<&D3d11Uploader>) -> WinResult<Self> {
            target.visible()?;
            // SAFETY: Match an existing STA if present; one successful init pairs with Apartment drop.
            unsafe {
                match RoInitialize(RO_INIT_MULTITHREADED) {
                    Err(e) if e.code() == RPC_E_CHANGED_MODE => {
                        RoInitialize(RO_INIT_SINGLETHREADED)?
                    }
                    other => other?,
                }
            }
            let apartment = Apartment;
            if !GraphicsCaptureSession::IsSupported()? {
                return Err(Error::new(
                    E_NOTIMPL,
                    "Windows Graphics Capture is unavailable",
                ));
            }
            let interop = factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
            // SAFETY: `target.hwnd` was validated and belongs to the requested process.
            let item: GraphicsCaptureItem = unsafe { interop.CreateForWindow(target.hwnd)? };
            target.visible()?;
            let (device, context) = if let Some(up) = uploader {
                (up.device().clone(), up.context().clone())
            } else {
                let mut device = None;
                let mut context = None;
                // SAFETY: Default hardware adapter and writable device/context output slots.
                unsafe {
                    D3D11CreateDevice(
                        None,
                        D3D_DRIVER_TYPE_HARDWARE,
                        Default::default(),
                        D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                        None,
                        D3D11_SDK_VERSION,
                        Some(&mut device),
                        None,
                        Some(&mut context),
                    )?;
                }
                (device.ok_or(E_POINTER)?, context.ok_or(E_POINTER)?)
            };
            let capture_device = Self::capture_device(&device)?;
            let pool_size = item.Size()?;
            let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
                &capture_device,
                FORMAT,
                2,
                pool_size,
            )?;
            let session = pool.CreateCaptureSession(&item)?;
            let _ = session.SetIsCursorCaptureEnabled(false);
            let closed = Arc::new(AtomicBool::new(false));
            let notify = Arc::clone(&closed);
            let token = item.Closed(&TypedEventHandler::new(move |_, _| {
                notify.store(true, Ordering::Relaxed);
                Ok(())
            }))?;
            let mirror = Self {
                target,
                session,
                pool,
                pool_size,
                item,
                closed,
                token,
                device,
                context,
                capture_device,
                staging: None,
                converter: None,
                gpu_retry: super::gpu::Retry::default(),
                uploader: None,
                client: None,
                rgba: Vec::new(),
                down: false,
                hovering: false,
                last_pos: None,
                keyboard_click: None,
                editor: None,
                _apartment: apartment,
            };
            mirror.session.StartCapture()?;
            Ok(mirror)
        }

        fn ready(&self) -> WinResult<()> {
            if self.closed.load(Ordering::Relaxed) {
                return Err(Error::new(E_FAIL, "Window capture closed"));
            }
            self.target.visible()
        }

        pub fn frame(&mut self) -> Result<Option<DesktopFrame<'_>>, String> {
            let Some((frame, client)) = self.next_frame().map_err(|e| e.to_string())? else {
                return Ok(None);
            };
            self.readback(&frame, &client).map_err(|e| e.to_string())?;
            frame.Close().map_err(|e| e.to_string())?;
            let size = client.size;
            self.client = Some(client);
            Ok(Some(DesktopFrame {
                size,
                rgba: &self.rgba,
            }))
        }

        pub fn submit_frame(
            &mut self,
            overlay: &mut OverlaySurfaceHandle,
        ) -> Result<Option<[u32; 2]>, String> {
            let mut gpu = self.gpu_retry.ready(Instant::now());
            if gpu
                && self.converter.is_none()
                && let Err(err) = self.prepare_gpu()
            {
                self.defer_gpu(err);
                gpu = false;
            }
            let Some((frame, client)) = self.next_frame().map_err(|e| e.to_string())? else {
                return Ok(None);
            };
            let size = client.size;
            if gpu && let Some(converter) = &mut self.converter {
                let source = Self::texture(&frame).map_err(|e| e.to_string())?;
                let result = converter
                    .convert(&source, &client.region, overlay.submitted_texture())
                    .map_err(|e| e.to_string())
                    .and_then(|texture| overlay.set_texture(texture));
                if let Err(err) = result {
                    self.defer_gpu(err);
                    gpu = false;
                }
            }
            if gpu {
                self.gpu_retry = super::gpu::Retry::default();
                if !self.rgba.is_empty() {
                    self.staging = None;
                    self.rgba = Vec::new();
                    if let Some(up) = &mut self.uploader {
                        up.resize([1, 1])?;
                    }
                }
            } else {
                self.readback(&frame, &client).map_err(|e| e.to_string())?;
                let up = self
                    .uploader
                    .as_mut()
                    .ok_or("no desktop overlay uploader")?;
                up.resize(size)?;
                let texture = up.upload_rgba_single(&self.rgba, overlay.submitted_texture())?;
                overlay.set_texture(texture)?;
            }
            frame.Close().map_err(|e| e.to_string())?;
            self.client = Some(client);
            Ok(Some(size))
        }

        fn texture(frame: &Direct3D11CaptureFrame) -> WinResult<ID3D11Texture2D> {
            let surface: IDirect3DDxgiInterfaceAccess = frame.Surface()?.cast()?;
            // SAFETY: The capture pool was created with a D3D11 BGRA device.
            unsafe { surface.GetInterface() }
        }

        fn next_frame(&mut self) -> WinResult<Option<(Direct3D11CaptureFrame, Client)>> {
            self.ready()?;
            let mut latest: Option<Direct3D11CaptureFrame> = None;
            // Both pool slots may be ready when SteamVR ticks more slowly than the desktop.
            for _ in 0..2 {
                match self.pool.TryGetNextFrame() {
                    Ok(frame) => {
                        if let Some(stale) = latest.replace(frame) {
                            stale.Close()?;
                        }
                    }
                    // windows-rs reports a successful null interface as S_OK.
                    Err(e) if e.code() == S_OK => break,
                    Err(e) => return Err(e),
                }
            }
            let Some(frame) = latest else {
                return Ok(None);
            };
            let size = frame.ContentSize()?;
            if size != self.pool_size {
                frame.Close()?;
                self.pool.Recreate(&self.capture_device, FORMAT, 2, size)?;
                self.pool_size = size;
                self.send_pointer(None, false, 0.0)?;
                self.client = None;
                return Ok(None);
            }
            let client = Client::measure(self.target.hwnd, size)?;
            Ok(Some((frame, client)))
        }

        fn readback(&mut self, frame: &Direct3D11CaptureFrame, client: &Client) -> WinResult<()> {
            let [width, height] = client.size;
            if self.staging.as_ref().map(|(size, _)| *size) != Some(client.size) {
                let desc = D3D11_TEXTURE2D_DESC {
                    Width: width,
                    Height: height,
                    MipLevels: 1,
                    ArraySize: 1,
                    Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                    SampleDesc: DXGI_SAMPLE_DESC {
                        Count: 1,
                        Quality: 0,
                    },
                    Usage: D3D11_USAGE_STAGING,
                    CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                    ..Default::default()
                };
                let mut texture = None;
                // SAFETY: Staging texture dimensions match the clipped client region.
                unsafe {
                    self.device
                        .CreateTexture2D(&desc, None, Some(&mut texture))?;
                }
                self.staging = Some((client.size, texture.ok_or(E_POINTER)?));
                let byte_len = (width as usize)
                    .checked_mul(height as usize)
                    .and_then(|px| px.checked_mul(4))
                    .ok_or(E_OUTOFMEMORY)?;
                self.rgba.resize(byte_len, 0);
            }
            let (_, staging) = self.staging.as_ref().ok_or(E_POINTER)?;
            let source = Self::texture(frame)?;
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            // SAFETY: Both textures are BGRA on the same D3D11 device; each row reads only
            // `width * 4` bytes within `RowPitch` while `staging` is mapped.
            unsafe {
                self.context.CopySubresourceRegion(
                    staging,
                    0,
                    0,
                    0,
                    0,
                    &source,
                    0,
                    Some(&client.region),
                );
                self.context
                    .Map(staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
                for (y, row) in self.rgba.chunks_exact_mut(width as usize * 4).enumerate() {
                    let ptr = mapped.pData.cast::<u8>().add(y * mapped.RowPitch as usize);
                    let pixels = std::slice::from_raw_parts(ptr, row.len());
                    for (bgra, rgba) in pixels
                        .as_chunks::<4>()
                        .0
                        .iter()
                        .zip(row.as_chunks_mut::<4>().0)
                    {
                        *rgba = [bgra[2], bgra[1], bgra[0], 255];
                    }
                }
                self.context.Unmap(staging, 0);
            }
            Ok(())
        }

        pub fn pointer(
            &mut self,
            point: Option<[f32; 2]>,
            down: bool,
            scroll: f32,
        ) -> Result<(), String> {
            self.send_pointer(point, down, scroll)
                .map_err(|e| e.to_string())
        }

        pub(crate) fn sync_keyboard(&mut self, tab: &mut OverlaySurfaceHandle, now: Instant) {
            if let Some(point) = self.keyboard_click.take() {
                self.editor = None;
                tab.hide_keyboard();
                if let Ok(Some(editor)) = Editor::at(self.target.hwnd, point, now) {
                    match tab.show_keyboard(editor.password) {
                        Ok(()) => self.editor = Some(editor),
                        Err(err) => log::warn!("SteamVR keyboard unavailable: {err}"),
                    }
                }
            } else if let Some(editor) = &mut self.editor
                && now >= editor.check_at
            {
                if editor.editable().unwrap_or(false) {
                    editor.check_at = now + Duration::from_millis(250);
                } else {
                    self.editor = None;
                    tab.hide_keyboard();
                }
            }
        }

        pub(crate) fn keyboard_input(&mut self, key: Option<&str>) {
            let Some(editor) = &mut self.editor else {
                return;
            };
            if !editor.editable().unwrap_or(false) || !self.target.owns_window() {
                editor.check_at = Instant::now();
                return;
            }
            // Tab commits without submitting a form or closing a modal with Escape.
            let result = match key {
                Some(text) => self.type_key(text),
                None => {
                    self.editor = None;
                    self.type_key("\t")
                }
            };
            if let Err(err) = result {
                log::warn!("desktop keyboard input failed: {err}");
            }
        }

        fn type_key(&self, text: &str) -> WinResult<()> {
            let hwnd = Some(self.target.hwnd);
            // SAFETY: Scalar key messages target the verified NSH window, never global input.
            unsafe {
                if let Some(key) = super::virtual_key(text) {
                    PostMessageW(hwnd, WM_KEYDOWN, WPARAM(key), LPARAM(1))?;
                    let released = LPARAM((1 << 31) | (1 << 30) | 1);
                    PostMessageW(hwnd, WM_KEYUP, WPARAM(key), released)?;
                } else if !text.chars().any(char::is_control) {
                    for unit in text.encode_utf16() {
                        PostMessageW(hwnd, WM_CHAR, WPARAM(usize::from(unit)), LPARAM(1))?;
                    }
                }
            }
            Ok(())
        }

        fn post(&self, msg: u32, flags: usize, point: POINT) -> WinResult<()> {
            let pos = u32::from(point.x as u16) | (u32::from(point.y as u16) << 16);
            if !self.target.owns_window() {
                return Err(Error::new(E_ACCESSDENIED, "OyasumiVR window changed"));
            }
            // SAFETY: Scalar mouse messages addressed directly to the verified HWND.
            unsafe {
                PostMessageW(
                    Some(self.target.hwnd),
                    msg,
                    WPARAM(flags),
                    LPARAM(pos as isize),
                )
            }
        }

        fn send_pointer(
            &mut self,
            point: Option<[f32; 2]>,
            down: bool,
            scroll: f32,
        ) -> WinResult<()> {
            let Some(point) = point else {
                if self.down {
                    self.post(WM_CANCELMODE, 0, POINT::default())?;
                    self.post(WM_LBUTTONUP, 0, POINT { x: -1, y: -1 })?;
                    self.down = false;
                }
                if self.hovering {
                    self.post(WM_MOUSELEAVE, 0, POINT::default())?;
                    self.hovering = false;
                }
                self.last_pos = None;
                return Ok(());
            };
            self.ready()?;
            let Some(client) = &self.client else {
                return Ok(());
            };
            let mut pos = client.point(point);
            if self.last_pos != Some(pos) || down != self.down {
                self.post(WM_MOUSEMOVE, usize::from(self.down), pos)?;
                self.last_pos = Some(pos);
            }
            self.hovering = true;
            if down != self.down {
                let msg = if down { WM_LBUTTONDOWN } else { WM_LBUTTONUP };
                self.post(msg, usize::from(down), pos)?;
                self.down = down;
                self.keyboard_click = (!down).then_some(pos);
            }
            let delta = (scroll * WHEEL_DELTA as f32).round() as i16;
            if delta != 0 {
                let _dpi = PhysicalPixels::enter()?;
                // SAFETY: WM_MOUSEWHEEL requires signed screen coordinates.
                unsafe { ClientToScreen(self.target.hwnd, &mut pos).ok()? };
                self.post(
                    WM_MOUSEWHEEL,
                    (usize::from(delta as u16) << 16) | usize::from(down),
                    pos,
                )?;
            }
            Ok(())
        }
    }

    impl Drop for DesktopMirror {
        fn drop(&mut self) {
            let _ = self.send_pointer(None, false, 0.0);
            let _ = self.item.RemoveClosed(self.token);
            let _ = self.session.Close();
            let _ = self.pool.Close();
        }
    }
}

#[cfg(not(all(windows, feature = "panel")))]
mod platform {
    use super::DesktopFrame;

    /// Cross-platform stub for desktop window capture when not running on Windows with `panel`.
    #[derive(Debug, Default)]
    pub struct DesktopMirror;

    impl DesktopMirror {
        pub fn open_current_process() -> Result<Self, String> {
            Err("desktop window capture requires Windows with the `panel` feature".into())
        }

        pub fn open_pid(_pid: u32) -> Result<Self, String> {
            Err("desktop window capture requires Windows with the `panel` feature".into())
        }

        pub fn frame(&mut self) -> Result<Option<DesktopFrame<'_>>, String> {
            Ok(None)
        }

        #[cfg(all(feature = "panel", target_os = "linux"))]
        pub fn submit_frame(
            &mut self,
            _overlay: &mut openvr_overlay::OverlaySurfaceHandle,
        ) -> Result<Option<[u32; 2]>, String> {
            Err("desktop window capture requires Windows".into())
        }

        pub fn pointer(
            &mut self,
            _point: Option<[f32; 2]>,
            _down: bool,
            _scroll: f32,
        ) -> Result<(), String> {
            Ok(())
        }
    }
}

pub use platform::DesktopMirror;

#[cfg(all(test, not(all(windows, feature = "panel"))))]
mod tests {
    use super::*;

    #[test]
    fn non_windows_stub_reports_unavailable_cleanly() {
        assert!(DesktopMirror::open_current_process().is_err());
        assert!(DesktopMirror::open_pid(1234).is_err());
        let mut mirror = DesktopMirror;
        assert!(mirror.frame().unwrap().is_none());
        assert!(mirror.pointer(Some([0.5, 0.5]), true, 1.0).is_ok());
    }
}
