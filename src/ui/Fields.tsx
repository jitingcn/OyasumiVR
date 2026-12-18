import { computed, platform, signal, split, Text, View, type JSX } from "nsh";
import {
  Input as BaseInput,
  NumberInput as BaseNumberInput,
  Select as BaseSelect,
  TimeField as BaseTimeField,
  type InputProps as BaseInputProps,
  type NumberInputProps as BaseNumberInputProps,
  type SelectItem,
  type SelectProps as BaseSelectProps,
  type TimeFieldProps as BaseTimeFieldProps,
} from "nsh/base";
import { hasTranslation, t } from "../i18n";
import { IconButton } from "./Button";
import { Icon, type IconName } from "./Icon";
import {
  backdrop,
  controlMotion,
  fieldSize,
  fieldSurface,
  focusRing,
  iconSize,
  popupEnter,
  popupExit,
  popupMotion,
  popupSurface,
  squareControlSize,
  type ControlSize,
} from "./styles";

export type { SelectItem };

export type InputProps = BaseInputProps & {
  size?: ControlSize;
  invalid?: boolean;
  leadingIcon?: IconName;
  trailing?: JSX.Element;
};

/** Styled single-line text field wrapping `nsh/base` `Input`. */
export function Input(props: InputProps) {
  const [own, rest] = split(props, ["class", "size", "invalid", "leadingIcon", "trailing"]);
  const hasAdornment = own.leadingIcon !== undefined || own.trailing !== undefined;

  if (!hasAdornment) {
    return (
      <BaseInput
        {...rest}
        accessibilityState={{ ...rest.accessibilityState, invalid: own.invalid ?? rest.accessibilityState?.invalid }}
        class={`${fieldSurface} ${fieldSize[own.size ?? "md"]} ${focusRing} ${own.invalid ? "border-destructive" : ""} disabled:opacity-50 placeholder:text-muted-foreground caret-ring ${own.class ?? ""}`}
      />
    );
  }

  return (
    <View
      class={`flex-row items-center gap-2 ${fieldSurface} px-2.5 focus-within:border-primary focus-within:ring-2 focus-within:ring-ring ${own.invalid ? "border-destructive" : ""} ${own.class ?? ""}`}
    >
      <If when={own.leadingIcon !== undefined}>
        <Icon name={own.leadingIcon!} size={iconSize[own.size ?? "md"]} tone="muted-foreground" />
      </If>
      <BaseInput
        {...rest}
        accessibilityState={{ ...rest.accessibilityState, invalid: own.invalid ?? rest.accessibilityState?.invalid }}
        class={`min-w-0 flex-1 text-foreground ${fieldSize[own.size ?? "md"]} px-0 disabled:opacity-50 placeholder:text-muted-foreground caret-ring`}
      />
      {own.trailing}
    </View>
  );
}

export type TextareaProps = Omit<BaseInputProps, "multiline"> & {
  rows?: number;
  invalid?: boolean;
};

/** Multi-line text area wrapping `nsh/base` `Input` with `multiline={true}`. */
export function Textarea(props: TextareaProps) {
  const [own, rest] = split(props, ["class", "style", "rows", "invalid", "submitBehavior"]);
  const minHeight = () => Math.max(2, own.rows ?? 4) * 22 + 16;

  return (
    <BaseInput
      {...rest}
      multiline
      submitBehavior={own.submitBehavior ?? "newline"}
      accessibilityState={{ ...rest.accessibilityState, invalid: own.invalid ?? rest.accessibilityState?.invalid }}
      style={[{ minHeight: minHeight() }, own.style]}
      class={`${fieldSurface} px-3 py-2 text-(length:--type-sm) ${focusRing} ${own.invalid ? "border-destructive" : ""} disabled:opacity-50 placeholder:text-muted-foreground caret-ring ${own.class ?? ""}`}
    />
  );
}

export type NumberInputProps = Omit<
  BaseNumberInputProps,
  | "inputClass"
  | "inputStyle"
  | "decrementButton"
  | "decrementButtonClass"
  | "decrementButtonStyle"
  | "incrementButton"
  | "incrementButtonClass"
  | "incrementButtonStyle"
  | "controlsClass"
  | "controlsStyle"
