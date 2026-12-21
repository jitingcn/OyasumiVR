import { afterEach, describe, expect, test } from 'nsh/test';
import { AUTOMATION_CONFIGS_DEFAULT } from '../models/automations';
import { DEVICE_MANAGER_DATA_DEFAULT } from '../models/device-manager';
import { EVENT_LOG_DEFAULT } from '../models/event-log-entry';
import { OSC_SCRIPT_VERSION, type OscScript } from '../models/osc-script';
import { PULSOID_API_SETTINGS_DEFAULT } from '../models/pulsoid-api-settings';
import { APP_SETTINGS_DEFAULT } from '../models/settings';
import { SLEEPING_ANIMATION_PRESETS } from '../models/sleeping-animation-presets';
import { TELEMETRY_SETTINGS_DEFAULT } from '../models/telemetry-settings';
import {
  VRCHAT_API_SETTINGS_DEFAULT,
  parseVRChatAccountSecret,
} from '../models/vrchat-api-settings';
import {
  CCT_TO_RGB_MAP,
  MAX_CCT_KELVIN,
  MIN_CCT_KELVIN,
  NEUTRAL_CCT_KELVIN,
  cctToSliderProgress,
  getCSSColorForCCT,
  kelvinToF32RgbGains,
  kelvinToHex,
  kelvinToRgb,
  rgbGainsToKelvin,
  sliderProgressToCct,
} from '../utils/cct-utils';
import { deepClone } from '../utils/object-utils';
import {
  MAX_OSC_SCRIPT_COMMANDS,
  MAX_STRING_VALUE_LENGTH,
  formatOscScriptCode,
  getOscScriptDuration,
  parseOscScriptFromCode,
  serializeOscScriptToCode,
  validateOscScript,
} from '../utils/osc-script-utils';
import {
  AsyncQueue,
  Mutex,
  debounce,
  pRetry,
  pTimeout,
  sleep,
  throttle,
} from '../utils/promise-utils';
import { BehaviorSubject, Subject, TypedEventBus } from '../utils/reactive-bus';
import { setSecretProtector, unprotectSecret } from '../utils/secrets';
import {
  describeVRChatTextRewrite,
  foldVRChatText,
  vrcStatusMessagesMatch,
} from '../utils/status-utils';
import { formatTime, parseTime } from '../utils/time-utils';
import { APP_SETTINGS_MIGRATION } from './app-settings.migrations';
import { AUTOMATION_CONFIGS_MIGRATION } from './automation-configs.migrations';
import { DEVICE_MANAGER_MIGRATION } from './device-manager.migrations';
import { EVENT_LOG_MIGRATION } from './event-log.migrations';
import {
  encryptStorageData,
  serializeStorageCryptoKey,
} from './legacy/storage-crypto';
import {
  migrateKnownLighthouseDeviceId,
  migrateLighthouseDeviceId,
} from './lighthouse-device-id';
import {
  runMigrations,
  type MigrationDefinition,
  type Versioned,
} from './migration-runner';
import { OSC_SCRIPT_MIGRATION, migrateOscScript } from './osc-script.migrations';
import { PULSOID_API_MIGRATION } from './pulsoid-api-settings.migrations';
import {
  applyStoreMigration,
  decideStoreMigration,
  schemaVersionVector,
  type StoreCandidate,
  type StoreMigrationPorts,
  type StoreMigrationSpec,
} from './store-migration';
import {
  EVENT_LOG_STORE_MIGRATION,
  SETTINGS_STORE_MIGRATION,
} from './store-migrations';
import { TELEMETRY_SETTINGS_MIGRATION } from './telemetry-settings.migrations';
import { VRCHAT_API_MIGRATION } from './vrchat-api-settings.migrations';

afterEach(() => {
  setSecretProtector(null);
});

async function generateLegacyTestKey() {
  const key = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const serialized = await serializeStorageCryptoKey(key);
  return { key, serialized };
}

describe('migration-runner', () => {
  interface SampleSettings extends Versioned {
    name?: string;
    nested?: { items: number[] };
    normalized?: boolean;
  }

  test('migrates through sync and async steps in order without mutating input', async () => {
    const order: string[] = [];
    const input: SampleSettings = { version: 0, name: 'v0', nested: { items: [1, 2] } };
    const snapshot = deepClone(input);

    const definition: MigrationDefinition<SampleSettings> = {
      targetVersion: 2,
      steps: {
        0: async (data) => {
          order.push('step0-start');
          await Promise.resolve();
          data.nested!.items.push(3);
          data.name = 'v1';
          data.version = 1;
          order.push('step0-end');
          return data;
        },
        1: (data) => {
          order.push('step1');
          return { ...data, version: 2, name: 'v2' };
        },
      },
      normalizeCurrentVersion: (data) => {
        order.push('normalize');
        return { ...data, normalized: true };
      },
    };

    const result = await runMigrations(input, definition);
    expect(result.status).toBe('migrated');
    if (result.status !== 'migrated') return;
    expect(order).toEqual(['step0-start', 'step0-end', 'step1', 'normalize']);
    expect(result.value).toEqual({
      version: 2,
      name: 'v2',
      nested: { items: [1, 2, 3] },
      normalized: true,
    });
    expect(input).toEqual(snapshot);
  });

  test('returns unchanged at target version and runs normalizer only', async () => {
    const calls: string[] = [];
    const definition: MigrationDefinition<SampleSettings> = {
      targetVersion: 2,
      steps: {
        1: (data) => {
          calls.push('step1');
          return { ...data, version: 2 };
        },
      },
      normalizeCurrentVersion: (data) => {
        calls.push('normalize');
        return { ...data, normalized: true };
      },
    };

    const result = await runMigrations({ version: 2, name: 'ok' }, definition);
    expect(result.status).toBe('unchanged');
    if (result.status !== 'unchanged') return;
    expect(calls).toEqual(['normalize']);
    expect(result.value).toEqual({ version: 2, name: 'ok', normalized: true });
  });

  test('reports future, unsupported, missing hop, bad version, and thrown errors', async () => {
    const boom = new Error('step boom');
    const normBoom = new Error('norm boom');
    let normalized = 0;

    const future = await runMigrations(
      { version: 5 },
      { targetVersion: 2, steps: {}, normalizeCurrentVersion: (d) => ((normalized++), d) }
    );
    expect(future.status).toBe('future');
    expect(normalized).toBe(0);

    const unsupported = await runMigrations(
      { version: 1 },
      { targetVersion: 3, minimumSupportedVersion: 2, steps: {} }
    );
    expect(unsupported.status).toBe('unsupported');
    if (unsupported.status === 'unsupported') {
      expect(unsupported.minimumSupportedVersion).toBe(2);
    }

    for (const bad of [null, 3, {}, { version: 1.5 }, { version: Number.NaN }, { version: '1' }]) {
      const res = await runMigrations(bad as SampleSettings, { targetVersion: 1, steps: {} });
      expect(res.status).toBe('failed');
      if (res.status === 'failed') {
        expect(res.sourceVersion).toBeNull();
      }
    }

    const missingStep = await runMigrations(
      { version: 1 },
      { targetVersion: 3, steps: { 1: (d) => ({ ...d, version: 2 }) } }
    );
    expect(missingStep.status).toBe('failed');
    if (missingStep.status === 'failed') {
      expect(missingStep.sourceVersion).toBe(2);
      expect(missingStep.targetVersion).toBe(3);
    }

    const wrongJump = await runMigrations(
      { version: 0 },
      { targetVersion: 2, steps: { 0: (d) => ({ ...d, version: 2 }) } }
    );
    expect(wrongJump.status).toBe('failed');

    const thrown = await runMigrations(
      { version: 0 },
      {
        targetVersion: 1,
        steps: {
          0: () => {
            throw boom;
          },
        },
      }
    );
    expect(thrown.status).toBe('failed');
    if (thrown.status === 'failed') {
      expect(thrown.cause).toBe(boom);
    }

    const normThrown = await runMigrations(
      { version: 0 },
      {
        targetVersion: 1,
        steps: { 0: (d) => ({ ...d, version: 1 }) },
        normalizeCurrentVersion: () => {
          throw normBoom;
        },
      }
    );
    expect(normThrown.status).toBe('failed');
    if (normThrown.status === 'failed') {
      expect(normThrown.sourceVersion).toBe(1);
      expect(normThrown.targetVersion).toBe(1);
      expect(normThrown.cause).toBe(normBoom);
    }
  });
});

