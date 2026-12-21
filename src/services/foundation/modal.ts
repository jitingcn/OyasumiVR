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

export function createModals() {
  const modalStack = signal<ActiveModal[]>([]);

  function openModal(id: GlobalModalId, props?: Record<string, unknown>): void {
    modalStack.update((prev) => [...prev.filter((item) => item.id !== id), { id, props }]);
  }

  function closeModal(id?: GlobalModalId): void {
    modalStack.update((prev) => {
      if (prev.length === 0) return prev;
      if (id === undefined) return prev.slice(0, -1);
      return prev.filter((item) => item.id !== id);
    });
  }

  function isModalOpen(id: GlobalModalId): boolean {
    return modalStack().some((item) => item.id === id);
  }

  function getModalProps<T extends Record<string, unknown>>(id: GlobalModalId): T | undefined {
    return modalStack().find((item) => item.id === id)?.props as T | undefined;
  }

  function closeAllModals(): void {
    modalStack.set([]);
  }

  return { modalStack, openModal, closeModal, isModalOpen, getModalProps, closeAllModals };
}

export const desktopModals = createModals();
export const { modalStack, openModal, closeModal, isModalOpen, getModalProps, closeAllModals } =
  desktopModals;
