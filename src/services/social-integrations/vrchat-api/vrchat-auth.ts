import { computed, signal } from "nsh";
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
import { protectSecret, unprotectSecret } from "../../../utils/secrets";
import { vrcStatusMessagesMatch } from "../../../utils/status-utils";
import { getStoreKey, invokeCore, runtimeInfo, setStoreKey } from "../../foundation";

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

export type VRChatProfileSessionPatch = Partial<
  Pick<
    VRChatAccountProfile,
    | "authCookie"
    | "twoFactorCookie"
    | "twoFactorCookieLoginIdentifierHash"
    | "pendingTwoFactorLoginIdentifier"
    | "rememberCredentials"
    | "rememberedCredentials"
  >
>;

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
export const vrchat2faRequired = signal<VRChatVerify2FAMethod | null>(null);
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

const protectedSecretsByProfileId = new Map<string, { plain: string; protected: string }>();
let settingsPersistChain: Promise<void> = Promise.resolve();
let pendingTwoFactorMethod: VRChatVerify2FAMethod | null = null;
let pendingTwoFactorLoginIdentifierHash: string | null = null;
let lastUserUpdateAt = 0;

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
  const secret = getVRChatAccountSecret(profile);
  const hasAny =
    secret.authCookie !== null ||
    secret.twoFactorCookie !== null ||
    secret.twoFactorCookieLoginIdentifierHash !== null ||
    secret.pendingTwoFactorLoginIdentifier !== null ||
    secret.rememberCredentials ||
    secret.rememberedCredentials !== null;
  if (!hasAny) return null;
  const plain = JSON.stringify(secret);
  const cached = protectedSecretsByProfileId.get(profile.id);
  if (cached?.plain === plain) return cached.protected;
  const stored = await protectSecret(plain);
  if (stored) {
    protectedSecretsByProfileId.set(profile.id, { plain, protected: stored });
  }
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
  setStoreKey("settings", SETTINGS_KEY_VRCHAT_API, toStore);
}

async function mutateSettings(
  mutator: (current: VRChatApiSettings) => VRChatApiSettings
): Promise<VRChatApiSettings> {
  let updated = settingsSignal();
  const run = settingsPersistChain.then(async () => {
    updated = mutator(settingsSignal());
    settingsSignal.set(updated);
    await persistSettings(updated);
  });
  settingsPersistChain = run.catch(() => undefined);
  await run;
  return updated;
}

async function patchProfile(profileId: string, patch: Partial<VRChatAccountProfile>): Promise<void> {
  await mutateSettings((current) => ({
    ...current,
    profiles: current.profiles.map((profile) =>
      profile.id === profileId ? { ...profile, ...patch, id: profile.id } : profile
    ),
  }));
}

async function captureCookiesFromResponse(
  response: NativeHttpResponse,
  profileId: string
): Promise<void> {
  const cookies = extractSetCookieValues(response.headers);
  const patch: VRChatProfileSessionPatch = {};
  if (cookies["auth"]) patch.authCookie = cookies["auth"];
  if (cookies["twoFactorAuth"]) patch.twoFactorCookie = cookies["twoFactorAuth"];
  if (Object.keys(patch).length > 0) {
    await patchProfile(profileId, patch);
  }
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
  if (normalized.includes("otp")) return "otp";
  if (normalized.includes("emailotp")) return "emailotp";
  return null;
}

function isValidCurrentUser(data: unknown): data is VRChatCurrentUser {
  if (!data || typeof data !== "object") return false;
  const candidate = data as Record<string, unknown>;
  return (
    typeof candidate["id"] === "string" &&
    typeof candidate["displayName"] === "string"
  );
}

