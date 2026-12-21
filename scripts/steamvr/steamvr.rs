//! NSH Windows adapter for the SteamVR root. The HWND only owns its message queue.

use std::{cell::Cell, cell::RefCell, rc::Rc, sync::Arc};

use nsh_core::NodeId;
use oyasumi_vr_overlay::{
    main_dashboard::{DashboardView, Input},
    runtime::MAIN_DASHBOARD_PIXELS,
};
use windows::Win32::{
    Graphics::Direct2D::Common::D2D_RECT_U,
    UI::WindowsAndMessaging::{KillTimer, SetTimer},
};

use super::{AppWindow, PaintingGuard, ShowState};
use crate::{
    gfx,
    input::{self, KeyEvent, PointerEvent, PointerKind, WheelEvent},
    render::{self, Readback},
    surface::Surface,
    text_input,
    window::UiThread,
};

pub(super) const FRAME_TIMER: usize = 0x535652;

pub(super) struct Dashboard {
    view: Arc<DashboardView>,
    buffers: RefCell<Readback>,
    pressed: Cell<bool>,
}

pub(super) fn mount(surface: &Rc<Surface>, window: &AppWindow) {
    window.hidden.set(true);
    window.show_state.set(ShowState::Opened);
    window.positioned.set(true);
    let [width, height] = MAIN_DASHBOARD_PIXELS;
    super::resize_to(surface, window, (width, height));
    surface.visibility_changed();
    request_paint(window);
}

pub(super) fn request_paint(window: &AppWindow) {
    if !window.closed.get() && !window.invalid.replace(true) {
        // SAFETY: the hidden window owns this one-shot timer until paint or destruction.
        unsafe { SetTimer(Some(window.hwnd), FRAME_TIMER, 16, None) };
    }
}

impl Dashboard {
    pub(super) fn new(surface: &Surface, id: NodeId) -> Self {
        let ui = UiThread::current();
        let key = surface.key();
        let view = DashboardView::attach(move |event| {
            ui.invoke(move || {
                let Some(surface) = Surface::by_key(key) else {
                    return;
                };
                let Some(window) = super::get(&surface, id) else {
                    return;
                };
                if let Some(dashboard) = &window.dashboard {
                    let _root = super::enter(&surface, id);
                    dashboard.input(&surface, event);
                }
            });
        });
        Self {
            view,
            buffers: RefCell::default(),
            pressed: Cell::new(false),
        }
    }

    pub(super) fn paint(&self, surface: &Rc<Surface>, window: &AppWindow) {
        // SAFETY: delivered on the thread that owns this window and timer.
        let _ = unsafe { KillTimer(Some(window.hwnd), FRAME_TIMER) };
        window.invalid.set(false);
        if window.painting.replace(true) {
            request_paint(window);
            return;
        }
        let _guard = PaintingGuard(&window.painting);
        // The offscreen pass always draws the whole root, including its popovers.
        window.damage.whole();
        if let Err(err) = self.draw(surface, window) {
            log::warn!("SteamVR root draw failed: {err}");
            if render::is_device_lost(&err) {
                gfx::lost();
                super::invalidate_all(surface);
            }
        }
    }

    fn draw(&self, surface: &Rc<Surface>, window: &AppWindow) -> windows::core::Result<()> {
        let gfx = gfx::get()?;
        let mut buffers = self.buffers.borrow_mut();
        let size = window.pixels.get();
        let target = buffers.target(&gfx.dc, size, 1.0)?;
        render::draw_into(
            surface,
            &gfx,
            &target,
            1.0,
            true,
            None,
            None,
            Some((&window.view, size)),
        )?;
        buffers.read(
            &gfx.dc,
            &target,
            D2D_RECT_U {
                left: 0,
                top: 0,
                right: size.0,
                bottom: size.1,
            },
        )?;
        let editor = text_input::focused_in(surface, window.id).and_then(|field| {
            let (readonly, password) = text_input::accessible_flags(&field)?;
            (!readonly).then(|| (field.id(), password))
        });
        self.view.present(&mut buffers.pixels.data, editor);
        Ok(())
    }

    fn input(&self, surface: &Rc<Surface>, event: Input) {
        match event {
            Input::Pointer {
                position,
                down,
                scroll,
            } => {
                let [x, y] = position.unwrap_or([-1.0, -1.0]);
                let was_down = self.pressed.replace(down);
                let pointer = |kind, held| {
                    input::pointer(
                        surface,
                        PointerEvent {
                            kind,
                            x,
                            y,
                            button: 0,
                            buttons: u8::from(held),
                            pointer: 1,
                            touch: false,
                            pen: false,
                            time: surface.clock(),
                            modifiers: Default::default(),
                            clicks: 1,
                        },
                    )
                };
                if position.is_none() {
                    if was_down {
                        pointer(PointerKind::Cancel, false);
                    }
                    pointer(PointerKind::Leave, false);
                    return;
                }
                pointer(PointerKind::Move, was_down);
                if was_down != down {
                    pointer(
                        if down {
                            PointerKind::Down
                        } else {
                            PointerKind::Up
                        },
                        down,
                    );
                }
                if scroll != 0.0 {
                    input::wheel(
                        surface,
                        WheelEvent {
                            x,
                            y,
                            dx: 0.0,
                            dy: -48.0 * scroll,
                            precise: false,
                            time: surface.clock(),
                            modifiers: Default::default(),
                        },
                    );
                }
            }
            Input::Text(text) => text_input::char_input(surface, &text),
            Input::Key(vk) => {
                if text_input::focused(surface).is_none() {
                    return;
                }
                for down in [true, false] {
                    input::key(
                        surface,
                        KeyEvent {
                            vk,
                            down,
                            repeat: false,
                            modifiers: Default::default(),
                            scan: 0,
                            extended: false,
                            sys: false,
                            translated: false,
                            time: None,
                        },
                    );
                }
            }
            Input::DismissKeyboard => text_input::blur_all(surface),
        }
    }
}
