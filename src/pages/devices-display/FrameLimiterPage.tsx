import { cleanup, computed, effect, Image, openUrl, signal, Text, untracked, View, type ImageAsset } from "nsh";
import { Button as BaseButton } from "nsh/base";
import cvrIcon from "../../../assets/images/cvr_icon.png";
import resoniteIcon from "../../../assets/images/resonite_icon.png";
import steamIcon from "../../../assets/images/steam_icon.png";
import vrcIcon from "../../../assets/images/vrc_icon.png";
import { t } from "../../i18n";
import {
  FrameLimiterPresets,
  RtssFrameLimiterPresets,
  type FrameLimitAutomationsAppConfig,
  type FrameLimitConfigOption,
  type RtssFrameLimitValue,
  type RtssFrameLimiterAppConfig,
  type RtssStatus,
} from "../../models";
import {
  activeFrameLimits,
  activeRtssFrameLimits,
  automationConfigs,
  displayRtssProfileLabel,
  elevatedSidecarActive,
  elevatedSidecarOperation,
  enableElevatedFeatures,
  ensureGpuSidecar,
  isValidRtssProfileName,
  mainWindowOpen,
  openvrDevices,
  openvrStatus,
  refreshActiveRtssFrameLimits,
  refreshRtssStatus,
  resetRtssAutoStartLatch,
  retainGpuSidecar,
  RTSS_ERROR_STATUSES,
  rtssChecking,
  rtssStarting,
  rtssStatusInfo,
  rtssVerifiedPath,
  setFrameLimitForAppId,
  setRtssFrameLimitForProfile,
  setRtssInstallPath,
  showToast,
  startRtss,
  updateAutomationConfig,
  watchActiveFrameLimits,
  watchActiveRtssFrameLimits,
} from "../../services";
import { surfaceUi } from "../../services/surface-ui";
import {
  Accordion,
  AccordionItem,
  Alert,
  Button,
  Checkbox,
  Dialog,
  Divider,
  Field,
  FrameLimiterSelector,
  Input,
  NumberInput,
  Pane,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Spinner,
  Switch,
  Tabs,
  focusRing,
  type AlertTone,
} from "../../ui";
import { stripHtmlTags } from "./shared";

type FrameLimiterTab = "STEAMVR" | "RTSS";
type FrameLimitEventField = "onSleepEnable" | "onSleepDisable" | "onSleepPreparation";

const FRAME_LIMIT_EVENT_FIELDS: readonly FrameLimitEventField[] = [
  "onSleepEnable",
  "onSleepDisable",
  "onSleepPreparation",
];

const RTSS_QUICK_FPS = [0, 10, 15, 20, 30, 45, 60] as const;

const RTSS_DEFAULT_EVENT_FPS: Record<FrameLimitEventField, number> = {
  onSleepEnable: 15,
  onSleepDisable: 0,
  onSleepPreparation: 30,
};

const APP_ICONS: Record<number, ImageAsset> = {
  438100: vrcIcon,
  2519830: resoniteIcon,
  661130: cvrIcon,
};

const DISCORD_URL = "https://discord.gg/7MqdPJhYxC";
const RTSS_DOWNLOAD_URL =
  "https://www.guru3d.com/files-details/rtss-rivatuner-statistics-server-download.html";

function appIconForId(appId?: number): ImageAsset {
  return appId !== undefined ? (APP_ICONS[appId] ?? steamIcon) : steamIcon;
}

function rtssProfileKey(profile: string): string {
  return profile ? profile.replace(/[^A-Za-z0-9._-]/g, "_") : "global";
}

function rtssStatusTone(status: RtssStatus, checking: boolean, starting: boolean): AlertTone {
  if (checking || starting) return "info";
  if (status === "Ready") return "success";
  if (status === "NotRunning" || status === "NotFound") return "warning";
  return "destructive";
}

function rtssStatusDescription(
  status: RtssStatus,
  resolvedPath: string,
  checking: boolean,
  starting: boolean
): string {
  if (starting) return t("frame-limiter.rtss.status.Starting");
  if (checking) return t("frame-limiter.rtss.status.Checking");
  switch (status) {
    case "Ready":
      return t("frame-limiter.rtss.status.Ready", { path: resolvedPath || "RTSS" });
    case "NotRunning":
      return t("frame-limiter.rtss.status.NotRunning");
    case "NotFound":
      return t("frame-limiter.rtss.status.NotFound");
    case "InvalidExecutable":
      return t("frame-limiter.rtss.status.InvalidExecutable");
    case "InvalidSignature":
      return t("frame-limiter.rtss.status.InvalidSignature");
    case "InvalidProfile":
      return t("frame-limiter.rtss.status.InvalidProfile");
    case "SidecarUnavailable":
      return t("frame-limiter.rtss.status.SidecarUnavailable");
    default:
      return t("frame-limiter.rtss.status.UnknownError");
  }
}

let viewers = 0;
let stopPolling: () => void;

function watchFrameLimits() {
  if (++viewers === 1) stopPolling = watchActiveFrameLimits();
  return () => {
    if (--viewers === 0) stopPolling();
  };
}

let rtssViewers = 0;
let stopRtssPolling: () => void;

function watchRtssLimits() {
  if (++rtssViewers === 1) stopRtssPolling = watchActiveRtssFrameLimits();
  return () => {
    if (--rtssViewers === 0) stopRtssPolling();
  };
}