describe('store-migration', () => {
  const makeMigration = (
    targetVersion: number,
    steps: Record<number, (data: Versioned) => Versioned> = {}
  ): MigrationDefinition<Versioned> => ({
    targetVersion,
    minimumSupportedVersion: 1,
    steps,
  });

  const makeSpec = (
    definition: MigrationDefinition<Versioned> = makeMigration(2, {
      1: (data) => ({ ...data, version: 2 }),
    })
  ): StoreMigrationSpec => ({
    storeName: 'settings',
    migrations: { CONFIG: definition },
    defaults: { CONFIG: { version: definition.targetVersion, value: 'default' } },
  });

  const cand = (
    id: string,
    kind: StoreCandidate['kind'],
    value: unknown
  ): StoreCandidate => ({
    id,
    kind,
    contents: value === null ? null : typeof value === 'string' ? value : JSON.stringify(value),
  });

  test('keeps current live store without invoking ports', async () => {
    const spec = makeSpec();
    const decision = await decideStoreMigration(
      [cand('live', 'live', { CONFIG: { version: 2, value: 'live' } })],
      spec
    );
    expect(decision.action).toBe('keep-live');
    let calls = 0;
    const noopPort = async () => {
      calls++;
    };
    await applyStoreMigration(
      decision,
      { exists: true, parsesAsObject: true, contents: '{}', parsed: {} },
      spec,
      {
        createCheckpoint: noopPort,
        quarantineStore: noopPort,
        replaceStore: noopPort,
        notifyFallback: noopPort,
      }
    );
    expect(calls).toBe(0);
  });

  test('recovers from corrupt live using snapshot and checkpoints future live bytes', async () => {
    const spec = makeSpec();
    const corruptDecision = await decideStoreMigration(
      [
        cand('live', 'live', '{bad-json'),
        cand('snap', 'snapshot', { CONFIG: { version: 2, value: 'snap' } }),
      ],
      spec
    );
    expect(corruptDecision.action).toBe('install');
    if (corruptDecision.action === 'install') {
      expect(corruptDecision.selectedId).toBe('snap');
      expect(corruptDecision.quarantineLive).toBe(true);
      expect(corruptDecision.checkpointLive).toBe(false);
    }

    const futureDecision = await decideStoreMigration(
      [
        cand('live', 'live', { CONFIG: { version: 9, value: 'beta' } }),
        cand('broken-cp', 'checkpoint', null),
        cand('good-cp', 'checkpoint', { CONFIG: { version: 2, value: 'release' } }),
      ],
      spec
    );
    expect(futureDecision.action).toBe('install');
    if (futureDecision.action === 'install') {
      expect(futureDecision.selectedId).toBe('good-cp');
      expect(futureDecision.checkpointLive).toBe(true);
      expect(futureDecision.checkpointReason).toBe('store-recovery');
    }
  });

  test('recovers individual keys across candidates and preserves unversioned live keys', async () => {
    const spec: StoreMigrationSpec = {
      storeName: 'settings',
      migrations: {
        FIRST: makeMigration(2, { 1: (d) => ({ ...d, version: 2 }) }),
        SECOND: makeMigration(2, { 1: (d) => ({ ...d, version: 2 }) }),
      },
      defaults: {
        FIRST: { version: 2, value: 'first-default' },
        SECOND: { version: 2, value: 'second-default' },
      },
    };
    const decision = await decideStoreMigration(
      [
        cand('live', 'live', {
          FIRST: { version: 9, value: 'future' },
          SECOND: { version: 2, value: 'live-second' },
          EXTRA: 42,
        }),
        cand('cp', 'checkpoint', {
          FIRST: { version: 2, value: 'cp-first' },
          SECOND: { version: 9, value: 'future' },
        }),
      ],
      spec
    );
    expect(decision.action).toBe('install-defaults');
    if (decision.action !== 'install-defaults') return;
    expect(JSON.parse(decision.contents)).toEqual({
      EXTRA: 42,
      FIRST: { version: 2, value: 'cp-first' },
      SECOND: { version: 2, value: 'live-second' },
    });
  });

  test('defers on unreadable live with no backup, blocks replace on quarantine failure, and bootstraps fresh install', async () => {
    const spec = makeSpec();
    const deferred = await decideStoreMigration(
      [cand('live', 'live', null), cand('snap', 'snapshot', null)],
      spec
    );
    expect(deferred.action).toBe('defer');

    const fallback = await decideStoreMigration(
      [cand('live', 'live', { CONFIG: { version: 9 } })],
      spec
    );
    let replaced = false;
    const ports: StoreMigrationPorts = {
      createCheckpoint: async () => undefined,
      quarantineStore: async () => {
        throw new Error('locked');
      },
      replaceStore: async () => {
        replaced = true;
      },
      notifyFallback: async () => undefined,
    };
    await expect(
      applyStoreMigration(
        fallback,
        { exists: true, parsesAsObject: true, contents: '{}', parsed: {} },
        spec,
        ports
      )
    ).rejects.toThrow('locked');
    expect(replaced).toBe(false);

    const fresh = await decideStoreMigration([], spec);
    expect(fresh.action).toBe('install-defaults');
    let notified = false;
    await applyStoreMigration(
      fresh,
      { exists: false, parsesAsObject: false, contents: null, parsed: null },
      spec,
      {
        createCheckpoint: async () => undefined,
        quarantineStore: async () => undefined,
        replaceStore: async () => undefined,
        notifyFallback: async () => {
          notified = true;
        },
      }
    );
    expect(notified).toBe(false);

    expect(schemaVersionVector({ CONFIG: { version: 2 } }, spec)).toEqual({ CONFIG: 2 });
  });
});

