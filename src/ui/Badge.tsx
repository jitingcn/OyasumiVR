import { Text, View, type JSX } from "nsh";
import { hasTranslation, t } from "../i18n";
import { Icon, type IconName, type IconTone } from "./Icon";
import { iconSize, type ControlSize } from "./styles";

export type BadgeTone =
  | "default"
  | "primary"
  | "secondary"
  | "info"
  | "success"
  | "warning"
  | "destructive"
  | "vrc-blue"
  | "vrc-green"
  | "vrc-orange"
  | "vrc-red"
  | "overlay-active";

const badgeTones = {
  default: { container: "bg-surface-3 border border-border", text: "text-foreground", icon: "foreground" },
  primary: { container: "bg-primary/20 border border-primary/40", text: "text-primary", icon: "primary" },
  secondary: { container: "bg-secondary border border-border", text: "text-secondary-foreground", icon: "secondary-foreground" },
  info: { container: "bg-info/20 border border-info/40", text: "text-foreground", icon: "info" },
  success: { container: "bg-success/20 border border-success/40", text: "text-foreground", icon: "success" },
  warning: { container: "bg-warning/20 border border-warning/40", text: "text-foreground", icon: "warning" },
  destructive: { container: "bg-destructive/20 border border-destructive/40", text: "text-foreground", icon: "destructive" },
  "vrc-blue": { container: "bg-vrc-blue/20 border border-vrc-blue/40", text: "text-foreground", icon: "vrc-blue" },
  "vrc-green": { container: "bg-vrc-green/20 border border-vrc-green/40", text: "text-foreground", icon: "vrc-green" },
  "vrc-orange": { container: "bg-vrc-orange/20 border border-vrc-orange/40", text: "text-foreground", icon: "vrc-orange" },
  "vrc-red": { container: "bg-vrc-red/20 border border-vrc-red/40", text: "text-foreground", icon: "vrc-red" },
  "overlay-active": { container: "bg-overlay-active/20 border border-overlay-active/40", text: "text-foreground", icon: "overlay-active" },
} satisfies Record<BadgeTone, { container: string; text: string; icon: IconTone }>;

export interface BadgeProps {
  label?: string;
  tone?: BadgeTone;
  icon?: IconName;
  size?: "sm" | "md";
  pill?: boolean;
  children?: JSX.Element;
  testID?: string;
  class?: string;
  textClass?: string;
}

/** Semantic status badge using compact 3px corners by default (`pill` for capsule badges). */
export function Badge(props: BadgeProps) {
  const tone = () => badgeTones[props.tone ?? "default"];
  const isSm = () => (props.size ?? "md") === "sm";

  return (
    <View
      testID={props.testID}
      class={`flex-row items-center justify-center gap-1.5 self-start ${props.pill ? "rounded-full" : "rounded-sm"} ${isSm() ? "min-h-5 px-2 py-0.5" : "min-h-6 px-2.5 py-0.5"} ${tone().container} ${props.class ?? ""}`}
    >
      <If when={props.icon !== undefined}>
        <Icon name={props.icon!} size={isSm() ? 11 : 12} tone={tone().icon} />
      </If>
      <If when={props.label !== undefined}>
        <Text
          style={{ numberOfLines: 1, textAlignVertical: "center" }}
          class={`truncate text-(length:--type-xs) font-medium leading-tight ${tone().text} ${props.textClass ?? ""}`}
        >
          {props.label}
        </Text>
      </If>
      {props.children}
    </View>
  );
}

export type StatusDotKind =
  | "online"
  | "busy"
  | "ask-me"
  | "join-me"
  | "offline"
  | "active"
  | "sleeping"
  | "success"
  | "warning"
  | "destructive"
  | "info"
  | "muted";

const statusDotColors = {
  online: "bg-vrc-green",
  busy: "bg-vrc-red",
  "ask-me": "bg-vrc-orange",
  "join-me": "bg-vrc-blue",
  offline: "bg-muted-foreground",
  active: "bg-overlay-active",
  sleeping: "bg-primary",
  success: "bg-success",
  warning: "bg-warning",
  destructive: "bg-destructive",
  info: "bg-info",
  muted: "bg-muted-foreground",
} satisfies Record<StatusDotKind, string>;

const statusDotSizes = {
  sm: "size-2",
  md: "size-2.5",
  lg: "size-3",
} satisfies Record<ControlSize, string>;

export interface StatusDotProps {
  status: StatusDotKind;
  size?: ControlSize;
  pulse?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}

