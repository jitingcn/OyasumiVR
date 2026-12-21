import { cleanup, computed, effect, Overlay, reduceMotion, signal, split, Text, View, type JSX } from "nsh";
import {
  AlertDialog as BaseAlertDialog,
  Dialog as BaseDialog,
  Menu as BaseMenu,
  MenuItem as BaseMenuItem,
  MenuSeparator as BaseMenuSeparator,
  Popover as BasePopover,
  Submenu as BaseSubmenu,
  Toast as BaseToast,
  ToastManager,
  ToastStack as BaseToastStack,
  Tooltip as BaseTooltip,
  type AlertDialogAction,
  type AlertDialogOptions,
  type AlertDialogResult,
  type Anchor,
  type DialogProps as BaseDialogProps,
  type MenuItemProps as BaseMenuItemProps,
  type MenuProps as BaseMenuProps,
  type MenuSeparatorProps as BaseMenuSeparatorProps,
  type PopoverProps as BasePopoverProps,
  type SubmenuProps as BaseSubmenuProps,
  type ToastEntry,
  type ToastProps as BaseToastProps,
  type ToastStackProps as BaseToastStackProps,
  type TooltipProps as BaseTooltipProps,
} from "nsh/base";
import { t } from "../i18n";
import { Button, IconButton } from "./Button";
import { Icon, type IconName, type IconTone } from "./Icon";
import { backdrop, controlMotion, focusRing, popupEnter, popupExit, popupMotion, popupSurface } from "./styles";

export { ToastManager };
export type { AlertDialogAction, AlertDialogOptions, AlertDialogResult, Anchor };

export type DialogSize = "sm" | "md" | "lg" | "xl";

const dialogWidths = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-2xl",
} satisfies Record<DialogSize, string>;

export type DialogProps = Omit<BaseDialogProps, "backdropClass" | "backdropStyle"> & {
  title?: string;
  description?: string;
  footer?: JSX.Element;
  size?: DialogSize;
  showCloseButton?: boolean;
  closeLabel?: string;
};

/** Centered modal dialog wrapping `nsh/base` `Dialog` with optional title, close button, and footer. */
export function Dialog(props: DialogProps) {
  const [own, rest] = split(props, [
    "open",
    "class",
    "animation",
    "title",
    "description",
    "footer",
    "size",
    "showCloseButton",
    "closeLabel",
    "children",
    "accessibilityLabel",
    "accessibilityDescription",
  ]);
  const isOpen = computed(() => own.open !== false);
  const hasWidth = () => /\bw-/.test(own.class ?? "");
  const hasMaxWidth = () => /\bmax-w-/.test(own.class ?? "");

  return (
    <BaseDialog
      {...rest}
      open={isOpen()}
      accessibilityLabel={own.accessibilityLabel ?? own.title}
      accessibilityDescription={own.accessibilityDescription ?? own.description}
      class={`m-auto ${hasWidth() ? "" : "w-[92%] "}${hasMaxWidth() ? "" : `${dialogWidths[own.size ?? "md"]} `}gap-4 p-5 ${popupSurface} ${own.class ?? ""}`}
      backdropClass={backdrop}
      animation={reduceMotion() && own.animation !== "none" ? "fade" : (own.animation ?? "fade")}
    >
      <If when={own.title !== undefined || own.showCloseButton}>
        <View class="flex-row items-start justify-between gap-3">
          <View class="min-w-0 flex-1 gap-1">
            <If when={own.title !== undefined}>
              <Text role="header" class="text-(length:--type-lg) font-semibold text-popover-foreground">
                {own.title}
              </Text>
            </If>
            <If when={own.description !== undefined}>
              <Text class="text-(length:--type-sm) text-muted-foreground">{own.description}</Text>
            </If>
          </View>
          <If when={own.showCloseButton}>
            <IconButton
              icon="x"
              size="sm"
              accessibilityLabel={own.closeLabel ?? t("shared.modals.close")}
              onPress={() => rest.onOpenChange?.({ open: false, reason: "cancel" })}
            />
          </If>
        </View>
      </If>
      {own.children}
      <If when={own.footer !== undefined}>
        <View class="flex-row flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
          {own.footer}
        </View>
      </If>
    </BaseDialog>
  );
}

export interface AlertDialogProps {
  open: boolean;
  onOpenChange?: (event: { open: boolean }) => void;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel?: () => void;
  testID?: string;
  class?: string;
  children?: JSX.Element;
}

