import { computed, effect, openUrl, signal } from "nsh";
import { connect as connectWebSocket, type WebSocketConnection } from "websocket";
import { t } from "../../i18n";
import {
  PULSOID_API_SETTINGS_DEFAULT,
  type PulsoidApiSettings,
} from "../../models/pulsoid-api-settings";
import { deepClone } from "../../utils/object-utils";
import { protectSecret, unprotectSecret } from "../../utils/secrets";
import {
  getStoreKey,
  invokeCore,
  onDeepLink,
  setStoreKey,
  showToast,
} from "../foundation";
import type { NativeHttpResponse } from "./vrchat-api/vrchat-auth";

export const SETTINGS_KEY_PULSOID_API = "PULSOID_API";
export const PULSOID_CLIENT_ID = "1fd0889e-be0c-4be5-ab68-9f750e3975b4";
export const PULSOID_REDIRECT_URI = "oyasumivr://integration/pulsoid/v1/redirect";

const PULSOID_PROFILE_URL = "https://dev.pulsoid.net/api/v1/profile";
const PULSOID_REALTIME_WS_URL = "wss://dev.pulsoid.net/api/v1/data/real_time";
const HISTORY_LENGTH_MS = 12 * 60 * 60 * 1000; // 12 hours
const DEFAULT_STALE_TIMEOUT_MS = 10_000;
const DEFAULT_RECONNECT_INTERVAL_MS = 10_000;
const CSRF_TTL_MS = 60 * 60 * 1000;

export interface PulsoidHeartRateSample {
  timestamp: number;
  bpm: number;
}

export interface PulsoidProfile {
  channel?: string;
  username: string;
  mobile_login?: boolean;
  heart_rate?: boolean;
}

export interface PulsoidSocketLike {
  onOpen(handler: () => void): void;
  onMessage(handler: (data: string) => void): void;
  onError(handler: (error: unknown) => void): void;
  onClose(handler: (code: number, reason: string) => void): void;
  close(): void;
}

export type PulsoidWebSocketFactory = (url: string) => PulsoidSocketLike;

export interface PulsoidConnectOptions {
  expiresIn?: number;
  username?: string;
  fetchProfile?: boolean;
}

export interface PulsoidInitOptions {
  staleTimeoutMs?: number;
  reconnectIntervalMs?: number;
}

interface PulsoidMessage {
  measured_at?: number;
  data?: {
    heart_rate?: number;
  };
}

const accessTokenSignal = signal<string | null>(null);
export const pulsoidSettings = signal<PulsoidApiSettings>(deepClone(PULSOID_API_SETTINGS_DEFAULT));
export const pulsoidHeartRate = signal<number | null>(null);
export const pulsoidHeartRateHistory = signal<PulsoidHeartRateSample[]>([]);
export const pulsoidConnected = signal<boolean>(false);
export const pulsoidLastReportedAt = signal<number | null>(null);

export const pulsoidLoggedIn = computed<boolean>(() => {
  const token = accessTokenSignal();
  if (!token) return false;
  const expiresAt = pulsoidSettings().expiresAt;
  if (expiresAt !== undefined && expiresAt < Date.now() / 1000) return false;
  return true;
});

export const pulsoidUsername = computed<string | null>(() => {
  if (!pulsoidLoggedIn()) return null;
  return pulsoidSettings().username ?? null;
});

const serviceActive = signal(false);
let socketEffectInstalled = false;
let initialized = false;
let customSocketFactory: PulsoidWebSocketFactory | null = null;
let activeSocket: PulsoidSocketLike | null = null;
let socketGeneration = 0;
let storedAccessToken: { plain: string; protected: string } | null = null;
let pendingSave: Promise<void> = Promise.resolve();
let staleTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectTimer: ReturnType<typeof setInterval> | null = null;
let pruneTimer: ReturnType<typeof setInterval> | null = null;
let stopDeepLink: (() => void) | null = null;
let configuredStaleTimeoutMs = DEFAULT_STALE_TIMEOUT_MS;
let configuredReconnectIntervalMs = DEFAULT_RECONNECT_INTERVAL_MS;

const csrfCache = new Map<string, ReturnType<typeof setTimeout>>();
const heartRateSampleListeners = new Set<(sample: PulsoidHeartRateSample) => void>();

