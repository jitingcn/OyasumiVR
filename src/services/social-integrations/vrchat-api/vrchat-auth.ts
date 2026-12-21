import { batch, computed, signal } from "nsh";
import {
  getActiveVRChatProfile,
  getVRChatAccountSecret,
  normalizeVRChatAccountProfile,
  parseVRChatAccountSecret,
  VRCHAT_ACCOUNT_SECRET_EMPTY,
  VRCHAT_API_SETTINGS_DEFAULT,
  type VRChatAccountProfile,
  type VRChatApiSettings,
  type VRChatCredentials,
} from "../../../models/vrchat-api-settings";
import type {
  VRChatAuthStatus,
  VRChatCurrentUser,
} from "../../../models/vrchat";
import { deepClone } from "../../../utils/object-utils";
import { sleep } from "../../../utils/promise-utils";
import { protectSecret, unprotectSecret } from "../../../utils/secrets";
import { vrcStatusMessagesMatch } from "../../../utils/status-utils";
import { closeModal, desktopModals, getStoreKey, invokeCore, openModal, runtimeInfo, setStoreKey } from "../../foundation";

export const VRCHAT_API_BASE_URL = "https://api.vrchat.cloud/api/1";
export const SETTINGS_KEY_VRCHAT_API = "VRCHAT_API";

export type VRChatVerify2FAMethod = "totp" | "otp" | "emailotp";

export interface NativeHttpRequest {
  url: string;
  method: string;
  headers: Array<[string, string]>;
  body?: string | null;
  timeoutMs?: number;
}

export interface NativeHttpResponse {
  status: number;
  headers: Array<[string, string]>;
  body: string;
}

export type VRChatLoginResult =
  | { status: "LOGGED_IN"; user: VRChatCurrentUser }
  | { status: "2FA_REQUIRED"; method: VRChatVerify2FAMethod }
  | { status: "ERROR"; error: string };

export type VRChatVerify2FAResult =
  | { status: "LOGGED_IN"; user: VRChatCurrentUser }
  | { status: "ERROR"; error: string };


export class VRChatHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: string,
    public readonly headers: Array<[string, string]> = []
  ) {
    super(`VRChat HTTP ${status}`);
  }
}

export class StatusMessageRewrites {
  private readonly learned = new Map<string, string>();
  private streak: { sent: string; stored: string; count: number } | null = null;

  public matches(sent: string, stored: string | undefined): boolean {
    return (
      vrcStatusMessagesMatch(sent, stored) ||
      (stored !== undefined && this.learned.get(sent) === stored)
    );
  }

  public reset(): void {
    this.streak = null;
  }

  public record(sent: string, stored: string): boolean {
    if (this.matches(sent, stored)) {
      this.streak = null;
      return false;
    }
    const continues = this.streak?.sent === sent && this.streak.stored === stored;
    this.streak = { sent, stored, count: continues ? this.streak!.count + 1 : 1 };
    if (this.streak.count < 3) return false;
    this.learned.set(sent, stored);
    this.streak = null;
    return true;
  }
}

const settingsSignal = signal<VRChatApiSettings>(deepClone(VRCHAT_API_SETTINGS_DEFAULT));

export const vrchatStatus = signal<VRChatAuthStatus>("PRE_INIT");
export const vrchatUser = signal<VRChatCurrentUser | null>(null);
export const vrchatLoginModals = signal(desktopModals);
export const vrchat2faRequired = signal<VRChatVerify2FAMethod | null>(null);
export const vrchatVerifiedLoginPending = signal(false);
export const vrchatSessionExpired = signal<boolean>(false);

function toPublicProfile(profile: VRChatAccountProfile): VRChatAccountProfile {
  return {
    ...profile,
    protectedSecret: null,
    authCookie: null,
    twoFactorCookie: null,
    twoFactorCookieLoginIdentifierHash: null,
    pendingTwoFactorLoginIdentifier: null,
    rememberedCredentials: null,
  };
}

export const vrchatProfiles = computed<VRChatAccountProfile[]>(() =>
  settingsSignal()
    .profiles.filter((profile) => !profile.draft)
    .map(toPublicProfile)
);

export const vrchatActiveProfile = computed<VRChatAccountProfile | null>(() => {
  const active = getActiveVRChatProfile(settingsSignal());
  return active ? toPublicProfile(active) : null;
});

