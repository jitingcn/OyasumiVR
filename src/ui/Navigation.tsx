import { split, Text, View } from "nsh";
import {
  Accordion as BaseAccordion,
  AccordionHeader as BaseAccordionHeader,
  AccordionItem as BaseAccordionItem,
  AccordionPanel as BaseAccordionPanel,
  AccordionTrigger as BaseAccordionTrigger,
  Tab as BaseTab,
  Tabs as BaseTabs,
  Toggle as BaseToggle,
  ToggleGroup as BaseToggleGroup,
  type AccordionItemProps as BaseAccordionItemProps,
  type AccordionProps as BaseAccordionProps,
  type TabsProps as BaseTabsProps,
  type ToggleGroupProps as BaseToggleGroupProps,
} from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { controlMotion, controlSize, focusRing, iconSize, pressScale, revealSpring, type ControlSize } from "./styles";

export interface TabOption<T extends string = string> {
  value: T;
  label: string;
  icon?: IconName;
  badge?: string | number;
  disabled?: boolean;
}

export type TabsVariant = "pill" | "underline";

export type TabsProps<T extends string = string> = Omit<
  BaseTabsProps,
  "children" | "indicatorClass" | "indicatorStyle"
> & {
  options: readonly TabOption<T>[];
  value: T;
  onChange: (event: { value: T }) => void;
  variant?: TabsVariant;
  size?: ControlSize;
  fullWidth?: boolean;
};

/** Controlled tab list wrapping `nsh/base` `Tabs` and `Tab` with animated indicator. */
export function Tabs<T extends string = string>(props: TabsProps<T>) {
  const [own, rest] = split(props, ["orientation"]);
  return (
    <If when={own.orientation === "vertical"} else={<TabsOnAxis {...rest} orientation="horizontal" />}>
      <TabsOnAxis {...rest} orientation="vertical" />
    </If>
  );
}

function TabsOnAxis<T extends string>(props: TabsProps<T> & { orientation: "horizontal" | "vertical" }) {
  const [own, rest] = split(props, ["class", "options", "value", "onChange", "variant", "size", "fullWidth", "orientation"]);
  const vertical = own.orientation === "vertical";
  const isUnderline = () => own.variant === "underline";

  return (
    <BaseTabs
      {...rest}
      orientation={own.orientation}
      class={`${vertical ? "flex-col" : "flex-row"} ${own.fullWidth ? "w-full" : "self-start"} ${
        isUnderline()
          ? "gap-1 border-b border-border pb-0.5"
          : "gap-1 rounded-(--radius) bg-surface-1 border border-border p-1"
      } ${own.class ?? ""}`}
      indicatorClass={
        isUnderline()
          ? vertical
            ? "left-0 w-0.5 rounded-full bg-primary"
            : "bottom-0 h-0.5 rounded-full bg-primary"
          : vertical
            ? "inset-x-1 rounded-(--radius) bg-card shadow-xs"
            : "inset-y-1 rounded-(--radius) bg-card shadow-xs"
      }
    >
      <Each of={own.options} key={(option) => option.value}>
        {(option) => (
          <BaseTab
            selected={own.value === option().value}
            disabled={option().disabled}
            accessibilityLabel={option().label}
            onPress={() => own.onChange({ value: option().value })}
            class={`group flex-row items-center justify-center gap-1.5 rounded-(--radius) ${own.fullWidth ? "flex-1" : ""} hover:bg-accent/60 active:opacity-80 disabled:opacity-50 ${focusRing} ${controlMotion} ${controlSize[own.size ?? "md"]}`}
          >
            <If when={option().icon !== undefined}>
              <Icon
                name={option().icon!}
                size={iconSize[own.size ?? "md"]}
                tone={own.value === option().value ? "primary" : "muted-foreground"}
              />
            </If>
            <Text class="font-medium text-muted-foreground group-selected:text-foreground">
              {option().label}
            </Text>
            <If when={option().badge !== undefined}>
              <View class="rounded-full bg-surface-3 px-1.5 py-0.5">
                <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                  {String(option().badge)}
                </Text>
              </View>
            </If>
          </BaseTab>
        )}
      </Each>
    </BaseTabs>
  );
}

const disclosureTrigger = `flex-row items-center justify-between gap-3 rounded-(--radius) font-medium text-foreground hover:bg-accent/60 active:opacity-80 disabled:opacity-50 ${controlSize.md} ${focusRing} ${controlMotion}`;

