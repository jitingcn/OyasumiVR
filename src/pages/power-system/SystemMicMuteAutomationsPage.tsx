import {
  cleanup, computed, effect, lifecycle, linkedSignal, signal, Text, untracked, View, type ViewRef,
} from "nsh";
import { t } from "../../i18n";
import { surfaceUi } from "../../services/surface-ui";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  OVRInputEventAction,
  OVRInputEventActionSet,
  type SystemMicMuteAutomationsConfig,
  type SystemMicMuteControllerBindingBehavior,
  type SystemMicMuteStateOption,
  type VRChatMicrophoneWorldJoinBehaviour,
} from "../../models";
import {
  automationConfigs,
  captureDevices,
  effectiveMicControllerBehavior,
  getAudioDeviceNameForPersistentId,
  getOpenvrActionBindings,
  getPersistentIdForAudioDevice,
  onCoreEvent,
  openSteamVRBindingConfiguration,
  openvrDashboardVisible,
  openvrDevices,
  openvrStatus,
  setDefaultMicControllerBehavior,
  setMicLevelReportingEnabled,
  systemMicDevice,
  systemMicMuted,
  systemMicVoiceActive,
  toggleSystemMicMute,
  updateAutomationConfig,
} from "../../services";
import {
  Alert,
  Badge,
  Button,
  ControllerBindingControl,
  Divider,
  Pane,
  Select,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Slider,
  Switch,
  type ControllerBindingError,
  type ControllerBindingInfo,
  type SelectItem,
} from "../../ui";
import { sliderNumber } from "./shared";

const NONE_DEVICE_VALUE = "__NONE__";
const MUTE_OPTIONS: readonly SystemMicMuteStateOption[] = ["NONE", "MUTE", "UNMUTE"];
const WORLD_JOIN_OPTIONS: readonly VRChatMicrophoneWorldJoinBehaviour[] = [
  "KEEP",
  "MUTE",
  "UNMUTE",
];
const BEHAVIOR_OPTIONS: readonly SystemMicMuteControllerBindingBehavior[] = [
  "TOGGLE",
  "PUSH_TO_TALK",
];
const BEHAVIOR_AUTOMATION_OPTIONS: readonly (SystemMicMuteControllerBindingBehavior | "NONE")[] = [
  "NONE",
  "TOGGLE",
  "PUSH_TO_TALK",
];

let meterUsers = 0;

