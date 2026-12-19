import { computed, effect, signal } from "nsh";
import type { EventLogFailure } from "../../../models/event-log-entry";
import {
  InviteMessageType,
  UserStatus,
  type AvatarEx,
  type InviteMessageEx,
  type VRChatCurrentUser,
  type VRChatLimitedUserFriend,
  type VRChatLimitedUserGroup,
  type WorldContext,
} from "../../../models/vrchat";
import { describeVRChatTextRewrite } from "../../../utils/status-utils";
import { TASK_QUEUE_TASK_REPLACED, TaskQueue } from "../../../utils/task-queue";
import { invokeCore, onCoreEvent } from "../../foundation";
import {
  initVrchatLogService,
  onVrcLocationChange,
  onVrcPlayerJoin,
  onVrcPlayerLeave,
  onVrcPlayerLeftRoom,
  stopVrchatLogService,
  vrcLogCurrentLocation,
  vrcLogInitialLoadComplete,
  vrcLogWorldPlayers,
} from "../vrchat-log";
import { trackThrottledEvent } from "../telemetry";
import {
  buildProfileRequestHeaders,
  getActiveInternalProfile,
  initVrchatAuth,
  markVrchatSessionExpired,
  onVrchatSessionChange,
  stopVrchatAuth,
  patchCurrentVrchatUser,
  StatusMessageRewrites,
  VRCHAT_API_BASE_URL,
  VRChatHttpError,
  vrchatHttpRequest,
  vrchatStatus,
  vrchatUser,
  type NativeHttpResponse,
} from "./vrchat-auth";
import {
  initVrchatSocket,
  onVrchatFriendEvent,
  onVrchatGroupMemberUpdated,
  stopVrchatSocket,
  type VrchatFriendSocketEvent,
} from "./vrchat-socket";

export const VRCHAT_API_STALE_REQUEST = "STALE_REQUEST";

const PAGE_SIZE = 100;
const MAX_VRCHAT_FRIENDS = 65_536;
const MAX_UPLOADED_AVATARS = 1_000;
const MAX_FAVOURITE_AVATARS = 500;
const CACHE_TTL_MS = 60 * 60_000;

export class VRChatNotLoggedInError extends Error {
  constructor(message = "VRChat user is not logged in") {
    super(message);
  }
}

export class VRChatInviteRefusedError extends Error {
  constructor(
    public readonly vrchatMessage?: string,
    public readonly body = ""
  ) {
    super("VRChat refused the invite");
  }
}

export function vrchatFailure(
  err: unknown,
  unavailable?: EventLogFailure
): EventLogFailure | undefined {
  if (err === VRCHAT_API_STALE_REQUEST || err === TASK_QUEUE_TASK_REPLACED) return undefined;
  if (err instanceof VRChatNotLoggedInError) return "VRCHAT_LOGGED_OUT";
  if (err instanceof VRChatHttpError) {
    if (err.status === 401) return "VRCHAT_LOGGED_OUT";
    if (err.status === 429) return "VRCHAT_RATE_LIMITED";
    if (unavailable && (err.status === 403 || err.status === 404)) return unavailable;
    return "UNKNOWN";
  }
  return "UNKNOWN";
}

interface RawInviteMessage {
  messageType: InviteMessageType;
  slot: number;
  message: string;
  remainingCooldownMinutes: number;
}

export const vrchatWorld = signal<WorldContext>({
  players: [],
  loaded: false,
});
export const vrchatFriends = signal<VRChatLimitedUserFriend[]>([]);
export const vrchatAvatars = signal<AvatarEx[]>([]);
export const vrchatGroups = signal<VRChatLimitedUserGroup[]>([]);
export const vrchatProcessActive = signal<boolean>(false);
export const vrchatIsFetchingFriends = signal<boolean>(false);

