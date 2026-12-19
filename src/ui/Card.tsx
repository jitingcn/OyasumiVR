import { Scroll, split, Text, View, type JSX, type ScrollProps, type TextProps, type ViewProps } from "nsh";
import { t } from "../i18n";
import { IconButton } from "./Button";
import { Icon, type IconName, type IconTone } from "./Icon";
import { Tooltip } from "./Overlays";

export type CardVariant = "default" | "elevated" | "muted" | "inset" | "interactive" | "overlay";
export type CardPadding = "none" | "sm" | "md" | "lg";

const cardVariants = {
  default: "rounded-(--radius) bg-surface-1 text-card-foreground",
  elevated: "rounded-(--radius) bg-surface-2 text-card-foreground shadow-sm",
  muted: "rounded-(--radius) bg-surface-0 text-foreground",
  inset: "rounded-(--radius) bg-surface-0 text-foreground",
  interactive:
    "rounded-(--radius) bg-surface-1 text-card-foreground hover:bg-surface-2 transition-[color,background-color,border-color,opacity,transform] duration-150 ease-out motion-reduce:transition-none",
  overlay: "rounded-(--radius) bg-overlay-card text-card-foreground",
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

/** Borderless recessed surface card container using `theme.json` semantic tokens. */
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
    <Text {...rest} role="header" class={`font-normal text-(length:--type-lg) text-card-foreground ${own.class ?? ""}`}>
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
    <View {...rest} class={`flex-row flex-wrap items-center justify-end gap-2 border-t border-surface-3/60 pt-3 ${own.class ?? ""}`}>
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
  scrollProps?: Pick<ScrollProps, "ref" | "onLayout" | "onScroll">;
  padded?: boolean;
  surface?: PaneSurface;
  title?: string;
  titleNode?: JSX.Element;
  headerEnd?: JSX.Element;
  tabs?: JSX.Element;
  fullWidth?: boolean;
  bleed?: boolean;
  contentClass?: string;
};

/** Floating OyasumiVR `.pane` container (`surface-2`) with fixed header, optional full-bleed tabs, and scrolling. */
export function Pane(props: PaneProps) {
  const [own, rest] = split(props, [
    "scrollable",
    "scrollProps",
    "padded",
    "surface",
    "title",
    "titleNode",
    "headerEnd",
    "tabs",
    "fullWidth",
    "bleed",
    "class",
    "contentClass",
    "children",
  ]);
  const surfaceClass = () => paneSurfaces[own.surface ?? "surface-2"];
  const radiusClass = () => (own.bleed ? "" : "rounded-(--radius)");
  const padClass = () => (own.padded === false || own.bleed ? "" : "p-6 gap-5");
  const hasHeader = () =>
    own.title !== undefined || own.titleNode !== undefined || own.headerEnd !== undefined;

  return (
    <View
      {...rest}
      class={`flex-1 min-h-0 ${surfaceClass()} ${radiusClass()} overflow-hidden ${own.class ?? ""}`}
    >
      <If when={hasHeader()}>
        <View class="min-h-[52px] shrink-0 flex-row items-center justify-between gap-3 border-b border-surface-3 px-5 py-3">
          <If
            when={own.titleNode !== undefined}
            else={
              <If when={own.title !== undefined}>
                <Text
                  role="header"
                  class="min-w-0 flex-1 truncate text-(length:--type-xl) font-medium text-foreground"
                >
                  {own.title}
                </Text>
              </If>
            }
          >
            <View class="min-w-0 flex-1 flex-row items-center gap-2">{own.titleNode}</View>
          </If>
          <If when={own.headerEnd !== undefined}>
            <View class="shrink-0 flex-row items-center gap-2">{own.headerEnd}</View>
          </If>
        </View>
      </If>
      <If when={own.tabs !== undefined}>
        <View class="shrink-0">{own.tabs}</View>
      </If>
      <If
        when={own.scrollable}
        else={
          <View class={`min-h-0 flex-1 ${padClass()} ${own.contentClass ?? ""}`}>
            {own.children}
          </View>
        }
      >
        <Scroll {...own.scrollProps} class="flex-1 min-h-0" contentClass="w-full items-center">
          <View
            class={`w-full ${own.fullWidth ? "" : "max-w-[960px] mx-auto"} ${padClass()} ${own.contentClass ?? ""}`}
          >
            {own.children}
          </View>
        </Scroll>
      </If>
    </View>
  );
}

export interface SettingCategoryProps {
  title?: string;
  description?: string;
  headerEnd?: JSX.Element;
  disabled?: boolean;
  children?: JSX.Element;
  testID?: string;
  class?: string;
}

/** Upstream OyasumiVR `.setting-category` pairing an outer heading/description with recessed settings rows. */
export function SettingCategory(props: SettingCategoryProps) {
  return (
    <View
      testID={props.testID}
      class={`gap-2.5 ${props.disabled ? "opacity-50" : ""} ${props.class ?? ""}`}
    >
      <If when={props.title !== undefined || props.headerEnd !== undefined}>
        <View class="flex-row items-center justify-between gap-3">
          <If when={props.title !== undefined}>
            <Text role="header" class="text-(length:--type-lg) font-normal text-foreground">
              {props.title}
            </Text>
          </If>
          <If when={props.headerEnd !== undefined}>
            <View class="shrink-0 flex-row items-center gap-2">{props.headerEnd}</View>
          </If>
        </View>
      </If>
      <If when={props.description !== undefined}>
        <Text class="text-(length:--type-sm) text-muted-foreground">{props.description}</Text>
      </If>
      {props.children}
    </View>
  );
}