function createNativePulsoidSocket(url: string): PulsoidSocketLike {
  const handlers: {
    open: (() => void) | null;
    message: ((data: string) => void) | null;
    error: ((error: unknown) => void) | null;
    close: ((code: number, reason: string) => void) | null;
  } = {
    open: null,
    message: null,
    error: null,
    close: null,
  };
  let conn: WebSocketConnection | null = null;
  let closed = false;

  void (async () => {
    try {
      conn = await connectWebSocket(url);
      if (closed) {
        await conn.close().catch(() => undefined);
        return;
      }
      handlers.open?.();
      while (!closed) {
        const frame = await conn.read();
        if (frame === null) break;
        const text = typeof frame === "string" ? frame : new TextDecoder().decode(frame);
        handlers.message?.(text);
      }
      if (!closed) {
        closed = true;
        handlers.close?.(conn.closeCode ?? 1000, conn.closeReason ?? "");
      }
    } catch (err) {
      if (!closed) {
        closed = true;
        handlers.error?.(err);
        handlers.close?.(1006, err instanceof Error ? err.message : String(err));
      }
    }
  })();

  return {
    onOpen(handler) {
      handlers.open = handler;
    },
    onMessage(handler) {
      handlers.message = handler;
    },
    onError(handler) {
      handlers.error = handler;
    },
    onClose(handler) {
      handlers.close = handler;
    },
    close() {
      if (closed) return;
      closed = true;
      if (conn) {
        void conn.close().catch(() => undefined);
      }
    },
  };
}

export function setPulsoidWebSocketFactory(factory: PulsoidWebSocketFactory | null): void {
  customSocketFactory = factory;
}

export function onPulsoidHeartRateSample(
  listener: (sample: PulsoidHeartRateSample) => void
): () => void {
  heartRateSampleListeners.add(listener);
  return () => {
    heartRateSampleListeners.delete(listener);
  };
}

function clearStaleTimer(): void {
  if (staleTimer !== null) {
    clearTimeout(staleTimer);
    staleTimer = null;
  }
}

function scheduleStaleTimeout(): void {
  clearStaleTimer();
  if (configuredStaleTimeoutMs <= 0) return;
  staleTimer = setTimeout(() => {
    staleTimer = null;
    pulsoidHeartRate.set(null);
  }, configuredStaleTimeoutMs);
}

function pruneHistory(nowMs: number): void {
  const cutoff = nowMs - HISTORY_LENGTH_MS;
  const current = pulsoidHeartRateHistory();
  if (current.length === 0 || current[0].timestamp >= cutoff) return;
  pulsoidHeartRateHistory.set(current.filter((entry) => entry.timestamp >= cutoff));
}

function recordHeartRateSample(bpm: number, timestamp: number): void {
  if (!Number.isFinite(bpm) || bpm <= 0) return;
  const normalizedBpm = Math.round(bpm);
  const sample: PulsoidHeartRateSample = { timestamp, bpm: normalizedBpm };
  pulsoidLastReportedAt.set(timestamp);
  pulsoidHeartRate.set(normalizedBpm);

  const cutoff = timestamp - HISTORY_LENGTH_MS;
  pulsoidHeartRateHistory.update((prev) => {
    const next = prev.length > 0 && prev[0].timestamp < cutoff
      ? prev.filter((entry) => entry.timestamp >= cutoff)
      : [...prev];
    next.push(sample);
    return next;
  });

  scheduleStaleTimeout();

  for (const listener of Array.from(heartRateSampleListeners)) {
    try {
      listener(sample);
    } catch (err) {
      console.error("[Pulsoid] Heart rate sample listener failed:", err);
    }
  }
}

function parseSocketMessage(raw: string): void {
  let parsed: PulsoidMessage;
  try {
    parsed = JSON.parse(raw) as PulsoidMessage;
  } catch {
    console.warn("[Pulsoid] Could not parse WebSocket message");
    return;
  }
  const bpm = parsed?.data?.heart_rate;
  if (typeof bpm !== "number" || !Number.isFinite(bpm) || bpm <= 0) return;
  const ts =
    typeof parsed.measured_at === "number" && Number.isFinite(parsed.measured_at)
      ? parsed.measured_at
      : Date.now();
  recordHeartRateSample(bpm, ts);
}