> & {
  size?: ControlSize;
  invalid?: boolean;
};

const stepButton = `items-center justify-center self-stretch rounded-sm ${focusRing} hover:bg-surface-2 active:opacity-75 disabled:opacity-40 ${controlMotion}`;
const stepWidths = { sm: "w-6", md: "w-7", lg: "w-8" } satisfies Record<ControlSize, string>;

/** Numeric field with stepper buttons wrapping `nsh/base` `NumberInput`. */
export function NumberInput(props: NumberInputProps) {
  const [own, rest] = split(props, ["class", "size", "invalid"]);
  const stepClass = computed(() => `${stepButton} ${stepWidths[own.size ?? "md"]} pointer-coarse:min-w-10`);

  return (
    <BaseNumberInput
      {...rest}
      class={`flex-row items-center ${fieldSurface} ${own.invalid ? "border-destructive" : ""} focus-within:border-primary focus-within:ring-2 focus-within:ring-ring disabled:opacity-50 ${own.class ?? ""}`}
      inputClass={`min-w-0 flex-1 text-center font-mono tabular-nums placeholder:text-muted-foreground ${fieldSize[own.size ?? "md"]}`}
      decrementButtonClass={stepClass()}
      incrementButtonClass={stepClass()}
      decrementButton={
        platform.idiom === "terminal" ? undefined : <Icon name="minus" size={12} tone="foreground" mono />
      }
      incrementButton={
        platform.idiom === "terminal" ? undefined : <Icon name="plus" size={12} tone="foreground" mono />
      }
    />
  );
}

export interface FieldProps {
  label?: string;
  description?: string;
  error?: string;
  required?: boolean;
  children?: JSX.Element;
  testID?: string;
  class?: string;
}

/** Form field layout combining label, description, control slot, and validation error. */
export function Field(props: FieldProps) {
  return (
    <View testID={props.testID} class={`gap-1.5 ${props.class ?? ""}`}>
      <If when={props.label !== undefined}>
        <View class="flex-row items-center gap-1">
          <Text class="text-(length:--type-sm) font-medium text-foreground">{props.label}</Text>
          <If when={props.required}>
            <Text class="text-(length:--type-sm) font-semibold text-destructive">*</Text>
          </If>
        </View>
      </If>
      {props.children}
      <If when={props.error !== undefined}>
        <Text role="alert" class="text-(length:--type-xs) text-destructive">
          {props.error}
        </Text>
      </If>
      <If when={props.error === undefined && props.description !== undefined}>
        <Text class="text-(length:--type-xs) text-muted-foreground">{props.description}</Text>
      </If>
    </View>
  );
}

export type SelectProps = Omit<
  BaseSelectProps,
  | "trigger"
  | "popupClass"
  | "popupStyle"
  | "popupStartingClass"
  | "popupStartingStyle"
  | "popupEndingClass"
  | "popupEndingStyle"
  | "backdropClass"
  | "backdropStyle"
  | "listClass"
  | "listStyle"
  | "itemClass"
  | "itemStyle"
  | "groupClass"
  | "groupStyle"
  | "searchClass"
  | "searchStyle"
  | "clearButton"
  | "clearButtonClass"
  | "clearButtonStyle"
> & {
  size?: ControlSize;
  triggerIcon?: IconName;
  invalid?: boolean;
};

