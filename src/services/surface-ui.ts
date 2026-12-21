import { context, signal } from "nsh";
import type { RouteId, RouteState } from "../contracts/routes";
import { activeRoute, navigateTo } from "./bootstrap";
import { createModals, desktopModals } from "./foundation/modal";

export const desktopUi = {
  vr: false,
  route: activeRoute,
  navigate: navigateTo,
  modals: desktopModals,
};

export type SurfaceUi = typeof desktopUi;
export const surfaceUi = context<SurfaceUi>(desktopUi);

const vrRoute = signal<RouteState>({ id: "overview" });
export const vrUi: SurfaceUi = {
  vr: true,
  route: vrRoute,
  navigate(id: RouteId, deviceId?: string) {
    vrRoute.set(deviceId ? { id, deviceId } : { id });
  },
  modals: createModals(),
};
