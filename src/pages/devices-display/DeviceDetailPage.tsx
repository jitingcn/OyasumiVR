import { computed, openUrl, Scroll, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { t } from "../../i18n";
import {
  APP_SETTINGS_DEFAULT,
  type DMDeviceSettings,
  type DMKnownDevice,
  type LighthouseDevice,
  type LighthouseDevicePowerState,
} from "../../models";
import {
  activeRoute,
  addTagToDevice,
  appSettings,
  BIGSCREEN_BEYOND_BOUNDS,
  deviceNeedsIdentifier,
  deviceTags,
  getKnownDeviceById,
  getLighthouseIdForKnownDevice,
  getSteamFramePairingForDevice,
  isDeviceObserved,
  lighthouseDevices,
  navigateTo,
  openvrDevices,
  reinstallSteamFrameHelper,
  removeTagFromDevice,
  setDeviceDisabled,
  setDeviceNickname,
  setDeviceSettings,
  STEAM_FRAME_BOUNDS,
  updateAppSettings,
  updateSteamFrameHelper,
  VALVE_INDEX_BOUNDS,
} from "../../services";
import { ownDeviceSettings } from "../../utils/device-settings-utils";
import {
  Alert,
  Button,
  EmptyState,
  Icon,
  IconButton,
  Input,
  Pane,
  SegmentedControl,
  SettingCategory,
  SettingList,
  SettingRow,
  Slider,
  StatusDot,
  Switch,
  Tabs,
  controlMotion,
  focusRing,
} from "../../ui";
import {
  DevicePowerActionButton,
  LighthouseForceOnConfirmDialog,
  LighthouseForceStateButtons,
  SteamFrameStatusDetailDialog,
  SteamFrameStatusPill,
} from "./DeviceRowControls";
import { LighthouseV1IdWizardModal } from "./LighthouseV1IdWizardModal";
import {
  detectHmdModel,
  deviceDisplayName,
  deviceRoleLabel,
  deviceSerialOf,
  deviceTypeIcon,
  findLiveLighthouseForKnown,
  findLiveOvrForKnown,
  formatBatteryPercent,
  formatLastSeenDate,
  getSteamFrameDetails,
  getSteamFrameRow,
  isSteamFrameSupportedDevice,
  sanitizeTagIdForTest,
  setNextDeviceManagerTab,
  sliderNumber,
  stripHtmlTags,
  type HmdDisplayModel,
  type SteamFramePill,
  type SteamFrameRowAction,
} from "./shared";
import { SteamFramePairingModal } from "./SteamFramePairingModal";
import { SteamFrameUnpairModal } from "./SteamFrameUnpairModal";

export interface DeviceDetailPageProps {
  deviceId?: string;
  onBack?: () => void;
}

const DISCORD_URL = "https://discord.gg/7MqdPJhYxC";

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
          ? BIGSCREEN_BEYOND_BOUNDS.hardwareStops[
              BIGSCREEN_BEYOND_BOUNDS.hardwareStops.length - 1
            ]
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

/** Detailed view for a known VR device matching upstream breadcrumb, sticky device header, HMD display/BSB fan settings, Steam Frame tab, and Lighthouse V1 wizard. */
export function DeviceDetailPage(props: DeviceDetailPageProps) {
  const resolvedDeviceId = computed(() => props.deviceId ?? activeRoute().deviceId ?? null);
  const device = computed<DMKnownDevice | undefined>(() => {
    const id = resolvedDeviceId();
    return id ? getKnownDeviceById(id) : undefined;
  });

  // Tab selection keyed by device id so switching devices defaults to "general" cleanly without an effect write.
  const tabSelection = signal<{ deviceId: string; tab: "general" | "frame" } | null>(null);
  // Inline rename draft keyed by device id.
  const renameDraft = signal<{ deviceId: string; value: string } | null>(null);

  // Modal states
  const forceOnTarget = signal<{ device: DMKnownDevice; lighthouse: LighthouseDevice } | null>(null);
  const v1WizardTarget = signal<LighthouseDevice | null>(null);
  const sfPairingOpen = signal(false);
  const sfUnpairOpen = signal(false);
  const sfStatusDetail = signal<{
    device: DMKnownDevice;
    pill: SteamFramePill;
    action?: SteamFrameRowAction;
  } | null>(null);

  const goBack = () => {
    if (props.onBack) {
      props.onBack();
    } else {
      navigateTo("deviceManager");
    }
  };

  const openTagsTab = () => {
    setNextDeviceManagerTab("tags");
    goBack();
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

  const isSteamFrame = computed(() => {
    const d = device();
    return d ? isSteamFrameSupportedDevice(d) : false;
  });

  const activeTab = computed<"general" | "frame">(() => {
    const d = device();
    if (!d || !isSteamFrame()) return "general";
    const sel = tabSelection();
    return sel && sel.deviceId === d.id ? sel.tab : "general";
  });

  const hmdModel = computed<HmdDisplayModel | null>(() => {
    const d = device();
    if (!d || d.deviceType !== "HMD") return null;
    return detectHmdModel(d);
  });

  const isRenaming = computed(() => {
    const d = device();
    const draft = renameDraft();
    return Boolean(d && draft && draft.deviceId === d.id);
  });

  const startRename = () => {
    const d = device();
    if (!d) return;
    renameDraft.set({ deviceId: d.id, value: deviceDisplayName(d) });
  };

  const saveRename = () => {
    const d = device();
    const draft = renameDraft();
    if (!d || !draft || draft.deviceId !== d.id) return;
    const trimmed = draft.value.trim().slice(0, 32);
    renameDraft.set(null);
    const nextNickname = trimmed === d.defaultName ? "" : trimmed;
    if (nextNickname === (d.nickname ?? "")) return;
    setDeviceNickname(d.id, nextNickname);
  };

  const cancelRename = () => {
    renameDraft.set(null);
  };

  const assignedTags = computed(() => {
    const d = device();
    if (!d) return [];
    return deviceTags().filter((tag) => d.tagIds.includes(tag.id));
  });

  const toggleTag = (tagId: string) => {
    const d = device();
    if (!d) return;
    if (d.tagIds.includes(tagId)) {
      removeTagFromDevice(d.id, tagId);
    } else {
      addTagToDevice(d.id, tagId);
    }
  };

  // Lighthouse V1 identifier mode
  const v1IdentifierMode = computed<"NONE" | "NEEDS_ID" | "HAS_ID">(() => {
    const lh = liveLighthouse();
    if (lh?.deviceType !== "lighthouseV1") return "NONE";
    return deviceNeedsIdentifier(lh) ? "NEEDS_ID" : "HAS_ID";
  });

  const controllableLighthouse = computed(() => {
    const d = device();
    const lh = liveLighthouse();
    return d && !d.disabled && lh ? lh : undefined;
  });

  // Steam Frame derived row & details
  const sfRow = computed(() => {
    const d = device();
    return d ? getSteamFrameRow(d, isObserved()) : null;
  });

  const sfDetails = computed(() => {
    const d = device();
    return d ? getSteamFrameDetails(d, isObserved()) : null;
  });

  const pairedSfDetails = computed(() => {
    const details = sfDetails();
    return details && details.paired ? details : null;
  });

  const unpairedSfDetails = computed(() => {
    const details = sfDetails();
    return details && !details.paired ? details : null;
  });

  const handleSteamFrameAction = (d: DMKnownDevice, action: SteamFrameRowAction) => {
    const pairing = getSteamFramePairingForDevice(d.id);
    switch (action) {
      case "pair":
      case "pairAgain":
        sfPairingOpen.set(true);
        break;
      case "retryUpdate":
        if (pairing) void updateSteamFrameHelper(pairing.id).catch(() => {});
        break;
      case "reinstall":
        if (pairing) void reinstallSteamFrameHelper(pairing).catch(() => {});
        break;
    }
  };

  const handleHeaderFramePill = (d: DMKnownDevice, pill: SteamFramePill) => {
    if (pill.startsUpdate) {
      const pairing = getSteamFramePairingForDevice(d.id);
      if (pairing) void updateSteamFrameHelper(pairing.id).catch(() => {});
      return;
    }
    if (pill.detail) {
      sfStatusDetail.set({ device: d, pill, action: sfRow()?.action });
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
    const own =
      model === "VALVE_INDEX" || model === "BIGSCREEN_BEYOND" || model === "STEAM_FRAME"
        ? ownDeviceSettings(d, model)?.maxBrightness
        : undefined;
    const raw = own ?? bounds.defaultMax;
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
    const own = ownDeviceSettings(d, "OTHER_HMD");
    return {
      hardwareBrightnessOnUnsupportedHmd: Boolean(own?.hardwareBrightnessOnUnsupportedHmd),
      cctControlOnUnsupportedHmd: Boolean(own?.cctControlOnUnsupportedHmd),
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

  const facts = computed<Array<{ label: string; value: string }>>(() => {
    const d = device();
    if (!d) return [];
    const ovr = liveOvr();
    const details = sfDetails();
    const list: Array<{ label: string; value: string }> = [];
    const push = (key: string, val?: string | null) => {
      if (val) list.push({ label: t(`device-manager.detail.facts.${key}`), value: val });
    };
    push("manufacturer", d.manufacturer);
    push("model", d.typeName);
    const storedSerial = d.deviceType === "LIGHTHOUSE" ? d.defaultName : null;
    push("serialNumber", deviceSerialOf(d, ovr, liveLighthouse()) ?? storedSerial);
    push("hardwareRevision", ovr?.hardwareRevision);
    push("dongleId", ovr?.dongleId);
    if (d.deviceType === "LIGHTHOUSE") {
      push("bluetoothAddress", getLighthouseIdForKnownDevice(d));
    }
    push("address", details?.paired ? (details.state?.address ?? details.pairing.address) : null);
    return list;
  });

  const showBattery = computed(() =>
    Boolean(liveOvr() && (liveOvr()!.providesBatteryStatus || liveOvr()!.isCharging))
  );
  const batteryPct = computed(() => formatBatteryPercent(liveOvr()?.battery));
  const isLowBattery = computed(() => showBattery() && !liveOvr()?.isCharging && batteryPct() < 20);
  const roleLabel = computed(() => {
    const d = device();
    return d ? deviceRoleLabel(d, liveOvr()) : null;
  });

  return (
    <Pane
      testID="device-detail-page"
      padded={false}
      titleNode={
        <View class="min-w-0 flex-1 flex-row items-center gap-2">
          <BaseButton
            testID="device-detail-back-btn"
            accessibilityLabel={t("device-manager.title")}
            onPress={goBack}
            class={`rounded-sm px-1 py-0.5 hover:bg-surface-3 active:opacity-80 ${focusRing} ${controlMotion}`}
          >
            <Text class="text-(length:--type-lg) font-normal text-muted-foreground">
              {t("device-manager.title")}
            </Text>
          </BaseButton>
          <If when={device() !== undefined}>
            <Text class="text-(length:--type-lg) text-muted-foreground/60">/</Text>
            <Text class="min-w-0 flex-1 truncate text-(length:--type-lg) font-medium text-foreground">
              {deviceDisplayName(device()!)}
            </Text>
          </If>
        </View>
      }
    >
      <If
        when={device()}
        else={
          <View class="flex-1 p-6">
            <EmptyState
              testID="device-detail-not-found"
              icon="headset"
              title={t("device-manager.title")}
              description={t("device-manager.empty.noDevices")}
              action={
                <Button
                  testID="device-detail-back-empty-btn"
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
          <View class="min-h-0 flex-1">
            {/* Sticky Device Header Bar */}
            <View
              testID="device-detail-header"
              class="shrink-0 flex-row flex-wrap items-center justify-between gap-4 border-b border-surface-3 bg-surface-2 px-6 py-4"
            >
              <View class="min-w-0 flex-1 flex-row items-center gap-4">
                <View class="size-12 shrink-0 items-center justify-center rounded-full bg-surface-1 border border-surface-3">
                  <Icon
                    name={deviceTypeIcon(dev().deviceType)}
                    size={26}
                    mirrored={
                      dev().deviceType === "CONTROLLER" && liveOvr()?.role === "RightHand"
                    }
                    tone={isObserved() ? "primary" : "muted-foreground"}
                  />
                </View>

                <View class="min-w-0 flex-1 gap-1">
                  {/* Inline Click-to-Rename Title */}
                  <If
                    when={isRenaming()}
                    else={
                      <BaseButton
                        testID="device-detail-name-btn"
                        accessibilityLabel={`${t("device-manager.tags.edit")} ${deviceDisplayName(dev())}`}
                        onPress={startRename}
                        class={`self-start flex-row items-center gap-2 rounded-sm px-1 -ml-1 py-0.5 hover:bg-surface-3 active:opacity-80 ${focusRing} ${controlMotion}`}
                      >
                        <Text class="truncate text-(length:--type-lg) font-semibold text-foreground">
                          {deviceDisplayName(dev())}
                        </Text>
                        <Icon name="edit" size={14} mono tone="muted-foreground" />
                      </BaseButton>
                    }
                  >
                    <View class="flex-row items-center gap-1.5">
                      <Input
                        testID="device-detail-nickname-input"
                        size="sm"
                        class="max-w-64"
                        maxLength={32}
                        placeholder={dev().defaultName}
                        value={renameDraft()?.value ?? ""}
                        onChange={(e) =>
                          renameDraft.set({ deviceId: dev().id, value: e.value.slice(0, 32) })
                        }
                        onSubmit={saveRename}
                        onBlur={saveRename}
                      />
                      <IconButton
                        testID="device-detail-nickname-save"
                        icon="check"
                        size="sm"
                        variant="success"
                        accessibilityLabel={t("shared.modals.save")}
                        onPress={saveRename}
                      />
                      <IconButton
                        testID="device-detail-nickname-cancel"
                        icon="close"
                        size="sm"
                        variant="ghost"
                        accessibilityLabel={t("shared.modals.cancel")}
                        onPress={cancelRename}
                      />
                    </View>
                  </If>

                  {/* Subtitle: original · model · role */}
                  <View class="flex-row flex-wrap items-center gap-1.5">
                    <If when={Boolean(dev().nickname)}>
                      <Text class="text-(length:--type-xs) text-muted-foreground">
                        {dev().defaultName}
                      </Text>
                      <Text class="text-(length:--type-xs) text-muted-foreground/60">·</Text>
                    </If>
                    <Text class="text-(length:--type-xs) text-muted-foreground">
                      {dev().typeName}
                    </Text>
                    <If when={roleLabel() !== null}>
                      <Text class="text-(length:--type-xs) text-muted-foreground/60">·</Text>
                      <Text class="text-(length:--type-xs) text-muted-foreground">
                        {roleLabel()!}
                      </Text>
                    </If>
                  </View>

                  {/* Header Status Pill + Assigned Tag Chips */}
                  <If
                    when={
                      Boolean(sfRow()?.badge || sfRow()?.pill || !isObserved()) ||
                      assignedTags().length > 0
                    }
                  >
                    <View class="flex-row flex-wrap items-center gap-1.5 pt-0.5">
                      <If when={sfRow()?.badge !== undefined}>
                        <View class="flex-row items-center gap-1.5 rounded-full bg-surface-1 px-2.5 py-0.5 border border-surface-3">
                          <StatusDot
                            size="sm"
                            status={sfRow()!.badge === "connected" ? "success" : "warning"}
                            pulse={sfRow()!.badge === "connecting"}
                          />
                          <Text class="text-(length:--type-xs) text-foreground">
                            {t(`steamFrame.status.${sfRow()!.badge}`)}
                          </Text>
                        </View>
                      </If>
                      <If when={sfRow()?.pill !== undefined}>
                        <SteamFrameStatusPill
                          testID="device-detail-header-sf-pill"
                          pill={sfRow()!.pill!}
                          onPress={
                            sfRow()!.pill!.detail || sfRow()!.pill!.startsUpdate
                              ? () => handleHeaderFramePill(dev(), sfRow()!.pill!)
                              : undefined
                          }
                        />
                      </If>
                      <If when={!sfRow()?.badge && !sfRow()?.pill && !isObserved()}>
                        <View class="flex-row items-center gap-1.5 rounded-full bg-surface-1 px-2.5 py-0.5 border border-surface-3">
                          <StatusDot size="sm" status="offline" />
                          <Text class="text-(length:--type-xs) text-muted-foreground">
                            {t("device-manager.detail.notConnected")}
                          </Text>
                        </View>
                      </If>
                      <Each of={assignedTags()} key={(tag) => tag.id}>
                        {(tag) => (
                          <View class="flex-row items-center gap-1.5 rounded-full bg-surface-1 px-2 py-0.5 border border-surface-3">
                            <View
                              class="size-2 shrink-0 rounded-full"
                              style={{ backgroundColor: tag().color }} // data-color
                            />
                            <Text class="text-(length:--type-xs) text-foreground">
                              {tag().name}
                            </Text>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>
              </View>

              {/* Header Right Actions: Battery + Lighthouse Force-State + Power */}
              <View class="shrink-0 flex-row items-center gap-2">
                <If when={showBattery()}>
                  <View class="flex-row items-center gap-1 px-1.5">
                    <Text
                      class={`font-mono text-(length:--type-xs) tabular-nums ${
                        isLowBattery() ? "text-destructive font-medium" : "text-muted-foreground"
                      }`}
                    >
                      {`${batteryPct()}%`}
                    </Text>
                    <Icon
                      name={liveOvr()?.isCharging ? "battery" : "battery-level"}
                      size={16}
                      tone={
                        liveOvr()?.isCharging
                          ? "success"
                          : isLowBattery()
                            ? "destructive"
                            : "muted-foreground"
                      }
                    />
                  </View>
                </If>

                <If
                  when={
                    controllableLighthouse() !== undefined && v1IdentifierMode() !== "NEEDS_ID"
                  }
                >
                  <LighthouseForceStateButtons
                    device={dev()}
                    lighthouse={controllableLighthouse()!}
                    onRequestForceOnConfirm={(d, lh) =>
                      forceOnTarget.set({ device: d, lighthouse: lh })
                    }
                    testPrefix="device-detail-lh"
                  />
                </If>

                <DevicePowerActionButton
                  testID="device-detail-power-btn"
                  device={dev()}
                  liveOvr={liveOvr()}
                  liveLighthouse={liveLighthouse()}
                  onOpenV1IdWizard={(lh) => v1WizardTarget.set(lh)}
                />
              </View>
            </View>

            {/* Full-Bleed Steam Frame Tabs */}
            <If when={isSteamFrame()}>
              <View class="shrink-0">
                <Tabs
                  testID="device-detail-tabs"
                  value={activeTab()}
                  onChange={(e) => tabSelection.set({ deviceId: dev().id, tab: e.value })}
                  options={[
                    {
                      value: "general",
                      label: t("device-manager.detail.tabs.general"),
                    },
                    {
                      value: "frame",
                      label: t("device-manager.detail.tabs.steamFrame"),
                    },
                  ]}
                />
              </View>
            </If>

            {/* Scrollable Body */}
            <Scroll class="flex-1 min-h-0" contentClass="w-full items-center">
              <View class="w-full max-w-[960px] mx-auto p-6 gap-5">
                {/* GENERAL TAB */}
                <If when={activeTab() === "general"}>
                  {/* Base Station Section */}
                  <If when={dev().deviceType === "LIGHTHOUSE"}>
                    <SettingCategory title={t("device-manager.detail.sections.baseStation")}>
                      <SettingList testID="device-detail-lighthouse-card">
                        <If when={v1IdentifierMode() !== "NONE"}>
                          <SettingRow
                            title={t("device-manager.config.v1Identifier.title")}
                            description={t("device-manager.config.v1Identifier.description")}
                          >
                            <Button
                              testID="device-detail-v1-id-wizard-btn"
                              variant={v1IdentifierMode() === "NEEDS_ID" ? "primary" : "secondary"}
                              size="sm"
                              label={t(
                                v1IdentifierMode() === "NEEDS_ID"
                                  ? "device-manager.config.v1Identifier.set"
                                  : "device-manager.config.v1Identifier.change"
                              )}
                              onPress={() => {
                                const lh = liveLighthouse();
                                if (lh) v1WizardTarget.set(lh);
                              }}
                            />
                          </SettingRow>
                        </If>
                        <SettingRow
                          title={t("settings.general.lighthousePowerControl.powerOffMode.title")}
                          description={t(
                            "settings.general.lighthousePowerControl.powerOffMode.description"
                          )}
                          globalSetting
                        >
                          <SegmentedControl<LighthouseDevicePowerState>
                            testID="device-detail-lh-power-off-mode"
                            value={
                              appSettings().lighthousePowerOffState === "standby"
                                ? "standby"
                                : "sleep"
                            }
                            onChange={(e) =>
                              updateAppSettings({ lighthousePowerOffState: e.value })
                            }
                            options={[
                              {
                                value: "sleep",
                                label: t(
                                  "settings.general.lighthousePowerControl.powerOffMode.sleep.title"
                                ),
                              },
                              {
                                value: "standby",
                                label: t(
                                  "settings.general.lighthousePowerControl.powerOffMode.standby.title"
                                ),
                              },
                            ]}
                          />
                        </SettingRow>
                      </SettingList>
                    </SettingCategory>
                  </If>

                  {/* Settings Section: Device Tags & Disable */}
                  <SettingCategory title={t("device-manager.detail.sections.settings")}>
                    <SettingList testID="device-detail-info-card">
                      <SettingRow
                        title={t("device-manager.config.tags.title")}
                        description={t("device-manager.config.tags.description")}
                      >
                        <If
                          when={deviceTags().length > 0}
                          else={
                            <View class="flex-row items-center gap-2.5">
                              <Text class="text-(length:--type-xs) text-muted-foreground">
                                {t("device-manager.detail.noTags")}
                              </Text>
                              <Button
                                testID="device-detail-create-tags-btn"
                                variant="secondary"
                                size="sm"
                                label={t("device-manager.detail.createTags")}
                                onPress={openTagsTab}
                              />
                            </View>
                          }
                        >
                          <View class="flex-row flex-wrap items-center justify-end gap-1.5">
                            <Each of={deviceTags()} key={(tag) => tag.id}>
                              {(tag) => {
                                const assigned = () => dev().tagIds.includes(tag().id);
                                return (
                                  <BaseButton
                                    testID={`device-detail-tag-${sanitizeTagIdForTest(tag().id)}`}
                                    accessibilityLabel={tag().name}
                                    onPress={() => toggleTag(tag().id)}
                                    class={`flex-row items-center gap-1.5 rounded-full px-2.5 py-1 border ${
                                      assigned()
                                        ? "bg-surface-3 border-primary/60"
                                        : "bg-surface-0 border-surface-3 hover:bg-surface-2"
                                    } ${focusRing} ${controlMotion}`}
                                  >
                                    <View
                                      class="size-2 shrink-0 rounded-full"
                                      style={{ backgroundColor: tag().color }} // data-color
                                    />
                                    <Text class="text-(length:--type-xs) text-foreground">
                                      {tag().name}
                                    </Text>
                                    <If when={assigned()}>
                                      <Icon name="check" size={11} mono tone="primary" />
                                    </If>
                                  </BaseButton>
                                );
                              }}
                            </Each>
                          </View>
                        </If>
                      </SettingRow>

                      <SettingRow
                        title={t("device-manager.config.disabled.title")}
                        description={t("device-manager.config.disabled.description")}
                      >
                        <Switch
                          testID="device-detail-disable-switch"
                          checked={dev().disabled}
                          accessibilityLabel={t("device-manager.config.disabled.title")}
                          onChange={(e) => setDeviceDisabled(dev().id, e.checked)}
                        />
                      </SettingRow>
                    </SettingList>
                  </SettingCategory>

                  {/* HMD Display Settings (matches upstream hmd-display-settings) */}
                  <If
                    when={
                      dev().deviceType === "HMD" &&
                      (maxBrightnessBounds() !== null || hmdModel() === "OTHER_HMD")
                    }
                  >
                    <SettingCategory title={t("device-manager.detail.sections.display")}>
                      <SettingList testID="device-detail-hmd-display-card">
                        <If when={maxBrightnessBounds() !== null}>
                          <SettingRow
                            title={t("device-manager.config.maxBrightness.title")}
                            description={t("device-manager.config.maxBrightness.description")}
                            onResetDefault={
                              currentMaxBrightness() !== maxBrightnessBounds()!.defaultMax
                                ? () => updateMaxBrightness(maxBrightnessBounds()!.defaultMax)
                                : undefined
                            }
                          >
                            <View class="flex-row items-center gap-2">
                              <Slider
                                testID="device-detail-max-brightness-slider"
                                class="w-40"
                                accessibilityLabel={t("device-manager.config.maxBrightness.title")}
                                value={currentMaxBrightness()}
                                min={maxBrightnessBounds()!.min}
                                max={maxBrightnessBounds()!.max}
                                step={1}
                                tone="overlay-active"
                                onChange={(e) => updateMaxBrightness(sliderNumber(e.value))}
                              />
                              <Text class="w-11 text-right font-mono text-(length:--type-xs) tabular-nums text-foreground">
                                {`${currentMaxBrightness()}%`}
                              </Text>
                            </View>
                          </SettingRow>
                        </If>

                        <If when={hmdModel() === "BIGSCREEN_BEYOND"}>
                          <SettingRow
                            title={t("device-manager.config.beyondSafeBrightness.title")}
                            description={t("device-manager.config.beyondSafeBrightness.description")}
                            experimental
                            globalSetting
                            onResetDefault={
                              appSettings().bigscreenBeyondUnsafeBrightness !==
                              APP_SETTINGS_DEFAULT.bigscreenBeyondUnsafeBrightness
                                ? () =>
                                    updateAppSettings({
                                      bigscreenBeyondUnsafeBrightness:
                                        APP_SETTINGS_DEFAULT.bigscreenBeyondUnsafeBrightness,
                                    })
                                : undefined
                            }
                          >
                            <Switch
                              testID="device-detail-bsb-safe-brightness-switch"
                              checked={!appSettings().bigscreenBeyondUnsafeBrightness}
                              accessibilityLabel={t(
                                "device-manager.config.beyondSafeBrightness.title"
                              )}
                              onChange={(e) =>
                                updateAppSettings({ bigscreenBeyondUnsafeBrightness: !e.checked })
                              }
                            />
                          </SettingRow>
                          <If when={appSettings().bigscreenBeyondUnsafeBrightness}>
                            <View class="px-4 pb-3">
                              <Alert
                                tone="warning"
                                description={t("device-manager.config.beyondSafeBrightness.warning")}
                              />
                            </View>
                          </If>
                        </If>

                        <If when={hmdModel() === "OTHER_HMD"}>
                          <SettingRow
                            title={t("device-manager.config.brightnessOnUnsupportedHmds.title")}
                            description={t(
                              "device-manager.config.brightnessOnUnsupportedHmds.description"
                            )}
                            onResetDefault={
                              otherHmdSettings().hardwareBrightnessOnUnsupportedHmd
                                ? () =>
                                    updateOtherHmdSetting({
                                      hardwareBrightnessOnUnsupportedHmd: false,
                                    })
                                : undefined
                            }
                          >
                            <Switch
                              testID="device-detail-other-hmd-brightness-switch"
                              checked={otherHmdSettings().hardwareBrightnessOnUnsupportedHmd}
                              accessibilityLabel={t(
                                "device-manager.config.brightnessOnUnsupportedHmds.title"
                              )}
                              onChange={(e) =>
                                updateOtherHmdSetting({
                                  hardwareBrightnessOnUnsupportedHmd: e.checked,
                                })
                              }
                            />
                          </SettingRow>
                          <View class="px-4 pb-2">
                            <Alert
                              testID="device-detail-other-hmd-brightness-alert"
                              tone="info"
                              description={stripHtmlTags(
                                t("device-manager.config.brightnessOnUnsupportedHmds.unlistedHmd")
                              )}
                              action={
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  icon="external-link"
                                  label="Discord"
                                  onPress={() => {
                                    void openUrl(DISCORD_URL).catch(() => {});
                                  }}
                                />
                              }
                            />
                          </View>

                          <SettingRow
                            title={t("device-manager.config.cctOnUnsupportedHmds.title")}
                            description={t(
                              "device-manager.config.cctOnUnsupportedHmds.description"
                            )}
                            onResetDefault={
                              otherHmdSettings().cctControlOnUnsupportedHmd
                                ? () => updateOtherHmdSetting({ cctControlOnUnsupportedHmd: false })
                                : undefined
                            }
                          >
                            <Switch
                              testID="device-detail-other-hmd-cct-switch"
                              checked={otherHmdSettings().cctControlOnUnsupportedHmd}
                              accessibilityLabel={t(
                                "device-manager.config.cctOnUnsupportedHmds.title"
                              )}
                              onChange={(e) =>
                                updateOtherHmdSetting({ cctControlOnUnsupportedHmd: e.checked })
                              }
                            />
                          </SettingRow>
                          <View class="px-4 pb-3">
                            <Alert
                              testID="device-detail-other-hmd-cct-alert"
                              tone="info"
                              description={stripHtmlTags(
                                t("device-manager.config.cctOnUnsupportedHmds.unlistedHmd")
                              )}
                              action={
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  icon="external-link"
                                  label="Discord"
                                  onPress={() => {
                                    void openUrl(DISCORD_URL).catch(() => {});
                                  }}
                                />
                              }
                            />
                          </View>
                        </If>
                      </SettingList>
                    </SettingCategory>
                  </If>

                  {/* Bigscreen Beyond Global Fan Safety Settings (matches upstream beyond-fan-settings) */}
                  <If when={dev().deviceType === "HMD" && hmdModel() === "BIGSCREEN_BEYOND"}>
                    <SettingCategory title={t("device-manager.detail.sections.fan")}>
                      <SettingList testID="device-detail-bsb-fan-settings">
                        <SettingRow
                          title={t("device-manager.config.beyondSafeFanSpeed.title")}
                          description={t("device-manager.config.beyondSafeFanSpeed.description")}
                          experimental
                          globalSetting
                          onResetDefault={
                            appSettings().bigscreenBeyondAllowUnsafeFanSpeed !==
                            APP_SETTINGS_DEFAULT.bigscreenBeyondAllowUnsafeFanSpeed
                              ? () =>
                                  updateAppSettings({
                                    bigscreenBeyondAllowUnsafeFanSpeed:
                                      APP_SETTINGS_DEFAULT.bigscreenBeyondAllowUnsafeFanSpeed,
                                  })
                              : undefined
                          }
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
                        <If when={appSettings().bigscreenBeyondAllowUnsafeFanSpeed}>
                          <View class="px-4 pb-2">
                            <Alert
                              tone="warning"
                              description={t("device-manager.config.beyondSafeFanSpeed.warning")}
                            />
                          </View>
                        </If>

                        <SettingRow
                          title={t("device-manager.config.beyondFanSafety.title")}
                          description={t("device-manager.config.beyondFanSafety.description")}
                          experimental
                          globalSetting
                          onResetDefault={
                            appSettings().bigscreenBeyondBrightnessFanSafety !==
                            APP_SETTINGS_DEFAULT.bigscreenBeyondBrightnessFanSafety
                              ? () =>
                                  updateAppSettings({
                                    bigscreenBeyondBrightnessFanSafety:
                                      APP_SETTINGS_DEFAULT.bigscreenBeyondBrightnessFanSafety,
                                  })
                              : undefined
                          }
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
                        <If when={!appSettings().bigscreenBeyondBrightnessFanSafety}>
                          <View class="px-4 pb-3">
                            <Alert
                              tone="warning"
                              description={t("device-manager.config.beyondFanSafety.warning")}
                            />
                          </View>
                        </If>
                      </SettingList>
                    </SettingCategory>
                  </If>

                  {/* Details Section (with Last Seen row) */}
                  <SettingCategory title={t("device-manager.detail.sections.details")}>
                    <SettingList testID="device-detail-facts-list">
                      <Each of={facts()} key={(f) => f.label}>
                        {(fact) => (
                          <SettingRow compact title={fact().label}>
                            <Text class="font-mono text-(length:--type-xs) text-muted-foreground">
                              {fact().value}
                            </Text>
                          </SettingRow>
                        )}
                      </Each>
                      <SettingRow
                        testID="device-detail-last-seen-row"
                        compact
                        title={t("device-manager.detail.facts.lastSeen")}
                      >
                        <Text class="font-mono text-(length:--type-xs) text-muted-foreground">
                          {isObserved()
                            ? t("device-manager.detail.facts.now")
                            : formatLastSeenDate(dev().lastSeen)}
                        </Text>
                      </SettingRow>
                    </SettingList>
                  </SettingCategory>
                </If>

                {/* STEAM FRAME TAB */}
                <If when={activeTab() === "frame" && sfDetails() !== null}>
                  <If
                    when={pairedSfDetails() !== null}
                    else={
                      <View
                        testID="device-detail-sf-pair-card"
                        class="flex-row flex-wrap items-center gap-4 rounded-(--radius) bg-surface-1 p-5"
                      >
                        <View class="size-11 shrink-0 items-center justify-center rounded-full bg-surface-2">
                          <Icon name="link" size={22} tone="primary" />
                        </View>
                        <View class="min-w-0 flex-1 gap-1">
                          <Text role="header" class="text-(length:--type-lg) font-normal text-foreground">
                            {t("steamFrame.invitation.title")}
                          </Text>
                          <Text class="text-(length:--type-sm) text-muted-foreground">
                            {t("steamFrame.invitation.body")}
                          </Text>
                          <If when={unpairedSfDetails() !== null && !unpairedSfDetails()!.canPair}>
                            <Text class="pt-1 text-(length:--type-xs) text-muted-foreground">
                              {t("device-manager.detail.pairNeedsSteamVR")}
                            </Text>
                          </If>
                        </View>
                        <If when={unpairedSfDetails() !== null && unpairedSfDetails()!.canPair}>
                          <Button
                            testID="device-detail-sf-pair-this-btn"
                            variant="primary"
                            label={t("steamFrame.actions.pairThis")}
                            onPress={() => sfPairingOpen.set(true)}
                          />
                        </If>
                      </View>
                    }
                  >
                    <View class="gap-5" testID="device-detail-steam-frame-paired">
                      {/* Helper Category */}
                      <SettingCategory title={t("steamFrame.details.helper")}>
                        <If
                          when={
                            pairedSfDetails() !== null &&
                            (pairedSfDetails()!.canUpdate || pairedSfDetails()!.updating)
                          }
                        >
                          <Alert
                            testID="device-detail-sf-update-alert"
                            tone="info"
                            description={t("device-manager.detail.helperUpdateAvailable")}
                            action={
                              <Button
                                testID="device-detail-sf-update-helper-btn"
                                variant="secondary"
                                size="sm"
                                disabled={
                                  pairedSfDetails() !== null &&
                                  (pairedSfDetails()!.updating || pairedSfDetails()!.repairing)
                                }
                                label={t(
                                  pairedSfDetails() !== null && pairedSfDetails()!.updating
                                    ? "steamFrame.details.updating"
                                    : "steamFrame.actions.update"
                                )}
                                onPress={() => {
                                  const pairing = getSteamFramePairingForDevice(dev().id);
                                  if (pairing) {
                                    void updateSteamFrameHelper(pairing.id).catch(() => {});
                                  }
                                }}
                              />
                            }
                          />
                        </If>

                        <SettingList>
                          <SettingRow
                            title={
                              pairedSfDetails()?.version
                                ? t("steamFrame.details.version", {
                                    version: pairedSfDetails()!.version!,
                                  })
                                : t("steamFrame.details.versionUnknown")
                            }
                          >
                            <If when={Boolean(pairedSfDetails()?.upToDate)}>
                              <Text class="text-(length:--type-xs) text-muted-foreground">
                                {t("steamFrame.details.upToDate")}
                              </Text>
                            </If>
                          </SettingRow>

                          <If when={Boolean(pairedSfDetails()?.pairAgain)}>
                            <SettingRow
                              title={t("steamFrame.statusDetail.notRecognized.title")}
                              description={t("steamFrame.statusDetail.notRecognized.body")}
                            >
                              <Button
                                testID="device-detail-sf-pair-again-btn"
                                variant="primary"
                                size="sm"
                                label={t("steamFrame.actions.pairAgain")}
                                onPress={() => sfPairingOpen.set(true)}
                              />
                            </SettingRow>
                          </If>

                          <If
                            when={
                              pairedSfDetails() !== null &&
                              !pairedSfDetails()!.pairAgain &&
                              pairedSfDetails()!.canRepair
                            }
                          >
                            <SettingRow
                              title={t("steamFrame.details.repair")}
                              description={t("steamFrame.details.repairDescription")}
                            >
                              <Button
                                testID="device-detail-sf-repair-helper-btn"
                                variant="secondary"
                                size="sm"
                                loading={Boolean(pairedSfDetails()?.repairing)}
                                disabled={Boolean(
                                  pairedSfDetails()?.repairing || pairedSfDetails()?.updating
                                )}
                                label={t(
                                  pairedSfDetails()?.repairing
                                    ? "steamFrame.details.repairing"
                                    : "steamFrame.actions.repair"
                                )}
                                onPress={() => {
                                  const pairing = getSteamFramePairingForDevice(dev().id);
                                  if (pairing) {
                                    void reinstallSteamFrameHelper(pairing, true).catch(() => {});
                                  }
                                }}
                              />
                            </SettingRow>
                          </If>
                        </SettingList>
                      </SettingCategory>

                      {/* Pairing Category */}
                      <SettingCategory title={t("steamFrame.details.pairing")}>
                        <SettingList>
                          <SettingRow
                            title={t("steamFrame.details.pairing")}
                            description={t("steamFrame.details.pairingDescription")}
                          >
                            <Button
                              testID="device-detail-sf-unpair-btn"
                              variant="destructive"
                              size="sm"
                              label={t(
                                pairedSfDetails()?.removedOnHeadset
                                  ? "steamFrame.actions.forget"
                                  : "steamFrame.actions.unpair"
                              )}
                              onPress={() => sfUnpairOpen.set(true)}
                            />
                          </SettingRow>
                        </SettingList>
                      </SettingCategory>
                    </View>
                  </If>
                </If>
              </View>
            </Scroll>

            {/* Modals */}
            <LighthouseForceOnConfirmDialog
              target={forceOnTarget()}
              onClose={() => forceOnTarget.set(null)}
            />

            <LighthouseV1IdWizardModal
              device={v1WizardTarget()}
              onClose={() => v1WizardTarget.set(null)}
            />

            <SteamFrameStatusDetailDialog
              detail={sfStatusDetail()}
              onAction={handleSteamFrameAction}
              onClose={() => sfStatusDetail.set(null)}
            />

            <SteamFramePairingModal
              device={sfPairingOpen() ? dev() : null}
              onClose={() => sfPairingOpen.set(false)}
            />

            <SteamFrameUnpairModal
              open={sfUnpairOpen()}
              deviceId={dev().id}
              removedOnHeadset={Boolean(pairedSfDetails()?.removedOnHeadset)}
              onClose={() => sfUnpairOpen.set(false)}
            />
          </View>
        )}
      </If>
    </Pane>
  );
}
