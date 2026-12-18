import { dismissAllToasts, dismissToast, pushToast, type PushToastOptions, type ToastTone } from "../../ui";

/** Displays a desktop toast notification through the shared `<ToastHost />`. */
export function showToast(
  title: string,
  options?: { description?: string; tone?: ToastTone; timeout?: number | null; id?: string }
): string {
  const payload: PushToastOptions = {
    title,
    description: options?.description,
    tone: options?.tone ?? "default",
    timeout: options?.timeout,
    id: options?.id,
  };
  return pushToast(payload);
}

export { dismissAllToasts, dismissToast };