function AlertDialogComponent(props: AlertDialogProps) {
  const close = () => {
    props.onCancel?.();
    props.onOpenChange?.({ open: false });
  };
  const confirm = () => {
    props.onConfirm();
    props.onOpenChange?.({ open: false });
  };

  return (
    <Dialog
      testID={props.testID}
      open={props.open}
      role="alertdialog"
      size="sm"
      title={props.title}
      description={props.description}
      closeOnEscape
      closeOnBackdropPress={false}
      onOpenChange={(event) => {
        if (!event.open) close();
      }}
      class={props.class}
      footer={
        <>
          <Button variant="secondary" label={props.cancelLabel ?? t("shared.modals.cancel")} onPress={close} />
          <Button
            variant={props.destructive ? "destructive" : "primary"}
            label={props.confirmLabel ?? t("shared.modals.confirm")}
            disabled={props.confirmDisabled}
            onPress={confirm}
          />
        </>
      }
    >
      {props.children}
    </Dialog>
  );
}

/**
 * Styled alert confirmation modal (`<AlertDialog ... />`) that also exposes
 * the native OS `AlertDialog.show(options)` API from `nsh/base`.
 */
export const AlertDialog: ((props: AlertDialogProps) => JSX.Element) & {
  show: typeof BaseAlertDialog.show;
} = Object.assign(AlertDialogComponent, { show: BaseAlertDialog.show });

export type PopoverProps = Omit<
  BasePopoverProps,
  "popupStyle" | "popupStartingClass" | "popupStartingStyle" | "popupEndingClass" | "popupEndingStyle"
>;

/** Anchored popover surface wrapping `nsh/base` `Popover`. */
export function Popover(props: PopoverProps) {
  const [own, rest] = split(props, ["popupClass", "margin", "children"]);
  return (
    <BasePopover
      {...rest}
      margin={own.margin ?? 8}
      popupClass={`${popupSurface} ${popupMotion} gap-2 p-3 ${own.popupClass ?? ""}`}
      popupStartingClass={popupEnter}
      popupEndingClass={popupExit}
    >
      {own.children}
    </BasePopover>
  );
}

export type MenuProps = Omit<
  BaseMenuProps,
  | "popupStyle"
  | "popupStartingClass"
  | "popupStartingStyle"
  | "popupEndingClass"
  | "popupEndingStyle"
  | "backdropClass"
  | "backdropStyle"
  | "grabberClass"
  | "grabberStyle"
>;

/** Triggered menu popup/sheet wrapping `nsh/base` `Menu`. */
export function Menu(props: MenuProps) {
  const [own, rest] = split(props, ["popupClass", "margin", "children"]);
  return (
    <BaseMenu
      {...rest}
      margin={own.margin ?? 8}
      popupClass={`${popupSurface} ${popupMotion} min-w-44 gap-0.5 p-1 ${own.popupClass ?? ""}`}
      popupStartingClass={popupEnter}
      popupEndingClass={popupExit}
      backdropClass={backdrop}
      grabberClass="h-1 w-9 self-center rounded-full bg-muted-foreground"
    >
      {own.children}
    </BaseMenu>
  );
}

export type MenuItemProps = Omit<BaseMenuItemProps, "indicator" | "indicatorClass" | "indicatorStyle"> & {
  label?: string;
  icon?: IconName;
  shortcut?: string;
};

/** Action or checkable row inside a `Menu` or `Submenu`. */
export function MenuItem(props: MenuItemProps) {
  const [own, rest] = split(props, ["class", "label", "icon", "shortcut", "children", "accessibilityLabel"]);

  return (
    <BaseMenuItem
      {...rest}
      accessibilityLabel={own.accessibilityLabel ?? own.label}
      class={`group flex-row items-center gap-2 rounded-sm px-2.5 py-1.5 text-(length:--type-sm) text-popover-foreground hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground active:opacity-80 disabled:opacity-50 data-destructive:text-destructive data-destructive:hover:bg-destructive/15 data-destructive:focus:bg-destructive/15 ${controlMotion} ${own.class ?? ""}`}
      indicatorClass="size-4 shrink-0 items-center justify-center"
      indicator={
        <If when={rest.checked === true}>
          <Icon name="check" size={14} tone="primary" />
        </If>
      }
    >
      <If when={own.icon !== undefined}>
        <Icon name={own.icon!} size={15} tone={rest.destructive ? "destructive" : "muted-foreground"} />
      </If>
      <If when={own.label !== undefined}>
        <Text class="min-w-0 flex-1 truncate">{own.label}</Text>
      </If>
      {own.children}
      <If when={own.shortcut !== undefined}>
        <Text class="shrink-0 font-mono text-(length:--type-xs) text-muted-foreground">{own.shortcut}</Text>
      </If>
    </BaseMenuItem>
  );
}

export type MenuSeparatorProps = BaseMenuSeparatorProps;

/** Hairline divider between menu groups. */
export function MenuSeparator(props: MenuSeparatorProps) {
  const [own, rest] = split(props, ["class"]);
  return <BaseMenuSeparator {...rest} class={`my-1 h-px bg-border ${own.class ?? ""}`} />;
}

