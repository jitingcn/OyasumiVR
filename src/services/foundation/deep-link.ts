import { UrlScheme } from "nsh";

export type DeepLinkHandler = (url: string) => void | Promise<void>;

const handlers = new Set<DeepLinkHandler>();
const pending: string[] = [];
let stopUrlScheme: (() => void) | null = null;

/** Registers a listener for incoming `oyasumivr://` deep links (e.g. Pulsoid OAuth). */
export function onDeepLink(handler: DeepLinkHandler): () => void {
  handlers.add(handler);
  for (const url of pending.splice(0)) dispatchDeepLink(url);
  return () => {
    handlers.delete(handler);
  };
}

/** Dispatches a deep-link URL to all registered handlers. */
export function dispatchDeepLink(url: string): void {
  if (!handlers.size) {
    if (pending.length === 16) pending.shift();
    pending.push(url);
    return;
  }
  for (const handler of handlers) {
    try {
      void handler(url)?.catch(() => console.error("[DeepLink] Handler failed"));
    } catch {
      console.error("[DeepLink] Handler failed");
    }
  }
}

/** Attaches NSH `UrlScheme.on("open")` listener once per process. */
export function initDeepLinkHandler(): () => void {
  if (stopUrlScheme !== null) return stopUrlScheme;
  const stop = UrlScheme.on("open", (event) => dispatchDeepLink(event.url));
  stopUrlScheme = () => {
    stop();
    stopUrlScheme = null;
    pending.length = 0;
  };
  return stopUrlScheme;
}

/** Resets registered deep-link listeners between tests. */
export function resetDeepLinkForTest(): void {
  handlers.clear();
  stopUrlScheme?.();
  pending.length = 0;
}
