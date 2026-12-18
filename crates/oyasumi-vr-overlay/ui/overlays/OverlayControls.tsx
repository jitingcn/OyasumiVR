import { Image, split, Text, View, type JSX } from "nsh";
import { Button as BaseButton, type ButtonProps as BaseButtonProps } from "nsh/base";
import { Slider, type SliderTone } from "../../../../src/ui/Controls";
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
  | "arrow-right"
  | "battery"
  | "battery-charging"
  | "bed"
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
  const sliderTone = (): SliderTone => (props.mode === "hardware" ? "overlay-active" : "primary");
  const extractNumber = (val: number | [number, number]): number =>
    Array.isArray(val) ? val[0] : val;

  return (
    <View testID={props.testID} class="gap-1.5">
      <View class="flex-row items-center justify-between gap-2">
        <View class="flex-row items-center gap-2 min-w-0">
          <OverlayIcon
            name="sun"
            size={15}
            tone={props.mode === "hardware" ? "overlay-active" : "primary"}
          />
          <Text class="truncate text-(length:--type-sm) font-medium text-foreground">
            {props.label}
          </Text>
        </View>
        <View class="flex-row items-center gap-1.5 shrink-0">
          <Text class="font-mono text-(length:--type-sm) tabular-nums text-foreground">
            {`${Math.round(props.value)}%`}
          </Text>
          <If when={props.transitioning && props.transitionTarget !== undefined}>
            <View class="flex-row items-center gap-1">
              <OverlayIcon name="arrow-right" size={12} tone="muted-foreground" />
              <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                {`${Math.round(props.transitionTarget!)}%`}
              </Text>
            </View>
          </If>
        </View>
      </View>
      <Slider
        value={props.value}
        min={props.min ?? 5}
        max={props.max ?? 100}
        step={props.step ?? 1}
        tone={sliderTone()}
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

export function OverlayColorTempSlider(props: OverlayColorTempSliderProps) {
  const extractNumber = (val: number | [number, number]): number =>
    Array.isArray(val) ? val[0] : val;
  const cctTone = (): SliderTone => {
    if (props.value <= 4000) return "warning";
    if (props.value >= 7000) return "info";
    return "primary";
  };

  return (
    <View testID={props.testID} class="gap-1.5">
      <View class="flex-row items-center justify-between gap-2">
        <View class="flex-row items-center gap-2 min-w-0">
          <OverlayIcon
            name="thermometer"
            size={15}
            tone={props.value <= 4000 ? "warning" : props.value >= 7000 ? "vrc-blue" : "primary"}
          />
          <Text class="truncate text-(length:--type-sm) font-medium text-foreground">
            {props.label}
          </Text>
        </View>
        <View class="flex-row items-center gap-1.5 shrink-0">
          <Text class="font-mono text-(length:--type-sm) tabular-nums text-foreground">
            {`${Math.round(props.value)}K`}
          </Text>
          <If when={props.transitioning && props.transitionTarget !== undefined}>
            <View class="flex-row items-center gap-1">
              <OverlayIcon name="arrow-right" size={12} tone="muted-foreground" />
              <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                {`${Math.round(props.transitionTarget!)}K`}
              </Text>
            </View>
          </If>
        </View>
      </View>
      <View class="flex-row items-center gap-2">
        <View class="size-2.5 shrink-0 rounded-full bg-warning" />
        <View class="min-w-0 flex-1">
          <Slider
            value={props.value}
            min={props.min ?? 1000}
            max={props.max ?? 10000}
            step={props.step ?? 50}
            tone={cctTone()}
            disabled={props.disabled}
            accessibilityLabel={props.label}
            onChange={(event) => props.onChange(extractNumber(event.value))}
          />
        </View>
        <View class="size-2.5 shrink-0 rounded-full bg-info" />
      </View>
    </View>
  );
}