describe('app-settings migrations (v1 -> v19)', () => {
  test('migrates a legacy v1 app settings object through every hop to v19', async () => {
    const legacyV1: Record<string, unknown> = {
      version: 1,
      userLanguage: 'jp',
      enableXSOverlayNotifications: true,
      enableDesktopNotifications: false,
      overlayActivationAction: 'GRIP',
      overlayActivationController: 'LEFT',
      overlayActivationTriggerRequired: true,
      oscSendingPort: 9000,
      oscSendingHost: '127.0.0.1',
      oscReceivingPort: 9001,
      oscReceivingHost: '127.0.0.1',
      oscEnableExpressionMenu: true,
      oscEnableExternalControl: true,
      notificationsEnabled: {
        types: [
          'SLEEP_MODE_ENABLED',
          'AUTO_UPDATED_STATUS_PLAYERCOUNT',
          'AUTO_ACCEPTED_INVITE_REQUEST',
        ],
      },
      overlayGpuFix: true,
      oneTimeFlags: [
        'BRIGHTNESS_AUTOMATION_ON_HMD_CONNECT_EVENT_FEATURE',
        'BASESTATION_COUNT_WARNING_DIALOG',
        'CCT_CONTROL_WARNING_DIALOG',
        'OSC_SCRIPT_SIMPLE_EDITOR_VRCHAT_AUTOCOMPLETE_INFO',
      ],
      deviceNicknames: { a: 'b' },
      ignoredLighthouses: ['x'],
      v1LighthouseIdentifiers: {
        'BluetoothLE#BluetoothLEaa:bb:cc:dd:ee:ff-11:22:33:44:55:66': 'ABCD1234',
      },
      mqttPassword: 'broker-secret-password',
      quitWithSteamVR: 'IMMEDIATELY',
      vrcxLogsEnabled: ['SleepMode'],
      cctControlEnabled: true,
      valveIndexMaxBrightness: 140,
      bigscreenBeyondMaxBrightness: 190,
      hardwareBrightnessOnUnsupportedHmds: true,
      cctControlOnUnsupportedHmds: true,
    };

    const result = await runMigrations(
      legacyV1 as unknown as Versioned,
      APP_SETTINGS_MIGRATION,
      {
        AUTOMATION_CONFIGS: {
          version: 22,
          BIGSCREEN_BEYOND_FAN_CONTROL: { enabled: true, allowUnsafeFanSpeed: true },
        },
      }
    );

    expect(result.status).toBe('migrated');
    if (result.status !== 'migrated') return;
    const migrated = result.value as Record<string, any>;
    expect(migrated.version).toBe(APP_SETTINGS_DEFAULT.version);
    expect(migrated.userLanguage).toBe('ja');
    expect(migrated.userLanguagePicked).toBe(true);
    expect(migrated.elevatedFeaturesEnabled).toBe(false);
    expect(migrated.overlayGpuAcceleration).toBe(false);
    expect(migrated.quitWithSteamVR).toBe(true);
    expect(migrated.startWithSteamVR).toBe(false);
    expect(migrated.startWithSteamVRPending).toBe(false);
    expect(migrated.notificationsEnabled).toEqual({
      types: ['SLEEP_MODE_ENABLED', 'AUTO_UPDATED_VRC_STATUS', 'INVITE_AUTOMATIONS'],
    });
    expect(migrated.oneTimeFlags).toEqual(['OSC_SCRIPT_SIMPLE_EDITOR_VRCHAT_AUTOCOMPLETE_INFO']);
    expect(migrated.v1LighthouseIdentifiers).toEqual({ '11:22:33:44:55:66': 'ABCD1234' });
    expect(migrated.mqttPassword).toBeNull();
    expect(typeof migrated.mqttProtectedPassword).toBe('string');
    expect(await unprotectSecret(migrated.mqttProtectedPassword)).toBe('broker-secret-password');
    expect(migrated.vrcxLogsEnabled).toEqual([
      'SleepMode',
      'Invites',
      'StatusChanges',
      'GroupChanges',
    ]);
    expect(migrated.bigscreenBeyondAllowUnsafeFanSpeed).toBe(true);

    for (const removedKey of [
      'askForAdminOnStart',
      'enableXSOverlayNotifications',
      'enableDesktopNotifications',
      'overlayActivationAction',
      'oscSendingPort',
      'overlayGpuFix',
      'deviceNicknames',
      'ignoredLighthouses',
      'cctControlEnabled',
      'valveIndexMaxBrightness',
      'bigscreenBeyondMaxBrightness',
      'hardwareBrightnessOnUnsupportedHmds',
      'cctControlOnUnsupportedHmds',
    ]) {
      expect(removedKey in migrated).toBe(false);
    }
  });

  test('maps quitWithSteamVR v14 values and preserves unsafe fan speed when APP_SETTINGS is absent', async () => {
    for (const [oldValue, expected] of [
      ['DISABLED', false],
      ['IMMEDIATELY', true],
      ['AFTERDELAY', true],
    ] as const) {
      const res = await runMigrations(
        { version: 14, quitWithSteamVR: oldValue } as Versioned,
        APP_SETTINGS_MIGRATION
      );
      expect(res.status).toBe('migrated');
      if (res.status === 'migrated') {
        expect((res.value as any).quitWithSteamVR).toBe(expected);
      }
    }

    const decision = await decideStoreMigration(
      [
        {
          id: 'live',
          kind: 'live',
          contents: JSON.stringify({
            AUTOMATION_CONFIGS: {
              version: 22,
              BIGSCREEN_BEYOND_FAN_CONTROL: { enabled: true, allowUnsafeFanSpeed: true },
            },
          }),
        },
      ],
      SETTINGS_STORE_MIGRATION
    );
    expect(decision.action).toBe('install');
    if (decision.action !== 'install') return;
    const parsed = JSON.parse(decision.contents);
    expect(parsed.APP_SETTINGS.bigscreenBeyondAllowUnsafeFanSpeed).toBe(true);
    expect(parsed.AUTOMATION_CONFIGS.version).toBe(24);
    expect('allowUnsafeFanSpeed' in parsed.AUTOMATION_CONFIGS.BIGSCREEN_BEYOND_FAN_CONTROL).toBe(
      false
    );
    expect(parsed.AUTOMATION_CONFIGS.GPU_CLOCK_LIMITS.enabled).toBe(false);
    expect(parsed.AUTOMATION_CONFIGS.RTSS_FRAME_LIMITER.enabled).toBe(false);
    expect(parsed.AUTOMATION_CONFIGS.RTSS_FRAME_LIMITER.configs[0].profile).toBe('VRChat.exe');
  });

  test('normalizes partial/malformed v24 RTSS and clock configs and keeps hidden GPU event log categories in sync', async () => {
    const autoRes = await runMigrations(
      {
        version: 24,
        GPU_CLOCK_LIMITS: {
          enabled: true,
          onSleepEnable: { enabled: true, maxClockMhz: Number.NaN, resetToDefault: false },
          onSleepDisable: { enabled: true, maxClockMhz: -100, resetToDefault: true },
        },
        RTSS_FRAME_LIMITER: {
          enabled: true,
          installPath: '',
          configs: [
            null,
            { profile: 'VRChat.exe', appLabel: 'VRChat', onSleepDisable: 0 },
            { profile: 'vrchat.exe', appLabel: 'Duplicate', onSleepEnable: 30 },
            { profile: '', appLabel: '', onSleepEnable: Number.NaN, onSleepPreparation: 30.8 },
          ],
        },
      } as unknown as Versioned,
      AUTOMATION_CONFIGS_MIGRATION
    );
    expect(autoRes.status).toBe('unchanged');
    if (autoRes.status !== 'unchanged') return;
    const normalized = autoRes.value as Record<string, any>;
    expect(normalized.GPU_CLOCK_LIMITS.onSleepEnable.maxClockMhz).toBeUndefined();
    expect(normalized.GPU_CLOCK_LIMITS.onSleepDisable.maxClockMhz).toBeUndefined();
    expect(normalized.RTSS_FRAME_LIMITER.configs).toEqual([
      {
        profile: 'VRChat.exe',
        appLabel: 'VRChat',
        onSleepEnable: null,
        onSleepDisable: 0,
        onSleepPreparation: null,
      },
      {
        profile: '',
        appLabel: 'Global',
        onSleepEnable: null,
        onSleepDisable: null,
        onSleepPreparation: 30,
      },
    ]);

    const appRes = await runMigrations(
      {
        version: APP_SETTINGS_DEFAULT.version,
        eventLogTypesHidden: ['gpuPowerLimitChanged', 'msiAfterburnerProfileSet'],
      } as unknown as Versioned,
      APP_SETTINGS_MIGRATION
    );
    expect(appRes.status).toBe('unchanged');
    if (appRes.status !== 'unchanged') return;
    expect((appRes.value as Record<string, any>).eventLogTypesHidden).toContain(
      'gpuClockLimitChanged'
    );
  });
});