export type SubmenuProps = Omit<BaseSubmenuProps, "trigger" | "back"> & {
  label: string;
  icon?: IconName;
  backLabel?: string;
};

/** Cascading nested menu wrapping `nsh/base` `Submenu`. */
export function Submenu(props: SubmenuProps) {
  const [own, rest] = split(props, ["label", "icon", "backLabel", "children"]);
  return (
    <BaseSubmenu
      {...rest}
      trigger={
        <View
          class={`flex-row items-center gap-2 rounded-sm px-2.5 py-1.5 text-(length:--type-sm) text-popover-foreground hover:bg-accent focus:bg-accent ${focusRing} ${controlMotion}`}
        >
          <If when={own.icon !== undefined}>
            <Icon name={own.icon!} size={15} tone="muted-foreground" />
          </If>
          <Text class="min-w-0 flex-1 truncate">{own.label}</Text>
          <Icon name="chevron-right" size={14} tone="muted-foreground" />
        </View>
      }
      back={
        <View class="flex-row items-center gap-2 border-b border-border px-2.5 py-2">
          <Icon name="chevron-left" size={14} tone="muted-foreground" />
          <Text class="text-(length:--type-sm) font-medium text-foreground">{own.backLabel ?? own.label}</Text>
        </View>
      }
    >
      {own.children}
    </BaseSubmenu>
  );
}

export type TooltipProps = Omit<BaseTooltipProps, "startingClass" | "startingStyle" | "endingClass" | "endingStyle"> & {
  label?: string;
};

/** Hover/focus tooltip bubble wrapping `nsh/base` `Tooltip`. */
export function Tooltip(props: TooltipProps) {
  const [own, rest] = split(props, ["class", "label", "children"]);
  return (
    <BaseTooltip
      {...rest}
      class={`${popupSurface} ${popupMotion} max-w-xs px-2.5 py-1.5 ${own.class ?? ""}`}
      startingClass="opacity-0"
      endingClass="opacity-0 duration-140 ease-in motion-reduce:duration-100"
    >
      <If when={own.label !== undefined}>
        <Text class="text-(length:--type-xs) text-popover-foreground">{own.label}</Text>
      </If>
      {own.children}
    </BaseTooltip>
  );
}

export type ToastTone = "default" | "info" | "success" | "warning" | "destructive";

export interface ToastData {
  title: string;
  description?: string;
  tone?: ToastTone;
}

export interface PushToastOptions extends ToastData {
  id?: string;
  timeout?: number | null;
}

const toastToneMeta = {
  default: { icon: "info", tone: "muted-foreground", border: "border-border" },
  info: { icon: "info", tone: "info", border: "border-info/50" },
  success: { icon: "check-circle", tone: "success", border: "border-success/50" },
  warning: { icon: "alert-triangle", tone: "warning", border: "border-warning/50" },
  destructive: { icon: "alert-circle", tone: "destructive", border: "border-destructive/50" },
} satisfies Record<ToastTone, { icon: IconName; tone: IconTone; border: string }>;

export type ToastProps = Omit<BaseToastProps, "startingClass" | "endingClass" | "swipingClass"> &
  ToastData & {
    onClose?: () => void;
    closeLabel?: string;
  };

/** Styled toast card wrapping `nsh/base` `Toast`. */
export function Toast(props: ToastProps) {
  const [own, rest] = split(props, [
    "class",
    "title",
    "description",
    "tone",
    "onClose",
    "closeLabel",
    "accessibilityLabel",
    "children",
  ]);
  const meta = () => toastToneMeta[own.tone ?? "default"];

  return (
    <BaseToast
      {...rest}
      accessibilityLabel={own.accessibilityLabel ?? (own.description ? `${own.title}. ${own.description}` : own.title)}
      class={`${popupSurface} ${popupMotion} ${meta().border} flex-row items-start gap-2.5 px-3.5 py-3 ${own.class ?? ""}`}
      startingClass="opacity-0 motion-safe:translate-y-2"
      endingClass={popupExit}
      swipingClass="transition-none"
    >
      <View class="mt-0.5 shrink-0">
        <Icon name={meta().icon} size={16} tone={meta().tone} />
      </View>
      <View class="min-w-0 flex-1 gap-0.5">
        <Text class="text-(length:--type-sm) font-semibold text-popover-foreground">{own.title}</Text>
        <If when={own.description !== undefined}>
          <Text class="text-(length:--type-xs) text-muted-foreground">{own.description}</Text>
        </If>
        {own.children}
      </View>
      <If when={own.onClose !== undefined}>
        <IconButton
          icon="x"
          size="sm"
          accessibilityLabel={own.closeLabel ?? t("shared.modals.close")}
          onPress={own.onClose}
        />
      </If>
    </BaseToast>
  );
}