/** Frame limiter automation page with SteamVR per-app and RTSS software limiting tabs. */
export function FrameLimiterPage() {
  const ui = surfaceUi();
  const visible = () => ui.vr || mainWindowOpen();
  const activeTab = signal<FrameLimiterTab>(
    automationConfigs().RTSS_FRAME_LIMITER.enabled &&
      automationConfigs().FRAME_LIMIT_AUTOMATIONS.configs.length === 0
      ? "RTSS"
      : "STEAMVR"
  );

  // SteamVR add-app modal state
  const addModalOpen = signal(false);
  const customAppId = signal<number | null>(null);
  const customAppLabel = signal("");
  const customError = signal<string | null>(null);

  // RTSS add-app modal, path draft, and debounced live FPS input state
  const rtssAddModalOpen = signal(false);
  const rtssCustomProfile = signal("");
  const rtssCustomLabel = signal("");
  const rtssCustomError = signal<string | null>(null);
  const rtssPathDraft = signal(automationConfigs().RTSS_FRAME_LIMITER.installPath);
  const liveFpsDrafts = signal<Record<string, number | null | undefined>>({});
  let rtssPathDebounce: ReturnType<typeof setTimeout> | null = null;
  const liveFpsTimers = new Map<string, ReturnType<typeof setTimeout>>();

  cleanup(() => {
    if (rtssPathDebounce !== null) {
      clearTimeout(rtssPathDebounce);
      rtssPathDebounce = null;
    }
    for (const timer of liveFpsTimers.values()) {
      clearTimeout(timer);
    }
    liveFpsTimers.clear();
  });

  const frameLimitConfig = computed(() => automationConfigs().FRAME_LIMIT_AUTOMATIONS);
  const rtssConfig = computed(() => automationConfigs().RTSS_FRAME_LIMITER);
  const rtssEnabled = computed(() => rtssConfig().enabled);
  const rtssSavedInstallPath = computed(() => rtssConfig().installPath);

  effect(() => {
    if (
      !visible() ||
      activeTab() !== "STEAMVR" ||
      openvrStatus() !== "INITIALIZED" ||
      !frameLimitConfig().configs.length
    ) {
      return;
    }
    return untracked(watchFrameLimits);
  });

  effect(() => {
    if (!visible() || activeTab() !== "RTSS" || !rtssEnabled()) return;
    cleanup(retainGpuSidecar());
    void ensureGpuSidecar();
  });

  effect(() => {
    if (!visible() || activeTab() !== "RTSS" || !rtssEnabled() || !elevatedSidecarActive()) {
      return;
    }
    return untracked(watchRtssLimits);
  });

  const hmdHz = computed<number | undefined>(() => {
    const hmd = openvrDevices().find((d) => d.class === "HMD" && d.isConnected);
    return hmd?.displayFrequency && hmd.displayFrequency > 0 ? hmd.displayFrequency : undefined;
  });

  const rtssTabHasWarning = computed(() => {
    if (!rtssEnabled()) return false;
    if (!elevatedSidecarActive()) return true;
    return RTSS_ERROR_STATUSES.includes(rtssStatusInfo().status);
  });

  const requestAdministrator = async () => {
    const result = await enableElevatedFeatures();
    if (result.result !== "ok") {
      showToast(t("settings.general.adminPrivileges.dialogs.enableFailed.title"), {
        description: t(`settings.general.adminPrivileges.errors.${result.result}`),
        tone: "destructive",
        timeout: 6000,
      });
    } else if (rtssEnabled()) {
      void refreshRtssStatus(rtssPathDraft());
    }
  };

  const scheduleRtssPathValidation = (nextPath: string) => {
    rtssPathDraft.set(nextPath);
    if (rtssPathDebounce !== null) clearTimeout(rtssPathDebounce);
    rtssPathDebounce = setTimeout(() => {
      rtssPathDebounce = null;
      if (activeTab() === "RTSS" && rtssEnabled() && elevatedSidecarActive()) {
        void setRtssInstallPath(nextPath, true);
      } else {
        updateAutomationConfig("RTSS_FRAME_LIMITER", { installPath: nextPath });
      }
    }, 500);
  };

  const verifyRtssNow = (path: string) => {
    if (rtssPathDebounce !== null) {
      clearTimeout(rtssPathDebounce);
      rtssPathDebounce = null;
    }
    rtssPathDraft.set(path);
    void setRtssInstallPath(path, true);
  };

  const commitLiveRtssFps = (profile: string, fps: number) => {
    const existingTimer = liveFpsTimers.get(profile);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
      liveFpsTimers.delete(profile);
    }
    liveFpsDrafts.update((prev) => {
      if (!(profile in prev)) return prev;
      const next = { ...prev };
      delete next[profile];
      return next;
    });
    void setRtssFrameLimitForProfile(profile, fps);
  };

  const scheduleLiveRtssFps = (profile: string, value: number | null) => {
    liveFpsDrafts.update((prev) => ({ ...prev, [profile]: value }));
    const existingTimer = liveFpsTimers.get(profile);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
      liveFpsTimers.delete(profile);
    }
    if (value === null || !Number.isFinite(value)) return;
    const clamped = Math.max(0, Math.min(1000, Math.floor(value)));
    const timer = setTimeout(() => {
      liveFpsTimers.delete(profile);
      commitLiveRtssFps(profile, clamped);
    }, 450);
    liveFpsTimers.set(profile, timer);
  };

  const openAddModal = () => {
    customAppId.set(null);
    customAppLabel.set("");
    customError.set(null);
    addModalOpen.set(true);
  };

  const openRtssAddModal = () => {
    rtssCustomProfile.set("");
    rtssCustomLabel.set("");
    rtssCustomError.set(null);
    rtssAddModalOpen.set(true);
  };

  const addLimiterEntry = (appId: number, appLabel: string) => {
    const existing = frameLimitConfig().configs;
    if (existing.some((c) => c.appId === appId)) {
      addModalOpen.set(false);
      return;
    }
    const entry: FrameLimitAutomationsAppConfig = {
      appId,
      appLabel,
      onSleepEnable: "DISABLED",
      onSleepDisable: "DISABLED",
      onSleepPreparation: "DISABLED",
    };
    updateAutomationConfig("FRAME_LIMIT_AUTOMATIONS", {
      enabled: true,
      configs: [...existing, entry],
    });
    addModalOpen.set(false);
  };

  const addRtssLimiterEntry = (profile: string, appLabel: string, appId?: number) => {
    const normalized = profile.trim();
    const existing = rtssConfig().configs;
    if (existing.some((c) => c.profile.toLowerCase() === normalized.toLowerCase())) {
      rtssAddModalOpen.set(false);
      return;
    }
    const entry: RtssFrameLimiterAppConfig = {
      profile: normalized,
      appLabel,
      appId,
      onSleepEnable: null,
      onSleepDisable: null,
      onSleepPreparation: null,
    };
    updateAutomationConfig("RTSS_FRAME_LIMITER", {
      configs: [...existing, entry],
    });
    if (
      elevatedSidecarActive() &&
      (rtssStatusInfo().status === "Ready" || rtssStatusInfo().status === "NotRunning")
    ) {
      void refreshActiveRtssFrameLimits();
    }
    rtssAddModalOpen.set(false);
  };

  const addCustomRtssApplication = () => {
    const profile = rtssCustomProfile().trim();
    const label = rtssCustomLabel().trim() || profile;
    if (
      !profile ||
      !isValidRtssProfileName(profile) ||
      rtssConfig().configs.some((c) => c.profile.toLowerCase() === profile.toLowerCase())
    ) {
      rtssCustomError.set(t("frame-limiter.rtss.addModal.invalidProfile"));
      return;
    }
    addRtssLimiterEntry(profile, label);
  };

  const removeRtssLimiter = (profile: string) => {
    updateAutomationConfig("RTSS_FRAME_LIMITER", {
      configs: rtssConfig().configs.filter((c) => c.profile !== profile),
    });
  };

  const setRtssEventLimit = (
    profile: string,
    value: RtssFrameLimitValue,
    field: FrameLimitEventField
  ) => {
    const clamped =
      value === null ? null : Math.max(0, Math.min(1000, Math.floor(value)));
    updateAutomationConfig("RTSS_FRAME_LIMITER", {
      configs: rtssConfig().configs.map((entry) =>
        entry.profile === profile ? { ...entry, [field]: clamped } : entry
      ),
    });
  };

  const toggleRtssEventLimit = (profile: string, field: FrameLimitEventField) => {
    const entry = rtssConfig().configs.find((c) => c.profile === profile);
    if (!entry) return;
    const next: RtssFrameLimitValue =
      entry[field] === null ? RTSS_DEFAULT_EVENT_FPS[field] : null;
    setRtssEventLimit(profile, next, field);
  };

  const addCustomApplication = () => {
    const appId = customAppId();
    const label = customAppLabel().trim();
    if (appId === null || !Number.isInteger(appId) || appId <= 0 || !label) {
      customError.set(t("frame-limiter.add-application-modal.instruction"));
      return;
    }
    if (frameLimitConfig().configs.some((c) => c.appId === appId)) {
      customError.set(t("frame-limiter.add-application-modal.instruction"));
      return;
    }
    addLimiterEntry(appId, label);
  };

  const removeLimiter = (appId: number) => {
    const nextConfigs = frameLimitConfig().configs.filter((c) => c.appId !== appId);
    updateAutomationConfig("FRAME_LIMIT_AUTOMATIONS", {
      configs: nextConfigs,
    });
  };

  const setEventFrameLimit = (
    appId: number,
    value: FrameLimitConfigOption,
    field: FrameLimitEventField
  ) => {
    const nextConfigs = frameLimitConfig().configs.map((entry) => {
      if (entry.appId !== appId) return entry;
      const nextValue: FrameLimitConfigOption = entry[field] === value ? "DISABLED" : value;
      return { ...entry, [field]: nextValue };
    });
    updateAutomationConfig("FRAME_LIMIT_AUTOMATIONS", {
      enabled: true,
      configs: nextConfigs,
    });
  };

  const toggleEventFrameLimit = (appId: number, field: FrameLimitEventField) => {
    const entry = frameLimitConfig().configs.find((c) => c.appId === appId);
    if (!entry) return;
    const nextValue: FrameLimitConfigOption = entry[field] === "DISABLED" ? 1 : "DISABLED";
    setEventFrameLimit(appId, nextValue, field);
  };

  return (
    <Pane
      title={t("frame-limiter.title")}
      scrollable
      testID="frame-limiter-page"
      tabs={
        <Tabs
          testID="frame-limiter-tabs"
          showIcons
          value={activeTab()}
          onChange={(e) => activeTab.set(e.value)}
          options={[
            {
              value: "STEAMVR",
              label: t("frame-limiter.tabs.steamvr"),
            },
            {
              value: "RTSS",
              label: t("frame-limiter.tabs.rtss"),
              icon: rtssTabHasWarning() ? "exclamation-circle" : undefined,
            },
          ]}
        />
      }
    >
      <If when={activeTab() === "STEAMVR"}>
        <View testID="frame-limiter-steamvr-tab" class="gap-5">
          <Text class="text-(length:--type-sm) text-muted-foreground">
            {t("frame-limiter.description")}
          </Text>

          <If when={openvrStatus() !== "INITIALIZED"}>
            <Alert
              testID="frame-limiter-steamvr-alert"
              tone="warning"
              description={t("frame-limiter.steamvrRequired")}
            />
          </If>

          <SettingCategory
            title={t("frame-limiter.frameLimits")}
            headerEnd={
              <Button
                testID="frame-limiter-add-btn"
                variant="primary"
                size="sm"
                icon="add"
                label={t("frame-limiter.addLimiter")}
                onPress={openAddModal}
              />
            }
          >
            <If
              when={frameLimitConfig().configs.length > 0}
              else={
                <View
                  testID="frame-limiter-empty"
                  class="items-center justify-center rounded-(--radius) bg-surface-1 px-6 py-8"
                >
                  <Text class="text-center text-(length:--type-sm) text-muted-foreground">
                    {t("frame-limiter.noLimits")}
                  </Text>
                </View>
              }
            >
              <View class="gap-4">
                <Each of={frameLimitConfig().configs} key={(app) => app.appId}>
                  {(app) => {
                    const liveLimit = () => activeFrameLimits()[app().appId] ?? undefined;
                    const steamVrOffline = () => openvrStatus() !== "INITIALIZED";

                    return (
                      <SettingList testID={`frame-limiter-app-card-${app().appId}`}>
                        {/* Top app row: icon, title + Remove link, live FrameLimiterSelector */}
                        <View class="flex-row flex-wrap items-center justify-between gap-3 px-4 py-2.5">
                          <View class="min-w-0 flex-1 flex-row items-center gap-3">
                            <Image
                              src={appIconForId(app().appId)}
                              class="shrink-0 rounded-(--radius)"
                              style={{ width: 38, height: 38 }}
                              accessibilityLabel={app().appLabel}
                            />
                            <View class="min-w-0 flex-1 gap-0.5">
                              <Text class="truncate text-(length:--type-base) font-medium text-foreground">
                                {app().appLabel}
                              </Text>
                              <BaseButton
                                testID={`frame-limiter-remove-${app().appId}`}
                                accessibilityLabel={`${t("frame-limiter.removeLimiter")} ${app().appLabel}`}
                                onPress={() => removeLimiter(app().appId)}
                                class={`self-start rounded-sm hover:opacity-85 active:opacity-70 ${focusRing}`}
                              >
                                <Text class="text-(length:--type-xs) font-medium text-destructive">
                                  {t("frame-limiter.removeLimiter")}
                                </Text>
                              </BaseButton>
                            </View>
                          </View>

                          <FrameLimiterSelector
                            testID={`frame-limiter-direct-${app().appId}`}
                            activeValue={liveLimit()}
                            displayFrequency={hmdHz()}
                            disabled={steamVrOffline()}
                            disabledOverlayMessage={t("frame-limiter.directControlRequiresSteamVR")}
                            onSelect={(val) => {
                              void setFrameLimitForAppId(app().appId, val).catch(() => {});
                            }}
                          />
                        </View>

                        {/* Indented event trigger rows */}
                        <SettingRowGroup class="mb-2">
                          <Each of={FRAME_LIMIT_EVENT_FIELDS} key={(field) => field}>
                            {(field) => {
                              const configured = () => app()[field()];
                              return (
                                <View
                                  testID={`frame-limiter-row-${field()}-${app().appId}`}
                                  class="flex-row flex-wrap items-center justify-between gap-3 px-4 py-1.5"
                                >
                                  <View class="min-w-0 flex-1">
                                    <Checkbox
                                      testID={`frame-limiter-toggle-${field()}-${app().appId}`}
                                      size="sm"
                                      checked={configured() !== "DISABLED"}
                                      label={t(`frame-limiter.${field()}`)}
                                      accessibilityLabel={`${app().appLabel} ${t(`frame-limiter.${field()}`)}`}
                                      onChange={() => toggleEventFrameLimit(app().appId, field())}
                                    />
                                  </View>
                                  <FrameLimiterSelector
                                    testID={`frame-limiter-${field()}-${app().appId}`}
                                    configuredValue={configured()}
                                    displayFrequency={hmdHz()}
                                    onSelect={(val) => setEventFrameLimit(app().appId, val, field())}
                                  />
                                </View>
                              );
                            }}
                          </Each>
                        </SettingRowGroup>
                      </SettingList>
                    );
                  }}
                </Each>
              </View>
            </If>
          </SettingCategory>

          <Alert
            testID="frame-limiter-hardware-info"
            tone="info"
            description={t("frame-limiter.supportedHardwareWarning")}
          />
        </View>
      </If>

      <If when={activeTab() === "RTSS"}>
        <View testID="frame-limiter-rtss-tab" class="gap-5">
          <Text class="text-(length:--type-sm) text-muted-foreground">
            {t("frame-limiter.rtss.description")}
          </Text>

          <SettingList>
            <SettingRow
              title={t("frame-limiter.rtss.enableTitle")}
              description={t("frame-limiter.rtss.enableDescription")}
            >
              <Switch
                testID="rtss-enable-switch"
                accessibilityLabel={t("frame-limiter.rtss.enableTitle")}
                checked={rtssConfig().enabled}
                onChange={(e) => {
                  if (e.checked) resetRtssAutoStartLatch();
                  updateAutomationConfig("RTSS_FRAME_LIMITER", { enabled: e.checked });
                }}
              />
            </SettingRow>
          </SettingList>

          <If when={rtssConfig().enabled && !elevatedSidecarActive()}>
            <Alert
              testID="rtss-no-sidecar-alert"
              tone="warning"
              icon="warning"
              description={t("frame-limiter.rtss.noSidecar")}
              action={
                <Button
                  testID="rtss-enable-elevated-btn"
                  variant="primary"
                  size="sm"
                  icon="shield"
                  loading={elevatedSidecarOperation() === "enabling"}
                  disabled={elevatedSidecarOperation() !== "idle"}
                  label={t("gpu-automations.requestAdministrator")}
                  onPress={() => void requestAdministrator()}
                />
              }
            />
          </If>

          <If when={rtssConfig().enabled && elevatedSidecarActive()}>
            <SettingCategory title={t("frame-limiter.rtss.configuration")}>
              <SettingList>
                <SettingRow
                  title={t("frame-limiter.rtss.pathTitle")}
                  description={t("frame-limiter.rtss.pathDescription")}
                  onResetDefault={
                    rtssPathDraft() !== "" || rtssSavedInstallPath() !== ""
                      ? () => verifyRtssNow("")
                      : undefined
                  }
                  bottom={
                    <View class="gap-3">
                      <View class="flex-row items-center gap-2">
                        <View class="min-w-0 flex-1">
                          <Input
                            testID="rtss-path-input"
                            accessibilityLabel={t("frame-limiter.rtss.pathTitle")}
                            leadingIcon="folder"
                            placeholder={t("frame-limiter.rtss.pathPlaceholder")}
                            value={rtssPathDraft()}
                            onChange={(e) => scheduleRtssPathValidation(e.value)}
                            onSubmit={() => verifyRtssNow(rtssPathDraft())}
                          />
                        </View>
                        <Button
                          testID="rtss-verify-btn"
                          variant="outline"
                          size="md"
                          icon="refresh"
                          loading={rtssChecking()}
                          label={t("shared.modals.refresh")}
                          onPress={() => verifyRtssNow(rtssPathDraft())}
                        />
                      </View>

                      <If when={rtssChecking() || rtssStarting() || rtssStatusInfo().status !== "Unknown"}>
                        <Alert
                          testID="rtss-status-alert"
                          tone={rtssStatusTone(
                            rtssStatusInfo().status,
                            rtssChecking(),
                            rtssStarting()
                          )}
                          description={rtssStatusDescription(
                            rtssStatusInfo().status,
                            rtssStatusInfo().resolvedPath,
                            rtssChecking(),
                            rtssStarting()
                          )}
                          action={
                            <If
                              when={rtssChecking() || rtssStarting()}
                              else={
                                <If when={rtssStatusInfo().status === "NotRunning"}>
                                  <Button
                                    testID="rtss-launch-btn"
                                    variant="primary"
                                    size="sm"
                                    icon="play"
                                    label={t("frame-limiter.rtss.launchRtss")}
                                    onPress={() => void startRtss(rtssPathDraft())}
                                  />
                                </If>
                              }
                            >
                              <Spinner size="sm" />
                            </If>
                          }
                        />
                      </If>

                      <If
                        when={
                          !rtssChecking() &&
                          !rtssStarting() &&
                          rtssStatusInfo().status === "NotFound"
                        }
                      >
                        <View
                          testID="rtss-install-guide"
                          class="gap-3 rounded-(--radius) border border-border bg-surface-1 p-4"
                        >
                          <View class="gap-1">
                            <Text class="text-(length:--type-sm) font-semibold text-foreground">
                              {t("frame-limiter.rtss.installGuide.title")}
                            </Text>
                            <Text class="text-(length:--type-xs) text-muted-foreground">
                              {t("frame-limiter.rtss.installGuide.subtitle")}
                            </Text>
                          </View>
                          <View class="gap-1.5">
                            <Text class="text-(length:--type-xs) text-foreground/90">
                              {t("frame-limiter.rtss.installGuide.step1")}
                            </Text>
                            <Text class="text-(length:--type-xs) text-foreground/90">
                              {t("frame-limiter.rtss.installGuide.step2")}
                            </Text>
                            <Text class="text-(length:--type-xs) text-foreground/90">
                              {t("frame-limiter.rtss.installGuide.step3")}
                            </Text>
                          </View>
                          <View class="flex-row flex-wrap items-center gap-2">
                            <Button
                              testID="rtss-download-btn"
                              variant="primary"
                              size="sm"
                              icon="external-link"
                              label={t("frame-limiter.rtss.installGuide.downloadButton")}
                              onPress={() => {
                                void openUrl(RTSS_DOWNLOAD_URL).catch(() => {});
                              }}
                            />
                            <Button
                              testID="rtss-redetect-btn"
                              variant="outline"
                              size="sm"
                              icon="refresh"
                              label={t("frame-limiter.rtss.installGuide.redetectButton")}
                              onPress={() => verifyRtssNow(rtssPathDraft())}
                            />
                          </View>
                        </View>
                      </If>
                    </View>
                  }
                />

                <Divider />

                <SettingRow
                  title={t("frame-limiter.rtss.autoStartTitle")}
                  description={t("frame-limiter.rtss.autoStartDescription")}
                >
                  <Switch
                    testID="rtss-autostart-switch"
                    accessibilityLabel={t("frame-limiter.rtss.autoStartTitle")}
                    checked={rtssConfig().autoStartRtss !== false}
                    onChange={(e) => {
                      updateAutomationConfig("RTSS_FRAME_LIMITER", { autoStartRtss: e.checked });
                      if (e.checked) {
                        resetRtssAutoStartLatch();
                        if (elevatedSidecarActive() && rtssStatusInfo().status === "NotRunning") {
                          void startRtss(rtssPathDraft());
                        }
                      }
                    }}
                  />
                </SettingRow>
              </SettingList>
            </SettingCategory>
          </If>

          <If when={rtssConfig().enabled}>
            <SettingCategory
              title={t("frame-limiter.frameLimits")}
              headerEnd={
                <Button
                  testID="rtss-add-btn"
                  variant="primary"
                  size="sm"
                  icon="add"
                  label={t("frame-limiter.addLimiter")}
                  onPress={openRtssAddModal}
                />
              }
            >
              <If
                when={rtssConfig().configs.length > 0}
                else={
                  <View
                    testID="rtss-empty"
                    class="items-center justify-center rounded-(--radius) bg-surface-1 px-6 py-8"
                  >
                    <Text class="text-center text-(length:--type-sm) text-muted-foreground">
                      {t("frame-limiter.noLimits")}
                    </Text>
                  </View>
                }
              >
                <View class="gap-4">
                  <Each of={rtssConfig().configs} key={(app) => app.profile}>
                    {(app) => {
                      const pKey = () => rtssProfileKey(app().profile);
                      const displayLabel = () =>
                        displayRtssProfileLabel(app().profile, app().appLabel);
                      const liveLimit = () => activeRtssFrameLimits()[app().profile] ?? null;
                      const displayedLiveInput = () => {
                        const drafts = liveFpsDrafts();
                        return app().profile in drafts ? (drafts[app().profile] ?? null) : liveLimit();
                      };
                      const liveDisabled = () =>
                        !elevatedSidecarActive() ||
                        rtssStatusInfo().status !== "Ready" ||
                        rtssVerifiedPath() !== rtssSavedInstallPath() ||
                        rtssPathDraft() !== rtssSavedInstallPath();

                      return (
                        <SettingList testID={`rtss-app-card-${pKey()}`}>
                          <View class="flex-row flex-wrap items-center justify-between gap-3 px-4 py-2.5">
                            <View class="min-w-0 flex-1 flex-row items-center gap-3">
                              <Image
                                src={appIconForId(app().appId)}
                                class="shrink-0 rounded-(--radius)"
                                style={{ width: 38, height: 38 }}
                                accessibilityLabel={displayLabel()}
                              />
                              <View class="min-w-0 flex-1 gap-0.5">
                                <Text class="truncate text-(length:--type-base) font-medium text-foreground">
                                  {displayLabel()}
                                </Text>
                                <Text class="truncate font-mono text-(length:--type-xs) text-muted-foreground">
                                  {app().profile || t("frame-limiter.rtss.globalProfile")}
                                </Text>
                                <BaseButton
                                  testID={`rtss-remove-${pKey()}`}
                                  accessibilityLabel={`${t("frame-limiter.removeLimiter")} ${displayLabel()}`}
                                  onPress={() => removeRtssLimiter(app().profile)}
                                  class={`self-start rounded-sm hover:opacity-85 active:opacity-70 ${focusRing}`}
                                >
                                  <Text class="text-(length:--type-xs) font-medium text-destructive">
                                    {t("frame-limiter.removeLimiter")}
                                  </Text>
                                </BaseButton>
                              </View>
                            </View>

                            <View class="flex-row flex-wrap items-center gap-1.5">
                              <Each of={RTSS_QUICK_FPS} key={(fps) => fps}>
                                {(fps) => (
                                  <Button
                                    testID={`rtss-direct-${pKey()}-${fps()}`}
                                    size="sm"
                                    variant={liveLimit() === fps() ? "primary" : "outline"}
                                    disabled={liveDisabled()}
                                    accessibilityLabel={`${displayLabel()} ${t("frame-limiter.rtss.liveFpsLabel")} ${
                                      fps() === 0
                                        ? t("frame-limiter.selector.noLimit")
                                        : `${fps()} ${t("frame-limiter.rtss.fpsUnit")}`
                                    }`}
                                    label={
                                      fps() === 0
                                        ? t("frame-limiter.selector.noLimit")
                                        : `${fps()}`
                                    }
                                    onPress={() => commitLiveRtssFps(app().profile, fps())}
                                  />
                                )}
                              </Each>
                              <View class="w-24">
                                <NumberInput
                                  testID={`rtss-direct-input-${pKey()}`}
                                  size="sm"
                                  accessibilityLabel={`${displayLabel()} ${t("frame-limiter.rtss.liveFpsLabel")}`}
                                  min={0}
                                  max={1000}
                                  step={1}
                                  disabled={liveDisabled()}
                                  value={displayedLiveInput()}
                                  onChange={(e) => scheduleLiveRtssFps(app().profile, e.value)}
                                />
                              </View>
                            </View>
                          </View>

                          <SettingRowGroup class="mb-2">
                            <Each of={FRAME_LIMIT_EVENT_FIELDS} key={(field) => field}>
                              {(field) => {
                                const configured = () => app()[field()];
                                return (
                                  <View
                                    testID={`rtss-row-${field()}-${pKey()}`}
                                    class="flex-row flex-wrap items-center justify-between gap-3 px-4 py-1.5"
                                  >
                                    <View class="min-w-0 flex-1">
                                      <Checkbox
                                        testID={`rtss-toggle-${field()}-${pKey()}`}
                                        size="sm"
                                        checked={configured() !== null}
                                        label={t(`frame-limiter.${field()}`)}
                                        accessibilityLabel={`${displayLabel()} ${t(`frame-limiter.${field()}`)}`}
                                        onChange={() => toggleRtssEventLimit(app().profile, field())}
                                      />
                                    </View>
                                    <If when={configured() !== null}>
                                      <View class="flex-row flex-wrap items-center gap-1.5">
                                        <Each of={RTSS_QUICK_FPS} key={(fps) => fps}>
                                          {(fps) => (
                                            <Button
                                              testID={`rtss-${field()}-${pKey()}-opt-${fps()}`}
                                              size="sm"
                                              variant={configured() === fps() ? "primary" : "ghost"}
                                              accessibilityLabel={`${displayLabel()} ${t(`frame-limiter.${field()}`)} ${
                                                fps() === 0
                                                  ? t("frame-limiter.selector.noLimit")
                                                  : `${fps()} ${t("frame-limiter.rtss.fpsUnit")}`
                                              }`}
                                              label={
                                                fps() === 0
                                                  ? t("frame-limiter.selector.noLimit")
                                                  : `${fps()}`
                                              }
                                              onPress={() =>
                                                setRtssEventLimit(app().profile, fps(), field())
                                              }
                                            />
                                          )}
                                        </Each>
                                        <View class="w-24">
                                          <NumberInput
                                            testID={`rtss-fps-${field()}-${pKey()}`}
                                            size="sm"
                                            accessibilityLabel={`${displayLabel()} ${t(`frame-limiter.${field()}`)} ${t("frame-limiter.rtss.fpsUnit")}`}
                                            min={0}
                                            max={1000}
                                            step={1}
                                            value={configured()}
                                            onChange={(e) => {
                                              if (e.value !== null && Number.isFinite(e.value)) {
                                                setRtssEventLimit(app().profile, e.value, field());
                                              }
                                            }}
                                          />
                                        </View>
                                      </View>
                                    </If>
                                  </View>
                                );
                              }}
                            </Each>
                          </SettingRowGroup>
                        </SettingList>
                      );
                    }}
                  </Each>
                </View>
              </If>
            </SettingCategory>
          </If>

          <Alert
            testID="rtss-info-alert"
            tone="info"
            description={t("frame-limiter.rtss.infoWarning")}
          />
        </View>
      </If>

      {/* SteamVR Add Application Modal */}
      <Dialog
        testID="frame-limiter-add-dialog"
        open={addModalOpen()}
        size="md"
        title={t("frame-limiter.add-application-modal.title")}
        description={t("frame-limiter.add-application-modal.instruction")}
        showCloseButton
        onOpenChange={(e) => {
          if (!e.open) addModalOpen.set(false);
        }}
        footer={
          <Button
            testID="frame-limiter-add-cancel"
            variant="secondary"
            label={t("shared.modals.cancel")}
            onPress={() => addModalOpen.set(false)}
          />
        }
      >
        <View class="gap-4">
          <SettingList>
            <Each of={FrameLimiterPresets} key={(preset) => preset.appId}>
              {(preset) => {
                const alreadyAdded = () =>
                  frameLimitConfig().configs.some((c) => c.appId === preset().appId);
                return (
                  <SettingRow
                    compact
                    title={preset().appLabel}
                    leading={
                      <Image
                        src={appIconForId(preset().appId)}
                        class="rounded-sm"
                        style={{ width: 28, height: 28 }}
                        accessibilityLabel={preset().appLabel}
                      />
                    }
                  >
                    <Button
                      testID={`frame-limiter-preset-${preset().appId}`}
                      variant="secondary"
                      size="sm"
                      disabled={alreadyAdded()}
                      label={t("frame-limiter.add-application-modal.add")}
                      onPress={() => addLimiterEntry(preset().appId, preset().appLabel)}
                    />
                  </SettingRow>
                );
              }}
            </Each>
          </SettingList>

          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <Text class="min-w-0 flex-1 text-(length:--type-xs) text-muted-foreground">
              {stripHtmlTags(t("frame-limiter.add-application-modal.notListedHelp"))}
            </Text>
            <Button
              variant="ghost"
              size="sm"
              icon="external-link"
              label="Discord"
              onPress={() => {
                void openUrl(DISCORD_URL).catch(() => {});
              }}
            />
          </View>

          <Accordion>
            <AccordionItem
              value="custom-app"
              label="Steam App ID"
              icon="add"
            >
              <View class="gap-3">
                <View class="flex-row flex-wrap items-end gap-2">
                  <Field label="Steam App ID" class="w-36">
                    <NumberInput
                      testID="frame-limiter-add-appid"
                      size="sm"
                      accessibilityLabel="Steam App ID"
                      value={customAppId()}
                      min={1}
                      step={1}
                      onChange={(e) => {
                        customAppId.set(e.value);
                        customError.set(null);
                      }}
                    />
                  </Field>
                  <Field label={t("frame-limiter.add-application-modal.title")} class="min-w-40 flex-1">
                    <Input
                      testID="frame-limiter-add-appname"
                      size="sm"
                      accessibilityLabel={t("frame-limiter.add-application-modal.title")}
                      placeholder="Resonite"
                      value={customAppLabel()}
                      onChange={(e) => {
                        customAppLabel.set(e.value);
                        customError.set(null);
                      }}
                      onSubmit={addCustomApplication}
                    />
                  </Field>
                  <Button
                    testID="frame-limiter-add-custom-btn"
                    variant="primary"
                    size="sm"
                    label={t("frame-limiter.add-application-modal.add")}
                    onPress={addCustomApplication}
                  />
                </View>
                <If when={customError() !== null}>
                  <Alert tone="destructive" description={customError()!} />
                </If>
              </View>
            </AccordionItem>
          </Accordion>
        </View>
      </Dialog>

      {/* RTSS Add Application Modal */}
      <Dialog
        testID="rtss-add-dialog"
        open={rtssAddModalOpen()}
        size="md"
        title={t("frame-limiter.rtss.addModal.title")}
        description={t("frame-limiter.rtss.addModal.instruction")}
        showCloseButton
        onOpenChange={(e) => {
          if (!e.open) rtssAddModalOpen.set(false);
        }}
        footer={
          <Button
            testID="rtss-add-cancel"
            variant="secondary"
            label={t("shared.modals.cancel")}
            onPress={() => rtssAddModalOpen.set(false)}
          />
        }
      >
        <View class="gap-4">
          <SettingList>
            <Each of={RtssFrameLimiterPresets} key={(preset) => preset.profile}>
              {(preset, index) => {
                const pKey = () => rtssProfileKey(preset().profile);
                const alreadyAdded = () =>
                  rtssConfig().configs.some(
                    (c) => c.profile.toLowerCase() === preset().profile.toLowerCase()
                  );
                return (
                  <View>
                    <If when={index() > 0}>
                      <Divider />
                    </If>
                    <SettingRow
                      compact
                      title={
                        preset().profile
                          ? preset().appLabel
                          : t("frame-limiter.rtss.globalProfile")
                      }
                      description={preset().profile || undefined}
                      leading={
                        <Image
                          src={appIconForId(preset().appId)}
                          class="rounded-sm"
                          style={{ width: 28, height: 28 }}
                          accessibilityLabel={preset().appLabel}
                        />
                      }
                    >
                      <Button
                        testID={`rtss-preset-${pKey()}`}
                        variant="secondary"
                        size="sm"
                        disabled={alreadyAdded()}
                        label={t("frame-limiter.add-application-modal.add")}
                        onPress={() =>
                          addRtssLimiterEntry(
                            preset().profile,
                            preset().appLabel,
                            preset().appId
                          )
                        }
                      />
                    </SettingRow>
                  </View>
                );
              }}
            </Each>
          </SettingList>

          <Accordion>
            <AccordionItem
              value="rtss-custom-app"
              label={t("frame-limiter.rtss.addModal.customHeader")}
              icon="add"
            >
              <View class="gap-3">
                <View class="flex-row flex-wrap items-end gap-2">
                  <Field
                    label={t("frame-limiter.rtss.addModal.profileLabel")}
                    class="min-w-40 flex-1"
                  >
                    <Input
                      testID="rtss-add-custom-profile"
                      size="sm"
                      accessibilityLabel={t("frame-limiter.rtss.addModal.profileLabel")}
                      placeholder={t("frame-limiter.rtss.addModal.profilePlaceholder")}
                      value={rtssCustomProfile()}
                      onChange={(e) => {
                        rtssCustomProfile.set(e.value);
                        rtssCustomError.set(null);
                      }}
                      onSubmit={addCustomRtssApplication}
                    />
                  </Field>
                  <Field
                    label={t("frame-limiter.rtss.addModal.nameLabel")}
                    class="min-w-36 flex-1"
                  >
                    <Input
                      testID="rtss-add-custom-label"
                      size="sm"
                      accessibilityLabel={t("frame-limiter.rtss.addModal.nameLabel")}
                      placeholder="VRChat"
                      value={rtssCustomLabel()}
                      onChange={(e) => {
                        rtssCustomLabel.set(e.value);
                        rtssCustomError.set(null);
                      }}
                      onSubmit={addCustomRtssApplication}
                    />
                  </Field>
                  <Button
                    testID="rtss-add-custom-btn"
                    variant="primary"
                    size="sm"
                    label={t("frame-limiter.add-application-modal.add")}
                    onPress={addCustomRtssApplication}
                  />
                </View>
                <If when={rtssCustomError() !== null}>
                  <Alert tone="destructive" description={rtssCustomError()!} />
                </If>
              </View>
            </AccordionItem>
          </Accordion>
        </View>
      </Dialog>
    </Pane>
  );
}