export const vrchatCurrentStatus = computed<UserStatus>(
  () => vrchatUser()?.status ?? UserStatus.Offline
);
export const vrchatStatusMessage = computed<string>(
  () => vrchatUser()?.statusDescription ?? ""
);
export const vrchatCurrentAvatar = computed<string | null>(
  () => vrchatUser()?.currentAvatar ?? null
);

let statusMessageRewrites = new StatusMessageRewrites();
let friendsRequest: Promise<VRChatLimitedUserFriend[]> | null = null;

let apiQueue = createApiQueue();
let cacheGeneration = 0;
let friendsCachedAt = 0;
let avatarsCachedAt = 0;
let groupsCachedAt = 0;
const inviteMessageCache = new Map<InviteMessageType, { items: InviteMessageEx[]; cachedAt: number }>();

const serviceRunning = signal(false);
let userWorldEffectInstalled = false;
let initialized = false;
const unsubscribers: Array<() => void> = [];

function createApiQueue(): TaskQueue {
  return new TaskQueue({
    rateLimiter: {
      totalPerMinute: 60,
      typePerMinute: {
        STATUS_CHANGE: 12,
        DELETE_NOTIFICATION: 12,
        INVITE: 20,
        LIST_FRIENDS: 20,
        LIST_AVATARS_FAVOURITE: 15,
        LIST_AVATARS_UPLOADED: 20,
        SELECT_AVATAR: 12,
        LIST_INVITE_MESSAGES: 12,
        UPDATE_INVITE_MESSAGE: 12,
        DECLINE_INVITE_OR_INVITE_REQUEST: 15,
        REPRESENT_GROUP: 15,
        LIST_GROUPS: 15,
      },
    },
  });
}

function parseErrorMessage(body: string): string | undefined {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } } | null;
    return typeof parsed?.error?.message === "string" ? parsed.error.message : undefined;
  } catch {
    return undefined;
  }
}

function ensureGeneration(gen: number): void {
  if (gen !== cacheGeneration) throw VRCHAT_API_STALE_REQUEST;
}

function requireUser(action: string): VRChatCurrentUser {
  const user = vrchatUser();
  if (!user) throw new VRChatNotLoggedInError(`Tried ${action} while not logged in`);
  return user;
}

function requireOkResponse(response: NativeHttpResponse): NativeHttpResponse {
  if (response.status >= 200 && response.status < 300) return response;
  if (response.status === 401) {
    markVrchatSessionExpired();
  }
  throw new VRChatHttpError(response.status, response.body, response.headers);
}

function activeHeaders(): Array<[string, string]> {
  const profile = getActiveInternalProfile();
  if (!profile?.authCookie || profile.userId !== vrchatUser()?.id) {
    throw new VRChatNotLoggedInError("Cannot make a VRChat API request without an active profile");
  }
  return buildProfileRequestHeaders(profile);
}

export function clearVrchatCaches(): void {
  cacheGeneration++;
  apiQueue.cancelPending(VRCHAT_API_STALE_REQUEST);
  apiQueue = createApiQueue();
  statusMessageRewrites = new StatusMessageRewrites();
  friendsRequest = null;
  friendsCachedAt = 0;
  avatarsCachedAt = 0;
  groupsCachedAt = 0;
  inviteMessageCache.clear();
  vrchatFriends.set([]);
  vrchatAvatars.set([]);
  vrchatGroups.set([]);
  vrchatIsFetchingFriends.set(false);
}

onVrchatSessionChange(() => {
  clearVrchatCaches();
  const world = vrchatWorld();
  if (world.loaded) vrchatWorld.set({ ...world, loaded: false, joinedAt: undefined });
});

function computeStatusChangeBody(
  user: VRChatCurrentUser,
  status: UserStatus | null,
  statusDescription: string | null
): { status?: UserStatus; statusDescription?: string } | null {
  const body: { status?: UserStatus; statusDescription?: string } = {};
  if (status !== null && status !== user.status) {
    body.status = status;
  }
  if (
    statusDescription !== null &&
    !statusMessageRewrites.matches(statusDescription, user.statusDescription)
  ) {
    body.statusDescription = statusDescription;
  }
  return Object.keys(body).length > 0 ? body : null;
}

