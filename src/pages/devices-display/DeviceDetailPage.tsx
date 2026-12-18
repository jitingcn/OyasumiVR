import { computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  type Access,
  type BigscreenBeyondFanControlAutomationsConfig,
  type BigscreenBeyondRgbControlAutomationsConfig,
  type Control,
  type DMDeviceSettings,
  type DMKnownDevice,
  type Identity,
  type LighthouseDevicePowerState,
  type PairingKeys,
  type ProbeOutcome,
  type RegisterOutcome,
  type SetupOutcome,
  type SteamFramePairing,
} from "../../models";
import {
  activeRoute,
  addSteamFramePairing,
  addTagToDevice,
  appSettings,
  automationConfigs,
  BIGSCREEN_BEYOND_BOUNDS,
  BSB_MIN_SAFE_FAN_SPEED,
  bsbConnected,
  bsbFanSafetyActive,
  bsbFanSpeed,
  bsbLedColor,
  cancelSteamFrameFade,
  checkSteamFrameSshAccess,
  createSteamFramePairingKeys,
  deviceNeedsIdentifier,
  deviceTags,
  discoverSteamFrameHeadsets,
  fadeSteamFrame,
  getKnownDeviceById,
  getLighthouseIdForKnownDevice,
  getOpenVRIdForKnownDevice,
  getSteamFramePairingForDevice,
  getSteamFrameSshUser,
  isDeviceObserved,
  lighthouseDevices,
  navigateTo,
  openvrDevices,
  reinstallSteamFrameHelper,
  removeSteamFrameAccess,
  removeSteamFramePairing,
  removeTagFromDevice,
  requestSteamFrameApproval,
  setBsbFanSpeed,
  setBsbLedColor,
  setDeviceDisabled,
  setDeviceNickname,
  setDeviceSettings,
  setLighthousePowerStateForUser,
  setUpSteamFrameHelper,
  STEAM_FRAME_BOUNDS,
  steamFrameConnectionStates,
  steamFrameHeadsets,
  steamFrameIdentityOf,
  steamFrameReinstalls,
  syncSteamFrameConnections,
  turnOffOvrDeviceForUser,
  updateAppSettings,
  updateAutomationConfig,
  updateSteamFrameHelper,
  VALVE_INDEX_BOUNDS,
} from "../../services";
import {
  Alert,
  AlertDialog,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  ColorTempSlider,
  Divider,
  EmptyState,
  Field,
  Icon,
  Input,
  NumberInput,
  Pane,
  SectionHeader,
  SegmentedControl,
  SettingRow,
  Slider,
  StatusDot,
  Switch,
  type BadgeTone,
} from "../../ui";
import {
  batteryBadgeTone,
  BSB_RGB_PRESETS,
  detectHmdModel,
  deviceDisplayName,
  deviceTypeIcon,
  findLiveLighthouseForKnown,
  findLiveOvrForKnown,
  formatBatteryPercent,
  formatRgbLabel,
  rgbTupleToDataColor,
  sanitizeTagIdForTest,
  sliderNumber,
  type HmdDisplayModel,
} from "./shared";

export interface DeviceDetailPageProps {
  deviceId?: string;
  onBack?: () => void;
}

type BsbEventKey = "onSleepEnable" | "onSleepDisable" | "onSleepPreparation";

const BSB_EVENTS: readonly {
  key: BsbEventKey;
  fanSpeedKey: "onSleepEnableFanSpeed" | "onSleepDisableFanSpeed" | "onSleepPreparationFanSpeed";
  rgbKey: "onSleepEnableRgb" | "onSleepDisableRgb" | "onSleepPreparationRgb";
  fanTitleKey: string;
  fanDescKey: string;
  rgbTitleKey: string;
  rgbDescKey: string;
}[] = [
  {
    key: "onSleepEnable",
    fanSpeedKey: "onSleepEnableFanSpeed",
    rgbKey: "onSleepEnableRgb",
    fanTitleKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepEnable.title",
    fanDescKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepEnable.description",
    rgbTitleKey: "hmd-automations.bigscreenBeyond.rgb.onSleepEnable.title",
    rgbDescKey: "hmd-automations.bigscreenBeyond.rgb.onSleepEnable.description",
  },
  {
    key: "onSleepDisable",
    fanSpeedKey: "onSleepDisableFanSpeed",
    rgbKey: "onSleepDisableRgb",
    fanTitleKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepDisable.title",
    fanDescKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepDisable.description",
    rgbTitleKey: "hmd-automations.bigscreenBeyond.rgb.onSleepDisable.title",
    rgbDescKey: "hmd-automations.bigscreenBeyond.rgb.onSleepDisable.description",
  },
  {
    key: "onSleepPreparation",
    fanSpeedKey: "onSleepPreparationFanSpeed",
    rgbKey: "onSleepPreparationRgb",
    fanTitleKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepPreparation.title",
    fanDescKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepPreparation.description",
    rgbTitleKey: "hmd-automations.bigscreenBeyond.rgb.onSleepPreparation.title",
    rgbDescKey: "hmd-automations.bigscreenBeyond.rgb.onSleepPreparation.description",
  },
];

function maxBrightnessConfigForModel(
  model: HmdDisplayModel,
  unsafeBeyond: boolean
): { min: number; max: number; defaultMax: number } | null {
  switch (model) {
    case "VALVE_INDEX":
      return {
        min: VALVE_INDEX_BOUNDS.overdriveThreshold,
        max: VALVE_INDEX_BOUNDS.riskThreshold,
        defaultMax: VALVE_INDEX_BOUNDS.riskThreshold,
      };
    case "BIGSCREEN_BEYOND":
      return {
        min: BIGSCREEN_BEYOND_BOUNDS.overdriveThreshold,
        max: unsafeBeyond
          ? BIGSCREEN_BEYOND_BOUNDS.hardwareStops[BIGSCREEN_BEYOND_BOUNDS.hardwareStops.length - 1]
          : BIGSCREEN_BEYOND_BOUNDS.riskThreshold,
        defaultMax: BIGSCREEN_BEYOND_BOUNDS.riskThreshold,
      };
    case "STEAM_FRAME":
      return {
        min: STEAM_FRAME_BOUNDS.overdriveThreshold,
        max: STEAM_FRAME_BOUNDS.riskThreshold,
        defaultMax: STEAM_FRAME_BOUNDS.riskThreshold,
      };
    default:
      return null;
  }
}

function steamFrameStatusTone(status?: string): BadgeTone {
  switch (status) {
    case "connected":
      return "success";
    case "connecting":
      return "info";
    case "helperOutdated":
    case "needsAppUpdate":
      return "warning";
    case "hostKeyChanged":
    case "helperMissing":
    case "pairingRemoved":
      return "destructive";
    default:
      return "secondary";
  }
}

