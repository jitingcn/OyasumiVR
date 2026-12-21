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
    use std::time::{Duration, Instant};

    use openvr_desktop_mirror::windows::{
        Apartment, Capture, Client, PhysicalPixels, Target, Title,
    };
    use openvr_overlay::{D3d11Mirror, D3d11Uploader, OverlaySurfaceHandle};
    use windows::Win32::Foundation::*;
    use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
    use windows::Win32::Graphics::Direct3D11::*;
    use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
    use windows::Win32::Graphics::Gdi::ClientToScreen;
    use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationValuePattern,
        TreeScope_Descendants, UIA_EditControlTypeId, UIA_HasKeyboardFocusPropertyId,
        UIA_ValuePatternId,
    };
    use windows::Win32::UI::WindowsAndMessaging::*;
    use windows::core::Result as WinResult;

    use super::DesktopFrame;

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
        capture: Capture,
        device: ID3D11Device,
        context: ID3D11DeviceContext,
        staging: Option<([u32; 2], ID3D11Texture2D)>,
        converter: Option<D3d11Mirror>,
        gpu_retry: super::gpu::Retry,
        uploader: Option<D3d11Uploader>,
        rgba: Vec<u8>,
        keyboard_click: Option<POINT>,
        editor: Option<Editor>,
        _apartment: Apartment,
    }

    impl DesktopMirror {
        pub fn open_current_process() -> Result<Self, String> {
            Self::open_pid(std::process::id())
        }

        pub fn open_pid(pid: u32) -> Result<Self, String> {
            Target::current_or_parent(pid, "NshWindow", Title::Prefer("OyasumiVR"))
                .and_then(|target| Self::start(target, None))
                .map_err(|e| e.to_string())
        }

        pub fn open_for_overlay(pid: u32, uploader: &D3d11Uploader) -> Result<Self, String> {
            let target = Target::current_or_parent(pid, "NshWindow", Title::Prefer("OyasumiVR"))
                .map_err(|e| e.to_string())?;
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

        fn prepare_gpu(&mut self) -> WinResult<()> {
            let uploader = self.uploader.as_ref().ok_or(E_POINTER)?;
            let converter = D3d11Mirror::new(uploader)?;
            if self.device != *uploader.device() {
                self.capture.switch_device(uploader.device())?;
                self.device = uploader.device().clone();
                self.context = uploader.context().clone();
                self.staging = None;
            }
            self.converter = Some(converter);
            Ok(())
        }

        fn start(target: Target, uploader: Option<&D3d11Uploader>) -> WinResult<Self> {
            let apartment = Apartment::enter()?;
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
            Ok(Self {
                capture: Capture::start(target, &device)?,
                device,
                context,
                staging: None,
                converter: None,
                gpu_retry: super::gpu::Retry::default(),
                uploader: None,
                rgba: Vec::new(),
                keyboard_click: None,
                editor: None,
                _apartment: apartment,
            })
        }

        pub fn frame(&mut self) -> Result<Option<DesktopFrame<'_>>, String> {
            let Some(frame) = self.capture.next_frame().map_err(|e| e.to_string())? else {
                return Ok(None);
            };
            let size = frame.client.size;
            self.readback(&frame.texture().map_err(|e| e.to_string())?, &frame.client)
                .map_err(|e| e.to_string())?;
            frame.close().map_err(|e| e.to_string())?;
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
            let Some(frame) = self.capture.next_frame().map_err(|e| e.to_string())? else {
                return Ok(None);
            };
            let client = &frame.client;
            let source = frame.texture().map_err(|e| e.to_string())?;
            let size = client.size;
            if gpu && let Some(converter) = &mut self.converter {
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
                self.readback(&source, client).map_err(|e| e.to_string())?;
                let up = self
                    .uploader
                    .as_mut()
                    .ok_or("no desktop overlay uploader")?;
                up.resize(size)?;
                let texture = up.upload_rgba_single(&self.rgba, overlay.submitted_texture())?;
                overlay.set_texture(texture)?;
            }
            drop(source);
            frame.close().map_err(|e| e.to_string())?;
            Ok(Some(size))
        }

        fn readback(&mut self, source: &ID3D11Texture2D, client: &Client) -> WinResult<()> {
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
                    source,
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
            let click = self
                .capture
                .pointer(point, down, scroll)
                .map_err(|e| e.to_string())?;
            if down || click.is_some() {
                self.keyboard_click = click;
            }
            Ok(())
        }

        pub(crate) fn sync_keyboard(&mut self, tab: &mut OverlaySurfaceHandle, now: Instant) {
            if let Some(point) = self.keyboard_click.take() {
                self.editor = None;
                tab.hide_keyboard();
                if let Ok(Some(editor)) = Editor::at(self.capture.target().hwnd(), point, now) {
                    match tab.show_keyboard(c"OyasumiVR", editor.password) {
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
            if !editor.editable().unwrap_or(false) || !self.capture.target().owns_window() {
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
            let hwnd = Some(self.capture.target().hwnd());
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
