import { cleanup, effect, Image, signal, split, Text, View, type JSX } from "nsh";
import {
  Button as BaseButton,
  type AccessibilityRole,
  type AccessibilityState,
  type ButtonProps as BaseButtonProps,
} from "nsh/base";
import { Slider } from "../../../../src/ui/Controls";
import {
  controlMotion,
  controlSize,
  focusRing,
  iconSize,
  pressScale,
  squareControlSize,
  type ControlSize,
} from "../../../../src/ui/styles";

export type OverlayIconName =
  | "arrow-left"
  | "arrow-right"
  | "battery"
  | "battery-charging"
  | "bed"
  | "bedtime"
  | "clock"
  | "gamepad"
  | "home"
  | "loader"
  | "mail"
  | "mic"
  | "mic-off"
  | "moon"
  | "power"
  | "radio"
  | "sliders"
  | "sparkles"
  | "sun"
  | "thermometer"
  | "users"
  | "x"
  | "zap";

export type OverlayTone =
  | "foreground"
  | "muted-foreground"
  | "primary"
  | "primary-foreground"
  | "secondary-foreground"
  | "card-foreground"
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
  | "overlay-active-foreground";

export interface OverlayIconProps {
  name: OverlayIconName;
  size?: number;
  tone?: OverlayTone;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}

