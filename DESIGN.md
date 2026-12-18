# OyasumiVR Interface Design System (NSH 0.10.1)

## Targets
- **Desktop (Windows primary, Linux secondary):** Compact pointer-and-keyboard controls (28–36pt row heights, 32pt default controls, persistent left sidebar, frameless custom title bar, system tray, global shortcuts).
- **VR Overlays (`crates/oyasumi-vr-overlay/ui`):** Head-mounted / controller-relative windowless NSH 0.10.1 surfaces rendered via `nsh-overlay` (`pixel_ratio = 2.0`), high-contrast dark surfaces, large laser-friendly hit targets (>= 48pt).

## Semantic Tokens
All colors live in `theme.json` and are consumed strictly via Tailwind token classes (`bg-background`, `bg-card`, `bg-surface-2`, `text-foreground`, `text-muted-foreground`, `bg-primary`, `bg-destructive`, `bg-vrc-green`, `bg-overlay-active`) or `token("...")`. Raw hex, RGBA/HSLA literals, and palette classes are disallowed in `src/ui/`, `src/pages/`, and `crates/oyasumi-vr-overlay/ui/`.

## Shared UI Layer (`src/ui/`)
Every feature view composes exclusively from `src/ui/`:
- `Icon` (single SVG icon set via data URIs; zero text characters or emoji as icons)
- `Button`, `IconButton` (variants: `primary`, `secondary`, `ghost`, `outline`, `danger`; sizes: `sm`, `md`, `lg`)
- `Card`, `Pane`, `Alert`, `Badge`, `Separator`, `Spinner`, `EmptyState`
- `Switch`, `Checkbox`, `RadioGroup`, `Slider`, `BrightnessSlider`, `ColorTempSlider`
- `Input`, `Textarea`, `NumberInput`, `Field`, `Select`, `Tabs`, `Accordion`
- `Dialog`, `AlertDialog`, `Popover`, `Menu`, `Tooltip`, `ToastHost`
- `DataTable`, `CodeEditor` (wrapping `nsh/base` `Editor`), `LineChart` (wrapping `nsh/base/plot`)

## Motion Inventory
All transitions honor reduced-motion settings and use shared durations (`120ms` fast, `180ms` standard, `260ms` emphasis) and `press-scale: 0.98`.

| Surface / Control | State Change | Mechanism | Timing / Token |
| --- | --- | --- | --- |
| `Button`, `IconButton` | Hover fill wash & press scale | `hover:` / `active:` transition | `120ms ease-out`, `scale-[0.98]` |
| `Switch` | Thumb slide & track accent | `nsh/base` `Switch` part transition | `160ms ease-out` |
| `Slider`, `BrightnessSlider`, `ColorTempSlider` | Thumb focus/drag highlight & transition target indicator | Direct pointer tracking + `120ms` opacity | Instant track follow, `120ms` hover |
| Sidebar nav item | Active route highlight & pill | `transition-colors` | `140ms ease-out` |
| `Tabs` | Active indicator switch & panel swap | `nsh/base` `Tabs` | `160ms ease-out` |
| `Dialog`, `AlertDialog`, `Popover`, `Menu`, `Tooltip` | Enter / exit opacity and scale | `nsh/base` overlay transition | `160ms ease-out` |
| `ToastHost` & VR `NotificationOverlay` | Toast stack entrance, depth scale & countdown progress | Reactive progress bar + opacity transition | `220ms ease-out` |
| Sleep Mode Hero Card | Inactive -> Active color elevation | Semantic token transition (`bg-card` -> `bg-primary/15`) | `220ms ease-out` |
| VR `DashboardOverlay` | Overview / Automations / DeviceControl panel switch | Opacity & scale fade | `200ms ease-out` |
| VR `MicMuteIndicatorOverlay` | Mute toggle scale pulse & idle fadeout | Rust `InQuad` easing (`200..350ms` pulse, `3500..6000ms` fade) | Matches upstream `MicMuteIndicatorOverlay.cs` |