const protectedSecrets = new WeakMap<VRChatAccountProfile, string>();
const sessionListeners = new Set<() => void>();
let settingsPersistChain: Promise<void> = Promise.resolve();
let challenge: VRChatAccountProfile | null = null;
let attempt = 0;
let retryTimer: number | undefined;
let lastUserUpdateAt = 0;
let lastStatusUpdateAt = 0;
let statusTimer: number | undefined;
let pollingAttempt: number | undefined;
let signingIn: number | undefined;

export function onVrchatSessionChange(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}

export function cancelVrchatLogin(modals?: typeof desktopModals): void {
  if (modals && modals !== vrchatLoginModals()) return;
  attempt++;
  clearTimeout(retryTimer);
  retryTimer = undefined;
  challenge = null;
  vrchat2faRequired.set(null);
  vrchatVerifiedLoginPending.set(false);
  vrchatLoginModals.set(desktopModals);
}

export function stopVrchatAuth(): Promise<void> {
  clearInterval(statusTimer);
  cancelVrchatLogin();
  return settingsPersistChain;
}

export function getVrchatUserAgent(): string {
  const info = runtimeInfo();
  return `OyasumiVR/${info.version} (https://github.com/Raphiiko/OyasumiVR)`;
}

function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function hashLoginIdentifier(identifier: string): Promise<string> {
  const normalized = identifier.trim().toLowerCase();
  if (typeof crypto !== "undefined" && crypto.subtle && typeof crypto.subtle.digest === "function") {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return encodeBase64(normalized);
}

function generateProfileId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `vrc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function extractSetCookieValues(
  headers: Array<[string, string]> | Record<string, string> | undefined
): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!headers) return cookies;
  const pairs: Array<[string, string]> = Array.isArray(headers)
    ? headers
    : Object.entries(headers);
  for (const [rawName, rawValue] of pairs) {
    if (rawName.toLowerCase() !== "set-cookie") continue;
    const firstPart = rawValue.split(";")[0]?.trim() ?? "";
    const eqIndex = firstPart.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = firstPart.slice(0, eqIndex).trim();
    const value = firstPart.slice(eqIndex + 1).trim();
    if (name) {
      cookies[name] = value;
    }
  }
  return cookies;
}

export async function vrchatHttpRequest(options: {
  url: string;
  method?: string;
  headers?: Record<string, string> | Array<[string, string]>;
  body?: string | null;
  timeoutMs?: number;
}): Promise<NativeHttpResponse> {
  const pairs: Array<[string, string]> = Array.isArray(options.headers)
    ? [...options.headers]
    : Object.entries(options.headers ?? {});
  const hasOrigin = pairs.some(([name]) => name.toLowerCase() === "origin");
  if (!hasOrigin) {
    pairs.push(["Origin", ""]);
  }
  const hasUserAgent = pairs.some(([name]) => name.toLowerCase() === "user-agent");
  if (!hasUserAgent) {
    pairs.push(["User-Agent", getVrchatUserAgent()]);
  }
  const request: NativeHttpRequest = {
    url: options.url,
    method: (options.method ?? "GET").toUpperCase(),
    headers: pairs,
    body: options.body ?? null,
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  };
  const response = await invokeCore<NativeHttpResponse>("http_request", {
    url: request.url,
    method: request.method,
    headers: request.headers,
    body: request.body,
    ...(request.timeoutMs !== undefined ? { timeoutMs: request.timeoutMs } : {}),
  });
  return {
    status: response?.status ?? 0,
    headers: Array.isArray(response?.headers) ? response.headers : [],
    body: typeof response?.body === "string" ? response.body : "",
  };
}

export function getActiveInternalProfile(): VRChatAccountProfile | null {
  return getActiveVRChatProfile(settingsSignal());
}

export function buildProfileRequestHeaders(
  profile: VRChatAccountProfile,
  options: {
    contentType?: string;
    includeAuthCookie?: boolean;
    includeTwoFactorCookie?: boolean;
    authorization?: string;
  } = {}
): Array<[string, string]> {
  const {
    contentType = "application/json",
    includeAuthCookie = true,
    includeTwoFactorCookie = true,
    authorization,
  } = options;
  const cookies: string[] = [];
  if (includeAuthCookie && profile.authCookie) {
    cookies.push(`auth=${profile.authCookie}`);
  }
  if (includeTwoFactorCookie && profile.twoFactorCookie) {
    cookies.push(`twoFactorAuth=${profile.twoFactorCookie}`);
  }
  const headers: Array<[string, string]> = [
    ["User-Agent", getVrchatUserAgent()],
    ["Content-Type", contentType],
    ["Origin", ""],
  ];
  if (cookies.length > 0) {
    headers.push(["Cookie", cookies.join("; ")]);
  }
  if (authorization) {
    headers.push(["Authorization", authorization]);
  }
  return headers;
}

async function protectProfileSecret(profile: VRChatAccountProfile): Promise<string | null> {
  const cached = protectedSecrets.get(profile);
  if (cached) return cached;
  const secret = getVRChatAccountSecret(profile);
  const hasAny =
    secret.authCookie !== null ||
    secret.twoFactorCookie !== null ||
    secret.twoFactorCookieLoginIdentifierHash !== null ||
    secret.pendingTwoFactorLoginIdentifier !== null ||
    secret.rememberCredentials ||
    secret.rememberedCredentials !== null;
  if (!hasAny) return null;
  const stored = await protectSecret(JSON.stringify(secret));
  if (!stored) throw new Error("Failed to protect VRChat profile");
  protectedSecrets.set(profile, stored);
  return stored;
}

async function persistSettings(settings: VRChatApiSettings): Promise<void> {
  const storedProfiles = await Promise.all(
    settings.profiles.map(async (profile) => {
      if (profile.secretLocked && profile.protectedSecret) {
        return {
          ...profile,
          ...VRCHAT_ACCOUNT_SECRET_EMPTY,
        };
      }
      const protectedSecret = await protectProfileSecret(profile);
      return {
        ...profile,
        ...VRCHAT_ACCOUNT_SECRET_EMPTY,
        protectedSecret,
        secretLocked: false,
      };
    })
  );
  const toStore: VRChatApiSettings = {
    version: 7,
    profiles: storedProfiles,
    activeProfileId: settings.activeProfileId,
  };
  await setStoreKey("settings", SETTINGS_KEY_VRCHAT_API, toStore, { immediate: true });
}

function mutateSettings(
  mutator: (current: VRChatApiSettings) => VRChatApiSettings,
  committed?: () => void,
  loginAttempt?: number
): Promise<void> {
  const run = settingsPersistChain.then(async () => {
    if (loginAttempt !== undefined && loginAttempt !== attempt) return;
    const current = settingsSignal();
    const updated = mutator(current);
    if (updated !== current) {
      await persistSettings(updated);
      if (loginAttempt !== undefined && loginAttempt !== attempt) {
        await persistSettings(current);
        return;
      }
    }
    batch(() => {
      settingsSignal.set(updated);
      committed?.();
    });
  });
  settingsPersistChain = run.catch(() => undefined);
  return run;
}

function captureCookies(response: NativeHttpResponse, draft: VRChatAccountProfile): void {
  const cookies = extractSetCookieValues(response.headers);
  if ("auth" in cookies) draft.authCookie = cookies.auth || null;
  if ("twoFactorAuth" in cookies) draft.twoFactorCookie = cookies.twoFactorAuth || null;
}

function parseJsonBody<T>(body: string): T | null {
  if (!body) return null;
  try {
    return JSON.parse(body) as T;
  } catch {
    return null;
  }
}

function detectTwoFactorMethod(methods: unknown[]): VRChatVerify2FAMethod | null {
  const normalized = methods.map((m) => String(m).toLowerCase());
  if (normalized.includes("totp")) return "totp";
  if (normalized.includes("emailotp")) return "emailotp";
  return null;
}

function isValidCurrentUser(data: unknown): data is VRChatCurrentUser {
  if (!data || typeof data !== "object") return false;
  const candidate = data as Record<string, unknown>;
  return (
    typeof candidate["id"] === "string" && candidate["id"].length > 0 &&
    typeof candidate["username"] === "string" &&
    typeof candidate["displayName"] === "string"
  );
}

function adoptProfileIdentity(
  settings: VRChatApiSettings,
  draft: VRChatAccountProfile,
  user: VRChatCurrentUser
): VRChatApiSettings {
  const saved = settings.profiles.find((p) => !p.draft && p.userId === user.id);
  const profile: VRChatAccountProfile = {
    ...draft,
    id: saved?.id ?? draft.sourceProfileId ?? draft.id,
    sourceProfileId: null,
    restoreProfileId: null,
    pendingTwoFactorLoginIdentifier: null,
    userId: user.id,
    username: user.username ?? draft.username,
    displayName: user.displayName,
    draft: false,
  };
  if (saved && protectedSecrets.has(saved) &&
      (Object.keys(profile) as (keyof VRChatAccountProfile)[]).every((key) => saved[key] === profile[key])) {
    return saved.id === settings.activeProfileId ? settings : { ...settings, activeProfileId: saved.id };
  }
  return {
    ...settings,
    activeProfileId: profile.id,
    profiles: [profile, ...settings.profiles.filter((p) => !p.draft && p.id !== profile.id)],
  };
}

async function fetchCurrentUser(
  profile: VRChatAccountProfile,
  options: {
    credentials?: VRChatCredentials;
    includeTwoFactorCookie?: boolean;
  } = {}
): Promise<VRChatLoginResult> {
  const includeAuthCookie = !options.credentials;
  const includeTwoFactorCookie = options.includeTwoFactorCookie ?? !options.credentials;
  const authorization = options.credentials
    ? `Basic ${encodeBase64(
        `${encodeURIComponent(options.credentials.username)}:${encodeURIComponent(options.credentials.password)}`
      )}`
    : undefined;

  const response = await vrchatHttpRequest({
    url: `${VRCHAT_API_BASE_URL}/auth/user`,
    method: "GET",
    headers: buildProfileRequestHeaders(profile, {
      includeAuthCookie,
      includeTwoFactorCookie,
      authorization,
    }),
  });

  const data = parseJsonBody<Record<string, unknown>>(response.body);
  if (response.status === 401) {
    const errorObj = data?.["error"] as { message?: string } | undefined;
    const message = typeof errorObj?.message === "string" ? errorObj.message : "";
    if (message.includes("Check your email")) {
      return { status: "ERROR", error: "CHECK_EMAIL" };
    }
    if (message.includes("Invalid Username/Email or Password")) {
      return { status: "ERROR", error: "INVALID_CREDENTIALS" };
    }
    if (message.includes("Missing Credentials")) {
      return { status: "ERROR", error: "MISSING_CREDENTIALS" };
    }
    return { status: "ERROR", error: "AUTHENTICATION_REJECTED" };
  }

  if (response.status === 429) return { status: "ERROR", error: "RATE_LIMITED" };
  if (response.status < 200 || response.status >= 300 || !data || typeof data !== "object") {
    return { status: "ERROR", error: "UNEXPECTED_RESPONSE" };
  }

  if ("requiresTwoFactorAuth" in data) {
    if (!Array.isArray(data.requiresTwoFactorAuth)) {
      return { status: "ERROR", error: "UNEXPECTED_RESPONSE" };
    }
    captureCookies(response, profile);
    if (!profile.authCookie) return { status: "ERROR", error: "MISSING_AUTH_COOKIE" };
    const method = detectTwoFactorMethod(data["requiresTwoFactorAuth"]);
    if (!method) {
      return { status: "ERROR", error: "UNSUPPORTED_2FA_METHOD" };
    }
    return { status: "2FA_REQUIRED", method };
  }

  if (!isValidCurrentUser(data)) {
    return { status: "ERROR", error: "UNEXPECTED_RESPONSE" };
  }

  if (profile.userId && profile.userId !== data.id) {
    return { status: "ERROR", error: "PROFILE_MISMATCH" };
  }
  captureCookies(response, profile);
  if (!profile.authCookie) return { status: "ERROR", error: "MISSING_AUTH_COOKIE" };
  return { status: "LOGGED_IN", user: data };
}

function publishSession(user: VRChatCurrentUser | null): void {
  challenge = null;
  vrchatUser.set(user);
  vrchat2faRequired.set(null);
  vrchatVerifiedLoginPending.set(false);
  vrchatSessionExpired.set(false);
  lastStatusUpdateAt = lastUserUpdateAt = user ? Date.now() : 0;
  clearInterval(statusTimer);
  if (user) {
    statusTimer = setInterval(() => {
      const now = Date.now();
      if (now - lastStatusUpdateAt >= 600_000 || now - lastUserUpdateAt >= 3_600_000) {
        void revalidateVrchatSession();
      }
    }, 60_000);
  }
  vrchatStatus.set(user ? "LOGGED_IN" : "LOGGED_OUT");
  for (const listener of sessionListeners) listener();
}

const cancelled = { status: "ERROR", error: "CANCELLED" } as const;

async function finishAttempt(
  id: number,
  draft: VRChatAccountProfile,
  result: VRChatLoginResult
): Promise<VRChatLoginResult> {
  if (id !== attempt) return cancelled;
  if (result.status === "2FA_REQUIRED") {
    challenge = draft;
    vrchatVerifiedLoginPending.set(false);
    vrchat2faRequired.set(result.method);
  } else if (result.status === "LOGGED_IN") {
    await mutateSettings(
      (current) => adoptProfileIdentity(current, draft, result.user),
      () => publishSession(result.user),
      id
    );
    if (id !== attempt) return cancelled;
  }
  return result;
}

async function loadProfilesFromStore(): Promise<VRChatApiSettings> {
  const stored = getStoreKey<VRChatApiSettings>(
    "settings",
    SETTINGS_KEY_VRCHAT_API,
    VRCHAT_API_SETTINGS_DEFAULT
  );
  const profiles = await Promise.all(
    (stored.profiles ?? []).map(async (raw) => {
      const normalized = normalizeVRChatAccountProfile(raw);
      if (normalized.protectedSecret == null) {
        return { ...normalized, secretLocked: false };
      }
      const decrypted = await unprotectSecret(normalized.protectedSecret);
      if (decrypted == null) {
        return normalizeVRChatAccountProfile({
          ...normalized,
          ...VRCHAT_ACCOUNT_SECRET_EMPTY,
          secretLocked: true,
        });
      }
      try {
        const secret = parseVRChatAccountSecret(JSON.parse(decrypted));
        const profile = normalizeVRChatAccountProfile({
          ...normalized,
          ...getVRChatAccountSecret({ ...normalized, ...secret }),
          protectedSecret: null,
          secretLocked: false,
        });
        protectedSecrets.set(profile, normalized.protectedSecret);
        return profile;
      } catch {
        return normalizeVRChatAccountProfile({
          ...normalized,
          ...VRCHAT_ACCOUNT_SECRET_EMPTY,
          secretLocked: true,
        });
      }
    })
  );
  const activeProfileId = profiles.some(
    (profile) => profile.id === stored.activeProfileId && !profile.secretLocked
  )
    ? stored.activeProfileId
    : null;
  return {
    version: 7,
    profiles,
    activeProfileId,
  };
}

async function loginWithCredentials(
  id: number,
  credentials: VRChatCredentials,
  remember: boolean,
  target?: VRChatAccountProfile
): Promise<VRChatLoginResult> {
  const hash = await hashLoginIdentifier(credentials.username);
  if (id !== attempt) return cancelled;
  const identifier = credentials.username.trim().toLowerCase();
  const profiles = settingsSignal().profiles;
  const saved = target ?? profiles.find((profile) =>
    !profile.draft && !profile.secretLocked &&
    (profile.twoFactorCookieLoginIdentifierHash === hash ||
      profile.username?.toLowerCase() === identifier ||
      profile.rememberedCredentials?.username.toLowerCase() === identifier)
  );
  const reuseCookie = saved?.twoFactorCookieLoginIdentifierHash === hash ||
    (!saved?.twoFactorCookieLoginIdentifierHash &&
      saved?.rememberedCredentials?.username.toLowerCase() === identifier &&
      saved?.rememberedCredentials?.password === credentials.password);
  const draft = normalizeVRChatAccountProfile({
    id: saved?.id ?? generateProfileId(),
    userId: saved?.userId,
    username: credentials.username,
    twoFactorCookie: reuseCookie ? saved?.twoFactorCookie : null,
    twoFactorCookieLoginIdentifierHash: hash,
    rememberCredentials: remember,
    rememberedCredentials: remember ? credentials : null,
  });
  const result = await fetchCurrentUser(draft, { credentials, includeTwoFactorCookie: reuseCookie });
  return finishAttempt(id, draft, result);
}

async function restoreProfile(id: number, profile: VRChatAccountProfile): Promise<VRChatLoginResult> {
  if (profile.authCookie) {
    const draft = { ...profile };
    const result = await fetchCurrentUser(draft);
    if (id !== attempt) return cancelled;
    if (result.status !== "ERROR" ||
        (result.error !== "MISSING_CREDENTIALS" && result.error !== "INVALID_CREDENTIALS")) {
      return finishAttempt(id, draft, result);
    }
  }
  if (profile.rememberCredentials && profile.rememberedCredentials) {
    return loginWithCredentials(id, profile.rememberedCredentials, true, profile);
  }
  return { status: "ERROR", error: "LOGIN_REQUIRED" };
}

async function restoreSession(id: number, profile: VRChatAccountProfile): Promise<void> {
  let result: VRChatLoginResult;
  try {
    result = await restoreProfile(id, profile);
  } catch {
    result = { status: "ERROR", error: "UNEXPECTED_RESPONSE" };
  }
  if (id !== attempt) return;
  if (result.status === "LOGGED_IN") {
    closeModal("vrchatLogin");
    return;
  }
  vrchatStatus.set("LOGGED_OUT");
  if (result.status === "2FA_REQUIRED") {
    openModal("vrchatLogin");
    return;
  }
  const transient = result.error === "UNEXPECTED_RESPONSE" || result.error === "RATE_LIMITED";
  const temporaryRejection = result.error === "AUTHENTICATION_REJECTED" || result.error === "CHECK_EMAIL";
  if (transient || temporaryRejection) {
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      if (id === attempt) void restoreSession(id, profile);
    }, 60_000);
    if (transient) return;
  }
  vrchatSessionExpired.set(!temporaryRejection);
  openModal("vrchatLogin", { initialError: result.error });
}

export async function initVrchatAuth(): Promise<void> {
  cancelVrchatLogin();
  const id = attempt;
  vrchatStatus.set("PRE_INIT");
  const loaded = await loadProfilesFromStore();
  if (id !== attempt) return;
  const pending = getActiveVRChatProfile(loaded);
  const previous = pending?.draft
    ? loaded.profiles.find((p) => p.id === pending.restoreProfileId && !p.secretLocked && !p.draft)
    : undefined;
  const active = pending?.draft && !pending.authCookie ? previous : pending;
  batch(() => {
    settingsSignal.set({
      ...loaded,
      profiles: loaded.profiles.filter((p) => !p.draft),
      activeProfileId: pending?.draft ? previous?.id ?? null : loaded.activeProfileId,
    });
    if (vrchatUser()) publishSession(null);
    vrchatSessionExpired.set(false);
    if (!active) vrchatStatus.set("LOGGED_OUT");
  });
  if (previous && active !== previous) {
    await restoreSession(id, previous);
    if (id !== attempt || !vrchatUser()) return;
    if (active?.authCookie) {
      const draft = { ...active };
      try {
        const result = await finishAttempt(id, draft, await fetchCurrentUser(draft));
        if (result.status === "2FA_REQUIRED") openModal("vrchatLogin");
      } catch {
        return;
      }
    }
  } else if (active) {
    await restoreSession(id, active);
  }
}

async function startSignIn(
  modals: typeof desktopModals,
  run: (id: number) => Promise<VRChatLoginResult>
): Promise<VRChatLoginResult> {
  cancelVrchatLogin();
  vrchatLoginModals.set(modals);
  const id = attempt;
  signingIn = id;
  try {
    return await run(id);
  } finally {
    if (signingIn === id) signingIn = undefined;
  }
}

export async function login(
  username: string,
  password: string,
  remember = false,
  profileId?: string,
  modals = desktopModals
): Promise<VRChatLoginResult> {
  const target = profileId ? settingsSignal().profiles.find((p) => p.id === profileId) : undefined;
  if (profileId && (!target || target.secretLocked)) {
    return { status: "ERROR", error: "UNKNOWN_PROFILE" };
  }
  return startSignIn(modals, (id) =>
    loginWithCredentials(id, { username: username.trim(), password }, remember, target)
  );
}

export async function verify2FA(
  code = "",
  method?: VRChatVerify2FAMethod,
  modals = desktopModals
): Promise<VRChatVerify2FAResult> {
  if (modals !== vrchatLoginModals()) return cancelled;
  if (challenge && vrchatVerifiedLoginPending()) {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    return completeVerifiedLogin(++attempt, { ...challenge });
  }
  const activeMethod = method ?? vrchat2faRequired();
  if (!challenge?.authCookie || !activeMethod || !code) {
    return { status: "ERROR", error: "MISSING_AUTH_COOKIE" };
  }
  const id = ++attempt;
  const draft = { ...challenge };
  const response = await vrchatHttpRequest({
    url: `${VRCHAT_API_BASE_URL}/auth/twofactorauth/${activeMethod}/verify`,
    method: "POST",
    headers: buildProfileRequestHeaders(draft, { includeTwoFactorCookie: false }),
    body: JSON.stringify({ code }),
  });
  if (id !== attempt) return cancelled;
  const data = parseJsonBody<{ verified?: boolean }>(response.body);
  if (response.status === 429) return { status: "ERROR", error: "RATE_LIMITED" };
  if (data?.verified === false) return { status: "ERROR", error: "INVALID_CODE" };
  if (response.status === 401) {
    cancelVrchatLogin();
    return { status: "ERROR", error: "LOGIN_SESSION_EXPIRED" };
  }
  if (response.status < 200 || response.status >= 300 || data?.verified !== true) {
    return { status: "ERROR", error: "UNEXPECTED_RESPONSE" };
  }
  captureCookies(response, draft);
  challenge = draft;
  batch(() => {
    vrchatVerifiedLoginPending.set(true);
    vrchat2faRequired.set(null);
  });
  return completeVerifiedLogin(id, draft);
}

async function completeVerifiedLogin(
  id: number,
  draft: VRChatAccountProfile
): Promise<VRChatVerify2FAResult> {
  let result: VRChatLoginResult;
  try {
    let current = await fetchCurrentUser(draft).catch(() => null);
    if (!current || (current.status === "ERROR" && current.error === "UNEXPECTED_RESPONSE")) {
      await sleep(1_000);
      if (id !== attempt) return cancelled;
      current = await fetchCurrentUser(draft);
    }
    result = await finishAttempt(id, draft, current);
  } catch {
    result = { status: "ERROR", error: "UNEXPECTED_RESPONSE" };
  }
  if (id !== attempt) return cancelled;
  if (result.status === "LOGGED_IN") return result;
  if (result.status === "2FA_REQUIRED") return { status: "ERROR", error: "LOGIN_SESSION_EXPIRED" };
  if (result.error === "UNEXPECTED_RESPONSE" || result.error === "RATE_LIMITED") {
    challenge = draft;
    const modals = vrchatLoginModals();
    retryTimer = setTimeout(async () => {
      if (id !== attempt) return;
      const retry = await verify2FA("", undefined, modals);
      if (retry.status === "LOGGED_IN") modals.closeModal("vrchatLogin");
    }, 60_000);
  } else {
    cancelVrchatLogin();
  }
  return result;
}

export async function logout(): Promise<void> {
  cancelVrchatLogin();
  await mutateSettings((current) => ({
    ...current,
    activeProfileId: null,
    profiles: current.profiles.filter((p) => !p.draft),
  }), () => publishSession(null));
}

export async function switchProfile(profileId: string, modals = desktopModals): Promise<VRChatLoginResult> {
  const target = settingsSignal().profiles.find((p) => p.id === profileId && !p.draft);
  if (!target || target.secretLocked) return { status: "ERROR", error: "UNKNOWN_PROFILE" };
  const user = vrchatUser();
  if (user && target.id === settingsSignal().activeProfileId) {
    cancelVrchatLogin();
    return { status: "LOGGED_IN", user };
  }
  return startSignIn(modals, (id) => restoreProfile(id, target));
}

async function forgetProfiles(profileId?: string): Promise<void> {
  cancelVrchatLogin();
  const removed = settingsSignal().profiles.filter((p) => profileId === undefined || p.id === profileId);
  await mutateSettings((current) => ({
    ...current,
    activeProfileId: profileId === undefined || current.activeProfileId === profileId ? null : current.activeProfileId,
    profiles: profileId === undefined ? [] : current.profiles.filter((p) => p.id !== profileId),
  }), () => {
    if (!settingsSignal().activeProfileId) publishSession(null);
  });
  await Promise.all(removed.filter((p) => p.authCookie).map((profile) =>
    vrchatHttpRequest({
      url: `${VRCHAT_API_BASE_URL}/logout`,
      method: "PUT",
      headers: buildProfileRequestHeaders(profile),
      timeoutMs: 10_000,
    }).catch(() => undefined)
  ));
}

export function deleteProfile(profileId: string): Promise<void> {
  return forgetProfiles(profileId);
}

export function forgetAllVrchatProfiles(): Promise<void> {
  return forgetProfiles();
}

export function patchCurrentVrchatUser(patch: Partial<VRChatCurrentUser>, fromSocket = false): void {
  const current = vrchatUser();
  if (!current || (patch.id !== undefined && patch.id !== current.id)) return;
  vrchatUser.set({ ...current, ...patch, id: current.id });
  if (fromSocket) lastUserUpdateAt = Date.now();
  if (patch.status) lastStatusUpdateAt = Date.now();
}

export async function revalidateVrchatSession(): Promise<void> {
  const active = getActiveInternalProfile();
  const id = attempt;
  if (!active || !vrchatUser() || challenge || signingIn === id || pollingAttempt === id) return;
  pollingAttempt = id;
  try {
    const result = await fetchCurrentUser({ ...active }).catch(() => null);
    if (!result || id !== attempt || active !== getActiveInternalProfile()) return;
    if (result.status === "LOGGED_IN") {
      lastStatusUpdateAt = lastUserUpdateAt = Date.now();
      vrchatUser.set(result.user);
    } else if (result.status === "2FA_REQUIRED" ||
               (result.error !== "UNEXPECTED_RESPONSE" && result.error !== "RATE_LIMITED")) {
      markVrchatSessionExpired();
    }
  } finally {
    if (pollingAttempt === id) pollingAttempt = undefined;
  }
}

export function markVrchatSessionExpired(): void {
  const active = getActiveInternalProfile();
  if (!active || !vrchatUser() || challenge || signingIn === attempt) return;
  cancelVrchatLogin();
  batch(() => {
    publishSession(null);
    vrchatSessionExpired.set(true);
  });
  void restoreSession(attempt, active);
}

export function getLastVrchatUserUpdateAt(): number {
  return lastUserUpdateAt;
}

export function getVrchatLoginPrefill(profileId?: string): VRChatCredentials | null {
  const profile = profileId
    ? settingsSignal().profiles.find((p) => p.id === profileId)
    : challenge ?? getActiveInternalProfile();
  if (!profile || profile.secretLocked) return null;
  if (profile.rememberCredentials && profile.rememberedCredentials) {
    return { ...profile.rememberedCredentials };
  }
  return { username: profile.pendingTwoFactorLoginIdentifier ?? profile.username ?? "", password: "" };
}

export async function loadRememberedCredentials(): Promise<VRChatCredentials | null> {
  const active = getActiveInternalProfile();
  return active?.rememberCredentials && active.rememberedCredentials ? { ...active.rememberedCredentials } : null;
}

export async function forgetRememberedCredentials(profileId = settingsSignal().activeProfileId): Promise<void> {
  if (!profileId) return;
  cancelVrchatLogin();
  await mutateSettings((current) => ({
    ...current,
    profiles: current.profiles.map((p) =>
      p.id === profileId && !p.secretLocked
        ? { ...p, rememberCredentials: false, rememberedCredentials: null }
        : p
    ),
  }));
}

export function resetVrchatAuthForTest(): void {
  clearInterval(statusTimer);
  cancelVrchatLogin();
  settingsSignal.set(deepClone(VRCHAT_API_SETTINGS_DEFAULT));
  vrchatStatus.set("LOGGED_OUT");
  vrchatUser.set(null);
  vrchat2faRequired.set(null);
  vrchatSessionExpired.set(false);
  settingsPersistChain = Promise.resolve();
  lastUserUpdateAt = 0;
}
