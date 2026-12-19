import { Image, token } from "nsh";
import { OYASUMI_ICONS, OYASUMI_ICON_NAMES, type OyasumiIconName } from "./oyasumi-icons";

// Backward-compatible aliases mapping legacy icon names to original OyasumiVR duotone SVGs.
const ICON_ALIASES = {
  "alert-circle": "exclamation-circle",
  "alert-triangle": "warning",
  "bell-ring": "bell",
  cpu: "gpu",
  gamepad: "controller",
  glasses: "headset",
  heart: "heart-pulse",
  "help-circle": "question",
  home: "dashboard",
  keyboard: "hotkey",
  moon: "sleep",
  plus: "add",
  radio: "base-station",
  "rotate-ccw": "undo",
  sparkles: "sparkle",
  sun: "brightness",
  thermometer: "brightness-cct",
  trash: "delete",
  user: "account",
  users: "group",
  "volume-2": "volume",
  "volume-x": "volume-off",
  x: "close",
  zap: "automations",
} as const satisfies Record<string, OyasumiIconName>;

type IconAlias = keyof typeof ICON_ALIASES;

// Minimal Lucide-style stroke fallbacks for utility icons not present in assets/icons/*.svg.
const LUCIDE_FALLBACK_PATHS = {
  activity: "M22 12h-4l-3 9L9 3l-3 9H2",
  "arrow-down": "M12 5v14m-7-7 7 7 7-7",
  "arrow-left": "M19 12H5m7-7-7 7 7 7",
  "arrow-right": "M5 12h14m-7-7 7 7-7 7",
  "arrow-up": "M12 19V5m-7 7 7-7 7 7",
  "battery-charging": "M8 7H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h1.5M16 7h1a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-2M22 10v4M12.5 7 9.5 12h4l-3 5",
  "bell-off": "M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7M10.3 21a1.94 1.94 0 0 0 3.4 0M2 2l20 20",
  bluetooth: "m7 7 10 10-5 5V2l5 5L7 17",
  bug: "M8 9h8v6a4 4 0 0 1-8 0V9Zm1-3a3 3 0 0 1 6 0v3H9V6ZM4 13h4m8 0h4M5 8l3 2m11-2-3 2M5 18l3-2m11 2-3-2",
  calendar: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-10-5v5l3 2",
  cloud: "M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z",
  compass: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-5.76-4.24-2.12 6.36-6.36 2.12 2.12-6.36 6.36-2.12Z",
  database: "M12 3c-4.97 0-9 1.34-9 3v12c0 1.66 4.03 3 9 3s9-1.34 9-3V6c0-1.66-4.03-3-9-3ZM3 6c0 1.66 4.03 3 9 3s9-1.34 9-3M3 12c0 1.66 4.03 3 9 3s9-1.34 9-3",
  disc: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-8 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  download: "M12 3v12m-5-5 5 5 5-5M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4",
  "external-link": "M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
  "file-text": "M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2ZM14 2v6h6M8 13h8M8 17h8M8 9h2",
  flame: "M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5Z",
  "hard-drive": "M22 12H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11ZM6 16h.01M10 16h.01",
  headphones: "M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3",
  layers: "m12 2 10 5-10 5L2 7l10-5ZM2 17l10 5 10-5M2 12l10 5 10-5",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  loader: "M21 12a9 9 0 1 1-9-9",
  "log-in": "M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3",
  "log-out": "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm18 3-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7",
  menu: "M4 6h16M4 12h16M4 18h16",
  "more-horizontal": "M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm7 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2ZM5 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z",
  "more-vertical": "M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm0-7a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm0 14a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z",
  pause: "M6 4h4v16H6V4Zm8 0h4v16h-4V4Z",
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z",
  speaker: "M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm6 4h.01M12 18a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  square: "M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z",
  star: "m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2Z",
  terminal: "m4 17 6-6-6-6M12 19h8",
  unlink: "m18.84 12.25 1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71M5.17 11.75l-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71M8 2v3M2 8h3M16 19v3M19 16h3",
  unlock: "M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Zm2 0V7a5 5 0 0 1 9.9-1",
  upload: "M12 15V3m-5 5 5-5 5 5M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4",
  wifi: "M12 20h.01M2 8.82a15 15 0 0 1 20 0M5 12.86a10 10 0 0 1 14 0M8.5 16.43a5 5 0 0 1 7 0",
  "wifi-off": "M12 20h.01M8.5 16.43a5 5 0 0 1 5.07-.86M5 12.86a10 10 0 0 1 5.17-2.69M19 12.86a10 10 0 0 0-2.01-1.45M2 8.82a15 15 0 0 1 4.17-2.65M10.66 5c4.01-.36 8.14.9 11.34 3.82M2 2l20 20",
  wrench: "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.1-3.1a6 6 0 0 1-8.26 7.05l-7.91 7.91a1 1 0 0 1-3-3l7.91-7.91a6 6 0 0 1 7.06-8.26Z",
  "x-circle": "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-7-3-6 6m0-6 6 6",
} as const satisfies Record<string, string>;