/** Semantic status dot supporting VRChat, sleep mode, and connection states. */
export function StatusDot(props: StatusDotProps) {
  return (
    <View
      testID={props.testID}
      accessible={props.accessibilityLabel !== undefined}
      accessibilityLabel={props.accessibilityLabel}
      role={props.accessibilityLabel !== undefined ? "status" : "none"}
      class={`shrink-0 rounded-full ${statusDotSizes[props.size ?? "md"]} ${statusDotColors[props.status]} ${props.pulse ? "motion-safe:animate-pulse" : ""} ${props.class ?? ""}`}
    />
  );
}

export type AlertTone = "default" | "info" | "warning" | "success" | "destructive";

const alertStyles = {
  default: {
    container: "border-border bg-surface-2",
    icon: "info" as IconName,
    iconTone: "foreground" as IconTone,
  },
  info: {
    container: "border-info/50 bg-info/15",
    icon: "info" as IconName,
    iconTone: "info" as IconTone,
  },
  warning: {
    container: "border-warning/50 bg-warning/15",
    icon: "alert-triangle" as IconName,
    iconTone: "warning" as IconTone,
  },
  success: {
    container: "border-success/50 bg-success/15",
    icon: "check-circle" as IconName,
    iconTone: "success" as IconTone,
  },
  destructive: {
    container: "border-destructive/50 bg-destructive/15",
    icon: "alert-circle" as IconName,
    iconTone: "destructive" as IconTone,
  },
} satisfies Record<AlertTone, { container: string; icon: IconName; iconTone: IconTone }>;

export interface AlertProps {
  tone?: AlertTone;
  title?: string;
  description?: string;
  icon?: IconName;
  action?: JSX.Element;
  children?: JSX.Element;
  testID?: string;
  class?: string;
}

/** Inline notification banner with semantic tone, icon, and optional action. */
export function Alert(props: AlertProps) {
  const style = () => alertStyles[props.tone ?? "info"];

  return (
    <View
      testID={props.testID}
      role={props.tone === "destructive" || props.tone === "warning" ? "alert" : "status"}
      class={`flex-row items-start gap-3 rounded-(--radius) border p-3 ${style().container} ${props.class ?? ""}`}
    >
      <View class="mt-0.5 shrink-0">
        <Icon name={props.icon ?? style().icon} size={18} tone={style().iconTone} />
      </View>
      <View class="min-w-0 flex-1 gap-1">
        <If when={props.title !== undefined}>
          <Text class="text-(length:--type-sm) font-semibold text-foreground">{props.title}</Text>
        </If>
        <If when={props.description !== undefined}>
          <Text class="text-(length:--type-sm) text-muted-foreground">{props.description}</Text>
        </If>
        {props.children}
      </View>
      <If when={props.action !== undefined}>
        <View class="shrink-0 self-center">{props.action}</View>
      </If>
    </View>
  );
}

export interface SpinnerProps {
  size?: ControlSize | number;
  tone?: IconTone;
  label?: string;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}

/** Animated loading spinner using the vector `loader` icon. */
export function Spinner(props: SpinnerProps) {
  const pxSize = () => (typeof props.size === "number" ? props.size : iconSize[props.size ?? "md"]);

  return (
    <View
      testID={props.testID}
      role="status"
      accessibilityLabel={
        props.accessibilityLabel ??
        props.label ??
        (hasTranslation("shared.common.loading") ? t("shared.common.loading") : undefined)
      }
      class={`flex-row items-center gap-2 ${props.class ?? ""}`}
    >
      <Icon
        name="loader"
        size={pxSize()}
        tone={props.tone ?? "primary"}
        class="motion-safe:animate-spin"
      />
      <If when={props.label !== undefined}>
        <Text class="text-(length:--type-sm) text-muted-foreground">{props.label}</Text>
      </If>
    </View>
  );
}

export interface EmptyStateProps {
  icon?: IconName;
  title: string;
  description?: string;
  action?: JSX.Element;
  children?: JSX.Element;
  testID?: string;
  class?: string;
}

/** Centered empty-state placeholder for lists, tables, and panels. */
export function EmptyState(props: EmptyStateProps) {
  return (
    <View
      testID={props.testID}
      class={`items-center justify-center gap-3 rounded-(--radius) bg-surface-1 px-6 py-10 ${props.class ?? ""}`}
    >
      <If when={props.icon !== undefined}>
        <View class="size-11 items-center justify-center rounded-full bg-surface-3">
          <Icon name={props.icon!} size={22} tone="muted-foreground" />
        </View>
      </If>
      <View class="items-center gap-1">
        <Text class="text-center text-(length:--type-base) font-semibold text-foreground">{props.title}</Text>
        <If when={props.description !== undefined}>
          <Text class="max-w-sm text-center text-(length:--type-sm) text-muted-foreground">{props.description}</Text>
        </If>
      </View>
      <If when={props.action !== undefined}>
        <View class="pt-1">{props.action}</View>
      </If>
      {props.children}
    </View>
  );
}
