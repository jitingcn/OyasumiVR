import { split, Text, View } from "nsh";
import {
  Checkbox as BaseCheckbox,
  Radio as BaseRadio,
  RadioGroup as BaseRadioGroup,
  Slider as BaseSlider,
  Switch as BaseSwitch,
  type CheckboxProps as BaseCheckboxProps,
  type RadioGroupProps as BaseRadioGroupProps,
  type SliderProps as BaseSliderProps,
  type SliderValue,
  type SwitchProps as BaseSwitchProps,
} from "nsh/base";
import { Icon } from "./Icon";
import { controlMotion, controlSize, focusRing, type ControlSize } from "./styles";

const choiceClass = `flex-row items-center gap-2.5 self-start rounded-(--radius) text-foreground hover:bg-accent/60 active:opacity-80 disabled:opacity-50 ${focusRing} ${controlMotion}`;

export type SwitchProps = Omit<BaseSwitchProps, "trackClass" | "trackStyle" | "thumbClass" | "thumbStyle"> & {
  label?: string;
  description?: string;
  size?: ControlSize;
};

/** Styled toggle switch wrapping `nsh/base` `Switch` with visible track and thumb parts. */
export function Switch(props: SwitchProps) {
  const [own, rest] = split(props, ["class", "label", "description", "size", "children", "accessibilityLabel"]);

  return (
    <BaseSwitch
      {...rest}
      accessibilityLabel={own.accessibilityLabel ?? own.label}
      class={`${choiceClass} ${own.label !== undefined || own.children !== undefined ? controlSize[own.size ?? "md"] : "p-0.5"} ${own.class ?? ""}`}
      trackClass={`w-8 h-[18px] shrink-0 justify-center rounded-full border border-surface-4 bg-surface-3 p-[1px] ${controlMotion} checked:border-primary checked:bg-primary active:opacity-80`}
      thumbClass={`size-3.5 self-start rounded-full bg-primary-foreground checked:translate-x-3.5 rtl:checked:-translate-x-3.5 ${controlMotion}`}
    >
      <If when={own.label !== undefined || own.description !== undefined}>
        <View class="min-w-0 shrink gap-0.5">
          <If when={own.label !== undefined}>
            <Text class="text-(length:--type-sm) font-medium text-foreground">{own.label}</Text>
          </If>
          <If when={own.description !== undefined}>
            <Text class="text-(length:--type-xs) text-muted-foreground">{own.description}</Text>
          </If>
        </View>
      </If>
      {own.children}
    </BaseSwitch>
  );
}

export type CheckboxProps = Omit<BaseCheckboxProps, "indicator" | "indicatorClass" | "indicatorStyle"> & {
  label?: string;
  description?: string;
  size?: ControlSize;
};

/** Styled checkbox supporting checked, unchecked, and indeterminate states. */
export function Checkbox(props: CheckboxProps) {
  const [own, rest] = split(props, ["class", "label", "description", "size", "children", "accessibilityLabel"]);

  return (
    <BaseCheckbox
      {...rest}
      accessibilityLabel={own.accessibilityLabel ?? own.label}
      class={`${choiceClass} ${own.label !== undefined || own.children !== undefined ? controlSize[own.size ?? "md"] : "p-0.5"} ${own.class ?? ""}`}
      indicatorClass={`size-4 shrink-0 items-center justify-center rounded-sm border border-surface-5/80 bg-surface-0 checked:border-primary checked:bg-primary indeterminate:border-primary indeterminate:bg-primary ${rest.invalid ? "border-destructive" : ""} ${controlMotion}`}
      indicator={
        <If when={rest.checked || rest.indeterminate}>
          <Icon name={rest.indeterminate ? "minus" : "check"} size={11} tone="primary-foreground" mono />
        </If>
      }
    >
      <If when={own.label !== undefined || own.description !== undefined}>
        <View class="min-w-0 shrink gap-0.5">
          <If when={own.label !== undefined}>
            <Text class="text-(length:--type-sm) font-medium text-foreground">{own.label}</Text>
          </If>
          <If when={own.description !== undefined}>
            <Text class="text-(length:--type-xs) text-muted-foreground">{own.description}</Text>
          </If>
        </View>
      </If>
      {own.children}
    </BaseCheckbox>
  );
}

export interface RadioOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  disabled?: boolean;
}

export type RadioGroupProps<T extends string = string> = Omit<BaseRadioGroupProps, "children"> & {
  options: readonly RadioOption<T>[];
  value: T | null;
  onChange: (event: { value: T }) => void;
  disabled?: boolean;
  size?: ControlSize;
};