export async function setStatus(
  status: UserStatus | null,
  statusDescription: string | null
): Promise<boolean> {
  const gen = cacheGeneration;
  const user = requireUser("setting status");
  const normalizedMsg =
    statusDescription === null
      ? null
      : statusDescription.replace(/\s+/g, " ").trim().slice(0, 32);

  if (!computeStatusChangeBody(user, status, normalizedMsg)) return false;

  try {
    const result = await apiQueue.queueTask<boolean>(
      {
        typeId: "STATUS_CHANGE",
        runnable: async () => {
          ensureGeneration(gen);
          const latestUser = requireUser("setting status");
          const body = computeStatusChangeBody(latestUser, status, normalizedMsg);
          if (!body) return false;

          const response = await vrchatHttpRequest({
            url: `${VRCHAT_API_BASE_URL}/users/${latestUser.id}`,
            method: "PUT",
            headers: activeHeaders(),
            body: JSON.stringify(body),
          });
          ensureGeneration(gen);
          requireOkResponse(response);
          patchCurrentVrchatUser(body);

          if (body.statusDescription !== undefined) {
            let stored: string | undefined;
            try {
              const parsed = JSON.parse(response.body) as Partial<VRChatCurrentUser>;
              if (typeof parsed.statusDescription === "string") {
                stored = parsed.statusDescription;
              }
            } catch {
              stored = undefined;
            }
            if (typeof stored === "string") {
              if (statusMessageRewrites.record(body.statusDescription, stored)) {
                void trackThrottledEvent(
                  "vrchat_status_message_rewritten",
                  {
                    rewrite: describeVRChatTextRewrite(body.statusDescription, stored),
                    sentLength: Array.from(body.statusDescription).length,
                    storedLength: Array.from(stored).length,
                  },
                  24 * 60 * 60_000,
                  true
                );
              }
            } else {
              statusMessageRewrites.reset();
            }
          }
          return true;
        },
      },
      true
    );
    if (result.error) throw result.error;
    return result.result ?? false;
  } catch (err) {
    if (gen === cacheGeneration) statusMessageRewrites.reset();
    if (!vrchatFailure(err)) return false;
    throw err;
  }
}

export async function selectAvatar(avatarId: string): Promise<void> {
  const gen = cacheGeneration;
  requireUser("selecting an avatar");
  const result = await apiQueue.queueTask<NativeHttpResponse>({
    typeId: "SELECT_AVATAR",
    runnable: async () => {
      ensureGeneration(gen);
      return vrchatHttpRequest({
        url: `${VRCHAT_API_BASE_URL}/avatars/${avatarId}/select`,
        method: "PUT",
        headers: activeHeaders(),
        body: JSON.stringify({}),
      });
    },
  });
  ensureGeneration(gen);
  if (result.error) throw result.error;
  requireOkResponse(result.result!);
  patchCurrentVrchatUser({ currentAvatar: avatarId });
}

export async function representGroup(
  groupId: string | null,
  representing?: boolean
): Promise<void> {
  const gen = cacheGeneration;
  requireUser("representing a group");

  let targetGroupId = groupId;
  let nextRepresenting = representing ?? groupId !== null;
  if (targetGroupId === null) {
    const groups = vrchatGroups().length > 0 ? vrchatGroups() : await listUserGroups();
    const current = groups.find((g) => g.isRepresenting);
    if (!current) return;
    targetGroupId = current.groupId;
    nextRepresenting = false;
  }

  const finalGroupId = targetGroupId;
  const result = await apiQueue.queueTask<NativeHttpResponse>({
    typeId: "REPRESENT_GROUP",
    runnable: async () => {
      ensureGeneration(gen);
      return vrchatHttpRequest({
        url: `${VRCHAT_API_BASE_URL}/groups/${finalGroupId}/representation`,
        method: "PUT",
        headers: activeHeaders(),
        body: JSON.stringify({ isRepresenting: nextRepresenting }),
      });
    },
  });
  ensureGeneration(gen);
  if (result.error) throw result.error;
  requireOkResponse(result.result!);

  vrchatGroups.update((groups) =>
    groups.map((g) => {
      if (g.groupId === finalGroupId) return { ...g, isRepresenting: nextRepresenting };
      return nextRepresenting ? { ...g, isRepresenting: false } : g;
    })
  );
}

