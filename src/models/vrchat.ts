export const UserStatus = {
  Active: 'active',
  JoinMe: 'join me',
  AskMe: 'ask me',
  Busy: 'busy',
  Offline: 'offline',
} as const;
export type UserStatus = (typeof UserStatus)[keyof typeof UserStatus];

export const InviteMessageType = {
  Message: 'message',
  Response: 'response',
  Request: 'request',
  RequestResponse: 'requestResponse',
} as const;
export type InviteMessageType = (typeof InviteMessageType)[keyof typeof InviteMessageType];

export type VRChatAuthStatus = 'PRE_INIT' | 'LOGGED_OUT' | 'LOGGED_IN';
export type VRChatLoginStatus = VRChatAuthStatus;

export type VRChatTwoFactorMethod = 'totp' | 'emailotp';

export interface VRChatAvatar {
  id: string;
  name: string;
  description?: string;
  authorId: string;
  authorName?: string;
  imageUrl: string;
  thumbnailImageUrl?: string;
  releaseStatus?: string;
  version?: number;
  featured?: boolean;
  tags?: string[];
  created_at?: string;
  updated_at?: string;
}

export interface VRChatCurrentUser {
  id: string;
  username?: string;
  displayName: string;
  status: UserStatus;
  statusDescription: string;
  currentAvatar?: string;
  currentAvatarImageUrl?: string;
  currentAvatarThumbnailImageUrl?: string;
  userIcon?: string;
  profilePicOverride?: string;
  friends?: string[];
  onlineFriends?: string[];
  activeFriends?: string[];
  offlineFriends?: string[];
  presence?: {
    status?: UserStatus;
    world?: string;
    instance?: string;
    platform?: string;
    groups?: string[];
  };
}

export interface VRChatLimitedUserFriend {
  id: string;
  displayName: string;
  status: UserStatus;
  statusDescription?: string;
  currentAvatarImageUrl?: string;
  currentAvatarThumbnailImageUrl?: string;
  userIcon?: string;
  profilePicOverride?: string;
  location?: string;
  last_platform?: string;
  isFriend?: boolean;
}

export interface VRChatLimitedUserGroup {
  id: string;
  groupId: string;
  name?: string;
  shortCode?: string;
  discriminator?: string;
  description?: string;
  iconUrl?: string;
  bannerUrl?: string;
  memberCount?: number;
  isRepresenting?: boolean;
  privacy?: string;
  lastPostReadAt?: string | null;
}

export interface VRChatNotification {
  id: string;
  type: string;
  senderUserId: string;
  senderUsername?: string;
  receiverUserId?: string;
  message: string;
  details?: Record<string, unknown>;
  seen?: boolean;
  created_at: string;
}

export interface WorldContext {
  players: {
    displayName: string;
    userId: string;
    joinedAt?: number;
  }[];
  instanceId?: string;
  loaded: boolean;
  joinedAt?: number;
}

export type AvatarEx = VRChatAvatar & {
  favoriteGroup?: string;
  favoriteId?: string;
};

export interface PersistedAvatar {
  id: string;
  imageUrl: string;
  name: string;
}

export type InviteMessageEx = {
  type: InviteMessageType;
  slot: number;
  message: string;
  canUpdateAtTimeStamp: number;
};