/** Styled dropdown/sheet select wrapping `nsh/base` `Select`. */
export function Select(props: SelectProps) {
  const [own, rest] = split(props, [
    "class",
    "size",
    "triggerIcon",
    "invalid",
    "cleanable",
    "clearButtonAccessibilityLabel",
    "onChange",
  ]);
  const internalValue = signal<string | null>(rest.defaultValue ?? null);
  const currentValue = computed(() => (rest.value !== undefined ? rest.value : internalValue()));
  const selected = computed(() => rest.items?.find((item) => item.value === currentValue()));

  const handleChange = (event: { value: string | null }) => {
    if (rest.value === undefined) {
      internalValue.set(event.value);
    }
    own.onChange?.(event);
  };

  return (
    <View
      class={`flex-row items-center gap-1 ${own.triggerIcon ? squareControlSize[own.size ?? "md"] : ""} ${own.class ?? ""}`}
    >
      <BaseSelect
        {...rest}
        onChange={handleChange}
        class="min-w-0 flex-1"
        trigger={
          platform.idiom === "terminal" ? undefined : own.triggerIcon ? (
            <View
              class={`items-center justify-center rounded-(--radius) ${squareControlSize[own.size ?? "md"]} ${focusRing} ${controlMotion} hover:bg-accent active:opacity-75 aria-expanded:bg-accent disabled:opacity-50`}
            >
              <Icon name={own.triggerIcon} size={iconSize[own.size ?? "md"]} />
            </View>
          ) : (
            <View
              class={`flex-row items-center gap-2 self-stretch ${fieldSurface} ${own.invalid ? "border-destructive" : ""} ${focusRing} ${controlMotion} ${fieldSize[own.size ?? "md"]} hover:bg-surface-1 active:opacity-80 aria-expanded:border-primary aria-expanded:bg-surface-1 disabled:opacity-50`}
            >
              <Text class={`min-w-0 flex-1 truncate ${selected() ? "text-foreground" : "text-muted-foreground"}`}>
                {selected()?.title ?? rest.placeholder ?? ""}
              </Text>
              <Icon name="chevron-down" size={iconSize[own.size ?? "md"]} tone="muted-foreground" />
            </View>
          )
        }
        popupClass={`${popupSurface} ${popupMotion} ${own.triggerIcon ? "min-w-56" : ""} max-h-72 p-1 pb-[calc(env(safe-area-inset-bottom)+4px)]`}
        margin={rest.margin ?? 8}
        popupStartingClass={popupEnter}
        popupEndingClass={popupExit}
        backdropClass={backdrop}
        listClass="gap-0.5"
        itemClass="rounded-sm px-2.5 py-1.5 text-(length:--type-sm) text-popover-foreground pointer-coarse:min-h-10 focus:bg-accent focus:text-accent-foreground selected:font-semibold selected:text-primary active:opacity-80 disabled:opacity-50"
        groupClass="px-2.5 pb-1 pt-2 text-(length:--type-xs) font-semibold text-muted-foreground"
        searchClass={`${fieldSurface} ${focusRing} ${fieldSize[own.size ?? "md"]} mb-1 placeholder:text-muted-foreground`}
      />
      <If when={own.cleanable}>
        <IconButton
          icon="x"
          size={own.size}
          disabled={Boolean(rest.disabled || currentValue() === null)}
          accessibilityLabel={
            own.clearButtonAccessibilityLabel ??
            (hasTranslation("shared.modals.clear") ? t("shared.modals.clear") : t("comp.event-log.clearLog"))
          }
          onPress={() => handleChange({ value: null })}
        />
      </If>
    </View>
  );
}

export type TimeInputProps = Omit<
  BaseTimeFieldProps,
  "segmentClass" | "segmentStyle" | "separatorClass" | "separatorStyle"
> & {
  size?: ControlSize;
  invalid?: boolean;
};

/** Segmented time-of-day editor wrapping `nsh/base` `TimeField`. */
export function TimeInput(props: TimeInputProps) {
  const [own, rest] = split(props, ["class", "size", "invalid"]);

  return (
    <View
      class={`flex-row items-center gap-2 self-start ${fieldSurface} ${own.invalid ? "border-destructive" : ""} ${fieldSize[own.size ?? "md"]} focus-within:border-primary focus-within:ring-2 focus-within:ring-ring ${rest.disabled ? "opacity-50" : ""} ${own.class ?? ""}`}
    >
      <Icon name="clock" size={iconSize[own.size ?? "md"]} tone="muted-foreground" />
      <BaseTimeField
        {...rest}
        class="flex-row items-center gap-0.5"
        segmentClass="rounded-sm px-1 py-0.5 font-mono text-(length:--type-sm) tabular-nums text-foreground focus:bg-primary focus:text-primary-foreground disabled:opacity-50"
        separatorClass="font-mono text-(length:--type-sm) text-muted-foreground"
      />
    </View>
  );
}