/** Renders an overlay vector icon resolved via `asset:/overlay-icon/<name>/<tone>` in `nsh-overlay`. */
export function OverlayIcon(props: OverlayIconProps) {
  return (
    <Image
      testID={props.testID}
      src={`asset:/overlay-icon/${props.name}/${props.tone ?? "foreground"}`}
      class={`shrink-0 ${props.class ?? ""}`}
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

export type VrCardActive = "blue" | "red";

export interface VrCardProps {
  active?: VrCardActive;
  clickable?: boolean;
  disabled?: boolean;
  tooltip?: string;
  onTooltip?: (text: string | null) => void;
  onPress?: () => void;
  accessibilityLabel?: string;
  accessibilityState?: AccessibilityState;
  role?: AccessibilityRole;
  testID?: string;
  class?: string;
  children?: JSX.Element;
}

function vrCardSurfaceClass(active: VrCardActive | undefined, interactive: boolean): string {
  if (active === "blue") {
    return interactive
      ? "bg-overlay-active-blue/90 border border-overlay-active-blue-border hover:border-overlay-active-blue-hover"
      : "bg-overlay-active-blue/90 border border-overlay-active-blue-border";
  }
  if (active === "red") {
    return interactive
      ? "bg-overlay-active-red/90 border border-overlay-active-red-border hover:border-overlay-active-red-hover"
      : "bg-overlay-active-red/90 border border-overlay-active-red-border";
  }
  return interactive
    ? "bg-overlay-card/80 border border-overlay-card-border hover:border-overlay-card-hover"
    : "bg-overlay-card/80 border border-overlay-card-border";
}

/** Translucent floating VR card supporting static presentation, pressable tiles, active cyan/red fills, and hover tooltips. */
export function VrCard(props: VrCardProps) {
  const hovered = signal(false);
  let activeTooltip: string | null = null;

  effect(() => {
    const tip = props.tooltip ?? null;
    if (hovered() && props.onTooltip && tip !== activeTooltip) {
      activeTooltip = tip;
      props.onTooltip(tip);
    }
  });

  const handleMouseEnter = () => {
    hovered.set(true);
  };

  const handleMouseLeave = () => {
    hovered.set(false);
    if (activeTooltip !== null && props.onTooltip) {
      activeTooltip = null;
      props.onTooltip(null);
    }
  };

  cleanup(() => {
    hovered.set(false);
    if (activeTooltip !== null && props.onTooltip) {
      activeTooltip = null;
      props.onTooltip(null);
    }
  });

  const isClickable = () => Boolean(props.clickable || props.onPress !== undefined);

  return (
    <If
      when={isClickable()}
      else={
        <View
          testID={props.testID}
          role={props.role}
          accessibilityLabel={props.accessibilityLabel}
          accessibilityState={props.accessibilityState}
          onMouseEnter={props.onTooltip ? handleMouseEnter : undefined}
          onMouseLeave={props.onTooltip ? handleMouseLeave : undefined}
          class={`rounded-[8px] ${vrCardSurfaceClass(props.active, false)} ${
            props.disabled ? "opacity-35" : ""
          } ${props.class ?? ""}`}
        >
          {props.children}
        </View>
      }
    >
      <BaseButton
        testID={props.testID}
        role={props.role}
        disabled={Boolean(props.disabled)}
        accessibilityLabel={props.accessibilityLabel ?? props.tooltip}
        accessibilityState={props.accessibilityState}
        onPress={props.onPress}
        onMouseEnter={props.onTooltip ? handleMouseEnter : undefined}
        onMouseLeave={props.onTooltip ? handleMouseLeave : undefined}
        class={`rounded-[8px] ${vrCardSurfaceClass(props.active, !props.disabled)} ${focusRing} ${controlMotion} ${pressScale} disabled:opacity-35 ${
          props.disabled ? "opacity-35" : ""
        } ${props.class ?? ""}`}
      >
        {props.children}
      </BaseButton>
    </If>
  );
}

export interface VrToggleProps {
  checked: boolean;
  testID?: string;
  class?: string;
}

/** Pill toggle indicator matching original OyasumiVR's white-outline VR toggle. */
export function VrToggle(props: VrToggleProps) {
  return (
    <View
      testID={props.testID}
      class={`w-[60px] h-[35px] shrink-0 rounded-full border-[3px] border-foreground flex-row items-center px-[6px] ${controlMotion} ${
        props.checked ? "opacity-100 justify-end" : "opacity-25 justify-start"
      } ${props.class ?? ""}`}
    >
      <View class="size-[18px] rounded-full bg-foreground" />
    </View>
  );
}

export type OverlayButtonVariant =
  | "primary"
  | "secondary"
  | "outline"
  | "ghost"
  | "destructive"
  | "info";

const buttonVariants = {
  primary: {
    class: "bg-primary text-primary-foreground hover:opacity-90 active:opacity-80",
    tone: "primary-foreground" as OverlayTone,
  },
  secondary: {
    class: "bg-secondary text-secondary-foreground hover:bg-surface-3 active:opacity-80",
    tone: "secondary-foreground" as OverlayTone,
  },
  outline: {
    class: "border border-border bg-card text-card-foreground hover:bg-accent active:opacity-80",
    tone: "card-foreground" as OverlayTone,
  },
  ghost: {
    class: "text-foreground hover:bg-accent active:opacity-80",
    tone: "foreground" as OverlayTone,
  },
  destructive: {
    class: "bg-destructive text-destructive-foreground hover:opacity-90 active:opacity-80",
    tone: "destructive-foreground" as OverlayTone,
  },
  info: {
    class: "bg-info text-info-foreground hover:opacity-90 active:opacity-80",
    tone: "info-foreground" as OverlayTone,
  },
} satisfies Record<OverlayButtonVariant, { class: string; tone: OverlayTone }>;

const buttonBase = `flex-row items-center justify-center gap-2 rounded-(--radius) font-medium ${focusRing} ${controlMotion} ${pressScale} disabled:opacity-50 aria-busy:opacity-75`;

export type OverlayButtonProps = BaseButtonProps & {
  variant?: OverlayButtonVariant;
  size?: ControlSize;
  label?: string;
  icon?: OverlayIconName;
  loading?: boolean;
  fullWidth?: boolean;
};

export function OverlayButton(props: OverlayButtonProps) {
  const [own, rest] = split(props, [
    "variant",
    "size",
    "class",
    "label",
    "icon",
    "children",
    "disabled",
    "busy",
    "loading",
    "fullWidth",
    "accessibilityLabel",
  ]);
  const isBusy = () => Boolean(own.busy || own.loading);
  const variant = () => buttonVariants[own.variant ?? "secondary"];
  const size = () => own.size ?? "md";

  return (
    <BaseButton
      {...rest}
      busy={isBusy()}
      disabled={Boolean(own.disabled || isBusy())}
      accessibilityLabel={own.accessibilityLabel ?? own.label}
      class={`${buttonBase} ${controlSize[size()]} ${variant().class} ${own.fullWidth ? "w-full" : ""} ${own.class ?? ""}`}
    >
      <If when={isBusy() || own.icon !== undefined}>
        <OverlayIcon
          name={isBusy() ? "loader" : own.icon!}
          size={iconSize[size()]}
          tone={variant().tone}
        />
      </If>
      <If when={own.label !== undefined}>
        <Text style={{ textAlignVertical: "center" }} class="min-w-0 shrink leading-tight">
          {own.label}
        </Text>
      </If>
      {own.children}
    </BaseButton>
  );
}

export type OverlayIconButtonProps = Omit<
  OverlayButtonProps,
  "children" | "label" | "icon" | "fullWidth" | "accessibilityLabel"
> & {
  icon: OverlayIconName;
  accessibilityLabel: string;
};

export function OverlayIconButton(props: OverlayIconButtonProps) {
  const [own, rest] = split(props, ["variant", "size", "class", "icon", "disabled", "busy", "loading"]);
  const isBusy = () => Boolean(own.busy || own.loading);
  const variant = () => buttonVariants[own.variant ?? "ghost"];
  const size = () => own.size ?? "md";

  return (
    <BaseButton
      {...rest}
      busy={isBusy()}
      disabled={Boolean(own.disabled || isBusy())}
      class={`${buttonBase} ${squareControlSize[size()]} ${variant().class} ${own.class ?? ""}`}
    >
      <OverlayIcon
        name={isBusy() ? "loader" : own.icon}
        size={iconSize[size()]}
        tone={variant().tone}
      />
    </BaseButton>
  );
}

export type OverlayBadgeTone =
  | "default"
  | "primary"
  | "secondary"
  | "info"
  | "success"
  | "warning"
  | "destructive"
  | "overlay-active";

const badgeTones = {
  default: { container: "bg-surface-3 border border-border", text: "text-foreground", icon: "foreground" as OverlayTone },
  primary: { container: "bg-primary/20 border border-primary/40", text: "text-primary", icon: "primary" as OverlayTone },
  secondary: { container: "bg-secondary border border-border", text: "text-secondary-foreground", icon: "secondary-foreground" as OverlayTone },
  info: { container: "bg-info/20 border border-info/40", text: "text-foreground", icon: "vrc-blue" as OverlayTone },
  success: { container: "bg-success/20 border border-success/40", text: "text-foreground", icon: "vrc-green" as OverlayTone },
  warning: { container: "bg-warning/20 border border-warning/40", text: "text-foreground", icon: "warning" as OverlayTone },
  destructive: { container: "bg-destructive/20 border border-destructive/40", text: "text-foreground", icon: "vrc-red" as OverlayTone },
  "overlay-active": { container: "bg-overlay-active/20 border border-overlay-active/40", text: "text-foreground", icon: "overlay-active" as OverlayTone },
} satisfies Record<OverlayBadgeTone, { container: string; text: string; icon: OverlayTone }>;

export interface OverlayBadgeProps {
  label?: string;
  tone?: OverlayBadgeTone;
  icon?: OverlayIconName;
  size?: "sm" | "md";
  children?: JSX.Element;
  testID?: string;
  class?: string;
}

export function OverlayBadge(props: OverlayBadgeProps) {
  const tone = () => badgeTones[props.tone ?? "default"];
  const isSm = () => (props.size ?? "md") === "sm";

  return (
    <View
      testID={props.testID}
      class={`flex-row items-center justify-center gap-1.5 self-start rounded-full ${isSm() ? "min-h-5 px-2 py-0.5" : "min-h-6 px-2.5 py-0.5"} ${tone().container} ${props.class ?? ""}`}
    >
      <If when={props.icon !== undefined}>
        <OverlayIcon name={props.icon!} size={isSm() ? 11 : 12} tone={tone().icon} />
      </If>
      <If when={props.label !== undefined}>
        <Text
          style={{ numberOfLines: 1, textAlignVertical: "center" }}
          class={`truncate text-(length:--type-xs) font-medium leading-tight ${tone().text}`}
        >
          {props.label}
        </Text>
      </If>
      {props.children}
    </View>
  );
}

export interface OverlayBrightnessSliderProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label: string;
  mode?: "simple" | "hardware" | "software";
  transitioning?: boolean;
  transitionTarget?: number;
  disabled?: boolean;
  testID?: string;
}

export function OverlayBrightnessSlider(props: OverlayBrightnessSliderProps) {
  const extractNumber = (val: number | [number, number]): number =>
    Array.isArray(val) ? val[0] : val;

  return (
    <View
      testID={props.testID}
      class={`w-full gap-[8px] ${props.disabled ? "opacity-35" : ""}`}
    >
      <View class="flex-row items-center justify-center gap-[10px]">
        <Text class="text-[22px] leading-[28px] font-medium text-foreground">
          {props.label}
        </Text>
        <Text class="text-[22px] leading-[28px] font-medium tabular-nums text-foreground/80">
          {`${Math.round(props.value)}%`}
        </Text>
        <If when={props.transitioning && props.transitionTarget !== undefined}>
          <View class="flex-row items-center gap-[4px]">
            <OverlayIcon name="arrow-right" size={16} tone="overlay-active" />
            <Text class="text-[18px] leading-[24px] font-medium tabular-nums text-overlay-active">
              {`${Math.round(props.transitionTarget!)}%`}
            </Text>
          </View>
        </If>
      </View>
      <Slider
        value={props.value}
        min={props.min ?? 5}
        max={props.max ?? 100}
        step={props.step ?? 1}
        tone="overlay-active"
        disabled={props.disabled}
        accessibilityLabel={props.label}
        onChange={(event) => props.onChange(extractNumber(event.value))}
      />
    </View>
  );
}

export interface OverlayColorTempSliderProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label: string;
  transitioning?: boolean;
  transitionTarget?: number;
  disabled?: boolean;
  testID?: string;
}

