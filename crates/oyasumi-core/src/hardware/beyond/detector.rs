use std::ffi::OsStr;
use std::iter::once;
use std::os::windows::ffi::OsStrExt;

use hidapi::HidApi;
use log::error;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CREATESTRUCTW, CreateWindowExW, DefWindowProcW, DispatchMessageW, GWLP_USERDATA, GetMessageW,
    GetWindowLongPtrW, MSG, PostQuitMessage, RegisterClassW, SetWindowLongPtrW, TranslateMessage,
    WM_CREATE, WM_DESTROY, WM_DEVICECHANGE, WNDCLASSW,
};

pub enum PnPDetectorEvent {
    Plug { device_ref: PnPDetectorDevice },
    Unplug { device_ref: PnPDetectorDevice },
}

#[derive(PartialEq, Eq, Clone)]
pub struct PnPDetectorDevice {
    pub vid: u16,
    pub pid: u16,
}

pub struct PnPDetector {
    hwnd: HWND,
    hidapi: HidApi,
    tx: UnboundedSender<PnPDetectorEvent>,
    known_devices: Vec<PnPDetectorDevice>,
}

impl PnPDetector {
    pub fn start() -> UnboundedReceiver<PnPDetectorEvent> {
        let (tx, rx) = unbounded_channel::<PnPDetectorEvent>();
        tokio::task::spawn_blocking(move || {
            let hidapi = match HidApi::new() {
                Ok(a) => a,
                Err(e) => {
                    error!("[Core] Failed to initialize HIDAPI: {e}");
                    return;
                }
            };
            let mut detector = Self {
                hwnd: HWND::default(),
                hidapi,
                tx,
                known_devices: Vec::new(),
            };
            detector.create_window();
            detector.list_devices(false);
            detector.detect();
        });
        rx
    }

    fn handle_hotplug_event(&mut self) {
        self.list_devices(true);
    }

    fn list_devices(&mut self, emit_events: bool) {
        let _ = self.hidapi.refresh_devices();
        let devices = self.hidapi.device_list();
        for device_info in devices {
            let device = PnPDetectorDevice {
                vid: device_info.vendor_id(),
                pid: device_info.product_id(),
            };
            if self.known_devices.contains(&device) {
                continue;
            }
            self.known_devices.push(device.clone());
            if emit_events {
                let _ = self.tx.send(PnPDetectorEvent::Plug {
                    device_ref: device.clone(),
                });
            }
        }
        let mut removed_devices = Vec::new();
        for known_device in &self.known_devices {
            let mut found = false;
            for device_info in self.hidapi.device_list() {
                let device = PnPDetectorDevice {
                    vid: device_info.vendor_id(),
                    pid: device_info.product_id(),
                };
                if known_device == &device {
                    found = true;
                    break;
                }
            }
            if !found {
                removed_devices.push(known_device.clone());
            }
        }
        for removed_device in removed_devices {
            self.known_devices.retain(|d| d != &removed_device);
            if emit_events {
                let _ = self.tx.send(PnPDetectorEvent::Unplug {
                    device_ref: removed_device,
                });
            }
        }
    }

    /// Runs the hidden Win32 message loop receiving `WM_DEVICECHANGE`.
    fn detect(&self) {
        // SAFETY: `MSG` is a plain Win32 C struct where all-zero initialization is valid,
        // and `self.hwnd` is a valid window owned by this thread.
        unsafe {
            let mut msg: MSG = std::mem::MaybeUninit::zeroed().assume_init();
            loop {
                let val = GetMessageW(&mut msg, Some(self.hwnd), 0, 0);
                if val.0 <= 0 {
                    break;
                }
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }

    /// Win32 window procedure handling device plug/unplug notifications.
    ///
    /// # Safety
    /// Must only be invoked by Windows as the window procedure registered for `PnPDetector`
    /// where `WM_CREATE`'s `lpCreateParams` points to a live `PnPDetector` for the message loop's lifetime.
    pub unsafe extern "system" fn window_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_CREATE => {
                // SAFETY: Windows passes a valid `CREATESTRUCTW` pointer in `lparam` on `WM_CREATE`.
                unsafe {
                    let create_struct = lparam.0 as *const CREATESTRUCTW;
                    if let Some(cs) = create_struct.as_ref() {
                        SetWindowLongPtrW(hwnd, GWLP_USERDATA, cs.lpCreateParams as isize);
                    }
                }
            }
            WM_DESTROY => {
                // SAFETY: Valid Win32 call on window destruction.
                unsafe {
                    PostQuitMessage(0);
                }
            }
            WM_DEVICECHANGE => {
                // SAFETY: `GWLP_USERDATA` holds the `&mut Self` stored during `WM_CREATE` on this thread.
                unsafe {
                    let self_ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut Self;
                    if let Some(window_state) = self_ptr.as_mut() {
                        window_state.handle_hotplug_event();
                    }
                }
            }
            _ => {
                // SAFETY: Forwarding unhandled messages to `DefWindowProcW` is standard Win32 contract.
                return unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) };
            }
        }
        LRESULT(0)
    }

    fn create_window(&mut self) {
        let class_name: Vec<u16> = OsStr::new("OyasumiVRPnPDetectWindowClass")
            .encode_wide()
            .chain(once(0))
            .collect();

        // SAFETY: Passing `None` queries the current executable module handle.
        let hinstance = unsafe { GetModuleHandleW(None) }.unwrap_or_default();

        let wc = WNDCLASSW {
            style: Default::default(),
            lpfnWndProc: Some(Self::window_proc),
            cbClsExtra: 0,
            cbWndExtra: 0,
            hInstance: hinstance.into(),
            hIcon: Default::default(),
            hCursor: Default::default(),
            hbrBackground: Default::default(),
            lpszMenuName: windows::core::PCWSTR::null(),
            lpszClassName: windows::core::PCWSTR(class_name.as_ptr()),
        };

        // SAFETY: `class_name` is null-terminated and lives across `RegisterClassW`.
        let error_code = unsafe { RegisterClassW(&wc) };
        assert_ne!(error_code, 0, "failed to register the window class");

        let window_name: Vec<u16> = OsStr::new("OyasumiVRPnPDetectWindow")
            .encode_wide()
            .chain(once(0))
            .collect();

        // SAFETY: `class_name` and `window_name` are null-terminated; `self` stays pinned on this
        // blocking thread's stack for the full lifetime of the message loop.
        let hwnd = unsafe {
            CreateWindowExW(
                Default::default(),
                windows::core::PCWSTR(class_name.as_ptr()),
                windows::core::PCWSTR(window_name.as_ptr()),
                Default::default(),
                0,
                0,
                0,
                0,
                None,
                None,
                Some(hinstance.into()),
                Some(self as *mut _ as *mut _),
            )
        }
        .unwrap_or_default();

        if hwnd == HWND::default() {
            panic!("Something went wrong while creating a window");
        }
        self.hwnd = hwnd;
    }
}