/** Controlled radio option group with native arrow-key navigation. */
export function RadioGroup<T extends string = string>(props: RadioGroupProps<T>) {
  const [own, rest] = split(props, ["options", "value", "onChange", "disabled", "size", "class"]);

  return (
    <BaseRadioGroup
      {...rest}
      class={`${rest.axis === "horizontal" ? "flex-row flex-wrap items-center gap-2" : "flex-col gap-1"} ${own.class ?? ""}`}
    >
      <Each of={own.options} key={(option) => option.value}>
        {(option) => (
          <BaseRadio
            class={`group ${choiceClass} ${controlSize[own.size ?? "md"]}`}
            accessibilityLabel={option().label}
            checked={own.value === option().value}
            disabled={Boolean(own.disabled || option().disabled)}
            onChange={() => own.onChange({ value: option().value })}
          >
            <View class="size-4 shrink-0 items-center justify-center rounded-full border border-surface-5/80 bg-surface-0 group-checked:border-primary">
              <If when={own.value === option().value}>
                <View class="size-2 rounded-full bg-primary" />
              </If>
            </View>
            <View class="min-w-0 shrink gap-0.5">
              <Text class="text-(length:--type-sm) font-medium text-foreground">{option().label}</Text>
              <If when={option().description !== undefined}>
                <Text class="text-(length:--type-xs) text-muted-foreground">{option().description}</Text>
              </If>
            </View>
          </BaseRadio>
        )}
      </Each>
    </BaseRadioGroup>
  );
}

export type SliderTone = "primary" | "overlay-active" | "warning" | "info" | "success";

const sliderRangeTones = {
  primary: "bg-primary",
  "overlay-active": "bg-overlay-active",
  warning: "bg-warning",
  info: "bg-info",
  success: "bg-success",
} satisfies Record<SliderTone, string>;

export type SliderProps = Omit<
  BaseSliderProps,
  "trackClass" | "trackStyle" | "indicatorClass" | "indicatorStyle" | "rangeClass" | "rangeStyle" | "thumbClass" | "thumbStyle"
> & {
  tone?: SliderTone;
};

/** Styled native slider with visible track, indicator, filled range, and focusable thumb. */
export function Slider(props: SliderProps) {
  const [own, rest] = split(props, ["axis", "children", "defaultValue", "onChange", "tone"]);
  let lastValue: SliderValue | undefined;
  const onChange: NonNullable<SliderProps["onChange"]> = (event) => {
    if (rest.value == null) lastValue = event.value;
    own.onChange?.(event);
  };

  return (
    <If
      when={own.axis === "vertical"}
      else={
        <SliderOnAxis
          {...rest}
          axis="horizontal"
          tone={own.tone}
          defaultValue={lastValue ?? own.defaultValue}
          onChange={onChange}
        >
          {own.children}
        </SliderOnAxis>
      }
    >
      <SliderOnAxis
        {...rest}
        axis="vertical"
        tone={own.tone}
        defaultValue={lastValue ?? own.defaultValue}
        onChange={onChange}
      >
        {own.children}
      </SliderOnAxis>
    </If>
  );
}

function SliderOnAxis(props: SliderProps & { axis: NonNullable<SliderProps["axis"]> }) {
  const [own, rest] = split(props, ["class", "axis", "children", "tone"]);
  const vertical = own.axis === "vertical";

  return (
    <BaseSlider
      {...rest}
      axis={own.axis}
      class={`${vertical ? "items-center gap-2 min-w-7 pointer-coarse:min-w-10" : "flex-row items-center gap-2 min-h-7 pointer-coarse:min-h-10"} disabled:opacity-50 ${own.class ?? ""}`}
      trackClass={vertical ? "flex-1 w-7 items-center py-2 pointer-coarse:w-10" : "flex-1 h-7 justify-center px-2 pointer-coarse:h-10"}
      indicatorClass={vertical ? "h-full w-1.5 rounded-full bg-surface-4" : "w-full h-1.5 rounded-full bg-surface-4"}
      rangeClass={`rounded-full ${sliderRangeTones[own.tone ?? "primary"]}`}
      thumbClass={`size-4 rounded-full border-2 border-primary bg-primary-foreground shadow-sm hover:scale-110 active:opacity-80 data-dragging:scale-115 data-dragging:border-ring ${focusRing} ${controlMotion}`}
    >
      {own.children}
    </BaseSlider>
  );
}