function makeLocalId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}`;
}

/** Detailed view for a known VR device including HMD display, Bigscreen Beyond, and Steam Frame controls. */
export function DeviceDetailPage(props: DeviceDetailPageProps) {
  const resolvedDeviceId = computed(() => props.deviceId ?? activeRoute().deviceId ?? null);
  const device = computed<DMKnownDevice | undefined>(() => {
    const id = resolvedDeviceId();
    return id ? getKnownDeviceById(id) : undefined;
  });

  // Nickname draft keyed by device id so switching devices requires no effect write.
  const nicknameDraftState = signal<{ deviceId: string; value: string } | null>(null);
  // Lighthouse V1 identifier draft keyed by lighthouse id.
  const v1IdDraftState = signal<{ lhId: string; value: string } | null>(null);

  // Steam Frame pairing & helper interactive state
  const sfAddress = signal("");
  const sfUser = signal("deck");
  const sfKeys = signal<PairingKeys | null>(null);
  const sfHostKeyPin = signal<string | null>(null);
  const sfDiscovering = signal(false);
  const sfBusy = signal(false);
  const sfApprovalStatus = signal<RegisterOutcome | null>(null);
  const sfProbeStatus = signal<ProbeOutcome | null>(null);
  const sfSetupStatus = signal<SetupOutcome | null>(null);
  const sfStatusNote = signal<string | null>(null);
  const sfRemoveDialogOpen = signal(false);

  // Steam Frame display fade state
  const sfFadeControl = signal<Control>("brightness");
  const sfFadeBrightness = signal(50);
  const sfFadeCct = signal(3500);
  const sfFadeDurationSec = signal<number | null>(5);
  const sfActiveFadeOp = signal<string | null>(null);

  const goBack = () => {
    if (props.onBack) {
      props.onBack();
    } else {
      navigateTo("deviceManager");
    }
  };

  const liveOvr = computed(() => {
    const d = device();
    return d ? findLiveOvrForKnown(d, openvrDevices()) : undefined;
  });

  const liveLighthouse = computed(() => {
    const d = device();
    return d ? findLiveLighthouseForKnown(d, lighthouseDevices()) : undefined;
  });

  const isObserved = computed(() => {
    const d = device();
    if (!d) return false;
    return isDeviceObserved(d.id) || liveOvr() !== undefined || liveLighthouse() !== undefined;
  });

  const hmdModel = computed<HmdDisplayModel | null>(() => {
    const d = device();
    if (!d || d.deviceType !== "HMD") return null;
    return detectHmdModel(d);
  });

  const currentNicknameInput = computed(() => {
    const d = device();
    if (!d) return "";
    const draft = nicknameDraftState();
    return draft && draft.deviceId === d.id ? draft.value : deviceDisplayName(d);
  });

  const saveNickname = () => {
    const d = device();
    if (!d) return;
    const trimmed = currentNicknameInput().trim();
    const nextNickname = trimmed === d.defaultName ? "" : trimmed;
    setDeviceNickname(d.id, nextNickname);
    nicknameDraftState.set(null);
  };

  const resetNickname = () => {
    const d = device();
    if (!d) return;
    setDeviceNickname(d.id, "");
    nicknameDraftState.set(null);
  };

  const toggleTag = (tagId: string) => {
    const d = device();
    if (!d) return;
    if (d.tagIds.includes(tagId)) {
      removeTagFromDevice(d.id, tagId);
    } else {
      addTagToDevice(d.id, tagId);
    }
  };

  // HMD display settings helpers
  const maxBrightnessBounds = computed(() => {
    const model = hmdModel();
    if (!model) return null;
    return maxBrightnessConfigForModel(model, appSettings().bigscreenBeyondUnsafeBrightness);
  });

  const currentMaxBrightness = computed(() => {
    const d = device();
    const model = hmdModel();
    const bounds = maxBrightnessBounds();
    if (!d || !model || !bounds) return 100;
    const stored =
      d.settings && d.settings.model === model && "maxBrightness" in d.settings
        ? d.settings.maxBrightness
        : undefined;
    const raw = stored ?? bounds.defaultMax;
    return Math.min(bounds.max, Math.max(bounds.min, raw));
  });

  const updateMaxBrightness = (value: number) => {
    const d = device();
    const model = hmdModel();
    const bounds = maxBrightnessBounds();
    if (!d || !model || !bounds) return;
    if (model !== "VALVE_INDEX" && model !== "BIGSCREEN_BEYOND" && model !== "STEAM_FRAME") return;
    const clamped = Math.round(Math.max(bounds.min, Math.min(bounds.max, value)));
    const nextSettings: DMDeviceSettings = { model, maxBrightness: clamped };
    setDeviceSettings(d.id, nextSettings);
  };

  const otherHmdSettings = computed(() => {
    const d = device();
    if (d?.settings?.model === "OTHER_HMD") {
      return d.settings;
    }
    return {
      model: "OTHER_HMD" as const,
      hardwareBrightnessOnUnsupportedHmd: false,
      cctControlOnUnsupportedHmd: false,
    };
  });

  const updateOtherHmdSetting = (patch: {
    hardwareBrightnessOnUnsupportedHmd?: boolean;
    cctControlOnUnsupportedHmd?: boolean;
  }) => {
    const d = device();
    if (!d) return;
    const current = otherHmdSettings();
    setDeviceSettings(d.id, {
      model: "OTHER_HMD",
      hardwareBrightnessOnUnsupportedHmd:
        patch.hardwareBrightnessOnUnsupportedHmd ?? current.hardwareBrightnessOnUnsupportedHmd,
      cctControlOnUnsupportedHmd:
        patch.cctControlOnUnsupportedHmd ?? current.cctControlOnUnsupportedHmd,
    });
  };

  // Bigscreen Beyond helpers
  const bsbMinFan = computed(() =>
    appSettings().bigscreenBeyondAllowUnsafeFanSpeed ? 0 : BSB_MIN_SAFE_FAN_SPEED
  );
  const bsbFanConfig = computed<BigscreenBeyondFanControlAutomationsConfig>(
    () => automationConfigs().BIGSCREEN_BEYOND_FAN_CONTROL
  );
  const bsbRgbConfig = computed<BigscreenBeyondRgbControlAutomationsConfig>(
    () => automationConfigs().BIGSCREEN_BEYOND_RGB_CONTROL
  );

  // Steam Frame helpers
  const sfPairing = computed<SteamFramePairing | undefined>(() => {
    const d = device();
    return d ? getSteamFramePairingForDevice(d.id) : undefined;
  });

  const sfConnection = computed(() => {
    const pairing = sfPairing();
    return pairing ? steamFrameConnectionStates()[pairing.id] : undefined;
  });

  const sfReinstalling = computed(() => {
    const pairing = sfPairing();
    return pairing ? Boolean(steamFrameReinstalls()[pairing.id]) : false;
  });

  const resolveSfIdentity = (d: DMKnownDevice): Identity => {
    const detected = steamFrameIdentityOf(d);
    if (detected) return detected;
    return {
      serial: getOpenVRIdForKnownDevice(d) ?? d.defaultName,
      model: d.typeName,
      manufacturer: d.manufacturer ?? "Valve",
    };
  };

  const effectiveSfAddress = computed(
    () => sfAddress().trim() || sfConnection()?.address || sfPairing()?.address || ""
  );

  const handleDiscoverHeadsets = async () => {
    sfDiscovering.set(true);
    sfStatusNote.set(null);
    try {
      const found = await discoverSteamFrameHeadsets();
      if (found.length > 0 && !sfAddress().trim()) {
        sfAddress.set(found[0].address);
      }
      sfStatusNote.set(
        found.length > 0
          ? t("steamFrame.pages.found.title")
          : t("steamFrame.pages.notfound.title")
      );
    } catch {
      sfStatusNote.set(t("steamFrame.errors.offline"));
    } finally {
      sfDiscovering.set(false);
    }
  };

  const handleDetectSshUser = async () => {
    const addr = effectiveSfAddress();
    if (!addr) return;
    sfBusy.set(true);
    try {
      const user = await getSteamFrameSshUser(addr);
      if (user) {
        sfUser.set(user);
        sfStatusNote.set(user);
      } else {
        sfStatusNote.set(t("steamFrame.pages.notready.title"));
      }
    } catch {
      sfStatusNote.set(t("steamFrame.errors.offline"));
    } finally {
      sfBusy.set(false);
    }
  };

  const handleCreateKeys = async () => {
    sfBusy.set(true);
    sfStatusNote.set(null);
    try {
      const keys = await createSteamFramePairingKeys();
      sfKeys.set(keys);
      sfStatusNote.set(t("steamFrame.waiting.request"));
    } catch {
      sfStatusNote.set(t("steamFrame.errors.keys"));
    } finally {
      sfBusy.set(false);
    }
  };

  const handleRequestApproval = async () => {
    const addr = effectiveSfAddress();
    const keys = sfKeys();
    if (!addr || !keys) return;
    sfBusy.set(true);
    sfStatusNote.set(null);
    try {
      const outcome = await requestSteamFrameApproval(addr, keys.publicKey);
      sfApprovalStatus.set(outcome);
      sfStatusNote.set(
        outcome === "registered"
          ? t("steamFrame.pages.awaiting.title")
          : t("steamFrame.pages.declined.title")
      );
    } catch {
      sfApprovalStatus.set("failed");
      sfStatusNote.set(t("steamFrame.errors.offline"));
    } finally {
      sfBusy.set(false);
    }
  };

  const buildActiveAccess = (): Access | null => {
    const pairing = sfPairing();
    const keys = sfKeys();
    const address = effectiveSfAddress();
    const user = sfUser().trim() || pairing?.user || "deck";
    const privateKey = keys?.privateKey ?? pairing?.privateKey;
    if (!address || !privateKey) return null;
    return {
      address,
      user,
      privateKey,
      hostKeyPin: sfHostKeyPin() ?? pairing?.hostKeyPin ?? null,
    };
  };

  const handleCheckSshAccess = async () => {
    const access = buildActiveAccess();
    if (!access) return;
    sfBusy.set(true);
    sfStatusNote.set(null);
    try {
      const outcome = await checkSteamFrameSshAccess(access);
      sfProbeStatus.set(outcome);
      if (outcome.status === "ok") {
        sfHostKeyPin.set(outcome.hostKeyPin);
        sfStatusNote.set(t("steamFrame.status.connected"));
      } else {
        sfStatusNote.set(t("steamFrame.errors.offline"));
      }
    } catch {
      sfStatusNote.set(t("steamFrame.errors.offline"));
    } finally {
      sfBusy.set(false);
    }
  };

  const handleInstallHelper = async () => {
    const d = device();
    const access = buildActiveAccess();
    const keys = sfKeys();
    const existing = sfPairing();
    const publicKey = keys?.publicKey ?? existing?.publicKey;
    const token = keys?.token ?? existing?.token;
    if (!d || !access || !publicKey || !token) return;

    sfBusy.set(true);
    sfStatusNote.set(null);
    try {
      const pcId = existing?.id ?? makeLocalId("pc");
      const identity = resolveSfIdentity(d);
      const outcome = await setUpSteamFrameHelper({
        attemptId: makeLocalId("setup"),
        access,
        pcId,
        token,
        publicKey,
        identity,
      });
      sfSetupStatus.set(outcome);
      if (outcome.status === "complete") {
        await addSteamFramePairing({
          id: pcId,
          deviceId: d.id,
          identity,
          address: access.address,
          user: access.user,
          privateKey: access.privateKey,
          publicKey,
          token,
          hostKeyPin: access.hostKeyPin ?? undefined,
          certPin: outcome.certPin,
          port: outcome.port,
          complete: true,
          helperVersion: outcome.helperVersion,
        });
        await syncSteamFrameConnections().catch(() => {});
        sfStatusNote.set(t("steamFrame.pages.success.title"));
      } else {
        sfStatusNote.set(t("steamFrame.pages.setupFailed.title"));
      }
    } catch {
      sfStatusNote.set(t("steamFrame.errors.setupFailed"));
    } finally {
      sfBusy.set(false);
    }
  };

  const handleRemoveAccess = async () => {
    const d = device();
    const pairing = sfPairing();
    if (!d || !pairing) {
      sfRemoveDialogOpen.set(false);
      return;
    }
    sfBusy.set(true);
    try {
      await removeSteamFrameAccess({
        access: {
          address: pairing.address,
          user: pairing.user,
          privateKey: pairing.privateKey,
          hostKeyPin: pairing.hostKeyPin ?? null,
        },
        pcId: pairing.id,
        publicKey: pairing.publicKey,
        mode: "unused",
      }).catch(() => {});
      await removeSteamFramePairing(d.id).catch(() => {});
      sfStatusNote.set(t("settings.troubleshooting.status.steamFrame.pairingRemoved"));
    } finally {
      sfBusy.set(false);
      sfRemoveDialogOpen.set(false);
    }
  };

  const handleStartSteamFrameFade = async () => {
    const pairing = sfPairing();
    if (!pairing) return;
    const control = sfFadeControl();
    const target = control === "brightness" ? sfFadeBrightness() : sfFadeCct();
    const durationMs = Math.max(0, Math.round((sfFadeDurationSec() ?? 5) * 1000));
    const operation = makeLocalId(`fade-${control}`);
    sfActiveFadeOp.set(operation);
    try {
      await fadeSteamFrame(pairing.id, {
        control,
        operation,
        target,
        durationMs,
      });
      sfStatusNote.set(
        `${control === "brightness" ? t("comp.brightness-control-modal.brightness") : t("comp.cct-control-modal.colorTemperature")}: ${control === "brightness" ? `${target}%` : `${target}K`} (${Math.round(durationMs / 1000)} ${t("shared.time.seconds")})`
      );
    } catch {
      sfStatusNote.set(t("steamFrame.errors.offline"));
    }
  };

  const handleCancelSteamFrameFade = async () => {
    const pairing = sfPairing();
    const op = sfActiveFadeOp();
    if (!pairing || !op) return;
    try {
      await cancelSteamFrameFade(pairing.id, op);
      sfActiveFadeOp.set(null);
      sfStatusNote.set(t("shared.modals.cancel"));
    } catch {
      sfStatusNote.set(t("steamFrame.errors.offline"));
    }
  };

  const facts = computed<Array<{ label: string; value: string }>>(() => {
    const d = device();
    if (!d) return [];
    const ovr = liveOvr();
    const conn = sfConnection();
    const list: Array<{ label: string; value: string }> = [];
    const push = (key: string, val?: string | null) => {
      if (val) list.push({ label: t(`device-manager.detail.facts.${key}`), value: val });
    };
    push("manufacturer", d.manufacturer);
    push("model", d.typeName);
    const serial =
      getOpenVRIdForKnownDevice(d) ?? (d.deviceType === "LIGHTHOUSE" ? d.defaultName : null);
    push("serialNumber", serial);
    push("hardwareRevision", ovr?.hardwareRevision);
    push("dongleId", ovr?.dongleId);
    if (d.deviceType === "LIGHTHOUSE") {
      push("bluetoothAddress", getLighthouseIdForKnownDevice(d));
    }
    push("address", conn?.address ?? sfPairing()?.address ?? null);
    return list;
  });

  return (
    <Pane scrollable testID="device-detail-page">
      <If
        when={device()}
        else={
          <View class="gap-4">
            <Button
              testID="device-detail-back-empty-btn"
              variant="ghost"
              size="sm"
              icon="arrow-left"
              label={t("shared.modals.back")}
              onPress={goBack}
            />
            <EmptyState
              testID="device-detail-not-found"
              icon="glasses"
              title={t("device-manager.title")}
              description={t("device-manager.empty.noDevices")}
              action={
                <Button
                  variant="primary"
                  icon="arrow-left"
                  label={t("shared.modals.back")}
                  onPress={goBack}
                />
              }
            />
          </View>
        }
      >
        {(dev) => (
          <View class="gap-4">
            <SectionHeader
              title={deviceDisplayName(dev())}
              description={`${dev().typeName}${dev().manufacturer ? ` - ${dev().manufacturer}` : ""}`}
              icon={deviceTypeIcon(dev().deviceType)}
              badge={
                <View class="flex-row items-center gap-1.5">
                  <StatusDot
                    status={dev().disabled ? "muted" : isObserved() ? "online" : "offline"}
                    size="sm"
                  />
                  <If when={!isObserved()}>
                    <Badge size="sm" tone="secondary" label={t("device-manager.detail.notConnected")} />
                  </If>
                  <If when={liveOvr() !== undefined && (liveOvr()!.providesBatteryStatus || liveOvr()!.isCharging)}>
                    <Badge
                      size="sm"
                      tone={batteryBadgeTone(liveOvr()?.battery, liveOvr()?.isCharging)}
                      icon={liveOvr()?.isCharging ? "battery-charging" : "battery"}
                      label={`${formatBatteryPercent(liveOvr()?.battery)}%`}
                    />
                  </If>
                </View>
              }
              actions={
                <View class="flex-row items-center gap-2">
                  <Button
                    testID="device-detail-back-btn"
                    variant="outline"
                    size="sm"
                    icon="arrow-left"
                    label={t("shared.modals.back")}
                    onPress={goBack}
                  />
                  <If when={liveOvr() !== undefined && liveOvr()!.canPowerOff}>
                    <Button
                      testID="device-detail-power-off-btn"
                      variant="secondary"
                      size="sm"
                      icon="power"
                      loading={Boolean(liveOvr()?.isTurningOff)}
                      disabled={dev().disabled || Boolean(liveOvr()?.isTurningOff)}
                      label={t("device-manager.actions.powerOff")}
                      onPress={() => {
                        const ovr = liveOvr();
                        if (ovr) void turnOffOvrDeviceForUser(ovr, deviceDisplayName(dev()));
                      }}
                    />
                  </If>
                </View>
              }
            />

            {/* Device Info, Nickname & Settings */}
            <Card testID="device-detail-info-card">
              <CardHeader>
                <CardTitle>{t("device-manager.detail.sections.settings")}</CardTitle>
              </CardHeader>
              <CardContent>
                <View class="flex-row flex-wrap items-end gap-2">
                  <Field
                    label={dev().defaultName}
                    class="min-w-56 flex-1"
                  >
                    <Input
                      testID="device-detail-nickname-input"
                      value={currentNicknameInput()}
                      placeholder={dev().defaultName}
                      onChange={(e) =>
                        nicknameDraftState.set({ deviceId: dev().id, value: e.value })
                      }
                      onSubmit={saveNickname}
                    />
                  </Field>
                  <Button
                    testID="device-detail-nickname-save"
                    variant="primary"
                    size="md"
                    icon="save"
                    label={t("shared.modals.save")}
                    onPress={saveNickname}
                  />
                  <If when={Boolean(dev().nickname)}>
                    <Button
                      testID="device-detail-nickname-reset"
                      variant="outline"
                      size="md"
                      icon="rotate-ccw"
                      label={t("shared.common.resetToDefault")}
                      onPress={resetNickname}
                    />
                  </If>
                </View>

                <Divider />

                <SettingRow
                  title={t("device-manager.config.disabled.title")}
                  description={t("device-manager.config.disabled.description")}
                  icon="eye-off"
                >
                  <Switch
                    testID="device-detail-disable-switch"
                    checked={dev().disabled}
                    accessibilityLabel={t("device-manager.config.disabled.title")}
                    onChange={(e) => {
                      setDeviceDisabled(dev().id, e.checked);
                    }}
                  />
                </SettingRow>

                <Divider />

                <View class="gap-2">
                  <View class="flex-row items-center gap-2">
                    <Icon name="tag" size={15} tone="muted-foreground" />
                    <Text class="text-(length:--type-sm) font-medium text-foreground">
                      {t("device-manager.config.tags.title")}
                    </Text>
                  </View>
                  <If
                    when={deviceTags().length > 0}
                    else={
                      <Text class="text-(length:--type-xs) text-muted-foreground">
                        {t("device-manager.detail.noTags")}
                      </Text>
                    }
                  >
                    <View class="flex-row flex-wrap gap-2">
                      <Each of={deviceTags()} key={(tag) => tag.id}>
                        {(tag) => (
                          <Checkbox
                            testID={`device-detail-tag-${sanitizeTagIdForTest(tag().id)}`}
                            size="sm"
                            checked={dev().tagIds.includes(tag().id)}
                            accessibilityLabel={tag().name}
                            onChange={() => toggleTag(tag().id)}
                          >
                            <View class="flex-row items-center gap-1.5">
                              <View
                                class="size-2.5 rounded-full border border-border"
                                style={{ backgroundColor: tag().color }}
                              />
                              <Text class="text-(length:--type-xs) font-medium text-foreground">
                                {tag().name}
                              </Text>
                            </View>
                          </Checkbox>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>

                <If when={facts().length > 0}>
                  <Divider />
                  <View class="gap-2">
                    <Text class="text-(length:--type-sm) font-medium text-foreground">
                      {t("device-manager.detail.sections.details")}
                    </Text>
                    <View class="flex-row flex-wrap gap-3">
                      <Each of={facts()} key={(f) => f.label}>
                        {(fact) => (
                          <View class="min-w-44 gap-0.5 rounded-(--radius) border border-border bg-surface-1 px-3 py-2">
                            <Text class="text-(length:--type-xs) text-muted-foreground">
                              {fact().label}
                            </Text>
                            <Text class="font-mono text-(length:--type-xs) text-foreground">
                              {fact().value}
                            </Text>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>
                </If>
              </CardContent>
            </Card>

            {/* Base Station Settings */}
            <If when={dev().deviceType === "LIGHTHOUSE"}>
              <Card testID="device-detail-lighthouse-card">
                <CardHeader>
                  <CardTitle>{t("device-manager.detail.sections.baseStation")}</CardTitle>
                </CardHeader>
                <CardContent>
                  <If when={liveLighthouse() !== undefined}>
                    <View class="flex-row flex-wrap items-center gap-2">
                      <Button
                        variant="success"
                        size="sm"
                        icon="power"
                        disabled={dev().disabled || deviceNeedsIdentifier(liveLighthouse()!)}
                        label={t("device-manager.actions.powerOn")}
                        onPress={() => {
                          const lh = liveLighthouse();
                          if (lh) void setLighthousePowerStateForUser(lh, "on", deviceDisplayName(dev()));
                        }}
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="moon"
                        disabled={dev().disabled || deviceNeedsIdentifier(liveLighthouse()!)}
                        label={t("settings.general.lighthousePowerControl.powerOffMode.sleep.title")}
                        onPress={() => {
                          const lh = liveLighthouse();
                          if (lh) void setLighthousePowerStateForUser(lh, "sleep", deviceDisplayName(dev()));
                        }}
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="pause"
                        disabled={dev().disabled || deviceNeedsIdentifier(liveLighthouse()!)}
                        label={t("settings.general.lighthousePowerControl.powerOffMode.standby.title")}
                        onPress={() => {
                          const lh = liveLighthouse();
                          if (lh) void setLighthousePowerStateForUser(lh, "standby", deviceDisplayName(dev()));
                        }}
                      />
                    </View>
                  </If>

                  <SettingRow
                    title={t("settings.general.lighthousePowerControl.powerOffMode.title")}
                    description={t("settings.general.lighthousePowerControl.powerOffMode.description")}
                    icon="power"
                  >
                    <SegmentedControl<LighthouseDevicePowerState>
                      value={appSettings().lighthousePowerOffState === "standby" ? "standby" : "sleep"}
                      onChange={(e) =>
                        updateAppSettings({ lighthousePowerOffState: e.value })
                      }
                      options={[
                        {
                          value: "sleep",
                          label: t("settings.general.lighthousePowerControl.powerOffMode.sleep.title"),
                        },
                        {
                          value: "standby",
                          label: t("settings.general.lighthousePowerControl.powerOffMode.standby.title"),
                        },
                      ]}
                    />
                  </SettingRow>

                  <If when={liveLighthouse()?.deviceType === "lighthouseV1"}>
                    <Divider />
                    <View class="flex-row flex-wrap items-end gap-2">
                      <Field
                        label={t("device-manager.config.v1Identifier.title")}
                        description={t("device-manager.config.v1Identifier.description")}
                        class="min-w-48 flex-1"
                      >
                        <Input
                          testID="device-detail-v1-id-input"
                          placeholder="A1B2C3D4"
                          value={
                            v1IdDraftState()?.lhId === liveLighthouse()!.id
                              ? v1IdDraftState()!.value
                              : (appSettings().v1LighthouseIdentifiers[liveLighthouse()!.id] ?? "")
                          }
                          onChange={(e) =>
                            v1IdDraftState.set({ lhId: liveLighthouse()!.id, value: e.value })
                          }
                        />
                      </Field>
                      <Button
                        variant="primary"
                        size="md"
                        label={t("shared.modals.save")}
                        onPress={() => {
                          const lh = liveLighthouse();
                          if (!lh) return;
                          const val = (
                            v1IdDraftState()?.lhId === lh.id
                              ? v1IdDraftState()!.value
                              : (appSettings().v1LighthouseIdentifiers[lh.id] ?? "")
                          ).trim();
                          updateAppSettings({
                            v1LighthouseIdentifiers: {
                              ...appSettings().v1LighthouseIdentifiers,
                              [lh.id]: val,
                            },
                          });
                          v1IdDraftState.set(null);
                        }}
                      />
                    </View>
                  </If>
                </CardContent>
              </Card>
            </If>

            {/* HMD Display Settings */}
            <If when={dev().deviceType === "HMD" && (maxBrightnessBounds() !== null || hmdModel() === "OTHER_HMD")}>
              <Card testID="device-detail-hmd-display-card">
                <CardHeader>
                  <CardTitle>{t("device-manager.detail.sections.display")}</CardTitle>
                  <CardDescription>
                    {hmdModel() === "OTHER_HMD"
                      ? t("device-manager.config.brightnessOnUnsupportedHmds.description")
                      : t("device-manager.config.maxBrightness.description")}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <If when={maxBrightnessBounds() !== null}>
                    <SettingRow
                      title={t("device-manager.config.maxBrightness.title")}
                      description={t("device-manager.config.maxBrightness.description")}
                      icon="sun"
                      bottom={
                        <View class="gap-2">
                          <View class="flex-row items-center justify-between gap-2">
                            <Text class="font-mono text-(length:--type-sm) tabular-nums text-foreground">
                              {`${currentMaxBrightness()}%`}
                            </Text>
                            <Button
                              testID="device-detail-max-brightness-reset"
                              variant="ghost"
                              size="sm"
                              icon="rotate-ccw"
                              label={t("shared.common.resetToDefault")}
                              onPress={() => {
                                const b = maxBrightnessBounds();
                                if (b) updateMaxBrightness(b.defaultMax);
                              }}
                            />
                          </View>
                          <Slider
                            testID="device-detail-max-brightness-slider"
                            accessibilityLabel={t("device-manager.config.maxBrightness.title")}
                            value={currentMaxBrightness()}
                            min={maxBrightnessBounds()!.min}
                            max={maxBrightnessBounds()!.max}
                            step={1}
                            tone="overlay-active"
                            onChange={(e) => updateMaxBrightness(sliderNumber(e.value))}
                          />
                        </View>
                      }
                    />
                  </If>

                  <If when={hmdModel() === "BIGSCREEN_BEYOND"}>
                    <Divider />
                    <SettingRow
                      title={t("device-manager.config.beyondSafeBrightness.title")}
                      description={t("device-manager.config.beyondSafeBrightness.description")}
                      icon="shield"
                    >
                      <Switch
                        testID="device-detail-bsb-safe-brightness-switch"
                        checked={!appSettings().bigscreenBeyondUnsafeBrightness}
                        accessibilityLabel={t("device-manager.config.beyondSafeBrightness.title")}
                        onChange={(e) =>
                          updateAppSettings({ bigscreenBeyondUnsafeBrightness: !e.checked })
                        }
                      />
                    </SettingRow>
                    <If when={appSettings().bigscreenBeyondUnsafeBrightness}>
                      <Alert
                        tone="warning"
                        title={t("device-manager.config.beyondSafeBrightness.title")}
                        description={t("device-manager.config.beyondSafeBrightness.warning")}
                      />
                    </If>
                  </If>

                  <If when={hmdModel() === "OTHER_HMD"}>
                    <SettingRow
                      title={t("device-manager.config.brightnessOnUnsupportedHmds.title")}
                      description={t("device-manager.config.brightnessOnUnsupportedHmds.description")}
                      icon="sun"
                    >
                      <Switch
                        testID="device-detail-other-hmd-brightness-switch"
                        checked={Boolean(otherHmdSettings().hardwareBrightnessOnUnsupportedHmd)}
                        accessibilityLabel={t("device-manager.config.brightnessOnUnsupportedHmds.title")}
                        onChange={(e) =>
                          updateOtherHmdSetting({ hardwareBrightnessOnUnsupportedHmd: e.checked })
                        }
                      />
                    </SettingRow>
                    <Divider />
                    <SettingRow
                      title={t("device-manager.config.cctOnUnsupportedHmds.title")}
                      description={t("device-manager.config.cctOnUnsupportedHmds.description")}
                      icon="thermometer"
                    >
                      <Switch
                        testID="device-detail-other-hmd-cct-switch"
                        checked={Boolean(otherHmdSettings().cctControlOnUnsupportedHmd)}
                        accessibilityLabel={t("device-manager.config.cctOnUnsupportedHmds.title")}
                        onChange={(e) =>
                          updateOtherHmdSetting({ cctControlOnUnsupportedHmd: e.checked })
                        }
                      />
                    </SettingRow>
                  </If>
                </CardContent>
              </Card>
            </If>

            {/* Bigscreen Beyond Panel */}
            <If when={hmdModel() === "BIGSCREEN_BEYOND"}>
              <Card testID="device-detail-bsb-section">
                <CardHeader>
                  <View class="flex-row flex-wrap items-center justify-between gap-2">
                    <View class="gap-1">
                      <CardTitle>{t("hmd-automations.tabs.bigscreenBeyond")}</CardTitle>
                      <CardDescription>
                        {t("hmd-automations.bigscreenBeyond.description")}
                      </CardDescription>
                    </View>
                    <Badge
                      testID="device-detail-bsb-connection-badge"
                      size="sm"
                      tone={bsbConnected() ? "success" : "secondary"}
                      icon="glasses"
                      label={
                        bsbConnected()
                          ? t("settings.troubleshooting.status.mqtt.CONNECTED")
                          : t("device-manager.detail.notConnected")
                      }
                    />
                  </View>
                </CardHeader>
                <CardContent>
                  {/* Live Fan Speed */}
                  <View class="gap-2">
                    <View class="flex-row items-center justify-between gap-2">
                      <View class="flex-row items-center gap-2">
                        <Icon name="gauge" size={16} tone="primary" />
                        <Text class="text-(length:--type-sm) font-semibold text-foreground">
                          {t("comp.bsb-fan-speed-control-modal.fanSpeed")}
                        </Text>
                      </View>
                      <Text
                        testID="device-detail-bsb-fan-value"
                        class="font-mono text-(length:--type-sm) tabular-nums text-foreground"
                      >
                        {`${bsbFanSpeed()}%`}
                      </Text>
                    </View>
                    <Slider
                      testID="device-detail-bsb-fan-slider"
                      accessibilityLabel={t("comp.bsb-fan-speed-control-modal.fanSpeed")}
                      value={Math.max(bsbMinFan(), bsbFanSpeed())}
                      min={bsbMinFan()}
                      max={100}
                      step={1}
                      disabled={!bsbConnected()}
                      onChange={(e) => {
                        void setBsbFanSpeed(sliderNumber(e.value));
                      }}
                    />
                    <If when={bsbFanSafetyActive()}>
                      <Alert
                        tone="warning"
                        title={t("device-manager.config.beyondFanSafety.title")}
                        description={t("device-manager.config.beyondFanSafety.description")}
                      />
                    </If>
                  </View>

                  <SettingRow
                    title={t("device-manager.config.beyondSafeFanSpeed.title")}
                    description={t("device-manager.config.beyondSafeFanSpeed.description")}
                    icon="shield"
                  >
                    <Switch
                      testID="device-detail-bsb-safe-fan-switch"
                      checked={!appSettings().bigscreenBeyondAllowUnsafeFanSpeed}
                      accessibilityLabel={t("device-manager.config.beyondSafeFanSpeed.title")}
                      onChange={(e) =>
                        updateAppSettings({ bigscreenBeyondAllowUnsafeFanSpeed: !e.checked })
                      }
                    />
                  </SettingRow>

                  <SettingRow
                    title={t("device-manager.config.beyondFanSafety.title")}
                    description={t("device-manager.config.beyondFanSafety.description")}
                    icon="alert-triangle"
                  >
                    <Switch
                      testID="device-detail-bsb-overdrive-fan-switch"
                      checked={appSettings().bigscreenBeyondBrightnessFanSafety}
                      accessibilityLabel={t("device-manager.config.beyondFanSafety.title")}
                      onChange={(e) =>
                        updateAppSettings({ bigscreenBeyondBrightnessFanSafety: e.checked })
                      }
                    />
                  </SettingRow>

                  <Divider />

                  {/* Live RGB LED Controls */}
                  <View class="gap-3">
                    <View class="flex-row items-center justify-between gap-2">
                      <View class="flex-row items-center gap-2">
                        <Icon name="sparkles" size={16} tone="primary" />
                        <Text class="text-(length:--type-sm) font-semibold text-foreground">
                          {t("hmd-automations.bigscreenBeyond.rgb.title")}
                        </Text>
                      </View>
                      <View class="flex-row items-center gap-2">
                        <View
                          testID="device-detail-bsb-rgb-swatch"
                          class="size-4 rounded-full border border-border"
                          style={{ backgroundColor: rgbTupleToDataColor(bsbLedColor()) }}
                        />
                        <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                          {formatRgbLabel(bsbLedColor())}
                        </Text>
                      </View>
                    </View>

                    <View class="flex-row flex-wrap gap-1.5">
                      <Each of={BSB_RGB_PRESETS} key={(preset) => preset.id}>
                        {(preset) => (
                          <Button
                            testID={`device-detail-bsb-preset-${preset().id}`}
                            variant="outline"
                            size="sm"
                            disabled={!bsbConnected()}
                            onPress={() => {
                              const [r, g, b] = preset().rgb;
                              void setBsbLedColor([r, g, b]);
                            }}
                          >
                            <View
                              class="size-2.5 rounded-full border border-border"
                              style={{ backgroundColor: rgbTupleToDataColor(preset().rgb) }}
                            />
                            <Text class="text-(length:--type-xs) text-foreground">
                              {preset().label}
                            </Text>
                          </Button>
                        )}
                      </Each>
                    </View>

                    <View class="gap-2">
                      <View class="flex-row items-center gap-3">
                        <Text class="w-4 font-mono text-(length:--type-xs) text-muted-foreground">
                          R
                        </Text>
                        <View class="min-w-0 flex-1">
                          <Slider
                            testID="device-detail-bsb-led-r"
                            accessibilityLabel="R"
                            value={bsbLedColor()[0]}
                            min={0}
                            max={255}
                            step={1}
                            tone="warning"
                            disabled={!bsbConnected()}
                            onChange={(e) => {
                              const [, g, b] = bsbLedColor();
                              void setBsbLedColor([sliderNumber(e.value), g, b]);
                            }}
                          />
                        </View>
                        <Text class="w-9 text-right font-mono text-(length:--type-xs) tabular-nums text-foreground">
                          {String(bsbLedColor()[0])}
                        </Text>
                      </View>
                      <View class="flex-row items-center gap-3">
                        <Text class="w-4 font-mono text-(length:--type-xs) text-muted-foreground">
                          G
                        </Text>
                        <View class="min-w-0 flex-1">
                          <Slider
                            testID="device-detail-bsb-led-g"
                            accessibilityLabel="G"
                            value={bsbLedColor()[1]}
                            min={0}
                            max={255}
                            step={1}
                            tone="success"
                            disabled={!bsbConnected()}
                            onChange={(e) => {
                              const [r, , b] = bsbLedColor();
                              void setBsbLedColor([r, sliderNumber(e.value), b]);
                            }}
                          />
                        </View>
                        <Text class="w-9 text-right font-mono text-(length:--type-xs) tabular-nums text-foreground">
                          {String(bsbLedColor()[1])}
                        </Text>
                      </View>
                      <View class="flex-row items-center gap-3">
                        <Text class="w-4 font-mono text-(length:--type-xs) text-muted-foreground">
                          B
                        </Text>
                        <View class="min-w-0 flex-1">
                          <Slider
                            testID="device-detail-bsb-led-b"
                            accessibilityLabel="B"
                            value={bsbLedColor()[2]}
                            min={0}
                            max={255}
                            step={1}
                            tone="info"
                            disabled={!bsbConnected()}
                            onChange={(e) => {
                              const [r, g] = bsbLedColor();
                              void setBsbLedColor([r, g, sliderNumber(e.value)]);
                            }}
                          />
                        </View>
                        <Text class="w-9 text-right font-mono text-(length:--type-xs) tabular-nums text-foreground">
                          {String(bsbLedColor()[2])}
                        </Text>
                      </View>
                    </View>
                  </View>

                  <Divider />

                  {/* Sleep / Wake / Prep Fan & RGB Automations */}
                  <View class="gap-3">
                    <Text class="text-(length:--type-sm) font-semibold text-foreground">
                      {`${t("hmd-automations.bigscreenBeyond.fanControl.title")} & ${t("hmd-automations.bigscreenBeyond.rgb.title")}`}
                    </Text>
                    <Each of={BSB_EVENTS} key={(ev) => ev.key}>
                      {(ev) => {
                        const fanEnabled = () => Boolean(bsbFanConfig()[ev().key]);
                        const fanSpeed = () => bsbFanConfig()[ev().fanSpeedKey];
                        const rgbEnabled = () => Boolean(bsbRgbConfig()[ev().key]);
                        const rgbVal = () => bsbRgbConfig()[ev().rgbKey];

                        return (
                          <View class="gap-2 rounded-(--radius) border border-border bg-surface-1 p-3">
                            <SettingRow
                              compact
                              title={t(ev().fanTitleKey)}
                              description={t(ev().fanDescKey)}
                              icon="gauge"
                              bottom={
                                <If when={fanEnabled()}>
                                  <View class="flex-row items-center gap-3">
                                    <View class="min-w-0 flex-1">
                                      <Slider
                                        accessibilityLabel={`${t(ev().fanTitleKey)} fan speed`}
                                        value={Math.max(bsbMinFan(), fanSpeed())}
                                        min={bsbMinFan()}
                                        max={100}
                                        step={1}
                                        onChange={(e) =>
                                          updateAutomationConfig("BIGSCREEN_BEYOND_FAN_CONTROL", {
                                            [ev().fanSpeedKey]: sliderNumber(e.value),
                                          })
                                        }
                                      />
                                    </View>
                                    <Text class="w-12 text-right font-mono text-(length:--type-xs) tabular-nums text-foreground">
                                      {`${fanSpeed()}%`}
                                    </Text>
                                  </View>
                                </If>
                              }
                            >
                              <Switch
                                testID={`device-detail-bsb-auto-fan-${ev().key}`}
                                checked={fanEnabled()}
                                accessibilityLabel={t(ev().fanTitleKey)}
                                onChange={(e) =>
                                  updateAutomationConfig("BIGSCREEN_BEYOND_FAN_CONTROL", {
                                    [ev().key]: e.checked,
                                  })
                                }
                              />
                            </SettingRow>

                            <SettingRow
                              compact
                              title={`${t(ev().rgbTitleKey)} (${t("hmd-automations.bigscreenBeyond.rgb.title")})`}
                              description={t(ev().rgbDescKey)}
                              icon="sparkles"
                              bottom={
                                <If when={rgbEnabled()}>
                                  <View class="gap-2">
                                    <View class="flex-row flex-wrap items-center gap-1.5">
                                      <View
                                        class="size-4 rounded-full border border-border"
                                        style={{ backgroundColor: rgbTupleToDataColor(rgbVal()) }}
                                      />
                                      <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                                        {formatRgbLabel(rgbVal())}
                                      </Text>
                                      <Each of={BSB_RGB_PRESETS} key={(p) => p.id}>
                                        {(preset) => (
                                          <Button
                                            variant="ghost"
                                            size="sm"
                                            label={preset().label}
                                            onPress={() => {
                                              const [r, g, b] = preset().rgb;
                                              updateAutomationConfig("BIGSCREEN_BEYOND_RGB_CONTROL", {
                                                [ev().rgbKey]: [r, g, b],
                                              });
                                            }}
                                          />
                                        )}
                                      </Each>
                                    </View>
                                  </View>
                                </If>
                              }
                            >
                              <Switch
                                testID={`device-detail-bsb-auto-rgb-${ev().key}`}
                                checked={rgbEnabled()}
                                accessibilityLabel={t(ev().rgbTitleKey)}
                                onChange={(e) =>
                                  updateAutomationConfig("BIGSCREEN_BEYOND_RGB_CONTROL", {
                                    [ev().key]: e.checked,
                                  })
                                }
                              />
                            </SettingRow>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                </CardContent>
              </Card>
            </If>

            {/* Steam Frame Panel */}
            <If when={hmdModel() === "STEAM_FRAME"}>
              <Card testID="device-detail-steam-frame-section">
                <CardHeader>
                  <View class="flex-row flex-wrap items-center justify-between gap-2">
                    <View class="gap-1">
                      <CardTitle>{t("device-manager.detail.tabs.steamFrame")}</CardTitle>
                      <CardDescription>{t("steamFrame.invitation.body")}</CardDescription>
                    </View>
                    <Badge
                      testID="device-detail-sf-status-badge"
                      size="sm"
                      tone={steamFrameStatusTone(sfConnection()?.status)}
                      icon={sfPairing()?.complete ? "link" : "unlink"}
                      label={
                        sfPairing()?.complete
                          ? (sfConnection()?.status ?? t("steamFrame.status.connecting"))
                          : t("settings.troubleshooting.status.steamFrame.notPaired")
                      }
                    />
                  </View>
                </CardHeader>
                <CardContent>
                  <If when={sfStatusNote() !== null}>
                    <Alert
                      testID="device-detail-sf-status-alert"
                      tone="info"
                      description={sfStatusNote()!}
                    />
                  </If>

                  {/* SSH Headset Discovery & Pairing Workflow */}
                  <View class="gap-3">
                    <View class="flex-row flex-wrap items-center justify-between gap-2">
                      <View class="flex-row items-center gap-2">
                        <Icon name="wifi" size={16} tone="primary" />
                        <Text class="text-(length:--type-sm) font-semibold text-foreground">
                          {t("steamFrame.steps.find")}
                        </Text>
                      </View>
                      <Button
                        testID="device-detail-sf-discover-btn"
                        variant="secondary"
                        size="sm"
                        icon="search"
                        loading={sfDiscovering()}
                        label={t("steamFrame.actions.findHeadset")}
                        onPress={() => {
                          void handleDiscoverHeadsets();
                        }}
                      />
                    </View>

                    <If when={steamFrameHeadsets().length > 0}>
                      <View class="gap-1.5" testID="device-detail-sf-candidates">
                        <Each of={steamFrameHeadsets()} key={(c) => c.address}>
                          {(cand) => (
                            <View class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-border bg-surface-1 px-3 py-2">
                              <View class="min-w-0 flex-1 gap-0.5">
                                <Text class="text-(length:--type-sm) font-medium text-foreground">
                                  {cand().name}
                                </Text>
                                <Text class="font-mono text-(length:--type-xs) text-muted-foreground">
                                  {cand().address}
                                </Text>
                              </View>
                              <Button
                                size="sm"
                                variant={effectiveSfAddress() === cand().address ? "primary" : "outline"}
                                label={t("steamFrame.actions.connect")}
                                onPress={() => sfAddress.set(cand().address)}
                              />
                            </View>
                          )}
                        </Each>
                      </View>
                    </If>

                    <View class="flex-row flex-wrap items-end gap-2">
                      <Field
                        label={t("steamFrame.pages.manual.label")}
                        description={t("steamFrame.pages.manual.hint")}
                        class="min-w-52 flex-1"
                      >
                        <Input
                          testID="device-detail-sf-address-input"
                          placeholder="192.168.1.42"
                          value={sfAddress()}
                          onChange={(e) => sfAddress.set(e.value)}
                        />
                      </Field>
                      <Field label={t("comp.mqtt-config-modal.username.title")} class="w-36">
                        <Input
                          testID="device-detail-sf-user-input"
                          value={sfUser()}
                          onChange={(e) => sfUser.set(e.value)}
                        />
                      </Field>
                      <Button
                        testID="device-detail-sf-detect-user-btn"
                        variant="outline"
                        size="md"
                        icon="terminal"
                        disabled={!effectiveSfAddress() || sfBusy()}
                        label={t("comp.lv1-id-wizard-modal.detectAutomatically")}
                        onPress={() => {
                          void handleDetectSshUser();
                        }}
                      />
                    </View>

                    <View class="flex-row flex-wrap items-center gap-2">
                      <Button
                        testID="device-detail-sf-create-keys-btn"
                        variant="secondary"
                        size="sm"
                        icon="lock"
                        disabled={sfBusy()}
                        label={t("steamFrame.actions.pair")}
                        onPress={() => {
                          void handleCreateKeys();
                        }}
                      />
                      <Button
                        testID="device-detail-sf-request-approval-btn"
                        variant="secondary"
                        size="sm"
                        icon="check-circle"
                        disabled={sfBusy() || !effectiveSfAddress() || sfKeys() === null}
                        label={t("steamFrame.steps.approve")}
                        onPress={() => {
                          void handleRequestApproval();
                        }}
                      />
                      <Button
                        testID="device-detail-sf-check-ssh-btn"
                        variant="secondary"
                        size="sm"
                        icon="terminal"
                        disabled={sfBusy() || buildActiveAccess() === null}
                        label={t("steamFrame.stages.connection")}
                        onPress={() => {
                          void handleCheckSshAccess();
                        }}
                      />
                      <Button
                        testID="device-detail-sf-install-helper-btn"
                        variant="primary"
                        size="sm"
                        icon="download"
                        disabled={sfBusy() || buildActiveAccess() === null}
                        label={t("steamFrame.steps.install")}
                        onPress={() => {
                          void handleInstallHelper();
                        }}
                      />
                    </View>

                    <View class="flex-row flex-wrap items-center gap-2">
                      <If when={sfKeys() !== null}>
                        <Badge
                          testID="device-detail-sf-keys-badge"
                          size="sm"
                          tone="success"
                          icon="lock"
                          label={t("steamFrame.steps.pairhost")}
                        />
                      </If>
                      <If when={sfApprovalStatus() !== null}>
                        <Badge
                          testID="device-detail-sf-approval-badge"
                          size="sm"
                          tone={sfApprovalStatus() === "registered" ? "success" : "warning"}
                          label={`${t("steamFrame.steps.approve")}: ${sfApprovalStatus()}`}
                        />
                      </If>
                      <If when={sfProbeStatus() !== null}>
                        <Badge
                          testID="device-detail-sf-ssh-badge"
                          size="sm"
                          tone={sfProbeStatus()!.status === "ok" ? "success" : "warning"}
                          label={`SSH: ${sfProbeStatus()!.status}`}
                        />
                      </If>
                      <If when={sfSetupStatus() !== null}>
                        <Badge
                          testID="device-detail-sf-setup-badge"
                          size="sm"
                          tone={sfSetupStatus()!.status === "complete" ? "success" : "warning"}
                          label={`${t("steamFrame.steps.install")}: ${sfSetupStatus()!.status}`}
                        />
                      </If>
                    </View>
                  </View>

                  <Divider />

                  {/* Paired Helper Management & Removal */}
                  <View class="gap-3" testID="device-detail-sf-helper-section">
                    <View class="flex-row items-center justify-between gap-2">
                      <View class="gap-0.5">
                        <Text class="text-(length:--type-sm) font-semibold text-foreground">
                          {t("steamFrame.details.helper")}
                        </Text>
                        <Text class="text-(length:--type-xs) text-muted-foreground">
                          {sfConnection()?.helperVersion ?? sfPairing()?.helperVersion
                            ? t("steamFrame.details.version", {
                                version:
                                  sfConnection()?.helperVersion ?? sfPairing()!.helperVersion!,
                              })
                            : t("steamFrame.details.versionUnknown")}
                        </Text>
                      </View>
                      <View class="flex-row flex-wrap items-center gap-2">
                        <Button
                          testID="device-detail-sf-update-helper-btn"
                          variant="secondary"
                          size="sm"
                          icon="download"
                          disabled={!sfPairing()?.complete || sfBusy() || sfReinstalling()}
                          label={t("steamFrame.actions.update")}
                          onPress={() => {
                            const pairing = sfPairing();
                            if (pairing) {
                              void updateSteamFrameHelper(pairing.id).catch(() => {});
                            }
                          }}
                        />
                        <Button
                          testID="device-detail-sf-repair-helper-btn"
                          variant="outline"
                          size="sm"
                          icon="wrench"
                          loading={sfReinstalling()}
                          disabled={!sfPairing()?.complete || sfBusy() || sfReinstalling()}
                          label={t("steamFrame.actions.repair")}
                          onPress={() => {
                            const pairing = sfPairing();
                            if (pairing) {
                              void reinstallSteamFrameHelper(pairing, true).catch(() => {});
                            }
                          }}
                        />
                        <Button
                          testID="device-detail-sf-remove-access-btn"
                          variant="destructive"
                          size="sm"
                          icon="unlink"
                          disabled={!sfPairing() || sfBusy()}
                          label={t("steamFrame.actions.unpair")}
                          onPress={() => sfRemoveDialogOpen.set(true)}
                        />
                      </View>
                    </View>
                  </View>

                  <Divider />

                  {/* Steam Frame Display Fade Controls */}
                  <View class="gap-3" testID="device-detail-sf-fade-section">
                    <View class="flex-row flex-wrap items-center justify-between gap-2">
                      <View class="flex-row items-center gap-2">
                        <Icon name="sliders" size={16} tone="primary" />
                        <Text class="text-(length:--type-sm) font-semibold text-foreground">
                          {t("device-manager.detail.sections.display")}
                        </Text>
                      </View>
                      <SegmentedControl<Control>
                        testID="device-detail-sf-fade-control"
                        value={sfFadeControl()}
                        onChange={(e) => sfFadeControl.set(e.value)}
                        options={[
                          {
                            value: "brightness",
                            label: t("comp.brightness-control-modal.brightness"),
                            icon: "sun",
                          },
                          {
                            value: "cct",
                            label: t("comp.cct-control-modal.colorTemperature"),
                            icon: "thermometer",
                          },
                        ]}
                      />
                    </View>

                    <If
                      when={sfFadeControl() === "brightness"}
                      else={
                        <ColorTempSlider
                          testID="device-detail-sf-fade-cct-slider"
                          label={t("brightness-automations.temperature.title")}
                          value={sfFadeCct()}
                          onChange={(v) => sfFadeCct.set(v)}
                        />
                      }
                    >
                      <View class="gap-1.5">
                        <View class="flex-row items-center justify-between">
                          <Text class="text-(length:--type-xs) font-medium text-foreground">
                            {t("brightness-automations.hardwareBrightness.title")}
                          </Text>
                          <Text class="font-mono text-(length:--type-xs) tabular-nums text-foreground">
                            {`${sfFadeBrightness()}%`}
                          </Text>
                        </View>
                        <Slider
                          testID="device-detail-sf-fade-brightness-slider"
                          accessibilityLabel="Steam Frame fade brightness target"
                          value={sfFadeBrightness()}
                          min={STEAM_FRAME_BOUNDS.hardwareStops[0]}
                          max={STEAM_FRAME_BOUNDS.hardwareStops[1]}
                          step={1}
                          tone="overlay-active"
                          onChange={(e) => sfFadeBrightness.set(sliderNumber(e.value))}
                        />
                      </View>
                    </If>

                    <View class="flex-row flex-wrap items-end justify-between gap-3">
                      <Field
                        label={`${t("brightness-automations.transitionTime.title")} (${t("shared.time.seconds")})`}
                        class="w-44"
                      >
                        <NumberInput
                          testID="device-detail-sf-fade-duration"
                          accessibilityLabel={t("brightness-automations.transitionTime.title")}
                          value={sfFadeDurationSec()}
                          min={0}
                          max={600}
                          step={1}
                          onChange={(e) => sfFadeDurationSec.set(e.value)}
                        />
                      </Field>
                      <View class="flex-row items-center gap-2">
                        <Button
                          testID="device-detail-sf-start-fade-btn"
                          variant="primary"
                          size="sm"
                          icon="play"
                          disabled={!sfPairing()?.complete}
                          label={t("brightness-automations.transition.title")}
                          onPress={() => {
                            void handleStartSteamFrameFade();
                          }}
                        />
                        <Button
                          testID="device-detail-sf-cancel-fade-btn"
                          variant="outline"
                          size="sm"
                          icon="square"
                          disabled={!sfPairing()?.complete || sfActiveFadeOp() === null}
                          label={t("shared.modals.cancel")}
                          onPress={() => {
                            void handleCancelSteamFrameFade();
                          }}
                        />
                      </View>
                    </View>
                  </View>
                </CardContent>
              </Card>
            </If>

            <AlertDialog
              testID="device-detail-sf-remove-dialog"
              open={sfRemoveDialogOpen()}
              title={t("steamFrame.unpair.choose.title")}
              description={t("steamFrame.details.pairingDescription")}
              confirmLabel={t("steamFrame.actions.unpair")}
              cancelLabel={t("shared.modals.cancel")}
              destructive
              onConfirm={() => {
                void handleRemoveAccess();
              }}
              onCancel={() => sfRemoveDialogOpen.set(false)}
              onOpenChange={(e) => {
                if (!e.open) sfRemoveDialogOpen.set(false);
              }}
            />
          </View>
        )}
      </If>
    </Pane>
  );
}