function closeActiveSocket(): void {
  socketGeneration += 1;
  if (activeSocket) {
    try {
      activeSocket.close();
    } catch {
      // Ignore close errors.
    }
    activeSocket = null;
  }
  pulsoidConnected.set(false);
}

function openSocket(token: string): void {
  closeActiveSocket();
  const gen = socketGeneration;
  const url = `${PULSOID_REALTIME_WS_URL}?access_token=${encodeURIComponent(token)}`;
  const factory = customSocketFactory ?? createNativePulsoidSocket;

  let socket: PulsoidSocketLike;
  try {
    socket = factory(url);
  } catch (err) {
    console.error("[Pulsoid] Failed to create WebSocket:", err);
    pulsoidConnected.set(false);
    return;
  }
  activeSocket = socket;

  socket.onOpen(() => {
    if (gen !== socketGeneration) return;
    pulsoidConnected.set(true);
  });

  socket.onMessage((data) => {
    if (gen !== socketGeneration) return;
    parseSocketMessage(data);
  });

  socket.onError((err) => {
    if (gen !== socketGeneration) return;
    console.error("[Pulsoid] WebSocket error:", err);
  });

  socket.onClose(() => {
    if (gen !== socketGeneration) return;
    if (activeSocket === socket) {
      activeSocket = null;
    }
    pulsoidConnected.set(false);
  });
}

async function writeSettingsNow(): Promise<void> {
  const plain = accessTokenSignal();
  const current = pulsoidSettings();
  let protectedToken: string | undefined;

  if (plain) {
    if (storedAccessToken?.plain === plain) {
      protectedToken = storedAccessToken.protected;
    } else {
      try {
        protectedToken = (await protectSecret(plain)) ?? undefined;
        storedAccessToken = protectedToken ? { plain, protected: protectedToken } : null;
      } catch (err) {
        console.error("[Pulsoid] Could not protect access token:", err);
        protectedToken = undefined;
        storedAccessToken = null;
      }
    }
  } else {
    storedAccessToken = null;
  }

  const persisted: PulsoidApiSettings = {
    version: 2,
    accessToken: protectedToken,
    expiresAt: current.expiresAt,
    username: current.username,
  };
  pulsoidSettings.set(persisted);
  setStoreKey("settings", SETTINGS_KEY_PULSOID_API, persisted);
}

function saveSettingsSerialized(): Promise<void> {
  pendingSave = pendingSave.catch(() => undefined).then(() => writeSettingsNow());
  return pendingSave;
}