describe('automation-configs migrations (v2 -> v24)', () => {
  test('migrates a legacy v2 automation configs payload all the way to v24', async () => {
    const legacyV2: Record<string, any> = {
      version: 2,
      GPU_POWER_LIMITS: { enabled: true },
      DISPLAY_BRIGHTNESS_ON_SLEEP_MODE_ENABLE: {
        enabled: true,
        brightness: 35,
        transition: true,
        transitionTime: 15000,
      },
      IMAGE_BRIGHTNESS_ON_SLEEP_MODE_DISABLE: {
        enabled: true,
        brightness: 90,
        transition: false,
        transitionTime: 5000,
      },
      SHUTDOWN_AUTOMATIONS: {
        enabled: true,
        shutdownWindows: true,
        sleepDuration: 600000,
        activationWindow: true,
        activationWindowStart: [22, 0],
        activationWindowEnd: [6, 30],
        turnOffControllers: true,
        turnOffTrackers: true,
        turnOffBaseStations: true,
      },
      SLEEPING_ANIMATIONS: {
        enabled: true,
        preset: 'GOGO_LOCO_1_8_0',
        onlyIfAllTrackersTurnedOff: true,
        oscScripts: {
          SIDE_BACK: {
            version: 2,
            commands: [
              {
                type: 'COMMAND',
                address: '/avatar/parameters/VRCEmote',
                parameters: [{ type: 'INT', value: '214' }],
              },
              {
                type: 'COMMAND',
                address: '/avatar/parameters/Go/Float',
                parameters: [{ type: 'FLOAT', value: '-1' }],
              },
            ],
          },
        },
      },
      WINDOWS_POWER_POLICY_ON_SLEEP_MODE_ENABLE: {
        enabled: true,
        powerPolicy: 'POWER_SAVING',
      },
      WINDOWS_POWER_POLICY_ON_SLEEP_MODE_DISABLE: {
        enabled: true,
        powerPolicy: 'HIGH_PERFORMANCE',
      },
      VRCHAT_MIC_MUTE_AUTOMATIONS: {
        enabled: true,
        mode: 'TOGGLE',
        onSleepModeEnable: 'MUTE',
        onSleepModeDisable: 'UNMUTE',
        onSleepPreparation: 'NONE',
      },
      OSC_GENERAL: {
        enabled: true,
        onSleepModeEnable: {
          version: 1,
          commands: [
            {
              type: 'COMMAND',
              address: '/avatar/parameters/Sleeping',
              parameterType: 'BOOLEAN',
              value: 'true',
            },
          ],
        },
      },
      BRIGHTNESS_CONTROL_ADVANCED_MODE: { enabled: true },
      JOIN_NOTIFICATIONS: {
        enabled: true,
        joinSound: 'FRIEND',
        leaveSound: 'BLACKLIST',
      },
      NIGHTMARE_DETECTION: {
        enabled: true,
        playSound: true,
        soundVolume: 75,
      },
      TURN_OFF_DEVICES_ON_SLEEP_MODE_ENABLE: {
        enabled: true,
        deviceClasses: ['Controller', 'GenericTracker'],
      },
      TURN_OFF_DEVICES_WHEN_CHARGING: {
        enabled: true,
        deviceClasses: ['Controller'],
      },
      TURN_OFF_DEVICES_ON_BATTERY_LEVEL: {
        enabled: true,
        turnOffControllers: true,
        turnOffControllersAtLevel: 25,
        turnOffControllersOnlyDuringSleepMode: true,
        turnOffTrackers: false,
      },
      TURN_ON_LIGHTHOUSES_ON_OYASUMI_START: { enabled: true },
      TURN_ON_LIGHTHOUSES_ON_STEAMVR_START: { enabled: true },
      TURN_OFF_LIGHTHOUSES_ON_STEAMVR_STOP: { enabled: true },
      SLEEP_MODE_DISABLE_ON_UPRIGHT_POSE: { enabled: true, duration: 9000 },
      BIGSCREEN_BEYOND_FAN_CONTROL: { enabled: true, allowUnsafeFanSpeed: true },
    };

    const result = await runMigrations(
      legacyV2 as unknown as Versioned,
      AUTOMATION_CONFIGS_MIGRATION
    );
    expect(result.status).toBe('migrated');
    if (result.status !== 'migrated') return;
    const migrated = result.value as Record<string, any>;

    expect(migrated.version).toBe(AUTOMATION_CONFIGS_DEFAULT.version);
    expect(migrated.MSI_AFTERBURNER.enabled).toBe(true);
    expect(migrated.BRIGHTNESS_AUTOMATIONS.advancedMode).toBe(true);
    expect(migrated.BRIGHTNESS_AUTOMATIONS.SLEEP_MODE_ENABLE).toMatchObject({
      enabled: true,
      brightness: 35,
      softwareBrightness: 100,
      hardwareBrightness: 35,
      changeColorTemperature: false,
    });
    expect(migrated.BRIGHTNESS_AUTOMATIONS.SLEEP_MODE_DISABLE).toMatchObject({
      enabled: true,
      brightness: 90,
      softwareBrightness: 90,
      hardwareBrightness: 100,
      changeColorTemperature: false,
    });
    expect(migrated.SHUTDOWN_AUTOMATIONS).toMatchObject({
      powerDownWindows: true,
      powerDownWindowsMode: 'SHUTDOWN',
      triggerOnSleepDuration: 600000,
      triggerOnSleepActivationWindow: true,
      triggerOnSleepActivationWindowStart: [22, 0],
      triggerOnSleepActivationWindowEnd: [6, 30],
      turnOffDevices: {
        devices: [],
        types: ['CONTROLLER', 'TRACKER', 'LIGHTHOUSE'],
        tagIds: [],
      },
    });
    expect(migrated.WINDOWS_POWER_POLICY_ON_SLEEP_MODE_ENABLE.powerPolicy).toBe(
      'a1841308-3541-4fab-bc81-f71556f20b4a'
    );
    expect(migrated.WINDOWS_POWER_POLICY_ON_SLEEP_MODE_DISABLE.powerPolicy).toBe(
      '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'
    );
    expect('mode' in migrated.VRCHAT_MIC_MUTE_AUTOMATIONS).toBe(false);
    expect(migrated.OSC_GENERAL.onSleepModeEnable).toEqual({
      version: 3,
      commands: [
        {
          type: 'COMMAND',
          address: '/avatar/parameters/Sleeping',
          parameters: [{ type: 'Boolean', value: 'true' }],
        },
      ],
    });
    expect(migrated.SLEEPING_ANIMATIONS.oscScripts.SIDE_BACK).toEqual(
      SLEEPING_ANIMATION_PRESETS.find((p) => p.id === 'GOGO_LOCO_1_8_0')!.oscScripts.SIDE_BACK
    );
    expect(migrated.JOIN_NOTIFICATIONS.joinSoundMode).toBe('FRIEND');
    expect(migrated.JOIN_NOTIFICATIONS.leaveSoundMode).toBe('BLACKLIST');
    expect(migrated.NIGHTMARE_DETECTION.sound).toMatchObject({
      volume: 75,
      enabled: true,
    });
    expect(migrated.DEVICE_POWER_AUTOMATIONS).toMatchObject({
      turnOffDevicesOnSleepModeEnable: { types: ['CONTROLLER', 'TRACKER'] },
      turnOffDevicesWhenCharging: { types: ['CONTROLLER'] },
      turnOffDevicesBelowBatteryLevel: { types: ['CONTROLLER'] },
      turnOffDevicesBelowBatteryLevel_threshold: 25,
      turnOffDevicesBelowBatteryLevel_onlyWhileAsleep: true,
      turnOnDevicesOnOyasumiStart: { types: ['LIGHTHOUSE'] },
      turnOnDevicesOnSteamVRStart: { types: ['LIGHTHOUSE'] },
      turnOffDevicesOnSteamVRStop: { types: ['LIGHTHOUSE'] },
    });
    expect(migrated.SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE).toEqual({
      enabled: true,
      duration: 9000,
    });
    expect('SLEEP_MODE_DISABLE_ON_UPRIGHT_POSE' in migrated).toBe(false);
    expect('allowUnsafeFanSpeed' in migrated.BIGSCREEN_BEYOND_FAN_CONTROL).toBe(false);
  });

  test('migrates v18 lighthouse device ids and decrypts v19 RUN_AUTOMATIONS commands', async () => {
    const { key, serialized } = await generateLegacyTestKey();
    const encryptedEnable = await encryptStorageData('echo sleep-on', key);
    const encryptedDisable = await encryptStorageData('echo sleep-off', key);

    const result = await runMigrations(
      {
        version: 18,
        DEVICE_POWER_AUTOMATIONS: {
          turnOffDevicesOnSteamVRStop: {
            devices: [
              'LH_lighthouseV2_BluetoothLE#BluetoothLEaa:bb:cc:dd:ee:ff-12:34:56:78:9a:bc',
              'LH_lighthouseV2_12:34:56:78:9A:BC',
            ],
            types: [],
            tagIds: [],
          },
        },
        RUN_AUTOMATIONS: {
          enabled: true,
          onSleepModeEnable: true,
          onSleepModeDisable: true,
          onSleepPreparation: false,
          runAutomationsCryptoKey: serialized,
          onSleepModeEnableCommands: encryptedEnable,
          onSleepModeDisableCommands: encryptedDisable,
          onSleepPreparationCommands: '',
        },
      } as Versioned,
      AUTOMATION_CONFIGS_MIGRATION
    );

    expect(result.status).toBe('migrated');
    if (result.status !== 'migrated') return;
    const migrated = result.value as Record<string, any>;
    expect(migrated.DEVICE_POWER_AUTOMATIONS.turnOffDevicesOnSteamVRStop.devices).toEqual([
      'LH_lighthouseV2_12:34:56:78:9A:BC',
    ]);
    expect(migrated.RUN_AUTOMATIONS.onSleepModeEnableCommands).toBe('echo sleep-on');
    expect(migrated.RUN_AUTOMATIONS.onSleepModeDisableCommands).toBe('echo sleep-off');
    expect('runAutomationsCryptoKey' in migrated.RUN_AUTOMATIONS).toBe(false);

    const missingKey = await runMigrations(
      {
        version: 19,
        RUN_AUTOMATIONS: {
          enabled: true,
          onSleepModeEnableCommands: encryptedEnable,
        },
      } as Versioned,
      AUTOMATION_CONFIGS_MIGRATION
    );
    expect(missingKey.status).toBe('failed');

    const unsupported = await runMigrations({ version: 1 }, AUTOMATION_CONFIGS_MIGRATION);
    expect(unsupported.status).toBe('unsupported');
  });

  test('upgrades GoGo Loco 1.8.0 preset from either emote address and leaves CUSTOM scripts untouched', async () => {
    const gogoPreset = SLEEPING_ANIMATION_PRESETS.find((p) => p.id === 'GOGO_LOCO_1_8_0')!;
    const floats = {
      SIDE_BACK: '-1.0',
      SIDE_FRONT: '-0.75',
      SIDE_LEFT: '-0.6',
      SIDE_RIGHT: '-0.4',
    } as const;

    const buildScripts = (emoteAddress: string) =>
      Object.fromEntries(
        Object.entries(floats).map(([pose, val]) => [
          pose,
          parseOscScriptFromCode(`i 214 ${emoteAddress}\nf ${val} /avatar/parameters/Go/Float`)
            .script,
        ])
      );

    for (const addr of ['/avatar/parameters/VRCEmote', '/avatar/parameters/Go/VRCEmote']) {
      const res = await runMigrations(
        {
          version: 20,
          SLEEPING_ANIMATIONS: { preset: 'GOGO_LOCO_1_8_0', oscScripts: buildScripts(addr) },
        } as Versioned,
        AUTOMATION_CONFIGS_MIGRATION
      );
      expect(res.status).toBe('migrated');
      if (res.status !== 'migrated') return;
      for (const pose of Object.keys(floats) as Array<keyof typeof floats>) {
        expect((res.value as any).SLEEPING_ANIMATIONS.oscScripts[pose]).toEqual(
          gogoPreset.oscScripts[pose]
        );
      }
    }

    const customScripts = buildScripts('/avatar/parameters/VRCEmote');
    const customRes = await runMigrations(
      {
        version: 20,
        SLEEPING_ANIMATIONS: { preset: 'CUSTOM', oscScripts: deepClone(customScripts) },
      } as Versioned,
      AUTOMATION_CONFIGS_MIGRATION
    );
    expect(customRes.status).toBe('migrated');
    if (customRes.status === 'migrated') {
      expect((customRes.value as any).SLEEPING_ANIMATIONS.oscScripts).toEqual(customScripts);
    }
  });
});