export interface SettingListProps {
  disabled?: boolean;
  children?: JSX.Element;
  testID?: string;
  class?: string;
}

/** Upstream OyasumiVR `.settings` recessed container (`surface-1`) holding `SettingRow` and `SettingRowGroup` items. */
export function SettingList(props: SettingListProps) {
  return (
    <View
      testID={props.testID}
      class={`rounded-(--radius) bg-surface-1 overflow-hidden ${props.disabled ? "opacity-50" : ""} ${props.class ?? ""}`}
    >
      {props.children}
    </View>
  );
}

export interface SettingRowGroupProps {
  children?: JSX.Element;
  testID?: string;
  class?: string;
}

/** Upstream OyasumiVR `.setting-row-group` indented recessed sub-settings surface (`surface-0`). */
export function SettingRowGroup(props: SettingRowGroupProps) {
  return (
    <View
      testID={props.testID}
      class={`ml-6 rounded-l-(--radius) bg-surface-0 overflow-hidden ${props.class ?? ""}`}
    >
      {props.children}
    </View>
  );
}

export interface SectionHeaderProps {
  title: string;
  description?: string;
  icon?: IconName;
  iconTone?: IconTone;
  showIcon?: boolean;
  badge?: JSX.Element;
  actions?: JSX.Element;
  testID?: string;
  class?: string;
}

/** Clean `.pane-title` section header with bottom border and optional description, badge, and actions. */
export function SectionHeader(props: SectionHeaderProps) {
  return (
    <View
      testID={props.testID}
      class={`flex-row items-start justify-between gap-4 pb-3 border-b border-surface-3 ${props.class ?? ""}`}
    >
      <View class="min-w-0 flex-1 gap-1">
        <View class="flex-row items-center gap-2">
          <If when={props.showIcon === true && props.icon !== undefined}>
            <Icon name={props.icon!} size={18} tone={props.iconTone ?? "primary"} />
          </If>
          <Text role="header" class="text-(length:--type-xl) font-normal text-foreground">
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
  showIcon?: boolean;
  leading?: JSX.Element;
  experimental?: boolean;
  globalSetting?: boolean;
  stackedAction?: boolean;
  onResetDefault?: () => void;
  resetDefaultLabel?: string;
  disabled?: boolean;
  compact?: boolean;
  bottom?: JSX.Element;
  children?: JSX.Element;
  testID?: string;
  class?: string;
}

/** Compact OyasumiVR `.setting-row` pairing a label/description with a trailing control. */
export function SettingRow(props: SettingRowProps) {
  return (
    <View
      testID={props.testID}
      class={`gap-2 ${props.compact ? "py-2 px-4" : "py-3 px-4"} ${props.disabled ? "opacity-50" : ""} ${props.class ?? ""}`}
    >
      <View class="flex-row items-center justify-between gap-4">
        <View class="min-w-0 flex-1 flex-row items-center gap-3">
          <If when={props.leading !== undefined}>
            <View class="shrink-0">{props.leading}</View>
          </If>
          <If when={props.leading === undefined && props.showIcon === true && props.icon !== undefined}>
            <View class="shrink-0">
              <Icon name={props.icon!} size={18} tone={props.iconTone ?? "muted-foreground"} />
            </View>
          </If>
          <View class="min-w-0 flex-1 gap-0.5">
            <View class="flex-row items-center gap-1.5">
              <Text class="text-(length:--type-sm) font-normal text-foreground">{props.title}</Text>
              <If when={props.experimental === true}>
                <View tooltip={<Tooltip placement="top" label="Experimental" />}>
                  <Icon name="warning" size={13} mono tone="warning" />
                </View>
              </If>
              <If when={props.globalSetting === true}>
                <View tooltip={<Tooltip placement="top" label={t("shared.common.globalSetting")} />}>
                  <Icon name="globe" size={13} mono tone="muted-foreground" />
                </View>
              </If>
              <If when={props.onResetDefault !== undefined}>
                <IconButton
                  icon="undo"
                  size="sm"
                  variant="ghost"
                  accessibilityLabel={props.resetDefaultLabel ?? t("shared.common.resetToDefault")}
                  onPress={props.onResetDefault}
                />
              </If>
            </View>
            <If when={props.description !== undefined}>
              <Text class="text-(length:--type-xs) text-muted-foreground">{props.description}</Text>
            </If>
          </View>
        </View>
        <If when={props.children !== undefined}>
          <View
            class={`shrink-0 ${
              props.stackedAction ? "flex-col items-end gap-1" : "flex-row items-center gap-2"
            }`}
          >
            {props.children}
          </View>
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

/** Subtle hairline separator for horizontal sections or vertical toolbars. */
export function Divider(props: DividerProps) {
  return (
    <If
      when={props.axis === "vertical"}
      else={
        <If
          when={props.label !== undefined}
          else={<View testID={props.testID} class={`h-px w-full bg-surface-3/40 ${props.class ?? ""}`} />}
        >
          <View testID={props.testID} class={`flex-row items-center gap-3 ${props.class ?? ""}`}>
            <View class="h-px flex-1 bg-surface-3/40" />
            <Text class="text-(length:--type-xs) font-medium text-muted-foreground">{props.label}</Text>
            <View class="h-px flex-1 bg-surface-3/40" />
          </View>
        </If>
      }
    >
      <View testID={props.testID} class={`w-px self-stretch bg-surface-3/40 ${props.class ?? ""}`} />
    </If>
  );
}