type LucideFallbackName = keyof typeof LUCIDE_FALLBACK_PATHS;

export type IconName = OyasumiIconName | IconAlias | LucideFallbackName;

export const ICON_NAMES = Array.from(
  new Set<IconName>([
    ...OYASUMI_ICON_NAMES,
    ...(Object.keys(ICON_ALIASES) as IconAlias[]),
    ...(Object.keys(LUCIDE_FALLBACK_PATHS) as LucideFallbackName[]),
  ]),
) as readonly IconName[];

export type IconTone =
  | "foreground"
  | "muted-foreground"
  | "primary"
  | "primary-foreground"
  | "secondary-foreground"
  | "accent-foreground"
  | "card-foreground"
  | "popover-foreground"
  | "ring"
  | "destructive"
  | "destructive-foreground"
  | "info"
  | "info-foreground"
  | "warning"
  | "warning-foreground"
  | "success"
  | "success-foreground"
  | "vrc-blue"
  | "vrc-green"
  | "vrc-orange"
  | "vrc-red"
  | "overlay-active"
  | "overlay-active-foreground"
  | "attention"
  | "heart";

export interface IconProps {
  name: IconName;
  size?: number;
  tone?: IconTone;
  mono?: boolean;
  mirrored?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}

// OKLCH tones matching develop:src-ui/styles.scss:641-645 for #FF5370 primary accent.
const DUOTONE_BODY = "#FFD4D6";
const DUOTONE_INNER = "#B10033";
const DUOTONE_SHADE = "#6E0D24";

const DIRECTIONAL_ICONS = new Set<IconName>([
  "arrow-left",
  "arrow-right",
  "chevron-left",
  "chevron-right",
]);

const svgUriCache = new Map<string, string>();

function normalizeSvgColor(raw: string): string {
  const trimmed = raw.trim();
  const hex8 = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})$/.exec(trimmed);
  if (hex8) {
    const alpha = Number.parseInt(hex8[2], 16);
    if (alpha >= 255) return `#${hex8[1]}`;
    const r = Number.parseInt(hex8[1].slice(0, 2), 16);
    const g = Number.parseInt(hex8[1].slice(2, 4), 16);
    const b = Number.parseInt(hex8[1].slice(4, 6), 16);
    return `rgba(${r},${g},${b},${(alpha / 255).toFixed(3)})`;
  }
  return trimmed;
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(hex);
  if (!match) return null;
  return [
    Number.parseInt(match[1], 16),
    Number.parseInt(match[2], 16),
    Number.parseInt(match[3], 16),
  ];
}