describe('device-manager & lighthouse-device-id migrations (v1 -> v3)', () => {
  test('normalizes Windows BluetoothLE lighthouse ids and deduplicates v1 entries', async () => {
    expect(
      migrateLighthouseDeviceId('BluetoothLE#BluetoothLE00:11:22:33:44:55-aa:bb:cc:dd:ee:ff')
    ).toBe('AA:BB:CC:DD:EE:FF');
    expect(migrateLighthouseDeviceId('AA:BB:CC:DD:EE:FF')).toBeNull();
    expect(
      migrateKnownLighthouseDeviceId(
        'LH_lighthouseV2_BluetoothLE#BluetoothLE00:11:22:33:44:55-aa:bb:cc:dd:ee:ff'
      )
    ).toBe('LH_lighthouseV2_AA:BB:CC:DD:EE:FF');

    const result = await runMigrations(
      {
        version: 1,
        tags: [],
        knownDevices: [
          {
            id: 'LH_lighthouseV2_BluetoothLE#BluetoothLE00:11:22:33:44:55-aa:bb:cc:dd:ee:ff',
            typeName: 'LHB-1',
            defaultName: 'LHB-1',
            nickname: 'Front Station',
            deviceType: 'LIGHTHOUSE',
            lastSeen: 100,
            tagIds: ['tag-1'],
            disabled: false,
          },
          {
            id: 'LH_lighthouseV2_AA:BB:CC:DD:EE:FF',
            typeName: 'LHB-1',
            defaultName: 'LHB-1',
            deviceType: 'LIGHTHOUSE',
            lastSeen: 500,
            tagIds: ['tag-1', 'tag-2'],
            disabled: true,
          },
        ],
      } as Versioned,
      DEVICE_MANAGER_MIGRATION
    );

    expect(result.status).toBe('migrated');
    if (result.status !== 'migrated') return;
    const data = result.value as Record<string, any>;
    expect(data.version).toBe(DEVICE_MANAGER_DATA_DEFAULT.version);
    expect(data.knownDevices).toHaveLength(1);
    expect(data.knownDevices[0]).toMatchObject({
      id: 'LH_lighthouseV2_AA:BB:CC:DD:EE:FF',
      nickname: 'Front Station',
      tagIds: ['tag-1', 'tag-2'],
      disabled: true,
      lastSeen: 500,
    });
  });

  test('moves changed global HMD settings from v18 APP_SETTINGS into per-device settings', async () => {
    const hmd = (id: string, typeName: string, manufacturer?: string) => ({
      id: `OVR_HMD_${id}`,
      typeName,
      manufacturer,
      defaultName: typeName,
      deviceType: 'HMD',
      lastSeen: 1,
      tagIds: [],
      disabled: false,
    });

    const store = {
      APP_SETTINGS: {
        version: 18,
        valveIndexMaxBrightness: 130,
        bigscreenBeyondMaxBrightness: 200,
        bigscreenBeyondUnsafeBrightness: true,
        hardwareBrightnessOnUnsupportedHmds: false,
        cctControlOnUnsupportedHmds: true,
      },
      DEVICE_MANAGER: {
        version: 2,
        tags: [],
        knownDevices: [
          hmd('LHR-01', 'Index', 'Valve'),
          hmd('BSB-02', 'Beyond', 'Bigscreen'),
          hmd('FRM-03', 'Steam Frame', 'Valve'),
          hmd('OTH-04', 'Visor X', 'Example'),
          hmd('LHR-05', 'Index'),
          hmd('FRM-06', 'Deckard MP'),
          hmd('PSV-07', 'PS VR2'),
          hmd('OTH-08', 'Visor Y'),
          {
            id: 'OVR_CONTROLLER_09',
            typeName: 'Knuckles',
            defaultName: 'Knuckles',
            deviceType: 'CONTROLLER',
            lastSeen: 1,
            tagIds: [],
            disabled: false,
          },
        ],
      },
    };

    const decision = await decideStoreMigration(
      [{ id: 'live', kind: 'live', contents: JSON.stringify(store) }],
      SETTINGS_STORE_MIGRATION
    );
    expect(decision.action).toBe('install');
    if (decision.action !== 'install') return;
    const { APP_SETTINGS, DEVICE_MANAGER } = JSON.parse(decision.contents);
    expect(DEVICE_MANAGER.version).toBe(3);
    expect(APP_SETTINGS.version).toBe(19);

    const byId = Object.fromEntries(
      DEVICE_MANAGER.knownDevices.map((d: any) => [d.id, [d.manufacturer, d.settings]])
    );
    expect(byId).toEqual({
      'OVR_HMD_LHR-01': ['Valve', { model: 'VALVE_INDEX', maxBrightness: 130 }],
      'OVR_HMD_BSB-02': ['Bigscreen', { model: 'BIGSCREEN_BEYOND', maxBrightness: 200 }],
      'OVR_HMD_FRM-03': ['Valve', undefined],
      'OVR_HMD_OTH-04': ['Example', { model: 'OTHER_HMD', cctControlOnUnsupportedHmd: true }],
      'OVR_HMD_LHR-05': ['Valve', { model: 'VALVE_INDEX', maxBrightness: 130 }],
      'OVR_HMD_FRM-06': ['Valve', undefined],
      'OVR_HMD_PSV-07': ['SIE', undefined],
      'OVR_HMD_OTH-08': [undefined, { model: 'OTHER_HMD', cctControlOnUnsupportedHmd: true }],
      OVR_CONTROLLER_09: [undefined, undefined],
    });
  });
});