async function fetchPulsoidProfile(token: string): Promise<PulsoidProfile | null> {
  try {
    const response = await invokeCore<NativeHttpResponse>("http_request", {
      url: PULSOID_PROFILE_URL,
      method: "GET",
      headers: [["Authorization", `Bearer ${token}`]],
      body: null,
    });
    if (!response || response.status < 200 || response.status >= 300) {
      return null;
    }
    const parsed = JSON.parse(response.body) as Partial<PulsoidProfile>;
    if (typeof parsed?.username === "string" && parsed.username.length > 0) {
      return {
        username: parsed.username,
        channel: parsed.channel,
        mobile_login: parsed.mobile_login,
        heart_rate: parsed.heart_rate,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function getPulsoidLoginUrl(): string {
  const state =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "")
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  const expiryTimer = setTimeout(() => {
    csrfCache.delete(state);
  }, CSRF_TTL_MS);
  csrfCache.set(state, expiryTimer);

  const url = new URL("https://pulsoid.net/oauth2/authorize");
  url.searchParams.append("client_id", PULSOID_CLIENT_ID);
  url.searchParams.append("redirect_uri", PULSOID_REDIRECT_URI);
  url.searchParams.append("response_type", "token");
  url.searchParams.append("scope", "data:heart_rate:read,profile:read");
  url.searchParams.append("state", state);
  return url.toString();
}

export async function loginPulsoid(): Promise<void> {
  await openUrl(getPulsoidLoginUrl());
}

export async function connectPulsoid(
  token: string,
  options: PulsoidConnectOptions = {}
): Promise<void> {
  const trimmed = token.trim();
  if (!trimmed) {
    throw new Error("Pulsoid access token must not be empty");
  }

  const expiresAt =
    options.expiresIn !== undefined && Number.isFinite(options.expiresIn)
      ? Math.floor(Date.now() / 1000) + options.expiresIn
      : undefined;

  let username = options.username;
  if (username === undefined && options.fetchProfile !== false) {
    const profile = await fetchPulsoidProfile(trimmed);
    if (profile?.username) {
      username = profile.username;
    }
  }

  accessTokenSignal.set(trimmed);
  pulsoidSettings.set({
    version: 2,
    accessToken: undefined,
    expiresAt,
    username,
  });

  await saveSettingsSerialized();
  openSocket(trimmed);
}

export async function disconnectPulsoid(): Promise<void> {
  clearStaleTimer();
  closeActiveSocket();
  accessTokenSignal.set(null);
  storedAccessToken = null;
  pulsoidHeartRate.set(null);
  pulsoidSettings.set(deepClone(PULSOID_API_SETTINGS_DEFAULT));
  await saveSettingsSerialized();
}

function parseQueryString(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const cleaned = raw.startsWith("?") || raw.startsWith("#") ? raw.slice(1) : raw;
  if (!cleaned) return out;
  for (const part of cleaned.split("&")) {
    if (!part) continue;
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) {
      out[decodeURIComponent(part)] = "";
    } else {
      const key = decodeURIComponent(part.slice(0, eqIdx));
      const val = decodeURIComponent(part.slice(eqIdx + 1).replace(/\+/g, " "));
      out[key] = val;
    }
  }
  return out;
}

function isPulsoidDeepLink(rawUrl: string): boolean {
  const lower = rawUrl.trim().toLowerCase();
  return (
    lower.startsWith("oyasumivr://pulsoid") ||
    lower.startsWith("oyasumivr://integration/pulsoid")
  );
}

export async function handlePulsoidDeepLink(rawUrl: string): Promise<boolean> {
  if (!isPulsoidDeepLink(rawUrl)) return false;

  let queryParams: Record<string, string> = {};
  let fragmentParams: Record<string, string> = {};
  try {
    const parsed = new URL(rawUrl);
    queryParams = parseQueryString(parsed.search);
    fragmentParams = parseQueryString(parsed.hash);
  } catch {
    const hashIdx = rawUrl.indexOf("#");
    const queryIdx = rawUrl.indexOf("?");
    if (hashIdx !== -1) {
      fragmentParams = parseQueryString(rawUrl.slice(hashIdx + 1));
    }
    if (queryIdx !== -1 && (hashIdx === -1 || queryIdx < hashIdx)) {
      queryParams = parseQueryString(
        rawUrl.slice(queryIdx + 1, hashIdx === -1 ? undefined : hashIdx)
      );
    }
  }

  const errorCode = queryParams.error ?? fragmentParams.error;
  const errorDescription = queryParams.error_description ?? fragmentParams.error_description;
  const state = fragmentParams.state ?? queryParams.state;
  const accessToken = fragmentParams.access_token ?? queryParams.access_token;
  const expiresInRaw = fragmentParams.expires_in ?? queryParams.expires_in;

  let failed = false;
  if (errorCode) {
    failed = true;
    console.error(`[Pulsoid] OAuth error response: ${errorDescription ?? ""} (${errorCode})`);
  } else if (csrfCache.size > 0 && (!state || !csrfCache.has(state))) {
    failed = true;
    console.error(`[Pulsoid] OAuth CSRF check failed for state: ${state ?? "<missing>"}`);
  } else if (!accessToken) {
    failed = true;
    console.error("[Pulsoid] OAuth callback missing access_token");
  }

  if (failed) {
    const errorDetails = errorDescription
      ? ` Pulsoid: ${errorDescription} (${errorCode})`
      : errorCode
        ? ` Pulsoid: ${errorCode}`
        : "";
    showToast(t("toasts.pulsoid.loginFailed.title"), {
      description: t("toasts.pulsoid.loginFailed.message", { errorDetails }),
      tone: "destructive",
      timeout: 10_000,
    });
    return false;
  }

  if (state && csrfCache.has(state)) {
    const timer = csrfCache.get(state);
    if (timer !== undefined) clearTimeout(timer);
    csrfCache.delete(state);
  }

  const parsedExpiry = expiresInRaw !== undefined ? Number.parseInt(expiresInRaw, 10) : NaN;
  const expiresIn = Number.isFinite(parsedExpiry) ? parsedExpiry : undefined;

  await connectPulsoid(accessToken, { expiresIn, fetchProfile: true });

  const username = pulsoidSettings().username;
  if (username) {
    showToast(t("toasts.pulsoid.connected.title"), {
      description: t("toasts.pulsoid.connected.message", { username }),
      tone: "success",
    });
  }
  return true;
}

export function injectHeartRateSampleForTest(bpm: number, timestamp = Date.now()): void {
  recordHeartRateSample(bpm, timestamp);
}

async function loadPersistedSettings(): Promise<void> {
  const loaded = getStoreKey<PulsoidApiSettings>(
    "settings",
    SETTINGS_KEY_PULSOID_API,
    PULSOID_API_SETTINGS_DEFAULT
  );
  const normalized: PulsoidApiSettings = {
    version: 2,
    accessToken: loaded.accessToken,
    expiresAt: loaded.expiresAt,
    username: loaded.username,
  };

  const plain = await unprotectSecret(normalized.accessToken);
  const expired =
    normalized.expiresAt !== undefined && normalized.expiresAt < Date.now() / 1000;

  if (expired || !plain) {
    accessTokenSignal.set(null);
    storedAccessToken = null;
    if (expired) {
      normalized.accessToken = undefined;
      normalized.expiresAt = undefined;
      pulsoidSettings.set(normalized);
      await saveSettingsSerialized();
      return;
    }
  } else {
    accessTokenSignal.set(plain);
    storedAccessToken = normalized.accessToken
      ? { plain, protected: normalized.accessToken }
      : null;
  }
  pulsoidSettings.set(normalized);
}

export async function initPulsoidService(options: PulsoidInitOptions = {}): Promise<void> {
  configuredStaleTimeoutMs = options.staleTimeoutMs ?? DEFAULT_STALE_TIMEOUT_MS;
  configuredReconnectIntervalMs = options.reconnectIntervalMs ?? DEFAULT_RECONNECT_INTERVAL_MS;
  serviceActive.set(true);

  if (!stopDeepLink) {
    stopDeepLink = onDeepLink((url) => {
      if (isPulsoidDeepLink(url)) {
        void handlePulsoidDeepLink(url);
      }
    });
  }

  await loadPersistedSettings();

  if (!socketEffectInstalled) {
    socketEffectInstalled = true;
    effect(() => {
      if (!serviceActive()) return;
      const token = accessTokenSignal();
      if (token) {
        if (!activeSocket) {
          openSocket(token);
        }
      } else {
        closeActiveSocket();
      }
    });
  }

  if (!initialized) {
    initialized = true;
    if (configuredReconnectIntervalMs > 0) {
      reconnectTimer = setInterval(() => {
        if (!serviceActive()) return;
        const token = accessTokenSignal();
        if (token && !pulsoidConnected() && !activeSocket) {
          openSocket(token);
        }
      }, configuredReconnectIntervalMs);
    }
    pruneTimer = setInterval(() => {
      pruneHistory(Date.now());
    }, 60 * 60 * 1000);
  }
}

export function resetPulsoidForTest(): void {
  serviceActive.set(false);
  initialized = false;
  clearStaleTimer();
  if (reconnectTimer !== null) {
    clearInterval(reconnectTimer);
    reconnectTimer = null;
  }
  if (pruneTimer !== null) {
    clearInterval(pruneTimer);
    pruneTimer = null;
  }
  stopDeepLink?.();
  stopDeepLink = null;
  for (const timer of csrfCache.values()) {
    clearTimeout(timer);
  }
  csrfCache.clear();
  closeActiveSocket();
  customSocketFactory = null;
  storedAccessToken = null;
  pendingSave = Promise.resolve();
  heartRateSampleListeners.clear();
  accessTokenSignal.set(null);
  pulsoidSettings.set(deepClone(PULSOID_API_SETTINGS_DEFAULT));
  pulsoidHeartRate.set(null);
  pulsoidHeartRateHistory.set([]);
  pulsoidConnected.set(false);
  pulsoidLastReportedAt.set(null);
  configuredStaleTimeoutMs = DEFAULT_STALE_TIMEOUT_MS;
  configuredReconnectIntervalMs = DEFAULT_RECONNECT_INTERVAL_MS;
}