export async function deleteNotification(notificationId: string): Promise<void> {
  const gen = cacheGeneration;
  requireUser("deleting a notification");
  const result = await apiQueue.queueTask<NativeHttpResponse>({
    typeId: "DELETE_NOTIFICATION",
    runnable: async () => {
      ensureGeneration(gen);
      return vrchatHttpRequest({
        url: `${VRCHAT_API_BASE_URL}/auth/user/notifications/${notificationId}/hide`,
        method: "PUT",
        headers: activeHeaders(),
      });
    },
  });
  ensureGeneration(gen);
  if (result.error) throw result.error;
  requireOkResponse(result.result!);
}

async function loadInviteMessages(
  userId: string,
  type: InviteMessageType,
  gen: number
): Promise<InviteMessageEx[]> {
  const result = await apiQueue.queueTask<NativeHttpResponse>({
    typeId: "LIST_INVITE_MESSAGES",
    runnable: async () => {
      ensureGeneration(gen);
      return vrchatHttpRequest({
        url: `${VRCHAT_API_BASE_URL}/message/${userId}/${type}`,
        method: "GET",
        headers: activeHeaders(),
      });
    },
  });
  ensureGeneration(gen);
  if (result.error) throw result.error;
  const ok = requireOkResponse(result.result!);
  const raw = (JSON.parse(ok.body || "[]") as RawInviteMessage[]) ?? [];
  const entries: InviteMessageEx[] = raw.map((m) => ({
    type: m.messageType ?? type,
    slot: m.slot,
    message: m.message,
    canUpdateAtTimeStamp: Date.now() + Math.max(0, (m.remainingCooldownMinutes ?? 0) * 60_000),
  }));
  inviteMessageCache.set(type, { items: entries, cachedAt: Date.now() });
  return entries;
}

async function updateInviteMessageSlot(
  userId: string,
  type: InviteMessageType,
  slot: number,
  message: string,
  gen: number
): Promise<InviteMessageEx[]> {
  const result = await apiQueue.queueTask<NativeHttpResponse>({
    typeId: "UPDATE_INVITE_MESSAGE",
    runnable: async () => {
      ensureGeneration(gen);
      return vrchatHttpRequest({
        url: `${VRCHAT_API_BASE_URL}/message/${userId}/${type}/${slot}`,
        method: "PUT",
        headers: activeHeaders(),
        body: JSON.stringify({ message }),
      });
    },
  });
  ensureGeneration(gen);
  if (result.error) throw result.error;
  const ok = requireOkResponse(result.result!);
  const raw = (JSON.parse(ok.body || "[]") as RawInviteMessage[]) ?? [];
  const entries: InviteMessageEx[] = raw.map((m) => ({
    type: m.messageType ?? type,
    slot: m.slot,
    message: m.message,
    canUpdateAtTimeStamp: Date.now() + Math.max(0, (m.remainingCooldownMinutes ?? 0) * 60_000),
  }));
  inviteMessageCache.set(type, { items: entries, cachedAt: Date.now() });
  return entries;
}