function mixHex(a: string, b: string, weight: number): string {
  const ra = parseHexRgb(a);
  const rb = parseHexRgb(b);
  if (!ra || !rb) return a;
  const clampHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${clampHex(ra[0] + (rb[0] - ra[0]) * weight)}${clampHex(ra[1] + (rb[1] - ra[1]) * weight)}${clampHex(ra[2] + (rb[2] - ra[2]) * weight)}`;
}

function relativeLuminance(hex: string): number {
  const rgb = parseHexRgb(hex);
  if (!rgb) return 0.5;
  return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
}

function resolveOyasumiSvg(name: IconName): string | undefined {
  if (name in OYASUMI_ICONS) {
    return OYASUMI_ICONS[name as OyasumiIconName];
  }
  if (name in ICON_ALIASES) {
    return OYASUMI_ICONS[ICON_ALIASES[name as IconAlias]];
  }
  return undefined;
}

function buildOyasumiDataUri(
  rawSvg: string,
  size: number,
  mono: boolean,
  accent: string,
  monoColor: string,
  surfaceBg: string,
  strokeFallback: string,
): string {
  const inner = mono
    ? rawSvg.includes("var(--icon-body)")
      ? relativeLuminance(monoColor) > 0.28
        ? mixHex(monoColor, surfaceBg, 0.68)
        : mixHex(monoColor, "#FFFFFF", 0.78)
      : monoColor
    : DUOTONE_INNER;
  const shade = mono
    ? rawSvg.includes("var(--icon-body)")
      ? relativeLuminance(monoColor) > 0.28
        ? mixHex(monoColor, surfaceBg, 0.42)
        : mixHex(monoColor, "#000000", 0.3)
      : monoColor
    : DUOTONE_SHADE;
  const body = mono ? monoColor : DUOTONE_BODY;
  const resolvedAccent = mono ? monoColor : accent;
  const current = mono ? monoColor : strokeFallback;

  const cacheKey = `o|${rawSvg}|${size}|${resolvedAccent}|${body}|${inner}|${shade}|${current}`;
  const cached = svgUriCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const sized = rawSvg.replace("<svg ", `<svg width="${size}" height="${size}" `);
  const colored = sized
    .replaceAll("var(--icon-accent)", resolvedAccent)
    .replaceAll("var(--icon-body)", body)
    .replaceAll("var(--icon-inner)", inner)
    .replaceAll("var(--icon-shade)", shade)
    .replaceAll("currentColor", current);

  const uri = `data:image/svg+xml;utf8,${encodeURIComponent(colored)}`;
  svgUriCache.set(cacheKey, uri);
  return uri;
}

function buildLucideDataUri(d: string, size: number, strokeColor: string): string {
  const cacheKey = `l|${d}|${size}|${strokeColor}`;
  const cached = svgUriCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  const uri = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  svgUriCache.set(cacheKey, uri);
  return uri;
}

function resolveIconUri(name: IconName, size: number, tone: IconTone | undefined, mono: boolean | undefined): string {
  const isMono = mono ?? (tone !== undefined && tone !== "primary");
  const oyasumiSvg = resolveOyasumiSvg(name);
  if (oyasumiSvg !== undefined) {
    const accent = normalizeSvgColor(token("primary"));
    const monoColor = normalizeSvgColor(token(tone ?? "foreground"));
    const surfaceBg = normalizeSvgColor(token("surface-1"));
    const strokeFallback = normalizeSvgColor(token(tone ?? "foreground"));
    return buildOyasumiDataUri(oyasumiSvg, size, isMono, accent, monoColor, surfaceBg, strokeFallback);
  }
  const path =
    name in LUCIDE_FALLBACK_PATHS
      ? LUCIDE_FALLBACK_PATHS[name as LucideFallbackName]
      : undefined;
  if (path !== undefined) {
    const strokeColor = normalizeSvgColor(token(tone ?? "foreground"));
    return buildLucideDataUri(path, size, strokeColor);
  }
  return buildOyasumiDataUri(
    OYASUMI_ICONS.question,
    size,
    isMono,
    normalizeSvgColor(token("primary")),
    normalizeSvgColor(token(tone ?? "foreground")),
    normalizeSvgColor(token("surface-1")),
    normalizeSvgColor(token(tone ?? "foreground")),
  );
}

/** Renders an original OyasumiVR 4-tone duotone (or monochrome) SVG icon via NSH `<Image>`. */
export function Icon(props: IconProps) {
  return (
    <Image
      testID={props.testID}
      src={resolveIconUri(props.name, props.size ?? 16, props.tone, props.mono)}
      class={`shrink-0 ${
        props.mirrored
          ? "-scale-x-100"
          : DIRECTIONAL_ICONS.has(props.name)
            ? "rtl:-scale-x-100"
            : ""
      } ${props.class ?? ""}`}
      style={{
        width: props.size ?? 16,
        height: props.size ?? 16,
      }}
      accessible={props.accessibilityLabel !== undefined}
      accessibilityLabel={props.accessibilityLabel}
      role="image"
    />
  );
}
