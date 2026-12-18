# OyasumiVR Interface Design System (NSH 0.10.1)

## Targets
- **Desktop (Windows primary, Linux secondary):** Compact OyasumiVR 12px-base desktop UI matching `develop:src-ui/styles/*.scss` (`6px` / `0.375rem` surface radius, 24/28/32px compact controls, persistent left sidebar, frameless custom title bar, system tray, global shortcuts).
- **VR Overlays (`crates/oyasumi-vr-overlay/ui`):** Head-mounted / controller-relative windowless NSH 0.10.1 surfaces rendered via `nsh-overlay` (`pixel_ratio = 2.0`), high-contrast dark surfaces, large laser-friendly hit targets (>= 48pt).

## Typography & Surface Hierarchy
- **12px base scale (`theme.json`):** `type-xs: 11px`, `type-sm: 12px`, `type-base: 12px`, `type-lg: 15px` (weight `400` card titles), `type-xl: 18px` (weight `400`–`500` pane titles), `type-2xl: 24px`.
- **Borderless recessed surfaces (dark):**
  - `surface-2` (`#1D1D1D`): floating `.pane` page containers (`max-w-[960px]` centered scroll content unless `fullWidth`).
  - `surface-1` (`#151515`): borderless recessed settings cards (`Card` default), full-bleed `.tab-bar`, and sidebar menu surface.
  - `surface-0` (`#0D0D0D`): app backdrop, indented sub-option groups (`Card variant="muted"` / `"inset"`), secondary button pills (`secondary`), and recessed input fields (`fieldSurface`).
  - `surface-3` (`#252525`), `surface-4` (`#2D2D2D`), `surface-5` (`#8A8A8A`): subtle hairlines, hover lifts, switches, and scrollbars.
- **Semantic tokens:** All colors live in `theme.json` (`primary` `#FF5370`, `attention` `#F1AD75`, `heart` `#F91880`, `text-2`/`text-3`/`text-4`, status & VRChat colors, with light-mode counterparts) and are consumed strictly via Tailwind token classes or `token("...")`. Raw hex, RGBA/HSLA literals, and palette classes are disallowed outside `theme.json` and `src/ui/Icon.tsx`.

## Shared UI Layer (`src/ui/`)
Every feature view composes exclusively from `src/ui/`:
- `Icon` (`src/ui/oyasumi-icons.ts` + `src/ui/Icon.tsx`): all 111 original OyasumiVR 4-tone duotone SVGs (`var(--icon-accent|body|inner|shade)`) with monochrome mode (`mono` or non-primary tones) and backward-compatible aliases/fallbacks; zero Unicode glyphs or emoji as icons.
- `Button`, `IconButton` (variants: `primary`, `secondary`, `ghost`, `outline`, `destructive`, `success`, `warning`, `info`; compact sizes: `sm` 24px, `md` 28px, `lg` 32px).
- `Pane`, `SectionHeader`, `Card`, `SettingRow`, `Divider`, `Alert`, `Badge` (`rounded-sm` 3px default, `pill` opt-in), `StatusDot`, `Spinner`, `EmptyState`.
- `Switch` (`32x18px` pill with pure-white thumb), `Checkbox`, `RadioGroup`, `Slider`, `BrightnessSlider`, `ColorTempSlider`.
- `Input`, `Textarea`, `NumberInput`, `Field`, `Select`, `TimeInput`, `Tabs` (full-bleed `.tab-bar` with centered `24x3px` `bg-primary` bottom indicator), `Accordion`, `SegmentedControl`.
- `Dialog`, `AlertDialog`, `Popover`, `Menu`, `Tooltip`, `ToastHost` (localized modal/control fallbacks via `src/i18n`).
- `DataTable`, `CodeEditor` (wrapping `nsh/base` `Editor`), `LineChart` (wrapping `nsh/base/plot`).

## Motion Inventory
All transitions honor reduced-motion settings and use shared durations (`120ms` fast, `180ms` standard, `260ms` emphasis) and `press-scale: 0.98`.

| Surface / Control | State Change | Mechanism | Timing / Token |
| --- | --- | --- | --- |
| `Button`, `IconButton` | Hover fill wash & press scale | `hover:` / `active:` transition | `120ms ease-out`, `scale-[0.98]` |
| `Switch` | Thumb slide & track accent | `nsh/base` `Switch` part transition | `120ms ease-out` |
| `Slider`, `BrightnessSlider`, `ColorTempSlider` | Thumb focus/drag highlight & transition target indicator | Direct pointer tracking + `120ms` opacity | Instant track follow, `120ms` hover |
| Sidebar nav item | Active route highlight & pill | `transition-colors` | `140ms ease-out` |
| `Tabs` | Active indicator bar & panel swap | `nsh/base` `Tabs` | `120ms ease-out` |
| `Dialog`, `AlertDialog`, `Popover`, `Menu`, `Tooltip` | Enter / exit opacity and scale | `nsh/base` overlay transition | `180ms ease-out` |
| `ToastHost` & VR `NotificationOverlay` | Toast stack entrance, depth scale & countdown progress | Reactive progress bar + opacity transition | `220ms ease-out` |
| Sleep Mode Hero Card | Inactive -> Active color elevation | Semantic token transition (`bg-surface-2` -> `bg-primary/15`) | `220ms ease-out` |
| VR `DashboardOverlay` | Overview / Automations / DeviceControl panel switch | Opacity & scale fade | `200ms ease-out` |
| VR `MicMuteIndicatorOverlay` | Mute toggle scale pulse & idle fadeout | Rust `InQuad` easing (`200..350ms` pulse, `3500..6000ms` fade) | Matches upstream `MicMuteIndicatorOverlay.cs` |