export async function ensureInviteMessage(
  type: InviteMessageType,
  message: string
): Promise<InviteMessageEx | null> {
  const gen = cacheGeneration;
  const userId = requireUser("ensuring invite message").id;
  const normalized = message.trim().replace(/\s+/g, " ").slice(0, 64);
  const cached = inviteMessageCache.get(type);
  let messages =
    cached && Date.now() - cached.cachedAt < CACHE_TTL_MS
      ? cached.items
      : await loadInviteMessages(userId, type, gen);

  const existing = messages.find((entry) => entry.message === normalized);
  if (existing) return existing;

  const availableSlot = [...messages]
    .sort((a, b) => b.slot - a.slot)
    .find((entry) => Date.now() >= entry.canUpdateAtTimeStamp);
  if (!availableSlot) return null;

  messages = await updateInviteMessageSlot(userId, type, availableSlot.slot, normalized, gen);
  return messages.find((entry) => entry.slot === availableSlot.slot) ?? null;
}

export function currentInviteWorld(): WorldContext | null {
  const world = vrchatWorld();
  const user = vrchatUser();
  if (!user || !vrchatProcessActive() || !vrcLogInitialLoadComplete() || !world.loaded || !world.instanceId) {
    return null;
  }
  return world.players.some((player) => player.userId === user.id) ? world : null;
}

export async function inviteUser(
  inviteeId: string,
  options?: { instanceId?: string; message?: string; messageSlot?: number }
): Promise<string | undefined> {
  const gen = cacheGeneration;
  const userId = requireUser("inviting a user").id;
  const world = options?.instanceId === undefined ? currentInviteWorld() : null;
  const instanceId = options?.instanceId ?? world?.instanceId;
  if (!instanceId) {
    throw new Error("Cannot invite a user when the current world instance is unknown");
  }

  let messageSlot = options?.messageSlot;
  let replyMessage: string | undefined;
  if (messageSlot === undefined && options?.message) {
    const allocated = await ensureInviteMessage(InviteMessageType.Message, options.message).catch(
      () => null
    );
    if (allocated) {
      messageSlot = allocated.slot;
      replyMessage = allocated.message;
    }
  }

  const result = await apiQueue.queueTask<NativeHttpResponse>({
    typeId: "INVITE",
    runnable: async () => {
      ensureGeneration(gen);
      if (world) {
        const current = currentInviteWorld();
        if (
          vrchatUser()?.id !== userId ||
          current?.instanceId !== instanceId ||
          current.joinedAt !== world.joinedAt
        ) throw VRCHAT_API_STALE_REQUEST;
      }
      return vrchatHttpRequest({
        url: `${VRCHAT_API_BASE_URL}/invite/${inviteeId}`,
        method: "POST",
        headers: activeHeaders(),
        body: JSON.stringify({
          instanceId,
          ...(messageSlot !== undefined ? { messageSlot } : {}),
        }),
      });
    },
  });
  ensureGeneration(gen);
  if (result.error) throw result.error;
  const response = result.result!;
  if (response.status === 403) {
    throw new VRChatInviteRefusedError(parseErrorMessage(response.body), response.body);
  }
  requireOkResponse(response);
  return replyMessage;
}

export async function acceptInviteRequest(
  notificationId: string,
  messageSlot?: number,
  options?: { senderUserId?: string; instanceId?: string; message?: string }
): Promise<{ reply?: string }> {
  const gen = cacheGeneration;
  const reply = options?.senderUserId
    ? await inviteUser(options.senderUserId, {
        instanceId: options.instanceId,
        message: options.message,
        messageSlot,
      })
    : undefined;
  ensureGeneration(gen);
  await deleteNotification(notificationId);
  return { reply };
}