const CCT_SNAP_VALUE = 6600;
const CCT_SNAP_DISTANCE = 400;

export function OverlayColorTempSlider(props: OverlayColorTempSliderProps) {
  const extractNumber = (val: number | [number, number]): number =>
    Array.isArray(val) ? val[0] : val;

  const handleChange = (raw: number | [number, number]) => {
    const next = extractNumber(raw);
    const snapped = Math.abs(next - CCT_SNAP_VALUE) <= CCT_SNAP_DISTANCE ? CCT_SNAP_VALUE : next;
    props.onChange(snapped);
  };

  return (
    <View
      testID={props.testID}
      class={`w-full gap-[8px] ${props.disabled ? "opacity-35" : ""}`}
    >
      <View class="flex-row items-center justify-center gap-[10px]">
        <Text class="text-[22px] leading-[28px] font-medium text-foreground">
          {props.label}
        </Text>
        <Text class="text-[22px] leading-[28px] font-medium tabular-nums text-foreground/80">
          {`${Math.round(props.value)}K`}
        </Text>
        <If when={props.transitioning && props.transitionTarget !== undefined}>
          <View class="flex-row items-center gap-[4px]">
            <OverlayIcon name="arrow-right" size={16} tone="overlay-active" />
            <Text class="text-[18px] leading-[24px] font-medium tabular-nums text-overlay-active">
              {`${Math.round(props.transitionTarget!)}K`}
            </Text>
          </View>
        </If>
      </View>
      <Slider
        value={props.value}
        min={props.min ?? 1000}
        max={props.max ?? 10000}
        step={props.step ?? 50}
        tone="overlay-active"
        disabled={props.disabled}
        accessibilityLabel={props.label}
        onChange={(event) => handleChange(event.value)}
      />
    </View>
  );
}
