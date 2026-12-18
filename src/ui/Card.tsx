import { Scroll, split, Text, View, type JSX, type TextProps, type ViewProps } from "nsh";
import { Icon, type IconName, type IconTone } from "./Icon";

export type CardVariant = "default" | "elevated" | "inset" | "interactive" | "overlay";
export type CardPadding = "none" | "sm" | "md" | "lg";

const cardVariants = {
  default: "rounded-(--radius) border border-border bg-card text-card-foreground",
  elevated: "rounded-(--radius) border border-border bg-surface-2 text-card-foreground shadow-sm",
  inset: "rounded-(--radius) border border-border bg-surface-0 text-foreground",
  interactive:
    "rounded-(--radius) border border-border bg-card text-card-foreground hover:bg-surface-2 transition-[color,opacity,transform] duration-120 ease-out motion-reduce:transition-none",
  overlay: "rounded-(--radius) border border-border bg-overlay-card text-card-foreground",
} satisfies Record<CardVariant, string>;

const cardPadding = {
  none: "",
  sm: "p-3 gap-2",
  md: "p-4 gap-3",
  lg: "p-5 gap-4",
} satisfies Record<CardPadding, string>;

export type CardProps = ViewProps & {
  variant?: CardVariant;
  padding?: CardPadding;
};

/** Surface card container using `theme.json` semantic tokens. */
export function Card(props: CardProps) {
  const [own, rest] = split(props, ["variant", "padding", "class", "children"]);
  return (
    <View
      {...rest}
      class={`${cardVariants[own.variant ?? "default"]} ${cardPadding[own.padding ?? "md"]} ${own.class ?? ""}`}
    >
      {own.children}
    </View>
  );
}

export function CardHeader(props: ViewProps) {
  const [own, rest] = split(props, ["class", "children"]);
  return (
    <View {...rest} class={`gap-1 ${own.class ?? ""}`}>
      {own.children}
    </View>
  );
}

export function CardTitle(props: TextProps) {
  const [own, rest] = split(props, ["class", "children"]);
  return (
    <Text {...rest} role="header" class={`font-semibold text-(length:--type-base) text-card-foreground ${own.class ?? ""}`}>
      {own.children}
    </Text>
  );
}

export function CardDescription(props: TextProps) {
  const [own, rest] = split(props, ["class", "children"]);
  return (
    <Text {...rest} class={`text-(length:--type-sm) text-muted-foreground ${own.class ?? ""}`}>
      {own.children}
    </Text>
  );
}

export function CardContent(props: ViewProps) {
  const [own, rest] = split(props, ["class", "children"]);
  return (
    <View {...rest} class={`gap-3 ${own.class ?? ""}`}>
      {own.children}
    </View>
  );
}

export function CardFooter(props: ViewProps) {
  const [own, rest] = split(props, ["class", "children"]);
  return (
    <View {...rest} class={`flex-row flex-wrap items-center justify-end gap-2 border-t border-border pt-3 ${own.class ?? ""}`}>
      {own.children}
    </View>
  );
}

export type PaneSurface = "background" | "surface-0" | "surface-1" | "surface-2";

const paneSurfaces = {
  background: "bg-background",
  "surface-0": "bg-surface-0",
  "surface-1": "bg-surface-1",
  "surface-2": "bg-surface-2",
} satisfies Record<PaneSurface, string>;

export type PaneProps = ViewProps & {
  scrollable?: boolean;
  padded?: boolean;
  surface?: PaneSurface;
  contentClass?: string;
};

/** Page or panel container with optional vertical scrolling. */
export function Pane(props: PaneProps) {
  const [own, rest] = split(props, ["scrollable", "padded", "surface", "class", "contentClass", "children"]);
  const surfaceClass = () => paneSurfaces[own.surface ?? "background"];
  const padClass = () => (own.padded === false ? "" : "p-6 gap-4");

  return (
    <If
      when={own.scrollable}
      else={
        <View {...rest} class={`flex-1 ${surfaceClass()} ${padClass()} ${own.class ?? ""}`}>
          {own.children}
        </View>
      }
    >
      <Scroll
        testID={rest.testID}
        class={`flex-1 ${surfaceClass()} ${own.class ?? ""}`}
        contentClass={`${padClass()} ${own.contentClass ?? ""}`}
      >
        {own.children}
      </Scroll>
    </If>
  );
}

