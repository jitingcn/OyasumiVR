import { batch, computed, openUrl, signal } from "nsh";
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
import { PulsoidHistory } from "./pulsoid-history";
import type { NativeHttpResponse } from "./vrchat-api/vrchat-auth";

export const SETTINGS_KEY_PULSOID_API = "PULSOID_API";
export const PULSOID_CLIENT_ID = "1fd0889e-be0c-4be5-ab68-9f750e3975b4";
export const PULSOID_REDIRECT_URI = "oyasumivr://integration/pulsoid/v1/redirect";

const PULSOID_PROFILE_URL = "https://dev.pulsoid.net/api/v1/profile";
const PULSOID_REALTIME_WS_URL = "wss://dev.pulsoid.net/api/v1/data/real_time";
const DEFAULT_STALE_TIMEOUT_MS = 10_000;
const DEFAULT_RECONNECT_INTERVAL_MS = 10_000;
const CSRF_TTL_MS = 60 * 60 * 1000;
const LOGIN_KEY = "PULSOID_LOGIN";

interface PendingLogin {
  state: string;
  expiresAt: number;
}

export interface PulsoidHeartRateSample {
  timestamp: number;
  bpm: number;
  gapBefore?: boolean;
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
let history = new PulsoidHistory();
const historyRevision = signal(0);
export const pulsoidConnected = signal<boolean>(false);
export const pulsoidLastReportedAt = signal<number | null>(null);

export const pulsoidLoggedIn = computed(() => accessTokenSignal() !== null);

export const pulsoidUsername = computed<string | null>(() => {
  if (!pulsoidLoggedIn()) return null;
  return pulsoidSettings().username ?? null;
});

let authGeneration = 0;
let savingLogin = false;
let pendingLogin: PendingLogin | null = null;
let customSocketFactory: PulsoidWebSocketFactory | null = null;
let activeSocket: PulsoidSocketLike | null = null;
let socketGeneration = 0;
let expiryTimer: number | undefined;
let staleTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectTimer: number | undefined;
let pruneTimer: ReturnType<typeof setInterval> | null = null;
let stopDeepLink: (() => void) | null = null;
let configuredStaleTimeoutMs = DEFAULT_STALE_TIMEOUT_MS;
let configuredReconnectIntervalMs = DEFAULT_RECONNECT_INTERVAL_MS;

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
  if (history.prune(nowMs)) historyRevision.update((value) => value + 1);
}

export function pulsoidHeartRateHistory(): PulsoidHeartRateSample[] {
  historyRevision();
  return history.snapshot(Date.now());
}

export function pulsoidHeartRateChart(): PulsoidHeartRateSample[][] {
  historyRevision();
  return history.chart(Date.now());
}

function recordHeartRateSample(bpm: number, timestamp: number): void {
  if (!Number.isFinite(bpm) || bpm <= 0) return;
  const normalizedBpm = Math.round(bpm);
  const sample: PulsoidHeartRateSample = { timestamp, bpm: normalizedBpm };
  const previous = pulsoidLastReportedAt();
  const staleMs = configuredStaleTimeoutMs > 0 ? configuredStaleTimeoutMs : DEFAULT_STALE_TIMEOUT_MS;
  if (
    previous !== null &&
    (pulsoidHeartRate() === null || timestamp < previous || timestamp - previous >= staleMs)
  ) {
    sample.gapBefore = true;
  }
  pulsoidLastReportedAt.set(timestamp);
  pulsoidHeartRate.set(normalizedBpm);

  history.append(sample);
  historyRevision.update((value) => value + 1);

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
  clearTimeout(reconnectTimer);
  reconnectTimer = undefined;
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

function scheduleReconnect(): void {
  if (configuredReconnectIntervalMs <= 0 || reconnectTimer !== undefined ||
      activeSocket || !accessTokenSignal() || expired()) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = undefined;
    openSocket();
  }, configuredReconnectIntervalMs);
}