/** System Microphone Mute Automations view for capture device control, sleep rules, controller binding, and VR overlay indicator. */
export function SystemMicMuteAutomationsPage() {
  const ui = surfaceUi();
  const config = computed(() => automationConfigs().SYSTEM_MIC_MUTE_AUTOMATIONS);
  const defaults = AUTOMATION_CONFIGS_DEFAULT.SYSTEM_MIC_MUTE_AUTOMATIONS;

  const meterInView = signal(false);
  let viewport: ViewRef | null = null;
  let meter: ViewRef | null = null;
  let scrollY = 0;
  let meterTop = 0;
  let meterBottom = 0;
  let viewportHeight = 0;

  function updateMeterVisibility() {
    meterInView.set(meterBottom > scrollY && meterTop < scrollY + viewportHeight);
  }

  async function measureMeter() {
    if (!viewport || !meter) return;
    const [pane, bar] = await Promise.all([viewport.measure(), meter.measure()]);
    if (!pane || !bar) return;
    viewportHeight = pane.bounds.size.height;
    meterTop = bar.pagePosition.y - pane.pagePosition.y + scrollY;
    meterBottom = meterTop + bar.bounds.size.height;
    updateMeterVisibility();
  }

  const meterDeviceId = computed(() => {
    if (!config().overlayMuteIndicator || config().voiceActivationMode !== "HARDWARE") return null;
    if ((!ui.vr && lifecycle() === "background") || !meterInView()) return null;
    const device = systemMicDevice();
    return device?.deviceType === "Capture" ? device.id : null;
  });
  const showMeter = computed(() => meterDeviceId() !== null);
  const micLevelPct = linkedSignal<number>(() => {
    meterDeviceId();
    return 0;
  });
  const fetchedBinding = signal<ControllerBindingInfo | null>(null);
  const fetchedBindingError = signal<ControllerBindingError | null>(null);
  const hasLeftHand = signal<boolean>(false);
  const hasRightHand = signal<boolean>(false);

  const activeBinding = computed<ControllerBindingInfo | null>(() =>
    openvrStatus() === "INITIALIZED" ? fetchedBinding() : null
  );
  const bindingError = computed<ControllerBindingError | null>(() =>
    openvrStatus() !== "INITIALIZED" ? "STEAMVR_INACTIVE" : fetchedBindingError()
  );

  const updateConfig = (patch: Partial<SystemMicMuteAutomationsConfig>) => {
    updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", patch);
  };

  effect(() => {
    if (!showMeter()) return;
    const unsub = onCoreEvent<{ deviceId: string; level: number }>("mic-level-event", (payload) => {
      if (payload?.deviceId !== meterDeviceId() || !Number.isFinite(payload.level)) return;
      micLevelPct.set(Math.round(payload.level * 100));
    });
    if (++meterUsers === 1) void setMicLevelReportingEnabled(true).catch(() => {});
    cleanup(() => {
      unsub();
      if (--meterUsers === 0) void setMicLevelReportingEnabled(false).catch(() => {});
    });
  });

  effect(() => {
    const enabled = config().controllerBinding;
    const status = openvrStatus();
    if (!enabled || status !== "INITIALIZED") return;

    let cancelled = false;
    let generation = 0;

    const refreshBindings = async () => {
      const currentGen = ++generation;
      try {
        const bindings = await getOpenvrActionBindings(
          OVRInputEventActionSet.Main,
          OVRInputEventAction.MuteMicrophone
        );
        if (cancelled || currentGen !== generation) return;
        if (bindings.length > 0) {
          const first = bindings[0];
          fetchedBinding.set({
            localizedControllerType: first.localizedControllerType,
            localizedHand: first.localizedHand,
            localizedInputSource: first.localizedInputSource,
            slotName: first.slotName,
          });
          fetchedBindingError.set(null);
          return;
        }

        fetchedBinding.set(null);
        const controllers = untracked(() =>
          openvrDevices().filter((d) => d.class === "Controller")
        );
        const left = controllers.some((d) => d.role === "LeftHand");
        const right = controllers.some((d) => d.role === "RightHand");
        hasLeftHand.set(left);
        hasRightHand.set(right);

        if (controllers.length === 0) {
          fetchedBindingError.set("NO_CONTROLLERS");
        } else if (!left || !right) {
          fetchedBindingError.set("MISSING_CONTROLLER");
        } else if (untracked(() => openvrDashboardVisible())) {
          fetchedBindingError.set("DASHBOARD_OPEN");
        } else {
          fetchedBindingError.set("UNKNOWN");
        }
      } catch {
        if (!cancelled && currentGen === generation) {
          fetchedBinding.set(null);
          fetchedBindingError.set("LOOKUP_FAILED");
        }
      }
    };

    void refreshBindings();
    const timer = setInterval(() => {
      void refreshBindings();
    }, 1000);

    cleanup(() => {
      cancelled = true;
      clearInterval(timer);
    });
  });

  const captureDeviceItems = computed<SelectItem[]>(() => {
    const devices = captureDevices();
    const items: SelectItem[] = [{ value: NONE_DEVICE_VALUE, title: t("shared.common.none") }];
    const defaultDevice = devices.find((d) => d.default);
    if (defaultDevice) {
      items.push({
        value: "DEFAULT_CAPTURE",
        title: t("systemMicMuteAutomations.audioDevice.options.DEFAULT", {
          deviceName: defaultDevice.parsedName?.display ?? defaultDevice.name,
        }).replace(/\n/g, " "),
      });
    }
    for (const device of devices) {
      const pid = device.persistentId ?? getPersistentIdForAudioDevice(device);
      const label = device.parsedName?.driver
        ? `${device.parsedName.display} (${device.parsedName.driver})`
        : device.name;
      items.push({ value: pid, title: label });
    }

    const configuredId = config().audioDevicePersistentId;
    if (configuredId && !items.some((item) => item.value === configuredId)) {
      const parsed = getAudioDeviceNameForPersistentId(configuredId);
      const offlineLabel = parsed
        ? parsed.driver
          ? `${parsed.display} (${parsed.driver})`
          : parsed.display
        : configuredId;
      items.splice(1, 0, { value: configuredId, title: offlineLabel });
    }

    return items;
  });

  const muteActionItems = computed<SelectItem[]>(() =>
    MUTE_OPTIONS.map((opt) => ({
      value: opt,
      title: t(`systemMicMuteAutomations.muteOptions.${opt}`),
    }))
  );

  const worldJoinItems = computed<SelectItem[]>(() =>
    WORLD_JOIN_OPTIONS.map((opt) => ({
      value: opt,
      title: t(`systemMicMuteAutomations.vrchat.worldJoinBehaviour.options.${opt}`),
    }))
  );

  const voiceActivationItems = computed<SelectItem[]>(() => [
    {
      value: "VRCHAT",
      title: t("systemMicMuteAutomations.overlayIndicator.voiceActivityMode.modes.VRCHAT"),
    },
    {
      value: "HARDWARE",
      title: t("systemMicMuteAutomations.overlayIndicator.voiceActivityMode.modes.HARDWARE"),
    },
  ]);

  const behaviorItems = computed<SelectItem[]>(() =>
    BEHAVIOR_OPTIONS.map((opt) => ({
      value: opt,
      title: t(`systemMicMuteAutomations.controllerBinding.mode.options.${opt}`),
    }))
  );

  const behaviorAutomationItems = computed<SelectItem[]>(() =>
    BEHAVIOR_AUTOMATION_OPTIONS.map((opt) => ({
      value: opt,
      title: t(`systemMicMuteAutomations.controllerBinding.mode.options.${opt}`),
    }))
  );

  const muteStatusLabel = computed(() => {
    const muted = systemMicMuted();
    if (muted === null) return t("shared.common.none");
    return muted
      ? t("systemMicMuteAutomations.muteOptions.MUTE")
      : t("systemMicMuteAutomations.muteOptions.UNMUTE");
  });

  const meterAboveThreshold = computed(
    () =>
      systemMicVoiceActive() ||
      micLevelPct() >= config().hardwareVoiceActivationThreshold
  );

  return (
    <Pane
      scrollable
      scrollProps={{
        ref: (node) => { viewport = node; },
        onLayout: measureMeter,
        onScroll: ({ offset }) => {
          scrollY = offset.y;
          updateMeterVisibility();
        },
      }}
      testID="system-mic-mute-page"
      title={t("systemMicMuteAutomations.title")}
    >
      <Text class="text-(length:--type-sm) text-muted-foreground">
        {t("systemMicMuteAutomations.description")}
      </Text>

      <SettingList testID="mic-device-card">
        <SettingRow
          title={t("systemMicMuteAutomations.audioDevice.title")}
          description={t("systemMicMuteAutomations.audioDevice.description")}
          onResetDefault={
            config().audioDevicePersistentId !== defaults.audioDevicePersistentId
              ? () => updateConfig({ audioDevicePersistentId: defaults.audioDevicePersistentId })
              : undefined
          }
        >
          <View class="flex-row flex-wrap items-center gap-2">
            <Badge
              testID="mic-mute-status-badge"
              tone={
                systemMicMuted() === null
                  ? "default"
                  : systemMicMuted()
                    ? "destructive"
                    : "success"
              }
              icon={systemMicMuted() ? "mic-off" : "mic"}
              label={muteStatusLabel()}
            />
            <Button
              testID="mic-quick-toggle-btn"
              size="sm"
              variant={systemMicMuted() ? "destructive" : "outline"}
              icon={systemMicMuted() ? "mic-off" : "mic"}
              disabled={systemMicMuted() === null}
              label={
                systemMicMuted()
                  ? t("systemMicMuteAutomations.muteOptions.UNMUTE")
                  : t("systemMicMuteAutomations.muteOptions.MUTE")
              }
              onPress={() => void toggleSystemMicMute()}
            />
            <Select
              testID="mic-device-select"
              accessibilityLabel={t("systemMicMuteAutomations.audioDevice.title")}
              size="sm"
              class="w-64"
              items={captureDeviceItems()}
              value={config().audioDevicePersistentId ?? NONE_DEVICE_VALUE}
              onChange={(e) =>
                updateConfig({
                  audioDevicePersistentId:
                    !e.value || e.value === NONE_DEVICE_VALUE ? null : e.value,
                })
              }
            />
          </View>
        </SettingRow>
      </SettingList>

      <SettingCategory
        testID="mic-state-automations-card"
        title={t("systemMicMuteAutomations.stateAutomations.title")}
      >
        <SettingList>
          <SettingRow
            title={t("systemMicMuteAutomations.stateAutomations.onSleepModeEnable.title")}
            description={t(
              "systemMicMuteAutomations.stateAutomations.onSleepModeEnable.description"
            )}
            onResetDefault={
              config().onSleepModeEnableState !== defaults.onSleepModeEnableState
                ? () => updateConfig({ onSleepModeEnableState: defaults.onSleepModeEnableState })
                : undefined
            }
          >
            <Select
              testID="mic-sleep-enable-select"
              accessibilityLabel={t(
                "systemMicMuteAutomations.stateAutomations.onSleepModeEnable.title"
              )}
              size="sm"
              class="w-44"
              items={muteActionItems()}
              value={config().onSleepModeEnableState}
              onChange={(e) => {
                if (e.value) {
                  updateConfig({
                    onSleepModeEnableState: e.value as SystemMicMuteStateOption,
                  });
                }
              }}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("systemMicMuteAutomations.stateAutomations.onSleepModeDisable.title")}
            description={t(
              "systemMicMuteAutomations.stateAutomations.onSleepModeDisable.description"
            )}
            onResetDefault={
              config().onSleepModeDisableState !== defaults.onSleepModeDisableState
                ? () => updateConfig({ onSleepModeDisableState: defaults.onSleepModeDisableState })
                : undefined
            }
          >
            <Select
              testID="mic-sleep-disable-select"
              accessibilityLabel={t(
                "systemMicMuteAutomations.stateAutomations.onSleepModeDisable.title"
              )}
              size="sm"
              class="w-44"
              items={muteActionItems()}
              value={config().onSleepModeDisableState}
              onChange={(e) => {
                if (e.value) {
                  updateConfig({
                    onSleepModeDisableState: e.value as SystemMicMuteStateOption,
                  });
                }
              }}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("systemMicMuteAutomations.stateAutomations.onSleepPreparation.title")}
            description={t(
              "systemMicMuteAutomations.stateAutomations.onSleepPreparation.description"
            )}
            onResetDefault={
              config().onSleepPreparationState !== defaults.onSleepPreparationState
                ? () => updateConfig({ onSleepPreparationState: defaults.onSleepPreparationState })
                : undefined
            }
          >
            <Select
              testID="mic-sleep-prep-select"
              accessibilityLabel={t(
                "systemMicMuteAutomations.stateAutomations.onSleepPreparation.title"
              )}
              size="sm"
              class="w-44"
              items={muteActionItems()}
              value={config().onSleepPreparationState}
              onChange={(e) => {
                if (e.value) {
                  updateConfig({
                    onSleepPreparationState: e.value as SystemMicMuteStateOption,
                  });
                }
              }}
            />
          </SettingRow>
        </SettingList>
      </SettingCategory>

      <SettingCategory
        testID="mic-vrchat-category"
        title={t("systemMicMuteAutomations.vrchat.title")}
      >
        <SettingList>
          <SettingRow
            title={t("systemMicMuteAutomations.vrchat.worldJoinBehaviour.title")}
            description={t("systemMicMuteAutomations.vrchat.worldJoinBehaviour.description")}
            onResetDefault={
              config().vrchatWorldJoinBehaviour !== defaults.vrchatWorldJoinBehaviour
                ? () =>
                    updateConfig({
                      vrchatWorldJoinBehaviour: defaults.vrchatWorldJoinBehaviour,
                    })
                : undefined
            }
          >
            <Select
              testID="mic-world-join-select"
              accessibilityLabel={t("systemMicMuteAutomations.vrchat.worldJoinBehaviour.title")}
              size="sm"
              class="w-44"
              items={worldJoinItems()}
              value={config().vrchatWorldJoinBehaviour}
              onChange={(e) => {
                if (e.value) {
                  updateConfig({
                    vrchatWorldJoinBehaviour: e.value as VRChatMicrophoneWorldJoinBehaviour,
                  });
                }
              }}
            />
          </SettingRow>
        </SettingList>
      </SettingCategory>

      <SettingCategory
        testID="mic-overlay-indicator-card"
        title={t("systemMicMuteAutomations.overlayIndicator.title")}
        description={t("systemMicMuteAutomations.overlayIndicator.description")}
      >
        <SettingList>
          <SettingRow
            title={t("systemMicMuteAutomations.overlayIndicator.enabled.title")}
            description={t("systemMicMuteAutomations.overlayIndicator.enabled.description")}
            onResetDefault={
              config().overlayMuteIndicator !== defaults.overlayMuteIndicator
                ? () => updateConfig({ overlayMuteIndicator: defaults.overlayMuteIndicator })
                : undefined
            }
          >
            <Switch
              testID="mic-overlay-indicator-switch"
              accessibilityLabel={t("systemMicMuteAutomations.overlayIndicator.enabled.title")}
              checked={config().overlayMuteIndicator}
              onChange={(e) => updateConfig({ overlayMuteIndicator: e.checked })}
            />
          </SettingRow>

          <If when={config().overlayMuteIndicator}>
            <SettingRowGroup>
              <SettingRow
                title={t("systemMicMuteAutomations.overlayIndicator.opacity.title")}
                description={t("systemMicMuteAutomations.overlayIndicator.opacity.description")}
                onResetDefault={
                  config().overlayMuteIndicatorOpacity !== defaults.overlayMuteIndicatorOpacity
                    ? () =>
                        updateConfig({
                          overlayMuteIndicatorOpacity: defaults.overlayMuteIndicatorOpacity,
                        })
                    : undefined
                }
                bottom={
                  <View class="flex-row items-center gap-3">
                    <View class="min-w-0 flex-1">
                      <Slider
                        testID="mic-overlay-opacity-slider"
                        accessibilityLabel={t(
                          "systemMicMuteAutomations.overlayIndicator.opacity.title"
                        )}
                        min={5}
                        max={100}
                        step={1}
                        value={config().overlayMuteIndicatorOpacity}
                        onChange={(e) =>
                          updateConfig({
                            overlayMuteIndicatorOpacity: Math.round(sliderNumber(e.value)),
                          })
                        }
                      />
                    </View>
                    <Text
                      testID="mic-overlay-opacity-value"
                      class="w-12 text-right font-mono text-(length:--type-sm) tabular-nums text-foreground"
                    >
                      {`${config().overlayMuteIndicatorOpacity}%`}
                    </Text>
                  </View>
                }
              />

              <Divider />

              <SettingRow
                title={t("systemMicMuteAutomations.overlayIndicator.fade.title")}
                description={t("systemMicMuteAutomations.overlayIndicator.fade.description")}
                onResetDefault={
                  config().overlayMuteIndicatorFade !== defaults.overlayMuteIndicatorFade
                    ? () =>
                        updateConfig({
                          overlayMuteIndicatorFade: defaults.overlayMuteIndicatorFade,
                        })
                    : undefined
                }
              >
                <Switch
                  testID="mic-overlay-fade-switch"
                  accessibilityLabel={t("systemMicMuteAutomations.overlayIndicator.fade.title")}
                  checked={config().overlayMuteIndicatorFade}
                  onChange={(e) => updateConfig({ overlayMuteIndicatorFade: e.checked })}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                title={t("systemMicMuteAutomations.overlayIndicator.voiceActivityMode.title")}
                description={t(
                  "systemMicMuteAutomations.overlayIndicator.voiceActivityMode.description"
                )}
                onResetDefault={
                  config().voiceActivationMode !== defaults.voiceActivationMode
                    ? () => updateConfig({ voiceActivationMode: defaults.voiceActivationMode })
                    : undefined
                }
              >
                <Select
                  testID="mic-voice-mode-select"
                  accessibilityLabel={t(
                    "systemMicMuteAutomations.overlayIndicator.voiceActivityMode.title"
                  )}
                  size="sm"
                  class="w-44"
                  items={voiceActivationItems()}
                  value={config().voiceActivationMode}
                  onChange={(e) => {
                    if (e.value === "VRCHAT" || e.value === "HARDWARE") {
                      updateConfig({ voiceActivationMode: e.value });
                    }
                  }}
                />
              </SettingRow>

              <If when={config().voiceActivationMode === "HARDWARE"}>
                <Divider />
                <SettingRow
                  title={t(
                    "systemMicMuteAutomations.overlayIndicator.hardwareVoiceActivityThreshold.title"
                  )}
                  description={t(
                    "systemMicMuteAutomations.overlayIndicator.hardwareVoiceActivityThreshold.description"
                  )}
                  onResetDefault={
                    config().hardwareVoiceActivationThreshold !==
                    defaults.hardwareVoiceActivationThreshold
                      ? () =>
                          updateConfig({
                            hardwareVoiceActivationThreshold:
                              defaults.hardwareVoiceActivationThreshold,
                          })
                      : undefined
                  }
                  bottom={
                    <View class="gap-2">
                      <View class="flex-row items-center gap-3">
                        <View class="min-w-0 flex-1 gap-1.5">
                          <Slider
                            testID="mic-hardware-threshold-slider"
                            accessibilityLabel={t(
                              "systemMicMuteAutomations.overlayIndicator.hardwareVoiceActivityThreshold.title"
                            )}
                            min={0}
                            max={100}
                            step={1}
                            value={config().hardwareVoiceActivationThreshold}
                            onChange={(e) =>
                              updateConfig({
                                hardwareVoiceActivationThreshold: Math.round(
                                  sliderNumber(e.value)
                                ),
                              })
                            }
                          />
                          <View
                            testID="mic-live-level-meter"
                            ref={(node) => { meter = node; }}
                            onLayout={measureMeter}
                            class="relative h-2 w-full overflow-hidden rounded-full bg-surface-2"
                          >
                            <View
                              testID="mic-live-level-fill"
                              class={`h-full rounded-full ${
                                meterAboveThreshold() ? "bg-success" : "bg-primary/70"
                              }`}
                              style={{ width: `${micLevelPct()}%` }}
                            />
                            <View
                              class="absolute inset-y-0 w-0.5 bg-foreground/80"
                              style={{ left: `${config().hardwareVoiceActivationThreshold}%` }}
                            />
                          </View>
                        </View>
                        <Text
                          testID="mic-hardware-threshold-value"
                          class="w-12 text-right font-mono text-(length:--type-sm) tabular-nums text-foreground"
                        >
                          {`${config().hardwareVoiceActivationThreshold}%`}
                        </Text>
                      </View>
                    </View>
                  }
                />
              </If>
            </SettingRowGroup>
          </If>
        </SettingList>
      </SettingCategory>

      <SettingCategory
        testID="mic-controller-binding-card"
        title={t("systemMicMuteAutomations.controllerBinding.title")}
        description={t("systemMicMuteAutomations.controllerBinding.description")}
      >
        <Alert
          tone="info"
          icon="alert-triangle"
          description={t("systemMicMuteAutomations.controllerBinding.conflictWarning")}
        />

        <SettingList>
          <SettingRow
            title={t("systemMicMuteAutomations.controllerBinding.enabled.title")}
            description={t("systemMicMuteAutomations.controllerBinding.enabled.description")}
            onResetDefault={
              config().controllerBinding !== defaults.controllerBinding
                ? () => updateConfig({ controllerBinding: defaults.controllerBinding })
                : undefined
            }
          >
            <Switch
              testID="mic-controller-binding-switch"
              accessibilityLabel={t("systemMicMuteAutomations.controllerBinding.enabled.title")}
              checked={config().controllerBinding}
              onChange={(e) => updateConfig({ controllerBinding: e.checked })}
            />
          </SettingRow>

          <If when={config().controllerBinding}>
            <SettingRowGroup>
              <SettingRow
                title={t("systemMicMuteAutomations.controllerBinding.binding.title")}
                description={t("systemMicMuteAutomations.controllerBinding.binding.description")}
              >
                <ControllerBindingControl
                  testID="mic-controller-binding-control"
                  binding={activeBinding()}
                  error={bindingError()}
                  hasLeftHand={hasLeftHand()}
                  hasRightHand={hasRightHand()}
                  disabled={openvrStatus() !== "INITIALIZED"}
                  onOpenDesktop={() => void openSteamVRBindingConfiguration(true)}
                  onOpenVr={() => void openSteamVRBindingConfiguration(false)}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                title={t("systemMicMuteAutomations.controllerBinding.mode.title")}
                description={t("systemMicMuteAutomations.controllerBinding.mode.description")}
                onResetDefault={
                  config().controllerBindingBehavior !== defaults.controllerBindingBehavior
                    ? () => setDefaultMicControllerBehavior(defaults.controllerBindingBehavior)
                    : undefined
                }
              >
                <Select
                  testID="mic-controller-behavior-select"
                  accessibilityLabel={t("systemMicMuteAutomations.controllerBinding.mode.title")}
                  size="sm"
                  class="w-44"
                  items={behaviorItems()}
                  value={config().controllerBindingBehavior}
                  onChange={(e) => {
                    if (e.value === "TOGGLE" || e.value === "PUSH_TO_TALK") {
                      setDefaultMicControllerBehavior(e.value);
                    }
                  }}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                title={t("systemMicMuteAutomations.controllerBinding.currentMode.title")}
                description={t(
                  "systemMicMuteAutomations.controllerBinding.currentMode.description"
                )}
              >
                <Badge
                  testID="mic-active-behavior-badge"
                  tone="primary"
                  label={t(
                    `systemMicMuteAutomations.controllerBinding.currentMode.${effectiveMicControllerBehavior()}`
                  )}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                title={t("systemMicMuteAutomations.controllerBinding.volume.title")}
                description={t("systemMicMuteAutomations.controllerBinding.volume.description")}
                onResetDefault={
                  config().muteSoundVolume !== defaults.muteSoundVolume
                    ? () => updateConfig({ muteSoundVolume: defaults.muteSoundVolume })
                    : undefined
                }
                bottom={
                  <View class="flex-row items-center gap-3">
                    <View class="min-w-0 flex-1">
                      <Slider
                        testID="mic-mute-sound-volume-slider"
                        accessibilityLabel={t(
                          "systemMicMuteAutomations.controllerBinding.volume.title"
                        )}
                        min={0}
                        max={200}
                        step={5}
                        value={config().muteSoundVolume}
                        onChange={(e) =>
                          updateConfig({
                            muteSoundVolume: Math.round(sliderNumber(e.value)),
                          })
                        }
                      />
                    </View>
                    <Text
                      testID="mic-mute-sound-volume-value"
                      class="w-14 text-right font-mono text-(length:--type-sm) tabular-nums text-foreground"
                    >
                      {`${config().muteSoundVolume}%`}
                    </Text>
                  </View>
                }
              />
            </SettingRowGroup>
          </If>
        </SettingList>

        <If when={config().controllerBinding}>
          <SettingCategory
            testID="mic-controller-binding-automations-category"
            title={t("systemMicMuteAutomations.controllerBinding.automations")}
            class="pt-2"
          >
            <SettingList>
              <SettingRow
                title={t("systemMicMuteAutomations.controllerBinding.onSleepModeEnable.title")}
                description={t(
                  "systemMicMuteAutomations.controllerBinding.onSleepModeEnable.description"
                )}
                onResetDefault={
                  config().onSleepModeEnableControllerBindingBehavior !==
                  defaults.onSleepModeEnableControllerBindingBehavior
                    ? () =>
                        updateConfig({
                          onSleepModeEnableControllerBindingBehavior:
                            defaults.onSleepModeEnableControllerBindingBehavior,
                        })
                    : undefined
                }
              >
                <Select
                  testID="mic-behavior-sleep-enable-select"
                  accessibilityLabel={t(
                    "systemMicMuteAutomations.controllerBinding.onSleepModeEnable.title"
                  )}
                  size="sm"
                  class="w-44"
                  items={behaviorAutomationItems()}
                  value={config().onSleepModeEnableControllerBindingBehavior}
                  onChange={(e) => {
                    if (e.value === "NONE" || e.value === "TOGGLE" || e.value === "PUSH_TO_TALK") {
                      updateConfig({
                        onSleepModeEnableControllerBindingBehavior: e.value,
                      });
                    }
                  }}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                title={t("systemMicMuteAutomations.controllerBinding.onSleepModeDisable.title")}
                description={t(
                  "systemMicMuteAutomations.controllerBinding.onSleepModeDisable.description"
                )}
                onResetDefault={
                  config().onSleepModeDisableControllerBindingBehavior !==
                  defaults.onSleepModeDisableControllerBindingBehavior
                    ? () =>
                        updateConfig({
                          onSleepModeDisableControllerBindingBehavior:
                            defaults.onSleepModeDisableControllerBindingBehavior,
                        })
                    : undefined
                }
              >
                <Select
                  testID="mic-behavior-sleep-disable-select"
                  accessibilityLabel={t(
                    "systemMicMuteAutomations.controllerBinding.onSleepModeDisable.title"
                  )}
                  size="sm"
                  class="w-44"
                  items={behaviorAutomationItems()}
                  value={config().onSleepModeDisableControllerBindingBehavior}
                  onChange={(e) => {
                    if (e.value === "NONE" || e.value === "TOGGLE" || e.value === "PUSH_TO_TALK") {
                      updateConfig({
                        onSleepModeDisableControllerBindingBehavior: e.value,
                      });
                    }
                  }}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                title={t("systemMicMuteAutomations.controllerBinding.onSleepPreparation.title")}
                description={t(
                  "systemMicMuteAutomations.controllerBinding.onSleepPreparation.description"
                )}
                onResetDefault={
                  config().onSleepPreparationControllerBindingBehavior !==
                  defaults.onSleepPreparationControllerBindingBehavior
                    ? () =>
                        updateConfig({
                          onSleepPreparationControllerBindingBehavior:
                            defaults.onSleepPreparationControllerBindingBehavior,
                        })
                    : undefined
                }
              >
                <Select
                  testID="mic-behavior-sleep-prep-select"
                  accessibilityLabel={t(
                    "systemMicMuteAutomations.controllerBinding.onSleepPreparation.title"
                  )}
                  size="sm"
                  class="w-44"
                  items={behaviorAutomationItems()}
                  value={config().onSleepPreparationControllerBindingBehavior}
                  onChange={(e) => {
                    if (e.value === "NONE" || e.value === "TOGGLE" || e.value === "PUSH_TO_TALK") {
                      updateConfig({
                        onSleepPreparationControllerBindingBehavior: e.value,
                      });
                    }
                  }}
                />
              </SettingRow>
            </SettingList>
          </SettingCategory>
        </If>
      </SettingCategory>
    </Pane>
  );
}
