export type AudioDeviceType = 'Capture' | 'Render';

export interface AudioDeviceDto {
  id: string;
  name: string;
  deviceType: AudioDeviceType;
  volume: number;
  mute: boolean;
  default: boolean;
  defaultCommunications: boolean;
}

export interface BindingOriginData {
  localizedControllerType: string;
  localizedHand: string;
  localizedInputSource: string;
  devicePathName: string;
  inputPathName: string;
  modeName: string;
  slotName: string;
  inputSourceType: string;
}

export interface Access {
  address: string;
  user: string;
  privateKey: string;
  hostKeyPin?: string | null;
}

export interface AddNotificationRequest {
  message: string;
  duration: number;
}

export interface Brightness {
  runtime: boolean;
  supported: boolean;
  min?: number | null;
  max?: number | null;
  percentage?: number | null;
}

export interface Candidate {
  name: string;
  address: string;
}

export interface Cct {
  available: boolean;
  kelvin?: number | null;
  exact?: boolean | null;
}

export interface CheckpointMetadata {
  formatVersion: number;
  id: string;
  storeName: string;
  appVersion: string;
  reason: string;
  createdAt: string;
  createdAtMillis: number;
  sequence: number;
  schemaVersions: Record<string, number>;
  contentChecksum: string;
  contentSizeBytes: number;
  contentFile: string;
  contentFileExists?: boolean;
}

export type CleanupMode = 'unused' | 'uninstall';

export type CleanupOutcome =
  | { status: 'done' }
  | { status: 'rejected' }
  | { status: 'unreachable' }
  | { status: 'hostKeyChanged' }
  | { status: 'failed'; message: string };

export interface CleanupRequest {
  access: Access;
  pcId: string;
  publicKey: string;
  mode: CleanupMode;
}

export type Control = 'brightness' | 'cct';

export interface Controller {
  serial: string;
  connected: boolean;
}

export type SleepingPose = 'UNKNOWN' | 'SIDE_FRONT' | 'SIDE_BACK' | 'SIDE_LEFT' | 'SIDE_RIGHT';

export interface Obb {
  center: [number, number, number];
  halfSize: [number, number, number];
  axes: [[number, number, number], [number, number, number], [number, number, number]];
}

export interface Receiver {
  pose: SleepingPose;
  center: [number, number, number];
  radius: number;
  colliding: boolean;
}

export interface PoseGeometry {
  mainAxisSender: Obb;
  crossAxisSender: Obb;
  receivers: Receiver[];
}

export interface DebugSnapshot {
  quaternion: [number, number, number, number];
  geometry: PoseGeometry;
  rawPose: SleepingPose;
  stablePose: SleepingPose;
}

export type DisableResult = { result: 'ok' } | { result: 'cleanupFailed'; reason: string };

export type LighthouseDeviceType = 'lighthouseV1' | 'lighthouseV2';

export type LighthousePowerState = 'unknown' | 'sleep' | 'standby' | 'booting' | 'on';

export type LighthouseStatus = 'uninitialized' | 'noAdapter' | 'adapterError' | 'ready';

export interface DisabledLighthouse {
  id: string;
  deviceType: LighthouseDeviceType;
}

export interface LighthouseDeviceModel_Serialize {
  id: string;
  deviceName: string;
  powerState: LighthousePowerState;
  deviceType: LighthouseDeviceType;
  v1Timeout: number | null;
}

export interface LighthouseDeviceModel_Deserialize {
  id: string;
  deviceName: string;
  powerState: LighthousePowerState;
  deviceType: LighthouseDeviceType;
  v1Timeout?: number | null;
}

export type LighthouseDeviceModel =
  | LighthouseDeviceModel_Serialize
  | LighthouseDeviceModel_Deserialize;

export interface SerializedLighthouseError {
  error: string;
  message?: string | null;
}

export type DisconnectControllerError = 'runtimeUnavailable' | 'writeFailed' | 'offline';