describe('event-log, osc-script, pulsoid, telemetry, and vrchat migrations', () => {
  test('migrates event log v1 -> v6 across all event renames', async () => {
    const decision = await decideStoreMigration(
      [
        {
          id: 'live',
          kind: 'live',
          contents: JSON.stringify({
            EVENT_LOG: {
              version: 1,
              logs: [
                { id: '1', type: 'turnedOffDevices', time: 1 },
                { id: '2', type: 'brightnessChanged', time: 2 },
                { id: '3', type: 'imageBrightnessChanged', time: 3 },
                { id: '4', type: 'windowsPowerPolicySet', policy: 'BALANCED', time: 4 },
                { id: '5', type: 'windowsPowerPolicySet', policy: 'CUSTOM', time: 5 },
                {
                  id: '6',
                  type: 'sleepModeDisabled',
                  reason: { type: 'AUTOMATION', automation: 'SLEEP_MODE_DISABLE_ON_UPRIGHT_POSE' },
                  time: 6,
                },
              ],
            },
          }),
        },
      ],
      EVENT_LOG_STORE_MIGRATION
    );
    expect(decision.action).toBe('install');
    if (decision.action !== 'install') return;
    const { EVENT_LOG } = JSON.parse(decision.contents);
    expect(EVENT_LOG.version).toBe(EVENT_LOG_DEFAULT.version);
    expect(EVENT_LOG.logs.map((l: any) => l.type)).toEqual([
      'turnedOffOpenVRDevices',
      'hardwareBrightnessChanged',
      'softwareBrightnessChanged',
      'windowsPowerPolicySet',
      'windowsPowerPolicySet',
      'sleepModeDisabled',
    ]);
    expect(EVENT_LOG.logs[3].policyName).toBe('Balanced');
    expect(EVENT_LOG.logs[4].policyName).toBe('Unknown Policy');
    expect(EVENT_LOG.logs[5].reason.automation).toBe('SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE');
  });

  test('migrates OSC script from v0 -> v3', async () => {
    const migrated = await migrateOscScript({
      version: 0,
      commands: [
        { type: 'SLEEP', duration: 250 },
        {
          type: 'COMMAND',
          address: '/avatar/parameters/Test',
          parameters: [
            { type: 'INT', value: '1' },
            { type: 'FLOAT', value: '0.5' },
            { type: 'BOOLEAN', value: 'true' },
            { type: 'STRING', value: 'hi' },
          ],
        },
      ],
    });
    expect(migrated).toEqual({
      version: OSC_SCRIPT_VERSION,
      commands: [
        { type: 'SLEEP', duration: 250 },
        {
          type: 'COMMAND',
          address: '/avatar/parameters/Test',
          parameters: [
            { type: 'Int', value: '1' },
            { type: 'Float', value: '0.5' },
            { type: 'Boolean', value: 'true' },
            { type: 'String', value: 'hi' },
          ],
        },
      ],
    });

    const bad = await runMigrations(
      { version: 3, commands: 'not-an-array' } as Versioned,
      OSC_SCRIPT_MIGRATION
    );
    expect(bad.status).toBe('failed');
  });

  test('migrates Pulsoid API settings v1 -> v2 and Telemetry settings v1 -> v2', async () => {
    const pulsoidRes = await runMigrations(
      { version: 1, accessToken: 'pulsoid-secret-tok', username: 'sleeper' } as Versioned,
      PULSOID_API_MIGRATION
    );
    expect(pulsoidRes.status).toBe('migrated');
    if (pulsoidRes.status === 'migrated') {
      const val = pulsoidRes.value as Record<string, any>;
      expect(val.version).toBe(PULSOID_API_SETTINGS_DEFAULT.version);
      expect(val.username).toBe('sleeper');
      expect(val.accessToken).not.toBe('pulsoid-secret-tok');
      expect(await unprotectSecret(val.accessToken)).toBe('pulsoid-secret-tok');
    }

    const telemetryRes = await runMigrations(
      { version: 1, enabled: false, legacyField: 'drop-me' } as Versioned,
      TELEMETRY_SETTINGS_MIGRATION
    );
    expect(telemetryRes.status).toBe('migrated');
    if (telemetryRes.status === 'migrated') {
      expect(telemetryRes.value).toEqual({
        version: TELEMETRY_SETTINGS_DEFAULT.version,
        enabled: false,
        reportingCache: [],
      });
    }
  });

  test('migrates VRChat API settings v1 -> v7 including AES-GCM credential decryption', async () => {
    const { key, serialized } = await generateLegacyTestKey();
    const encodedCreds = `${btoa('vruser')}:${btoa('s3cr3t!')}`;
    const encryptedCreds = await encryptStorageData(encodedCreds, key);

    const v1Res = await runMigrations(
      {
        version: 1,
        apiKey: 'old-key',
        apiKeyExpiry: 123,
        authCookie: 'authcookie_abc',
        authCookieExpiry: 456,
        twoFactorCookie: '2fa_xyz',
        twoFactorCookieExpiry: 789,
        credentialCryptoKey: serialized,
        rememberCredentials: true,
        rememberedCredentials: encryptedCreds,
      } as Versioned,
      VRCHAT_API_MIGRATION
    );

    expect(v1Res.status).toBe('migrated');
    if (v1Res.status !== 'migrated') return;
    const migrated = v1Res.value as Record<string, any>;
    expect(migrated.version).toBe(VRCHAT_API_SETTINGS_DEFAULT.version);
    expect(migrated.profiles).toHaveLength(1);
    expect(migrated.activeProfileId).toBe(migrated.profiles[0].id);
    expect('legacyCredentialCryptoKey' in migrated).toBe(false);

    const unprotected = await unprotectSecret(migrated.profiles[0].protectedSecret);
    expect(unprotected).not.toBeNull();
    const parsedSecret = parseVRChatAccountSecret(JSON.parse(unprotected!));
    expect(parsedSecret).toEqual({
      authCookie: 'authcookie_abc',
      twoFactorCookie: '2fa_xyz',
      twoFactorCookieLoginIdentifierHash: null,
      pendingTwoFactorLoginIdentifier: null,
      rememberCredentials: true,
      rememberedCredentials: { username: 'vruser', password: 's3cr3t!' },
    });

    const emptyV4 = await runMigrations({ version: 4 }, VRCHAT_API_MIGRATION);
    expect(emptyV4.status).toBe('migrated');
    if (emptyV4.status === 'migrated') {
      expect(emptyV4.value).toEqual({
        version: 7,
        profiles: [],
        activeProfileId: null,
      });
    }
  });
});

