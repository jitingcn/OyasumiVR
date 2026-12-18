import { UrlScheme } from "nsh";

export type DeepLinkHandler = (url: string) => void | Promise<void>;

const handlers = new Set<DeepLinkHandler>();
let stopUrlScheme: (() => void) | null = null;

/** Registers a listener for incoming `oyasumivr://` deep links (e.g. Pulsoid OAuth). */
export function onDeepLink(handler: DeepLinkHandler): () => void {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

/** Dispatches a deep-link URL to all registered handlers. */
export function dispatchDeepLink(url: string): void {
  for (const handler of Array.from(handlers)) {
    try {
      void handler(url);
    } catch (err) {
      console.error("[DeepLink] Handler failed:", err);
    }
  }
}

/** Attaches NSH `UrlScheme.on("open")` listener once per process. */
export function initDeepLinkHandler(): () => void {
  if (stopUrlScheme !== null) return stopUrlScheme;
  try {
    stopUrlScheme = UrlScheme.on("open", (event) => {
      if (typeof event.url === "string" && event.url.length > 0) {
        dispatchDeepLink(event.url);
      }
    });
  } catch {
    stopUrlScheme = () => {};
  }
  return stopUrlScheme;
}

/** Resets registered deep-link listeners between tests. */
export function resetDeepLinkForTest(): void {
  handlers.clear();
}