export interface BrightnessSliderProps {
  value: number;
  onChange: (value: number) => void;
  onChangeEnd?: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label?: string;
  mode?: "simple" | "hardware" | "software";
  transitioning?: boolean;
  transitionTarget?: number;
  disabled?: boolean;
  showValue?: boolean;
  unit?: string;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}

/** OyasumiVR brightness slider with live percentage readout and transition target indicator. */
export function BrightnessSlider(props: BrightnessSliderProps) {
  const sliderTone = (): SliderTone => (props.mode === "hardware" ? "overlay-active" : "primary");
  const extractNumber = (val: SliderValue): number => (Array.isArray(val) ? val[0] : val);

  return (
    <View testID={props.testID} class={`gap-1.5 ${props.class ?? ""}`}>
      <If when={props.label !== undefined || props.showValue !== false}>
        <View class="flex-row items-center justify-between gap-2">
          <View class="flex-row items-center gap-2 min-w-0">
            <Icon name="sun" size={15} tone={props.mode === "hardware" ? "overlay-active" : "primary"} />
            <If when={props.label !== undefined}>
              <Text class="truncate text-(length:--type-sm) font-medium text-foreground">{props.label}</Text>
            </If>
          </View>
          <If when={props.showValue !== false}>
            <View class="flex-row items-center gap-1.5 shrink-0">
              <Text class="font-mono text-(length:--type-sm) tabular-nums text-foreground">
                {`${Math.round(props.value)}${props.unit ?? "%"}`}
              </Text>
              <If when={props.transitioning && props.transitionTarget !== undefined}>
                <View class="flex-row items-center gap-1">
                  <Icon name="arrow-right" size={12} tone="muted-foreground" />
                  <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                    {`${Math.round(props.transitionTarget!)}${props.unit ?? "%"}`}
                  </Text>
                </View>
              </If>
            </View>
          </If>
        </View>
      </If>
      <Slider
        value={props.value}
        min={props.min ?? 0}
        max={props.max ?? 100}
        step={props.step ?? 1}
        tone={sliderTone()}
        disabled={props.disabled}
        accessibilityLabel={props.accessibilityLabel ?? props.label ?? "Brightness"}
        onChange={(event) => props.onChange(extractNumber(event.value))}
        onChangeEnd={props.onChangeEnd ? (event) => props.onChangeEnd?.(extractNumber(event.value)) : undefined}
      />
    </View>
  );
}

export interface ColorTempSliderProps {
  value: number;
  onChange: (value: number) => void;
  onChangeEnd?: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label?: string;
  transitioning?: boolean;
  transitionTarget?: number;
  disabled?: boolean;
  showValue?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}

/** OyasumiVR Kelvin colour temperature (CCT) slider using warm/cool semantic tokens. */
export function ColorTempSlider(props: ColorTempSliderProps) {
  const extractNumber = (val: SliderValue): number => (Array.isArray(val) ? val[0] : val);
  const cctTone = (): SliderTone => {
    const val = props.value;
    if (val <= 4000) return "warning";
    if (val >= 7000) return "info";
    return "primary";
  };

  return (
    <View testID={props.testID} class={`gap-1.5 ${props.class ?? ""}`}>
      <If when={props.label !== undefined || props.showValue !== false}>
        <View class="flex-row items-center justify-between gap-2">
          <View class="flex-row items-center gap-2 min-w-0">
            <Icon name="thermometer" size={15} tone={props.value <= 4000 ? "warning" : props.value >= 7000 ? "info" : "primary"} />
            <If when={props.label !== undefined}>
              <Text class="truncate text-(length:--type-sm) font-medium text-foreground">{props.label}</Text>
            </If>
          </View>
          <If when={props.showValue !== false}>
            <View class="flex-row items-center gap-1.5 shrink-0">
              <Text class="font-mono text-(length:--type-sm) tabular-nums text-foreground">
                {`${Math.round(props.value)}K`}
              </Text>
              <If when={props.transitioning && props.transitionTarget !== undefined}>
                <View class="flex-row items-center gap-1">
                  <Icon name="arrow-right" size={12} tone="muted-foreground" />
                  <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                    {`${Math.round(props.transitionTarget!)}K`}
                  </Text>
                </View>
              </If>
            </View>
          </If>
        </View>
      </If>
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
            accessibilityLabel={props.accessibilityLabel ?? props.label ?? "Colour temperature"}
            onChange={(event) => props.onChange(extractNumber(event.value))}
            onChangeEnd={props.onChangeEnd ? (event) => props.onChangeEnd?.(extractNumber(event.value)) : undefined}
          />
        </View>
        <View class="size-2.5 shrink-0 rounded-full bg-info" />
      </View>
    </View>
  );
}