describe('CCT math and slider curve utilities', () => {
  test('matches Tanner Helland gains and round-trips Kelvin <-> RGB', () => {
    expect(getCSSColorForCCT(NEUTRAL_CCT_KELVIN)).toBe('rgb(255, 255, 255)');
    expect(kelvinToHex(NEUTRAL_CCT_KELVIN)).toBe('#ffffff');
    expect(kelvinToRgb(MIN_CCT_KELVIN)).toEqual([255, 68, 0]);
    expect(kelvinToRgb(500)).toEqual(kelvinToRgb(MIN_CCT_KELVIN));
    expect(kelvinToRgb(20000)).toEqual(kelvinToRgb(MAX_CCT_KELVIN));

    // Midpoint interpolation between 2000 K and 2050 K
    const low = CCT_TO_RGB_MAP[2000];
    const high = CCT_TO_RGB_MAP[2050];
    expect(kelvinToRgb(2025)).toEqual([
      Math.round(((low[0] + high[0]) / 2) * 255),
      Math.round(((low[1] + high[1]) / 2) * 255),
      Math.round(((low[2] + high[2]) / 2) * 255),
    ]);

    expect(kelvinToF32RgbGains(6600)).toEqual([1, 1, 1]);
    for (const k of [1000, 1800, 2313, 3000, 4500, 6600, 8200, 10000]) {
      expect(rgbGainsToKelvin(kelvinToF32RgbGains(k))).toEqual({ kelvin: k, exact: true });
    }
    expect(rgbGainsToKelvin([1.0, 0.6, 0.2])).toEqual({ kelvin: 2313, exact: false });
    expect(rgbGainsToKelvin([1.0, 1.0, 0.5])).toEqual({ kelvin: 3795, exact: false });
    expect(rgbGainsToKelvin([0.0, 0.0, 0.0])).toEqual({ kelvin: 6600, exact: false });

    expect(cctToSliderProgress(5500, 1000, 10000)).toBe(0.5);
    expect(sliderProgressToCct(0.5, 1000, 10000, 50)).toBe(5500);
    expect(sliderProgressToCct(0.62, 1000, 10000, 0, [6600], 50)).toBe(6600);
  });
});