export type ToastStackProps = BaseToastStackProps;

/** Positioned stack wrapper over `nsh/base` `ToastStack`. */
export function ToastStack(props: ToastStackProps) {
  const [own, rest] = split(props, ["class", "placement", "children"]);
  return (
    <BaseToastStack
      {...rest}
      placement={own.placement ?? "bottomRight"}
      class={`w-full max-w-sm ${own.class ?? ""}`}
    >
      {own.children}
    </BaseToastStack>
  );
}

const sharedToastManager = new ToastManager();
const toastHosts = new Set<() => boolean>();
let toastTimer: ReturnType<typeof setInterval> | undefined;
const toastRevision = signal(0);
let toastCounter = 0;

function bumpToasts() {
  toastRevision.update((v) => v + 1);
}

/** Enqueue a toast notification shown by `<ToastHost />`. */
export function pushToast(options: PushToastOptions): string {
  const id = options.id ?? `toast-${++toastCounter}`;
  const data: ToastData = {
    title: options.title,
    description: options.description,
    tone: options.tone ?? "default",
  };
  sharedToastManager.push(id, data, { timeout: options.timeout === undefined ? 4500 : options.timeout });
  bumpToasts();
  return id;
}

/** Begin exit transition for a single toast by id. */
export function dismissToast(id: string): boolean {
  const changed = sharedToastManager.dismiss(id);
  if (changed) bumpToasts();
  return changed;
}

/** Dismiss all active toasts in `<ToastHost />`. */
export function dismissAllToasts(): void {
  const ids = sharedToastManager.dismissAll();
  if (ids.length > 0) bumpToasts();
}

const anchorPositions = {
  topLeft: "top-4 left-4",
  topCenter: "top-4 self-center",
  topRight: "top-4 right-4",
  bottomLeft: "bottom-4 left-4",
  bottomCenter: "bottom-4 self-center",
  bottomRight: "bottom-4 right-4",
  leftCenter: "left-4 self-center",
  rightCenter: "right-4 self-center",
} satisfies Record<Anchor, string>;

export interface ToastHostProps {
  placement?: Anchor;
  limit?: number;
  testID?: string;
  class?: string;
}

function parseToastData(value: unknown): ToastData {
  if (value !== null && typeof value === "object" && "title" in value) {
    const rec = value as Record<string, unknown>;
    return {
      title: typeof rec.title === "string" ? rec.title : "",
      description: typeof rec.description === "string" ? rec.description : undefined,
      tone:
        rec.tone === "info" ||
        rec.tone === "success" ||
        rec.tone === "warning" ||
        rec.tone === "destructive" ||
        rec.tone === "default"
          ? rec.tone
          : "default",
    };
  }
  return { title: String(value ?? "") };
}

/** Window-level toast host backed by `nsh/base` `ToastManager`, `ToastStack`, and `Toast`. */
export function ToastHost(props: ToastHostProps) {
  const expanded = signal(false);
  const entries = computed<ToastEntry[]>(() => {
    toastRevision();
    return sharedToastManager.visible(props.limit ?? 5);
  });

  effect(() => {
    const active = entries().length > 0;
    if (!active) return;
    toastHosts.add(expanded);
    toastTimer ??= setInterval(() => {
      let paused = false;
      for (const isExpanded of toastHosts) paused ||= isExpanded();
      if (sharedToastManager.advance(paused).changed) bumpToasts();
    }, 80);
    cleanup(() => {
      toastHosts.delete(expanded);
      if (!toastHosts.size) {
        clearInterval(toastTimer);
        toastTimer = undefined;
      }
    });
  });

  const placement = () => props.placement ?? "bottomRight";

  return (
    <If when={entries().length > 0}>
      <Overlay class={`fixed ${anchorPositions[placement()]} w-80 max-w-[92%] ${props.class ?? ""}`}>
        <ToastStack
          testID={props.testID}
          placement={placement()}
          onExpandedChange={(event) => {
            const next = event.expanded;
            queueMicrotask(() => expanded.set(next));
          }}
          onCancel={() => {
            const list = entries();
            const newest = list[list.length - 1];
            if (newest) dismissToast(newest.id);
          }}
        >
          <Each of={entries()} key={(entry) => entry.id}>
            {(entry) => {
              const payload = () => parseToastData(entry().value);
              return (
                <Toast
                  transitionStatus={entry().status}
                  title={payload().title}
                  description={payload().description}
                  tone={payload().tone}
                  onDismissRequest={() => dismissToast(entry().id)}
                  onClose={() => dismissToast(entry().id)}
                />
              );
            }}
          </Each>
        </ToastStack>
      </Overlay>
    </If>
  );
}