function adoptProfileIdentity(
  settings: VRChatApiSettings,
  user: VRChatCurrentUser
): VRChatApiSettings {
  const active = getActiveVRChatProfile(settings);
  if (!active) return settings;
  const existing = settings.profiles.find(
    (profile) => !profile.draft && profile.id !== active.id && profile.userId === user.id
  );
  const mergedBase: VRChatAccountProfile = {
    ...active,
    sourceProfileId: null,
    restoreProfileId: null,
    protectedSecret: null,
    secretLocked: false,
    userId: user.id,
    username: user.username ?? active.username ?? null,
    displayName: user.displayName,
    draft: false,
  };
  if (!existing) {
    return {
      ...settings,
      activeProfileId: mergedBase.id,
      profiles: [
        mergedBase,
        ...settings.profiles.filter((p) => p.id !== active.id && !p.draft),
      ],
    };
  }
  const merged: VRChatAccountProfile = {
    ...existing,
    ...mergedBase,
    id: existing.id,
    rememberCredentials: mergedBase.rememberCredentials || existing.rememberCredentials,
    rememberedCredentials: mergedBase.rememberedCredentials ?? existing.rememberedCredentials,
  };
  return {
    ...settings,
    activeProfileId: existing.id,
    profiles: [
      merged,
      ...settings.profiles.filter(
        (p) => p.id !== active.id && p.id !== existing.id && !p.draft
      ),
    ],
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
    const message = errorObj?.message ?? "";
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

  if (response.status < 200 || response.status >= 300 || !data) {
    return { status: "ERROR", error: "UNEXPECTED_RESPONSE" };
  }

  await captureCookiesFromResponse(response, profile.id);

  if (Array.isArray(data["requiresTwoFactorAuth"])) {
    const method = detectTwoFactorMethod(data["requiresTwoFactorAuth"]);
    if (!method) {
      return { status: "ERROR", error: "UNSUPPORTED_2FA_METHOD" };
    }
    return { status: "2FA_REQUIRED", method };
  }

  if (!isValidCurrentUser(data)) {
    return { status: "ERROR", error: "UNEXPECTED_RESPONSE" };
  }

  return { status: "LOGGED_IN", user: data };
}

async function completeLogin(user: VRChatCurrentUser): Promise<void> {
  await mutateSettings((current) => adoptProfileIdentity(current, user));
  vrchatUser.set(user);
  vrchat2faRequired.set(null);
  vrchatSessionExpired.set(false);
  pendingTwoFactorMethod = null;
  pendingTwoFactorLoginIdentifierHash = null;
  lastUserUpdateAt = Date.now();
  vrchatStatus.set("LOGGED_IN");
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
        protectedSecretsByProfileId.set(normalized.id, {
          plain: decrypted,
          protected: normalized.protectedSecret,
        });
        return normalizeVRChatAccountProfile({
          ...normalized,
          ...secret,
          protectedSecret: null,
          secretLocked: false,
        });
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

export async function initVrchatAuth(): Promise<void> {
  vrchatStatus.set("PRE_INIT");
  const loaded = await loadProfilesFromStore();
  settingsSignal.set(loaded);

  const active = getActiveVRChatProfile(loaded);
  if (!active?.authCookie) {
    vrchatUser.set(null);
    vrchat2faRequired.set(null);
    vrchatStatus.set("LOGGED_OUT");
    return;
  }

  try {
    const result = await fetchCurrentUser(active);
    if (result.status === "LOGGED_IN") {
      await completeLogin(result.user);
      return;
    }
    if (result.status === "2FA_REQUIRED") {
      pendingTwoFactorMethod = result.method;
      vrchat2faRequired.set(result.method);
      vrchatStatus.set("LOGGED_OUT");
      return;
    }
    if (
      result.error === "INVALID_CREDENTIALS" ||
      result.error === "MISSING_CREDENTIALS" ||
      result.error === "AUTHENTICATION_REJECTED"
    ) {
      vrchatSessionExpired.set(true);
    }
    vrchatUser.set(null);
    vrchatStatus.set("LOGGED_OUT");
  } catch {
    vrchatUser.set(null);
    vrchatStatus.set("LOGGED_OUT");
  }
}

export async function login(
  username: string,
  password: string,
  remember = false
): Promise<VRChatLoginResult> {
  const loginIdentifierHash = await hashLoginIdentifier(username);
  await mutateSettings((current) => {
    const existing = current.profiles.find(
      (profile) =>
        !profile.draft &&
        (profile.twoFactorCookieLoginIdentifierHash === loginIdentifierHash ||
          (profile.username && profile.username.toLowerCase() === username.trim().toLowerCase()))
    );
    if (existing) {
      return {
        ...current,
        activeProfileId: existing.id,
        profiles: current.profiles.filter((p) => !p.draft),
      };
    }
    const draft = normalizeVRChatAccountProfile({
      id: generateProfileId(),
      username: username.trim(),
      draft: true,
    });
    return {
      ...current,
      activeProfileId: draft.id,
      profiles: [draft, ...current.profiles.filter((p) => !p.draft)],
    };
  });

  const profile = getActiveInternalProfile();
  if (!profile) {
    return { status: "ERROR", error: "NO_ACTIVE_PROFILE" };
  }

  await patchProfile(profile.id, {
    rememberCredentials: remember,
    rememberedCredentials: remember ? { username, password } : null,
    pendingTwoFactorLoginIdentifier: null,
  });

  const refreshedProfile = getActiveInternalProfile()!;
  const reuseTwoFactorCookie =
    !!refreshedProfile.twoFactorCookie &&
    refreshedProfile.twoFactorCookieLoginIdentifierHash === loginIdentifierHash;

  const result = await fetchCurrentUser(refreshedProfile, {
    credentials: { username, password },
    includeTwoFactorCookie: reuseTwoFactorCookie,
  });

  if (result.status === "2FA_REQUIRED") {
    pendingTwoFactorMethod = result.method;
    pendingTwoFactorLoginIdentifierHash = loginIdentifierHash;
    vrchat2faRequired.set(result.method);
    vrchatStatus.set("LOGGED_OUT");
    await patchProfile(profile.id, {
      twoFactorCookieLoginIdentifierHash: loginIdentifierHash,
      pendingTwoFactorLoginIdentifier: username,
    });
    return result;
  }

  if (result.status === "LOGGED_IN") {
    await patchProfile(profile.id, {
      twoFactorCookieLoginIdentifierHash: loginIdentifierHash,
      pendingTwoFactorLoginIdentifier: null,
    });
    await completeLogin(result.user);
    return result;
  }

  vrchat2faRequired.set(null);
  vrchatStatus.set("LOGGED_OUT");
  return result;
}

export async function verify2FA(
  code: string,
  method?: VRChatVerify2FAMethod
): Promise<VRChatVerify2FAResult> {
  const profile = getActiveInternalProfile();
  if (!profile?.authCookie) {
    return { status: "ERROR", error: "MISSING_AUTH_COOKIE" };
  }
  const activeMethod = method ?? pendingTwoFactorMethod ?? vrchat2faRequired() ?? "totp";
  const response = await vrchatHttpRequest({
    url: `${VRCHAT_API_BASE_URL}/auth/twofactorauth/${activeMethod}/verify`,
    method: "POST",
    headers: buildProfileRequestHeaders(profile, {
      includeAuthCookie: true,
      includeTwoFactorCookie: false,
    }),
    body: JSON.stringify({ code }),
  });

  const data = parseJsonBody<{ verified?: boolean }>(response.body);
  if (data?.verified === false) {
    return { status: "ERROR", error: "INVALID_CODE" };
  }
  if (response.status === 401) {
    return { status: "ERROR", error: "LOGIN_SESSION_EXPIRED" };
  }
  if (response.status === 429) {
    return { status: "ERROR", error: "RATE_LIMITED" };
  }
  if (response.status < 200 || response.status >= 300 || data?.verified !== true) {
    return { status: "ERROR", error: "UNEXPECTED_RESPONSE" };
  }

  await captureCookiesFromResponse(response, profile.id);
  await patchProfile(profile.id, {
    pendingTwoFactorLoginIdentifier: null,
    ...(pendingTwoFactorLoginIdentifierHash
      ? { twoFactorCookieLoginIdentifierHash: pendingTwoFactorLoginIdentifierHash }
      : {}),
  });

  const updatedProfile = getActiveInternalProfile()!;
  const userResult = await fetchCurrentUser(updatedProfile);
  if (userResult.status === "LOGGED_IN") {
    await completeLogin(userResult.user);
    return { status: "LOGGED_IN", user: userResult.user };
  }
  return {
    status: "ERROR",
    error: userResult.status === "ERROR" ? userResult.error : "UNEXPECTED_RESPONSE",
  };
}

export async function logout(): Promise<void> {
  const active = getActiveInternalProfile();
  vrchatUser.set(null);
  vrchat2faRequired.set(null);
  vrchatSessionExpired.set(false);
  pendingTwoFactorMethod = null;
  pendingTwoFactorLoginIdentifierHash = null;
  vrchatStatus.set("LOGGED_OUT");

  if (active?.authCookie) {
    await vrchatHttpRequest({
      url: `${VRCHAT_API_BASE_URL}/logout`,
      method: "PUT",
      headers: buildProfileRequestHeaders(active),
      timeoutMs: 10_000,
    }).catch(() => undefined);
  }

  await mutateSettings((current) => ({
    ...current,
    activeProfileId: null,
    profiles: current.profiles.filter((profile) => !profile.draft),
  }));
}

export async function switchProfile(profileId: string): Promise<VRChatLoginResult> {
  const settings = settingsSignal();
  const target = settings.profiles.find((p) => p.id === profileId && !p.draft);
  if (!target) {
    return { status: "ERROR", error: "UNKNOWN_PROFILE" };
  }

  vrchatUser.set(null);
  vrchat2faRequired.set(null);
  vrchatStatus.set("LOGGED_OUT");

  await mutateSettings((current) => ({
    ...current,
    activeProfileId: profileId,
    profiles: current.profiles.filter((p) => !p.draft),
  }));

  const active = getActiveInternalProfile()!;
  if (active.authCookie) {
    const result = await fetchCurrentUser(active);
    if (result.status === "LOGGED_IN") {
      await completeLogin(result.user);
      return result;
    }
    if (result.status === "2FA_REQUIRED") {
      pendingTwoFactorMethod = result.method;
      vrchat2faRequired.set(result.method);
      return result;
    }
  }

  if (active.rememberedCredentials) {
    return login(
      active.rememberedCredentials.username,
      active.rememberedCredentials.password,
      active.rememberCredentials
    );
  }

  vrchatSessionExpired.set(true);
  return { status: "ERROR", error: "LOGIN_REQUIRED" };
}

export async function deleteProfile(profileId: string): Promise<void> {
  const target = settingsSignal().profiles.find((p) => p.id === profileId);
  const wasActive = settingsSignal().activeProfileId === profileId;

  if (wasActive) {
    vrchatUser.set(null);
    vrchat2faRequired.set(null);
    vrchatSessionExpired.set(false);
    vrchatStatus.set("LOGGED_OUT");
  }

  if (target?.authCookie) {
    await vrchatHttpRequest({
      url: `${VRCHAT_API_BASE_URL}/logout`,
      method: "PUT",
      headers: buildProfileRequestHeaders(target),
      timeoutMs: 10_000,
    }).catch(() => undefined);
  }

  protectedSecretsByProfileId.delete(profileId);
  await mutateSettings((current) => ({
    ...current,
    activeProfileId: current.activeProfileId === profileId ? null : current.activeProfileId,
    profiles: current.profiles.filter((p) => p.id !== profileId),
  }));
}

export function patchCurrentVrchatUser(patch: Partial<VRChatCurrentUser>): void {
  const current = vrchatUser();
  if (!current) return;
  vrchatUser.set({ ...current, ...patch });
  lastUserUpdateAt = Date.now();
}

export function markVrchatSessionExpired(): void {
  vrchatSessionExpired.set(true);
}

export function getLastVrchatUserUpdateAt(): number {
  return lastUserUpdateAt;
}

export async function loadRememberedCredentials(): Promise<VRChatCredentials | null> {
  const active = getActiveInternalProfile();
  return active?.rememberedCredentials ? { ...active.rememberedCredentials } : null;
}

export async function forgetRememberedCredentials(): Promise<void> {
  const active = getActiveInternalProfile();
  if (!active) return;
  await patchProfile(active.id, {
    rememberCredentials: false,
    rememberedCredentials: null,
  });
}

export function resetVrchatAuthForTest(): void {
  settingsSignal.set(deepClone(VRCHAT_API_SETTINGS_DEFAULT));
  vrchatStatus.set("LOGGED_OUT");
  vrchatUser.set(null);
  vrchat2faRequired.set(null);
  vrchatSessionExpired.set(false);
  protectedSecretsByProfileId.clear();
  settingsPersistChain = Promise.resolve();
  pendingTwoFactorMethod = null;
  pendingTwoFactorLoginIdentifierHash = null;
  lastUserUpdateAt = 0;
}
