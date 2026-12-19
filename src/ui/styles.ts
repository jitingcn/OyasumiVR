import { LayoutAnimation, reduceMotion } from "nsh";

export type ControlSize = "sm" | "md" | "lg";

export const controlSize = {
  sm: "min-h-6 px-2.5 text-(length:--type-xs) pointer-coarse:min-h-9 pointer-coarse:px-3",
  md: "min-h-7 px-3 text-(length:--type-sm) pointer-coarse:min-h-10 pointer-coarse:px-3.5",
  lg: "min-h-8 px-4 text-(length:--type-base) pointer-coarse:min-h-11",
} satisfies Record<ControlSize, string>;

export const buttonSize = {
  sm: "h-6 px-2.5 text-(length:--type-xs) pointer-coarse:h-9 pointer-coarse:px-3",
  md: "h-7 px-3 text-(length:--type-xs) pointer-coarse:h-10 pointer-coarse:px-3.5",
  lg: "h-8 px-4 text-(length:--type-sm) pointer-coarse:h-11",
} satisfies Record<ControlSize, string>;

export const fieldSize = {
  sm: "h-6 px-2 text-(length:--type-xs) pointer-coarse:h-9 pointer-coarse:px-3",
  md: "h-7 px-2.5 text-(length:--type-xs) pointer-coarse:h-10 pointer-coarse:px-3.5",
  lg: "h-8 px-3 text-(length:--type-sm) pointer-coarse:h-11",
} satisfies Record<ControlSize, string>;

export const squareControlSize = {
  sm: "size-6 pointer-coarse:size-9",
  md: "size-7 pointer-coarse:size-10",
  lg: "size-8 pointer-coarse:size-11",
} satisfies Record<ControlSize, string>;

export const iconSize = {
  sm: 13,
  md: 15,
  lg: 18,
} satisfies Record<ControlSize, number>;

export const focusRing = "focus-visible:ring-2 focus-visible:ring-ring";
export const controlMotion =
  "transition-[color,background-color,border-color,opacity,transform,filter] duration-150 ease-out motion-reduce:transition-none";
export const pressScale = "motion-safe:active:scale-(--press-scale)";
export const revealSpring = { damping: 22, stiffness: 260 } as const;

/** Smoothly animates layout and opacity changes for the next commit unless reduced motion is enabled. */
export function animateLayoutChange(duration = 180): void {
  if (reduceMotion()) return;
  LayoutAnimation.configureNext(
    LayoutAnimation.create(duration, LayoutAnimation.Types.easeInEaseOut, LayoutAnimation.Properties.opacity)
  );
}

export const fieldSurface =
  "rounded-(--radius) border border-surface-3 bg-surface-0 text-foreground focus:border-primary aria-invalid:border-destructive";

export const popupSurface =
  "rounded-(--radius) border border-surface-3 bg-popover font-sans text-popover-foreground shadow-md";

export const backdrop = "bg-scrim/60";
export const popupMotion = "transition duration-180 ease-out motion-reduce:duration-100";
export const popupEnter = "opacity-0 motion-safe:scale-95";
export const popupExit = "opacity-0 motion-safe:scale-95 duration-140 ease-in motion-reduce:duration-100";