export type EnableResult =
  | { result: 'ok' }
  | { result: 'promptDeclined' }
  | { result: 'installFailed' }
  | { result: 'taskFailed'; reason: string; code: string }
  | { result: 'notSupported' };

export type FadeOutcome =
  | 'completed'
  | 'superseded'
  | 'cancelled'
  | 'externalChange'
  | 'standby'
  | 'runtimeUnavailable';

export interface FadeEnded {
  pairingId: string;
  control: Control;
  operation: string;
  outcome: FadeOutcome;
}

export type FadeError = 'unsupported' | 'runtimeUnavailable' | 'writeFailed' | 'offline';

export interface SimpleCurve {
  from: number;
  to: number;
}

export interface FadeRequest {
  control: Control;
  operation: string;
  target: number;
  durationMs: number;
  simple?: SimpleCurve | null;
}

export interface GestureDetected {
  gesture: string;
}

export interface Identity {
  serial: string;
  model: string;
  manufacturer: string;
}

export type Maintenance =
  | { kind: 'updating' }
  | { kind: 'updated'; version: string }
  | { kind: 'failed' };

export interface MicLevelReport {
  deviceId: string;
  level: number;
  active: boolean;
}

export interface NvmlDevice {
  uuid: string;
  name: string;
  powerLimit: number;
  minPowerLimit: number;
  maxPowerLimit: number;
  defaultPowerLimit: number;
  minGraphicsClockMhz?: number;
  maxGraphicsClockMhz?: number;
  currentGraphicsClockMhz?: number;
  supportsClockLocking?: boolean;
}

export type NvmlSetPowerManagementLimitError =
  | 'DeviceAccessError'
  | 'DeviceSetPowerLimitError'
  | 'SidecarUnavailable'
  | 'UnknownError';

export type NvmlSetGpuLockedClocksError =
  | 'DeviceAccessError'
  | 'Unsupported'
  | 'DeviceSetLockedClocksError'
  | 'SidecarUnavailable'
  | 'UnknownError';

export type RtssStatus =
  | 'Unknown'
  | 'Ready'
  | 'NotRunning'
  | 'NotFound'
  | 'InvalidExecutable'
  | 'InvalidSignature'
  | 'InvalidProfile'
  | 'SidecarUnavailable'
  | 'UnknownError';

const WINDOWS_RESERVED_DEVICE_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;