export type AccordionProps = BaseAccordionProps;

/** Disclosure stack wrapping `nsh/base` `Accordion`. */
export function Accordion(props: AccordionProps) {
  const [own, rest] = split(props, ["class", "children"]);
  return (
    <BaseAccordion {...rest} class={`gap-1 ${own.class ?? ""}`}>
      {own.children}
    </BaseAccordion>
  );
}

export type AccordionItemProps = BaseAccordionItemProps & {
  label: string;
  description?: string;
  icon?: IconName;
  headingLevel?: number;
  keepMounted?: boolean;
};

/** Expandable accordion section with spring reveal animation. */
export function AccordionItem(props: AccordionItemProps) {
  const [own, rest] = split(props, ["class", "label", "description", "icon", "headingLevel", "keepMounted", "children"]);

  return (
    <BaseAccordionItem
      {...rest}
      class={`rounded-(--radius) border border-border bg-card overflow-hidden ${own.class ?? ""}`}
    >
      <BaseAccordionHeader level={own.headingLevel}>
        <BaseAccordionTrigger accessibilityLabel={own.label} class={`group w-full px-4 py-3 ${disclosureTrigger}`}>
          <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
            <If when={own.icon !== undefined}>
              <Icon name={own.icon!} size={16} tone="muted-foreground" />
            </If>
            <View class="min-w-0 flex-1 gap-0.5">
              <Text class="text-(length:--type-sm) font-semibold text-foreground">{own.label}</Text>
              <If when={own.description !== undefined}>
                <Text class="text-(length:--type-xs) text-muted-foreground">{own.description}</Text>
              </If>
            </View>
          </View>
          <Icon
            name="chevron-down"
            size={16}
            tone="muted-foreground"
            class={`${controlMotion} group-aria-expanded:rotate-180`}
          />
        </BaseAccordionTrigger>
      </BaseAccordionHeader>
      <BaseAccordionPanel reveal revealSpring={revealSpring} keepMounted={own.keepMounted} accessibilityLabel={own.label}>
        <View class="gap-2 border-t border-border px-4 py-3 text-foreground">{own.children}</View>
      </BaseAccordionPanel>
    </BaseAccordionItem>
  );
}

export interface SegmentedOption<T extends string = string> {
  value: T;
  label: string;
  icon?: IconName;
  disabled?: boolean;
}

export type SegmentedControlProps<T extends string = string> = Omit<BaseToggleGroupProps, "children"> & {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (event: { value: T }) => void;
  size?: ControlSize;
  fullWidth?: boolean;
};

/** Single-select segmented control wrapping `nsh/base` `ToggleGroup` and `Toggle`. */
export function SegmentedControl<T extends string = string>(props: SegmentedControlProps<T>) {
  const [own, rest] = split(props, ["options", "value", "onChange", "size", "fullWidth", "class", "axis"]);

  return (
    <BaseToggleGroup
      {...rest}
      axis={own.axis ?? "horizontal"}
      class={`flex-row items-center gap-1 rounded-(--radius) border border-border bg-surface-1 p-1 ${own.fullWidth ? "w-full" : "self-start"} ${own.class ?? ""}`}
    >
      <Each of={own.options} key={(option) => option.value}>
        {(option) => (
          <BaseToggle
            pressed={own.value === option().value}
            disabled={option().disabled}
            accessibilityLabel={option().label}
            onChange={() => own.onChange({ value: option().value })}
            class={`group flex-row items-center justify-center gap-1.5 rounded-(--radius) ${own.fullWidth ? "flex-1" : ""} text-muted-foreground hover:bg-accent/60 hover:text-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:opacity-95 disabled:opacity-50 ${focusRing} ${controlMotion} ${pressScale} ${controlSize[own.size ?? "sm"]}`}
          >
            <If when={option().icon !== undefined}>
              <Icon
                name={option().icon!}
                size={iconSize[own.size ?? "sm"]}
                tone={own.value === option().value ? "primary-foreground" : "muted-foreground"}
              />
            </If>
            <Text class="font-medium text-muted-foreground group-aria-pressed:text-primary-foreground">
              {option().label}
            </Text>
          </BaseToggle>
        )}
      </Each>
    </BaseToggleGroup>
  );
}