async function sendInviteResponse(
  notificationId: string,
  responseType: InviteMessageType,
  messageSlot?: number,
  message?: string
): Promise<{ reply?: string }> {
  const gen = cacheGeneration;
  requireUser("declining invite or invite request");

  let slot = messageSlot;
  let reply: string | undefined;
  if (slot === undefined && message) {
    const allocated = await ensureInviteMessage(responseType, message).catch(() => null);
    if (allocated) {
      slot = allocated.slot;
      reply = allocated.message;
    }
  }

  const result = await apiQueue.queueTask<NativeHttpResponse>({
    typeId: "DECLINE_INVITE_OR_INVITE_REQUEST",
    runnable: async () => {
      ensureGeneration(gen);
      return vrchatHttpRequest({
        url: `${VRCHAT_API_BASE_URL}/invite/${notificationId}/response`,
        method: "POST",
        headers: activeHeaders(),
        body: JSON.stringify(slot !== undefined ? { responseSlot: slot } : {}),
      });
    },
  });
  ensureGeneration(gen);
  if (result.error) throw result.error;
  requireOkResponse(result.result!);
  await deleteNotification(notificationId);
  return { reply };
}

export async function declineInviteRequest(
  notificationId: string,
  messageSlot?: number,
  message?: string
): Promise<{ reply?: string }> {
  return sendInviteResponse(
    notificationId,
    InviteMessageType.RequestResponse,
    messageSlot,
    message
  );
}

export async function declineInvite(
  notificationId: string,
  messageSlot?: number,
  message?: string
): Promise<{ reply?: string }> {
  return sendInviteResponse(notificationId, InviteMessageType.Response, messageSlot, message);
}