/** Validates an RTSS profile name matching `src-elevated-sidecar/src/rtss.rs`. Empty = Global. */
export function isValidRtssProfileName(profile: string): boolean {
  const trimmed = profile.trim();
  if (trimmed.length === 0) return true;
  if (trimmed.length > 255) return false;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < 0x20 || code >= 0x7f) return false;
  }
  if (trimmed.endsWith('.') || trimmed.includes('..')) return false;
  if (/[<>:"/\\|?*]/.test(trimmed)) return false;
  if (WINDOWS_RESERVED_DEVICE_RE.test(trimmed)) return false;
  return true;
}

export interface RtssStatusInfo {
  status: RtssStatus;
  resolvedPath: string;
  running: boolean;
}

export type NvmlStatus =
  | 'Initializing'
  | 'InitComplete'
  | 'DriverNotLoaded'
  | 'LibLoadingError'
  | 'NoPermission'
  | 'NvmlUnknownError'
  | 'SidecarUnavailable'
  | 'UnknownError';

export interface CoreOSCValue {
  kind: string;
  value?: string | null;
}

export interface CoreOSCMessage {
  address: string;
  values: CoreOSCValue[];
}

export type OSCMethodAccessType = 'Write' | 'Read' | 'ReadWrite';

export type OSCMethodValueType = 'Bool' | 'Int' | 'Float' | 'String';

export interface OSCMethod {
  address: string;
  adType: OSCMethodAccessType;
  valueType?: OSCMethodValueType | null;
  value?: string | null;
  description?: string | null;
}

export type SupportedOscType = 'Int' | 'Float' | 'Boolean' | 'String';

export type OpenVRStatus = 'INACTIVE' | 'INITIALIZING' | 'INITIALIZED';

export type TrackedControllerRole =
  | 'Invalid'
  | 'LeftHand'
  | 'RightHand'
  | 'OptOut'
  | 'Treadmill'
  | 'Stylus';

export type TrackedDeviceClass =
  | 'Invalid'
  | 'HMD'
  | 'Controller'
  | 'GenericTracker'
  | 'TrackingReference'
  | 'DisplayRedirect';

export type PowerMethod = 'Lighthouse' | 'Doorman' | 'None';

export type OVRHandleType =
  | 'HandPrimary'
  | 'HandSecondary'
  | 'Head'
  | 'Gamepad'
  | 'Treadmill'
  | 'Stylus'
  | 'FootLeft'
  | 'FootRight'
  | 'ShoulderLeft'
  | 'ShoulderRight'
  | 'ElbowLeft'
  | 'ElbowRight'
  | 'KneeLeft'
  | 'KneeRight'
  | 'WristLeft'
  | 'WristRight'
  | 'AnkleLeft'
  | 'AnkleRight'
  | 'Waist'
  | 'Chest'
  | 'Camera'
  | 'Keyboard';

export interface CoreOVRDevice {
  index: number;
  class: TrackedDeviceClass;
  role: TrackedControllerRole;
  battery?: number | null;
  providesBatteryStatus?: boolean | null;
  canPowerOff?: boolean | null;
  isCharging?: boolean | null;
  dongleId?: string | null;
  serialNumber?: string | null;
  hardwareRevision?: string | null;
  manufacturerName?: string | null;
  modelNumber?: string | null;
  isConnected: boolean;
  powerMethod: PowerMethod;
  handleType?: OVRHandleType | null;
  hmdOnHead?: boolean | null;
  hmdActivity?: string | null;
  displayFrequency?: number | null;
  displaySupportsAnalogGain?: boolean | null;
  displayMinAnalogGain?: number | null;
  displayMaxAnalogGain?: number | null;
}

export interface OVRFrameLimits {
  additionalFramesToPredict: number;
  framesToThrottle: number;
}

export interface OpenVRInputEvent {
  action: string;
  pressed: boolean;
  timeAgo: number;
  device?: CoreOVRDevice | null;
}

export type OtherPcsOutcome =
  | { status: 'ok'; count: number }
  | { status: 'rejected' }
  | { status: 'unreachable' }
  | { status: 'hostKeyChanged' }
  | { status: 'failed'; message: string };

export interface Output {
  stdout: string;
  stderr: string;
  status: number;
}

export interface PairingKeys {
  privateKey: string;
  publicKey: string;
  token: string;
}

export interface Pairing {
  id: string;
  access: Access;
  port: number;
  certPin: string;
  token: string;
  publicKey: string;
  identity: Identity;
}

export type ProbeOutcome =
  | { status: 'ok'; hostKeyPin: string }
  | { status: 'rejected' }
  | { status: 'unreachable' }
  | { status: 'hostKeyChanged' }
  | { status: 'failed'; message: string };

export type RegisterOutcome =
  | 'registered'
  | 'declined'
  | 'timeout'
  | 'notReady'
  | 'unreachable'
  | 'lost'
  | 'failed';

export type SetBrightnessError = 'unsupported' | 'runtimeUnavailable' | 'writeFailed' | 'offline';

export type SetCctError = 'runtimeUnavailable' | 'writeFailed' | 'offline';

export type SetMsiAfterburnerProfileError =
  | 'InvalidProfileIndex'
  | 'ExeNotFound'
  | 'ExeCannotExecute'
  | 'ExeUnverifiable'
  | 'ExeNotSigned'
  | 'ExeSignatureDisallowedNonEmbedded'
  | 'ExeSignatureDisallowedNoIssuer'
  | 'ExeSignatureDisallowedNoSubject'
  | 'ExeSignatureDisallowedNoMatch'
  | 'UnknownError';

export type SetupOutcome =
  | { status: 'complete'; certPin: string; port: number; helperVersion: string }
  | { status: 'wrongDevice' }
  | { status: 'identityMissing' }
  | { status: 'needsAppUpdate'; helperVersion: string }
  | { status: 'hostKeyChanged' }
  | { status: 'rejected' }
  | { status: 'unreachable' }
  | { status: 'failed'; message: string };

export interface SetupRequest {
  attemptId: string;
  access: Access;
  pcId: string;
  token: string;
  publicKey: string;
  identity: Identity;
  repair?: boolean;
}

export interface SleepDetectorStateReport {
  distanceInLast15Minutes: number;
  distanceInLast10Minutes: number;
  distanceInLast5Minutes: number;
  distanceInLast1Minute: number;
  distanceInLast10Seconds: number;
  rotationInLast15Minutes: number;
  rotationInLast10Minutes: number;
  rotationInLast5Minutes: number;
  rotationInLast1Minute: number;
  rotationInLast10Seconds: number;
  startTime: number;
  lastLog: number;
}

export interface SnapshotData {
  contents: string;
  modifiedAtMillis: number;
}

export type Stage = 'verify' | 'install' | 'connection';

export type Status =
  | 'connecting'
  | 'connected'
  | 'offline'
  | 'needsAppUpdate'
  | 'helperOutdated'
  | 'hostKeyChanged'
  | 'helperMissing'
  | 'pairingRemoved';

export interface State {
  pairingId: string;
  status: Status;
  helperVersion?: string | null;
  updateAvailable: boolean;
  maintenance?: Maintenance | null;
  address: string;
  certPin: string;
  brightness?: Brightness | null;
  cct?: Cct | null;
  controllers?: Controller[] | null;
}

export interface SupportedModel {
  manufacturer: string;
  model: string;
}

export interface VRCLogEvent {
  time: number;
  event: string;
  data: string;
  initialLoad: boolean;
}

export interface WindowsPowerPolicy {
  guid: string;
  name: string;
}

export interface FrameLimiterAppPreset {
  appLabel: string;
  appId: number;
  appIcon?: string;
}

export const FrameLimiterPresets: FrameLimiterAppPreset[] = [
  {
    appLabel: 'VRChat',
    appId: 438100,
    appIcon: 'assets/img/vrc_icon.png',
  },
  {
    appLabel: 'Resonite',
    appId: 2519830,
    appIcon: 'assets/img/resonite_icon.png',
  },
  {
    appLabel: 'ChilloutVR',
    appId: 661130,
    appIcon: 'assets/img/cvr_icon.png',
  },
];

export interface RtssFrameLimiterPreset {
  profile: string;
  appLabel: string;
  appId?: number;
}

export const RtssFrameLimiterPresets: RtssFrameLimiterPreset[] = [
  {
    profile: 'VRChat.exe',
    appLabel: 'VRChat',
    appId: 438100,
  },
  {
    profile: 'Resonite.exe',
    appLabel: 'Resonite',
    appId: 2519830,
  },
  {
    profile: 'ChilloutVR.exe',
    appLabel: 'ChilloutVR',
    appId: 661130,
  },
  {
    profile: '',
    appLabel: 'Global',
  },
];

export const ShutdownSequenceStageOrder = [
  'IDLE',
  'TURNING_OFF_DEVICES',
  'QUITTING_STEAMVR',
  'POWERING_DOWN',
] as const;

export type ShutdownSequenceStage = (typeof ShutdownSequenceStageOrder)[number];

export type SetBrightnessOrCCTReason =
  | 'SLEEP_MODE_ENABLE'
  | 'SLEEP_MODE_DISABLE'
  | 'SLEEP_PREPARATION'
  | 'AT_SUNSET'
  | 'AT_SUNRISE'
  | 'HMD_CONNECT';

export interface SetBrightnessOrCCTOptions {
  cancelActiveTransition: boolean;
  logReason: SetBrightnessOrCCTReason | null;
}

export const SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS: SetBrightnessOrCCTOptions = {
  cancelActiveTransition: true,
  logReason: null,
};