export interface SectionHeaderProps {
  title: string;
  description?: string;
  icon?: IconName;
  iconTone?: IconTone;
  badge?: JSX.Element;
  actions?: JSX.Element;
  testID?: string;
  class?: string;
}

/** Section header with optional icon, description, badge, and trailing actions. */
export function SectionHeader(props: SectionHeaderProps) {
  return (
    <View testID={props.testID} class={`flex-row items-start justify-between gap-4 ${props.class ?? ""}`}>
      <View class="min-w-0 flex-1 gap-1">
        <View class="flex-row items-center gap-2">
          <If when={props.icon !== undefined}>
            <Icon name={props.icon!} size={18} tone={props.iconTone ?? "primary"} />
          </If>
          <Text role="header" class="text-(length:--type-lg) font-semibold text-foreground">
            {props.title}
          </Text>
          {props.badge}
        </View>
        <If when={props.description !== undefined}>
          <Text class="text-(length:--type-sm) text-muted-foreground">{props.description}</Text>
        </If>
      </View>
      <If when={props.actions !== undefined}>
        <View class="flex-row items-center gap-2 shrink-0">{props.actions}</View>
      </If>
    </View>
  );
}

export interface SettingRowProps {
  title: string;
  description?: string;
  icon?: IconName;
  iconTone?: IconTone;
  disabled?: boolean;
  compact?: boolean;
  bottom?: JSX.Element;
  children?: JSX.Element;
  testID?: string;
  class?: string;
}

/** Horizontal settings row pairing a label/description with a trailing control. */
export function SettingRow(props: SettingRowProps) {
  return (
    <View
      testID={props.testID}
      class={`gap-2 ${props.compact ? "py-2" : "py-3"} ${props.disabled ? "opacity-50" : ""} ${props.class ?? ""}`}
    >
      <View class="flex-row items-center justify-between gap-4">
        <View class="min-w-0 flex-1 flex-row items-start gap-3">
          <If when={props.icon !== undefined}>
            <View class="mt-0.5 shrink-0">
              <Icon name={props.icon!} size={18} tone={props.iconTone ?? "muted-foreground"} />
            </View>
          </If>
          <View class="min-w-0 flex-1 gap-0.5">
            <Text class="text-(length:--type-sm) font-medium text-foreground">{props.title}</Text>
            <If when={props.description !== undefined}>
              <Text class="text-(length:--type-xs) text-muted-foreground">{props.description}</Text>
            </If>
          </View>
        </View>
        <If when={props.children !== undefined}>
          <View class="shrink-0 flex-row items-center gap-2">{props.children}</View>
        </If>
      </View>
      <If when={props.bottom !== undefined}>
        <View class="pt-1">{props.bottom}</View>
      </If>
    </View>
  );
}

export interface DividerProps {
  axis?: "horizontal" | "vertical";
  label?: string;
  testID?: string;
  class?: string;
}

/** Hairline separator for horizontal sections or vertical toolbars. */
export function Divider(props: DividerProps) {
  return (
    <If
      when={props.axis === "vertical"}
      else={
        <If
          when={props.label !== undefined}
          else={<View testID={props.testID} class={`h-px w-full bg-border ${props.class ?? ""}`} />}
        >
          <View testID={props.testID} class={`flex-row items-center gap-3 ${props.class ?? ""}`}>
            <View class="h-px flex-1 bg-border" />
            <Text class="text-(length:--type-xs) font-medium text-muted-foreground">{props.label}</Text>
            <View class="h-px flex-1 bg-border" />
          </View>
        </If>
      }
    >
      <View testID={props.testID} class={`w-px self-stretch bg-border ${props.class ?? ""}`} />
    </If>
  );
}
