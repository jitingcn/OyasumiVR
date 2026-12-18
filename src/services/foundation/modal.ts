import { signal } from "nsh";

export type GlobalModalId =
  | "vrchatLogin"
  | "shutdownSequence"
  | "firstRunOnboarding"
  | "messageCenter"
  | "debugReport"
  | "sleepDetectorCalibration"
  | "confirm";

export interface ActiveModal {
  id: GlobalModalId;
  props?: Record<string, unknown>;
}

/** Stack of active global application modals (topmost rendered above lower ones). */
export const modalStack = signal<ActiveModal[]>([]);

/** Opens a modal by id (replacing any existing instance of the same id). */
export function openModal(id: GlobalModalId, props?: Record<string, unknown>): void {
  modalStack.update((prev) => [...prev.filter((item) => item.id !== id), { id, props }]);
}

/** Closes a specific modal by id, or the topmost modal when `id` is omitted. */
export function closeModal(id?: GlobalModalId): void {
  modalStack.update((prev) => {
    if (prev.length === 0) return prev;
    if (id === undefined) return prev.slice(0, -1);
    return prev.filter((item) => item.id !== id);
  });
}

/** Checks whether a specific global modal is currently open. */
export function isModalOpen(id: GlobalModalId): boolean {
  return modalStack().some((item) => item.id === id);
}

/** Returns the props of an open modal if present. */
export function getModalProps<T extends Record<string, unknown>>(id: GlobalModalId): T | undefined {
  const found = modalStack().find((item) => item.id === id);
  return found?.props as T | undefined;
}

/** Clears all active modals. */
export function closeAllModals(): void {
  modalStack.set([]);
}
