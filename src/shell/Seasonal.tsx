import {
  Canvas,
  cleanup,
  computed,
  context,
  createAnimatedValue,
  effect,
  lifecycle,
  linkedSignal,
  localeSettings,
  token,
  wakeCount,
} from "nsh";

export const HolidaySeason = context(false);

export function createHolidaySeason(vr: boolean) {
  const today = linkedSignal(() => {
    wakeCount();
    if (!vr) lifecycle();
    localeSettings();
    return new Date();
  });
  effect(() => {
    if (!vr && lifecycle() === "background") return;
    const now = today();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const timer = setTimeout(() => today.set(new Date()), midnight.getTime() - Date.now());
    cleanup(() => clearTimeout(timer));
  });
  return computed(() => today().getMonth() === 11);
}

export function Snowfall() {
  const progress = createAnimatedValue(0);
  const flakes = Array.from({ length: 100 }, () => {
    const radius = 0.6 + Math.random() * 4.4;
    const fall = progress.mul(2 + Math.floor(radius)).add(Math.random()).mod(1);
    const x = Math.random();
    const drift = (Math.random() - 0.5) * 0.16;
    const left = fall.interpolate({
      inputRange: [0, 0.5, 1],
      outputRange: [x, x + drift, x + drift / 2],
    });
    return { left, fall, radius, opacity: 0.15 + Math.random() * 0.6 };
  });
  void progress.keyframes([0, 1], { duration: 60000, easing: "linear", iterations: "infinite" });
  cleanup(() => void progress.stop());

  return (
    <Canvas
      testID="shell-snowfall"
      accessibilityElementsHidden
      class="absolute inset-0"
      style={{ pointerEvents: "none" }}
      draw={(cx, size) => {
        cx.fillStyle = token("primary-foreground");
        for (const flake of flakes) {
          const left = flake.left.mul(size.width);
          const top = flake.fall.mul(size.height + 10).sub(5);
          cx.globalAlpha = flake.opacity;
          cx.beginPath();
          cx.arc(left, top, flake.radius, 0, Math.PI * 2);
          cx.fill();
        }
      }}
    />
  );
}