describe('OSC script parser, validator, formatter, and serializer', () => {
  test('parses, validates, serializes, and formats commands with all parameter types', () => {
    const code = [
      'i 214 /avatar/parameters/VRCEmote',
      'sleep 1.5s',
      'f -0.75 b yes s "hello \\"world\\"" /avatar/parameters/Multi',
      'sleep 250ms',
    ].join('\n');

    const { script, errors } = parseOscScriptFromCode(code);
    expect(errors).toEqual([]);
    expect(script.version).toBe(3);
    expect(getOscScriptDuration(script)).toBe(1750);
    expect(script.commands).toEqual([
      {
        type: 'COMMAND',
        address: '/avatar/parameters/VRCEmote',
        parameters: [{ type: 'Int', value: '214' }],
      },
      { type: 'SLEEP', duration: 1500 },
      {
        type: 'COMMAND',
        address: '/avatar/parameters/Multi',
        parameters: [
          { type: 'Float', value: '-0.75' },
          { type: 'Boolean', value: 'true' },
          { type: 'String', value: 'hello "world"' },
        ],
      },
      { type: 'SLEEP', duration: 250 },
    ]);
    expect(validateOscScript(script)).toEqual([]);

    const serialized = serializeOscScriptToCode(script);
    expect(parseOscScriptFromCode(serialized)).toEqual({ script, errors: [] });

    const formatted = formatOscScriptCode('  sleep 2s  \n  b 1 /avatar/parameters/Flag  ');
    expect(formatted.errors).toEqual([]);
    expect(formatted.code).toBe('sleep 2000ms\nb true /avatar/parameters/Flag');

    for (const preset of SLEEPING_ANIMATION_PRESETS) {
      for (const presetScript of Object.values(preset.oscScripts)) {
        if (!presetScript) continue;
        expect(validateOscScript(presetScript)).toEqual([]);
        const roundTrip = parseOscScriptFromCode(serializeOscScriptToCode(presetScript));
        expect(roundTrip.errors).toEqual([]);
        expect(roundTrip.script).toEqual(presetScript);
      }
    }
  });

  test('reports accurate line and column diagnostics for syntax and limit errors', () => {
    const badSleep = parseOscScriptFromCode('  sleep 1.5ms\nsleep 6s\nsleep 5s');
    expect(badSleep.errors.map((e) => e.message)).toEqual([
      'misc.oscScriptEditorErrors.noFloatMilliseconds',
      'misc.oscScriptEditorErrors.durationTooLong',
      'misc.oscScriptEditorErrors.totalDurationTooLong',
    ]);
    expect(badSleep.errors[0].line).toBe(0);
    expect(badSleep.errors[0].column).toBeGreaterThan(1);

    const badAddress = parseOscScriptFromCode('i 1 no_leading_slash\ni 1 /avatar/日本語');
    expect(badAddress.errors.map((e) => e.message)).toContain(
      'misc.oscScriptEditorErrors.addressNoSlash'
    );
    expect(badAddress.errors.map((e) => e.message)).toContain(
      'misc.oscScriptEditorErrors.addressNotASCII'
    );

    const tooManyParams = parseOscScriptFromCode('i 1 i 2 i 3 i 4 i 5 i 6 /avatar/parameters/X');
    expect(tooManyParams.errors[0].message).toEqual({
      string: 'misc.oscScriptEditorErrors.maxParameterCountExceeded',
      values: { value: '5' },
    });

    const longStr = 'a'.repeat(MAX_STRING_VALUE_LENGTH);
    const tooLongStr = parseOscScriptFromCode(`s "${longStr}" /avatar/parameters/Msg`);
    expect(tooLongStr.errors[0].message).toEqual({
      string: 'misc.oscScriptEditorErrors.stringTooLong',
      values: { value: String(MAX_STRING_VALUE_LENGTH) },
    });

    const manyCommands = Array.from(
      { length: MAX_OSC_SCRIPT_COMMANDS + 1 },
      () => 'b true /avatar/parameters/A'
    ).join('\n');
    const tooMany = parseOscScriptFromCode(manyCommands);
    expect(tooMany.errors).toContainEqual({
      line: 0,
      column: 1,
      message: {
        string: 'misc.oscScriptEditorErrors.tooManyCommands',
        values: { value: String(MAX_OSC_SCRIPT_COMMANDS) },
      },
    });

    const boundsScript: OscScript = {
      version: 3,
      commands: [
        {
          type: 'COMMAND',
          address: '/avatar/parameters/Bounds',
          parameters: [
            { type: 'Int', value: '300' },
            { type: 'Float', value: '1.5' },
            { type: 'Float', value: '0.1234' },
          ],
        },
        { type: 'SLEEP', duration: 0 },
      ],
    };
    expect(validateOscScript(boundsScript).map((e) => e.message)).toEqual([
      'misc.oscScriptEditorErrors.intOutOfBounds',
      'misc.oscScriptEditorErrors.floatOutOfBounds',
      'misc.oscScriptEditorErrors.floatTooPrecise',
      'misc.oscScriptEditorErrors.durationTooShort',
    ]);
  });
});

describe('time, status, async primitives, and reactive bus', () => {
  test('parses and formats time strings accurately', () => {
    expect(parseTime('22:30')).toEqual([22, 30]);
    expect(parseTime('9:30 pm')).toEqual([21, 30]);
    expect(parseTime('12am')).toEqual([0, 0]);
    expect(parseTime('24:00')).toBeNull();
    expect(formatTime(7, 5)).toBe('07:05');

    expect(foldVRChatText('  Sleeping․  ')).toBe('Sleeping.');
    expect(vrcStatusMessagesMatch('Sleeping.', 'Sleeping․')).toBe(true);
    expect(describeVRChatTextRewrite('zzz...', 'zzz…')).toBe('U+002E U+002E U+002E>U+2026');
  });

  test('runs Mutex, AsyncQueue, debounce, throttle, pTimeout, and pRetry', async () => {
    const mutex = new Mutex();
    const events: string[] = [];
    await Promise.all([
      mutex.runExclusive(async () => {
        events.push('start-1');
        await sleep(15);
        events.push('end-1');
      }),
      mutex.runExclusive(async () => {
        events.push('start-2');
        events.push('end-2');
      }),
    ]);
    expect(events).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
    expect(mutex.isLocked).toBe(false);

    const queue = new AsyncQueue(1);
    const qOrder: number[] = [];
    const r1 = queue.enqueue(async () => {
      await sleep(10);
      qOrder.push(1);
      return 'a';
    });
    const r2 = queue.enqueue(async () => {
      qOrder.push(2);
      return 'b';
    });
    expect(await Promise.all([r1, r2])).toEqual(['a', 'b']);
    await queue.drain();
    expect(qOrder).toEqual([1, 2]);

    const debouncedValues: number[] = [];
    const db = debounce((v: number) => debouncedValues.push(v), 15);
    db(1);
    db(2);
    db(3);
    db.flush();
    expect(debouncedValues).toEqual([3]);

    const throttledValues: number[] = [];
    const th = throttle((v: number) => throttledValues.push(v), 25);
    th(1);
    th(2);
    th(3);
    expect(throttledValues).toEqual([1]);
    await sleep(35);
    expect(throttledValues).toEqual([1, 3]);
    th.cancel();

    let attempts = 0;
    const retried = await pRetry(async () => {
      attempts++;
      if (attempts < 3) throw new Error('not yet');
      return 'ok';
    }, 3, 5);
    expect(retried).toBe('ok');
    expect(attempts).toBe(3);

    await expect(pTimeout(sleep(50), 5, new Error('too slow'))).rejects.toThrow('too slow');
  });

  test('delivers events through Subject, BehaviorSubject, NSH signal bridge, and TypedEventBus', async () => {
    const subject = new Subject<number>();
    const seen: number[] = [];
    const unsub = subject.subscribe((v) => seen.push(v));
    subject.next(1);
    subject.next(2);
    unsub();
    subject.next(3);
    expect(seen).toEqual([1, 2]);

    const state = new BehaviorSubject<string>('init');
    const stateSeen: string[] = [];
    const unsubState = state.subscribe((v) => stateSeen.push(v));
    const sig = state.asSignal();
    expect(sig()).toBe('init');
    state.next('updated');
    expect(sig()).toBe('updated');
    expect(state.setIfChanged('updated')).toBe(false);
    expect(state.setIfChanged('final')).toBe(true);
    expect(sig()).toBe('final');
    unsubState();
    expect(stateSeen).toEqual(['init', 'updated', 'final']);

    const bus = new TypedEventBus<{ ping: number; done: boolean }>();
    const pings: number[] = [];
    bus.on('ping', (n) => pings.push(n));
    const waited = bus.waitFor('done', (ok) => ok === true);
    bus.emit('ping', 10);
    bus.emit('done', false);
    bus.emit('done', true);
    expect(await waited).toBe(true);
    expect(pings).toEqual([10]);
  });
});