function openSocket(): void {
  const token = accessTokenSignal();
  if (!token || activeSocket) return;
  if (expired()) {
    expireSession();
    return;
  }
  const gen = socketGeneration;
  const url = `${PULSOID_REALTIME_WS_URL}?access_token=${encodeURIComponent(token)}`;
  const factory = customSocketFactory ?? createNativePulsoidSocket;

  let socket: PulsoidSocketLike;
  try {
    socket = factory(url);
  } catch {
    scheduleReconnect();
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

  socket.onError(() => {
    if (gen !== socketGeneration) return;
    closeActiveSocket();
    scheduleReconnect();
  });

  socket.onClose(() => {
    if (gen !== socketGeneration) return;
    socketGeneration++;
    activeSocket = null;
    pulsoidConnected.set(false);
    scheduleReconnect();
  });
}

function expired(): boolean {
  const end = pulsoidSettings().expiresAt;
  return end !== undefined && !(end * 1000 > Date.now());
}

function scheduleExpiry(): void {
  const end = pulsoidSettings().expiresAt;
  if (end === undefined) return;
  const remaining = end * 1000 - Date.now();
  if (!(remaining > 0)) {
    expireSession();
    return;
  }
  expiryTimer = setTimeout(scheduleExpiry, Math.min(remaining, 2_147_483_647));
}

function showLoginFailure(description: string): void {
  showToast(t("toasts.pulsoid.loginFailed.title"), {
    description,
    tone: "destructive",
    timeout: 10_000,
  });
}

function expireSession(): void {
  showLoginFailure(t("settings.integrations.pulsoid.expired"));
  void disconnectPulsoid().catch(() => showLoginFailure(t("settings.integrations.pulsoid.saveFailed")));
}

function activate(token: string, settings: PulsoidApiSettings): void {
  batch(() => {
    pulsoidSettings.set(settings);
    accessTokenSignal.set(token);
  });
  scheduleExpiry();
  openSocket();
}

async function fetchPulsoidProfile(token: string): Promise<PulsoidProfile | null> {
  try {
    const response = await invokeCore<NativeHttpResponse>("http_request", {
      url: PULSOID_PROFILE_URL,
      method: "GET",
      headers: [["Authorization", `Bearer ${token}`]],
      body: null,
    });
    if (!(response?.status >= 200 && response.status < 300)) {
      return null;
    }
    const parsed = JSON.parse(response.body) as Partial<PulsoidProfile>;
    if (typeof parsed?.username === "string" && parsed.username.trim()) {
      return { username: parsed.username.trim() };
    }
    return null;
  } catch {
    return null;
  }
}

async function savePendingLogin(login: PendingLogin | null): Promise<void> {
  pendingLogin = login;
  try {
    await setStoreKey("cache", LOGIN_KEY, login, { immediate: true });
  } catch {
    if (pendingLogin === login) pendingLogin = null;
    throw new Error(t("settings.integrations.pulsoid.saveFailed"));
  }
}

export async function getPulsoidLoginUrl(): Promise<string> {
  const state = crypto.randomUUID();
  await savePendingLogin({ state, expiresAt: Date.now() + CSRF_TTL_MS });
  const url = new URL("https://pulsoid.net/oauth2/authorize");
  url.searchParams.append("client_id", PULSOID_CLIENT_ID);
  url.searchParams.append("redirect_uri", PULSOID_REDIRECT_URI);
  url.searchParams.append("response_type", "token");
  url.searchParams.append("scope", "data:heart_rate:read,profile:read");
  url.searchParams.append("state", state);
  return url.toString();
}

export async function loginPulsoid(): Promise<void> {
  const url = await getPulsoidLoginUrl();
  const result = await openUrl(url).catch(() => null);
  if (!result?.opened) throw new Error(t("toasts.pulsoid.loginFailed.title"));
}

export async function connectPulsoid(
  token: string,
  options: PulsoidConnectOptions = {}
): Promise<void> {
  const trimmed = token.trim();
  const seconds = options.expiresIn;
  if (!trimmed || /\s/.test(trimmed)) throw new Error(t("settings.integrations.pulsoid.tokenInvalid"));
  if (pulsoidLoggedIn() || savingLogin ||
      (seconds !== undefined && (!Number.isSafeInteger(seconds) || seconds <= 0))) {
    throw new Error(t("settings.integrations.pulsoid.callbackInvalid"));
  }

  const generation = ++authGeneration;
  const expiresAt = seconds === undefined ? undefined : Date.now() / 1000 + seconds;
  const profile = await fetchPulsoidProfile(trimmed);
  if (!profile) throw new Error(t("settings.integrations.pulsoid.tokenInvalid"));

  const protectedToken = await protectSecret(trimmed).catch(() => null);
  if (!protectedToken || protectedToken === trimmed) {
    throw new Error(t("settings.integrations.pulsoid.saveFailed"));
  }
  if (generation !== authGeneration) throw new Error(t("settings.integrations.pulsoid.callbackInvalid"));
  if (pendingLogin) await savePendingLogin(null);
  if (generation !== authGeneration) throw new Error(t("settings.integrations.pulsoid.callbackInvalid"));
  if (expiresAt !== undefined && expiresAt * 1000 <= Date.now()) {
    throw new Error(t("settings.integrations.pulsoid.expired"));
  }

  const settings: PulsoidApiSettings = {
    version: 2,
    accessToken: protectedToken,
    expiresAt,
    username: profile.username,
  };
  savingLogin = true;
  try {
    await setStoreKey("settings", SETTINGS_KEY_PULSOID_API, settings, { immediate: true });
  } catch {
    throw new Error(t("settings.integrations.pulsoid.saveFailed"));
  } finally {
    savingLogin = false;
  }
  if (generation !== authGeneration) throw new Error(t("settings.integrations.pulsoid.callbackInvalid"));
  activate(trimmed, settings);
  if (!pulsoidLoggedIn()) throw new Error(t("settings.integrations.pulsoid.expired"));
}

function clearSession(): void {
  authGeneration++;
  clearTimeout(expiryTimer);
  expiryTimer = undefined;
  clearStaleTimer();
  closeActiveSocket();
  batch(() => {
    accessTokenSignal.set(null);
    pulsoidHeartRate.set(null);
    pulsoidSettings.set(deepClone(PULSOID_API_SETTINGS_DEFAULT));
  });
}

export async function disconnectPulsoid(): Promise<void> {
  clearSession();
  await Promise.all([
    pendingLogin ? savePendingLogin(null) : undefined,
    setStoreKey("settings", SETTINGS_KEY_PULSOID_API, PULSOID_API_SETTINGS_DEFAULT, { immediate: true }),
  ]);
}

export async function handlePulsoidDeepLink(rawUrl: string): Promise<boolean> {
  if (rawUrl.split(/[?#]/, 1)[0].toLowerCase() !== PULSOID_REDIRECT_URI) return false;
  const url = new URL(rawUrl);
  const params = new URLSearchParams(url.hash.slice(1));
  url.searchParams.forEach((value, key) => params.append(key, value));
  const state = params.get("state");
  const invalid = t("settings.integrations.pulsoid.callbackInvalid");
  if (!state || params.getAll("state").length !== 1 || state !== pendingLogin?.state ||
      !(pendingLogin.expiresAt > Date.now()) || pulsoidLoggedIn()) {
    showLoginFailure(invalid);
    return false;
  }

  const generation = authGeneration;
  try {
    await savePendingLogin(null);
    const token = params.get("access_token");
    const ttl = params.get("expires_in");
    if (generation !== authGeneration || params.has("error") || !token || !ttl ||
        params.getAll("access_token").length !== 1 || params.getAll("expires_in").length !== 1 ||
        !/^\d+$/.test(ttl)) {
      throw new Error(invalid);
    }
    await connectPulsoid(token, { expiresIn: Number(ttl) });
  } catch (error) {
    showLoginFailure(error instanceof Error ? error.message : invalid);
    return false;
  }
  showToast(t("toasts.pulsoid.connected.title"), {
    description: t("toasts.pulsoid.connected.message", { username: pulsoidUsername() ?? "" }),
    tone: "success",
  });
  return true;
}

export function injectHeartRateSampleForTest(bpm: number, timestamp = Date.now()): void {
  recordHeartRateSample(bpm, timestamp);
}

async function loadPersistedSettings(): Promise<void> {
  const settings = getStoreKey("settings", SETTINGS_KEY_PULSOID_API, PULSOID_API_SETTINGS_DEFAULT);
  pendingLogin = getStoreKey<PendingLogin | null>("cache", LOGIN_KEY, null);
  if (!settings.accessToken) return;
  if (settings.expiresAt !== undefined && !(settings.expiresAt * 1000 > Date.now())) {
    expireSession();
    return;
  }
  const generation = authGeneration;
  const token = await unprotectSecret(settings.accessToken);
  if (generation !== authGeneration) return;
  if (token) activate(token, settings);
  else showLoginFailure(t("settings.integrations.pulsoid.tokenInvalid"));
}

export async function initPulsoidService(options: PulsoidInitOptions = {}): Promise<void> {
  if (stopDeepLink) return;
  configuredStaleTimeoutMs = options.staleTimeoutMs ?? DEFAULT_STALE_TIMEOUT_MS;
  configuredReconnectIntervalMs = options.reconnectIntervalMs ?? DEFAULT_RECONNECT_INTERVAL_MS;
  await loadPersistedSettings();
  stopDeepLink = onDeepLink(async (url) => {
    await handlePulsoidDeepLink(url);
  });
  if (pruneTimer === null) {
    pruneTimer = setInterval(() => {
      pruneHistory(Date.now());
    }, 60 * 60 * 1000);
  }
}

export function resetPulsoidForTest(): void {
  clearSession();
  pendingLogin = null;
  if (pruneTimer !== null) {
    clearInterval(pruneTimer);
    pruneTimer = null;
  }
  stopDeepLink?.();
  stopDeepLink = null;
  customSocketFactory = null;
  heartRateSampleListeners.clear();
  history = new PulsoidHistory();
  historyRevision.update((value) => value + 1);
  pulsoidConnected.set(false);
  pulsoidLastReportedAt.set(null);
  configuredStaleTimeoutMs = DEFAULT_STALE_TIMEOUT_MS;
  configuredReconnectIntervalMs = DEFAULT_RECONNECT_INTERVAL_MS;
}