async function fetchPaginated<T>(
  url: string,
  apiCallTypeId: string,
  query: Record<string, string>,
  maxEntries: number,
  gen: number
): Promise<T[]> {
  const items: T[] = [];
  for (let offset = 0; offset < maxEntries; offset += PAGE_SIZE) {
    ensureGeneration(gen);
    const params = new URLSearchParams({
      offset: String(offset),
      n: String(PAGE_SIZE),
      ...query,
    }).toString();
    const result = await apiQueue.queueTask<NativeHttpResponse>({
      typeId: apiCallTypeId,
      runnable: async () => {
        ensureGeneration(gen);
        return vrchatHttpRequest({
          url: `${url}?${params}`,
          method: "GET",
          headers: activeHeaders(),
        });
      },
    });
    ensureGeneration(gen);
    if (result.error) throw result.error;
    const ok = requireOkResponse(result.result!);
    const page = (JSON.parse(ok.body || "[]") as T[]) ?? [];
    items.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return items;
}

export async function listFriends(force = false): Promise<VRChatLimitedUserFriend[]> {
  if (friendsRequest) return friendsRequest;
  if (!force && friendsCachedAt > 0 && Date.now() - friendsCachedAt < CACHE_TTL_MS) {
    return vrchatFriends();
  }
  const gen = cacheGeneration;
  requireUser("listing friends");
  friendsRequest = fetchFriends(gen);
  vrchatIsFetchingFriends.set(true);
  try {
    return await friendsRequest;
  } finally {
    if (gen === cacheGeneration) {
      friendsRequest = null;
      vrchatIsFetchingFriends.set(false);
    }
  }
}

async function fetchFriends(gen: number): Promise<VRChatLimitedUserFriend[]> {
  const seen = new Set<string>();
  const combined: VRChatLimitedUserFriend[] = [];
  for (const offline of ["false", "true"]) {
    const page = await fetchPaginated<VRChatLimitedUserFriend>(
      `${VRCHAT_API_BASE_URL}/auth/user/friends`,
      "LIST_FRIENDS",
      { offline },
      MAX_VRCHAT_FRIENDS,
      gen
    );
    ensureGeneration(gen);
    for (const friend of page) {
      if (seen.has(friend.id)) continue;
      seen.add(friend.id);
      combined.push(friend);
    }
  }
  friendsCachedAt = Date.now();
  vrchatFriends.set(combined);
  return combined;
}

export async function listUserAvatars(force = false): Promise<AvatarEx[]> {
  if (!force && avatarsCachedAt > 0 && Date.now() - avatarsCachedAt < CACHE_TTL_MS) {
    return vrchatAvatars();
  }
  const gen = cacheGeneration;
  requireUser("listing avatars");
  const own = await fetchPaginated<AvatarEx>(
    `${VRCHAT_API_BASE_URL}/avatars`,
    "LIST_AVATARS_UPLOADED",
    {
      user: "me",
      releaseStatus: "all",
      sort: "updated",
      order: "descending",
    },
    MAX_UPLOADED_AVATARS,
    gen
  );
  const favorites = await fetchPaginated<AvatarEx>(
    `${VRCHAT_API_BASE_URL}/avatars/favorites`,
    "LIST_AVATARS_FAVOURITE",
    { sort: "updated" },
    MAX_FAVOURITE_AVATARS,
    gen
  );
  const seen = new Set<string>();
  const combined: AvatarEx[] = [];
  for (const avatar of [...own, ...favorites]) {
    if (seen.has(avatar.id)) continue;
    seen.add(avatar.id);
    combined.push(avatar);
  }
  ensureGeneration(gen);
  avatarsCachedAt = Date.now();
  vrchatAvatars.set(combined);
  return combined;
}

export async function listUserGroups(force = false): Promise<VRChatLimitedUserGroup[]> {
  if (!force && groupsCachedAt > 0 && Date.now() - groupsCachedAt < CACHE_TTL_MS) {
    return vrchatGroups();
  }
  const gen = cacheGeneration;
  const userId = requireUser("listing user groups").id;
  const result = await apiQueue.queueTask<NativeHttpResponse>({
    typeId: "LIST_GROUPS",
    runnable: async () => {
      ensureGeneration(gen);
      return vrchatHttpRequest({
        url: `${VRCHAT_API_BASE_URL}/users/${userId}/groups`,
        method: "GET",
        headers: activeHeaders(),
      });
    },
  });
  ensureGeneration(gen);
  if (result.error) throw result.error;
  const ok = requireOkResponse(result.result!);
  const groups = (JSON.parse(ok.body || "[]") as VRChatLimitedUserGroup[]) ?? [];
  groupsCachedAt = Date.now();
  vrchatGroups.set(groups);
  return groups;
}

function applyFriendSocketEvent(event: VrchatFriendSocketEvent): void {
  vrchatFriends.update((friends) => {
    const idx = friends.findIndex((f) => f.id === event.userId);
    const patch: Partial<VRChatLimitedUserFriend> = {
      ...(event.user ?? {}),
      id: event.userId,
      ...(event.location !== undefined ? { location: event.location } : {}),
    };
    if (event.type === "friend-offline") {
      patch.status = UserStatus.Offline;
      patch.location = "offline";
    }
    if (idx === -1) {
      if (!patch.displayName) return friends;
      return [
        ...friends,
        {
          id: event.userId,
          displayName: patch.displayName,
          status: patch.status ?? UserStatus.Active,
          ...patch,
        },
      ];
    }
    return friends.map((f, i) => (i === idx ? { ...f, ...patch } : f));
  });
}

function syncWorldFromLogJoin(displayName: string, userId: string, joinedAt: number): void {
  const currentUser = vrchatUser();
  const isCurrentUser =
    !!currentUser &&
    ((userId && currentUser.id === userId) ||
      (!userId && currentUser.displayName === displayName));
  vrchatWorld.update((world) => {
    const exists = world.players.some((p) =>
      userId ? p.userId === userId : p.displayName === displayName
    );
    const players = exists
      ? world.players.map((p) =>
          (userId ? p.userId === userId : p.displayName === displayName)
            ? { ...p, displayName, userId: userId || p.userId }
            : p
        )
      : [...world.players, { displayName, userId, joinedAt }];
    return {
      ...world,
      instanceId: world.instanceId ?? vrcLogCurrentLocation() ?? undefined,
      players,
      loaded: isCurrentUser ? true : world.loaded,
      joinedAt: isCurrentUser ? joinedAt : world.joinedAt,
    };
  });
}

function syncWorldFromLogLeave(displayName: string, userId: string): void {
  const currentUser = vrchatUser();
  const isCurrentUser =
    !!currentUser &&
    ((userId && currentUser.id === userId) ||
      (!userId && currentUser.displayName === displayName));
  vrchatWorld.update((world) => ({
    ...world,
    players: world.players.filter((p) =>
      userId ? p.userId !== userId : p.displayName !== displayName
    ),
    loaded: isCurrentUser ? false : world.loaded,
    joinedAt: isCurrentUser ? undefined : world.joinedAt,
  }));
}

export async function initVrchatService(): Promise<void> {
  if (!initialized) {
    initialized = true;
    serviceRunning.set(true);

    unsubscribers.push(
      onVrcPlayerJoin((ev) => syncWorldFromLogJoin(ev.displayName, ev.userId, ev.timestamp.getTime())),
      onVrcPlayerLeave((ev) => syncWorldFromLogLeave(ev.displayName, ev.userId)),
      onVrcLocationChange((ev) => {
        vrchatWorld.set({
          instanceId: ev.instanceId || undefined,
          loaded: false,
          players: [],
          joinedAt: undefined,
        });
      }),
      onVrcPlayerLeftRoom(() => {
        vrchatWorld.set({
          instanceId: undefined,
          loaded: false,
          players: [],
          joinedAt: undefined,
        });
      }),
      onVrchatFriendEvent(applyFriendSocketEvent),
      onVrchatGroupMemberUpdated((ev) => {
        vrchatGroups.update((groups) =>
          groups.map((g) => {
            if (g.groupId === ev.groupId) {
              return {
                ...g,
                isRepresenting: ev.isRepresenting,
                ...(ev.lastPostReadAt !== undefined ? { lastPostReadAt: ev.lastPostReadAt } : {}),
              };
            }
            return ev.isRepresenting ? { ...g, isRepresenting: false } : g;
          })
        );
      }),
      onCoreEvent<boolean>("vrchat-process-active-event", (active) => {
        vrchatProcessActive.set(Boolean(active));
      })
    );

    if (!userWorldEffectInstalled) {
      userWorldEffectInstalled = true;
      effect(() => {
        if (!serviceRunning()) return;
        const user = vrchatUser();
        const status = vrchatStatus();
        if (status === "LOGGED_OUT") {
          return;
        }
        if (!user) return;
        const players = vrcLogWorldPlayers();
        const own = players.find(
          (p) => p.userId ? p.userId === user.id : p.displayName === user.displayName
        );
        if (own && !vrchatWorld().loaded) {
          queueMicrotask(() => {
            if (!serviceRunning() || vrchatUser()?.id !== user.id || vrcLogWorldPlayers() !== players) return;
            const current = vrchatWorld();
            if (!current.loaded) {
              vrchatWorld.set({
                ...current,
                instanceId: current.instanceId ?? vrcLogCurrentLocation() ?? undefined,
                players: current.players.length > 0 ? current.players : players,
                loaded: true,
                joinedAt: own.joinedAt,
              });
            }
          });
        }
      });
    }
  } else {
    return;
  }

  try {
    const active = await invokeCore<boolean>("is_vrchat_active");
    if (initialized && typeof active === "boolean") {
      vrchatProcessActive.set(active);
    }
  } catch {
    // Ignore when backend command handler is absent in unit tests.
  }

  if (!initialized) return;
  await Promise.all([initVrchatLogService(), initVrchatAuth()]);
  if (initialized) initVrchatSocket();
}

function clearService(): void {
  serviceRunning.set(false);
  initialized = false;
  while (unsubscribers.length > 0) {
    unsubscribers.pop()?.();
  }
  clearVrchatCaches();
  vrchatWorld.set({ players: [], loaded: false });
  vrchatProcessActive.set(false);
}

export async function stopVrchatService(): Promise<void> {
  clearService();
  stopVrchatSocket();
  await Promise.all([stopVrchatAuth(), stopVrchatLogService()]);
}

export function resetVrchatServiceForTest(): void {
  clearService();
}
