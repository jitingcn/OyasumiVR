import { split, Text } from "nsh";
import { Button as BaseButton, type ButtonProps as BaseButtonProps } from "nsh/base";
import { Icon, type IconName, type IconTone } from "./Icon";
import {
  buttonSize,
  controlMotion,
  focusRing,
  iconSize,
  pressScale,
  squareControlSize,
  type ControlSize,
} from "./styles";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "outline"
  | "ghost"
  | "destructive"
  | "success"
  | "warning"
  | "info";

const variants = {
  primary: {
    class: "bg-primary text-primary-foreground hover:opacity-90 active:opacity-80",
    tone: "primary-foreground",
  },
  secondary: {
    class: "bg-secondary text-secondary-foreground hover:bg-surface-3 active:opacity-80",
    tone: "secondary-foreground",
  },
  outline: {
    class: "bg-surface-0 border border-surface-3 text-foreground hover:bg-surface-2 active:opacity-80",
    tone: "foreground",
  },
  ghost: {
    class: "text-foreground hover:bg-surface-3/70 hover:text-foreground active:opacity-80",
    tone: "foreground",
  },
  destructive: {
    class: "bg-destructive text-destructive-foreground hover:opacity-90 active:opacity-80",
    tone: "destructive-foreground",
  },
  success: {
    class: "bg-success text-success-foreground hover:opacity-90 active:opacity-80",
    tone: "success-foreground",
  },
  warning: {
    class: "bg-warning text-warning-foreground hover:opacity-90 active:opacity-80",
    tone: "warning-foreground",
  },
  info: {
    class: "bg-info text-info-foreground hover:opacity-90 active:opacity-80",
    tone: "info-foreground",
  },
} satisfies Record<ButtonVariant, { class: string; tone: IconTone }>;

const buttonBase = `flex-row items-center justify-center gap-1.5 rounded-(--radius) font-medium ${focusRing} ${controlMotion} ${pressScale} disabled:opacity-50 aria-busy:opacity-75`;

export type ButtonProps = BaseButtonProps & {
  variant?: ButtonVariant;
  size?: ControlSize;
  label?: string;
  icon?: IconName;
  trailingIcon?: IconName;
  loading?: boolean;
  fullWidth?: boolean;
};

/** Styled action button wrapping `nsh/base` `Button`. */
export function Button(props: ButtonProps) {
  const [own, rest] = split(props, [
    "variant",
    "size",
    "class",
    "label",
    "icon",
    "trailingIcon",
    "children",
    "disabled",
    "busy",
    "loading",
    "fullWidth",
    "accessibilityLabel",
  ]);
  const isBusy = () => Boolean(own.busy || own.loading);
  const variant = () => variants[own.variant ?? "secondary"];
  const size = () => own.size ?? "md";

  return (
    <BaseButton
      {...rest}
      busy={isBusy()}
      disabled={Boolean(own.disabled || isBusy())}
      accessibilityLabel={own.accessibilityLabel ?? own.label}
      class={`${buttonBase} ${buttonSize[size()]} ${variant().class} ${own.fullWidth ? "w-full" : ""} ${own.class ?? ""}`}
    >
      <If when={isBusy() || own.icon !== undefined}>
        <Icon
          name={isBusy() ? "loader" : own.icon!}
          size={iconSize[size()]}
          tone={variant().tone}
          mono
          class={isBusy() ? "motion-safe:animate-spin" : undefined}
        />
      </If>
      <If when={own.label !== undefined}>
        <Text style={{ textAlignVertical: "center" }} class="min-w-0 shrink leading-tight">
          {own.label}
        </Text>
      </If>
      {own.children}
      <If when={own.trailingIcon !== undefined && !isBusy()}>
        <Icon name={own.trailingIcon!} size={iconSize[size()]} tone={variant().tone} mono />
      </If>
    </BaseButton>
  );
}

export type IconButtonProps = Omit<
  ButtonProps,
  "children" | "label" | "icon" | "trailingIcon" | "fullWidth" | "accessibilityLabel"
> & {
  icon: IconName;
  accessibilityLabel: string;
};

/** Square icon-only action button with a required accessible label. */
export function IconButton(props: IconButtonProps) {
  const [own, rest] = split(props, ["variant", "size", "class", "icon", "disabled", "busy", "loading"]);
  const isBusy = () => Boolean(own.busy || own.loading);
  const variant = () => variants[own.variant ?? "ghost"];
  const size = () => own.size ?? "md";

  return (
    <BaseButton
      {...rest}
      busy={isBusy()}
      disabled={Boolean(own.disabled || isBusy())}
      class={`${buttonBase} ${squareControlSize[size()]} ${variant().class} ${own.class ?? ""}`}
    >
      <Icon
        name={isBusy() ? "loader" : own.icon}
        size={iconSize[size()]}
        tone={variant().tone}
        mono
        class={isBusy() ? "motion-safe:animate-spin" : undefined}
      />
    </BaseButton>
  );
}
