import { computed, Text, View } from "nsh";
import { t } from "../../i18n";
import type {
  SystemMicMuteControllerBindingBehavior,
  SystemMicMuteStateOption,
  VRChatMicrophoneWorldJoinBehaviour,
} from "../../models";
import {
  automationConfigs,
  captureDevices,
  effectiveMicControllerBehavior,
  getPersistentIdForAudioDevice,
  openSteamVRBindingConfiguration,
  setDefaultMicControllerBehavior,
  systemMicMuted,
  toggleSystemMicMute,
  updateAutomationConfig,
} from "../../services";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Divider,
  Pane,
  SectionHeader,
  Select,
  SettingRow,
  Slider,
  Switch,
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

/** System Microphone Mute Automations view for capture device control, sleep rules, controller binding, and VR overlay indicator. */
export function SystemMicMuteAutomationsPage() {
  const config = computed(() => automationConfigs().SYSTEM_MIC_MUTE_AUTOMATIONS);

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

  return (
    <Pane scrollable testID="system-mic-mute-page">
      <SectionHeader
        icon="mic"
        title={t("systemMicMuteAutomations.title")}
        description={t("systemMicMuteAutomations.description")}
        actions={
          <Switch
            testID="mic-automations-master-switch"
            accessibilityLabel={t("systemMicMuteAutomations.title")}
            checked={config().enabled}
            onChange={(e) =>
              updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", { enabled: e.checked })
            }
          />
        }
      />

      <Card testID="mic-device-card">
        <CardContent class="gap-0">
          <SettingRow
            icon={systemMicMuted() ? "mic-off" : "mic"}
            iconTone={systemMicMuted() ? "destructive" : "success"}
            title={t("systemMicMuteAutomations.audioDevice.title")}
            description={t("systemMicMuteAutomations.audioDevice.description")}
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
                  updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
                    audioDevicePersistentId:
                      !e.value || e.value === NONE_DEVICE_VALUE ? null : e.value,
                  })
                }
              />
            </View>
          </SettingRow>
        </CardContent>
      </Card>

      <Card testID="mic-state-automations-card">
        <CardHeader>
          <CardTitle>{t("systemMicMuteAutomations.stateAutomations.title")}</CardTitle>
        </CardHeader>
        <CardContent class="gap-0">
          <SettingRow
            icon="moon"
            title={t("systemMicMuteAutomations.stateAutomations.onSleepModeEnable.title")}
            description={t("systemMicMuteAutomations.stateAutomations.onSleepModeEnable.description")}
          >
            <Select
              testID="mic-sleep-enable-select"
              accessibilityLabel={t("systemMicMuteAutomations.stateAutomations.onSleepModeEnable.title")}
              size="sm"
              class="w-44"
              items={muteActionItems()}
              value={config().onSleepModeEnableState}
              onChange={(e) => {
                if (e.value) {
                  updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
                    onSleepModeEnableState: e.value as SystemMicMuteStateOption,
                  });
                }
              }}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            icon="sun"
            title={t("systemMicMuteAutomations.stateAutomations.onSleepModeDisable.title")}
            description={t("systemMicMuteAutomations.stateAutomations.onSleepModeDisable.description")}
          >
            <Select
              testID="mic-sleep-disable-select"
              accessibilityLabel={t("systemMicMuteAutomations.stateAutomations.onSleepModeDisable.title")}
              size="sm"
              class="w-44"
              items={muteActionItems()}
              value={config().onSleepModeDisableState}
              onChange={(e) => {
                if (e.value) {
                  updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
                    onSleepModeDisableState: e.value as SystemMicMuteStateOption,
                  });
                }
              }}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            icon="sunset"
            title={t("systemMicMuteAutomations.stateAutomations.onSleepPreparation.title")}
            description={t("systemMicMuteAutomations.stateAutomations.onSleepPreparation.description")}
          >
            <Select
              testID="mic-sleep-prep-select"
              accessibilityLabel={t("systemMicMuteAutomations.stateAutomations.onSleepPreparation.title")}
              size="sm"
              class="w-44"
              items={muteActionItems()}
              value={config().onSleepPreparationState}
              onChange={(e) => {
                if (e.value) {
                  updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
                    onSleepPreparationState: e.value as SystemMicMuteStateOption,
                  });
                }
              }}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            icon="globe"
            title={t("systemMicMuteAutomations.vrchat.worldJoinBehaviour.title")}
            description={t("systemMicMuteAutomations.vrchat.worldJoinBehaviour.description")}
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
                  updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
                    vrchatWorldJoinBehaviour: e.value as VRChatMicrophoneWorldJoinBehaviour,
                  });
                }
              }}
            />
          </SettingRow>
        </CardContent>
      </Card>

      <Card testID="mic-overlay-indicator-card">
        <CardHeader>
          <CardTitle>{t("systemMicMuteAutomations.overlayIndicator.title")}</CardTitle>
          <CardDescription>{t("systemMicMuteAutomations.overlayIndicator.description")}</CardDescription>
        </CardHeader>
        <CardContent class="gap-0">
          <SettingRow
            icon="eye"
            title={t("systemMicMuteAutomations.overlayIndicator.enabled.title")}
            description={t("systemMicMuteAutomations.overlayIndicator.enabled.description")}
          >
            <Switch
              testID="mic-overlay-indicator-switch"
              accessibilityLabel={t("systemMicMuteAutomations.overlayIndicator.enabled.title")}
              checked={config().overlayMuteIndicator}
              onChange={(e) =>
                updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
                  overlayMuteIndicator: e.checked,
                })
              }
            />
          </SettingRow>

          <If when={config().overlayMuteIndicator}>
            <View class="gap-0 border-l-2 border-border pl-4">
              <Divider />

              <SettingRow
                title={t("systemMicMuteAutomations.overlayIndicator.opacity.title")}
                description={t("systemMicMuteAutomations.overlayIndicator.opacity.description")}
                bottom={
                  <View class="flex-row items-center gap-3">
                    <View class="min-w-0 flex-1">
                      <Slider
                        testID="mic-overlay-opacity-slider"
                        accessibilityLabel={t("systemMicMuteAutomations.overlayIndicator.opacity.title")}
                        min={5}
                        max={100}
                        step={1}
                        value={config().overlayMuteIndicatorOpacity}
                        onChange={(e) =>
                          updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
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
              >
                <Switch
                  testID="mic-overlay-fade-switch"
                  accessibilityLabel={t("systemMicMuteAutomations.overlayIndicator.fade.title")}
                  checked={config().overlayMuteIndicatorFade}
                  onChange={(e) =>
                    updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
                      overlayMuteIndicatorFade: e.checked,
                    })
                  }
                />
              </SettingRow>

              <Divider />

              <SettingRow
                title={t("systemMicMuteAutomations.overlayIndicator.voiceActivityMode.title")}
                description={t(
                  "systemMicMuteAutomations.overlayIndicator.voiceActivityMode.description"
                )}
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
                      updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
                        voiceActivationMode: e.value,
                      });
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
                  bottom={
                    <View class="flex-row items-center gap-3">
                      <View class="min-w-0 flex-1">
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
                            updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
                              hardwareVoiceActivationThreshold: Math.round(sliderNumber(e.value)),
                            })
                          }
                        />
                      </View>
                      <Text
                        testID="mic-hardware-threshold-value"
                        class="w-12 text-right font-mono text-(length:--type-sm) tabular-nums text-foreground"
                      >
                        {`${config().hardwareVoiceActivationThreshold}%`}
                      </Text>
                    </View>
                  }
                />
              </If>
            </View>
          </If>
        </CardContent>
      </Card>

      <Card testID="mic-controller-binding-card">
        <CardHeader>
          <CardTitle>{t("systemMicMuteAutomations.controllerBinding.title")}</CardTitle>
          <CardDescription>{t("systemMicMuteAutomations.controllerBinding.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Alert
            tone="info"
            icon="alert-triangle"
            description={t("systemMicMuteAutomations.controllerBinding.conflictWarning")}
          />

          <View class="gap-0">
            <SettingRow
              icon="gamepad"
              title={t("systemMicMuteAutomations.controllerBinding.enabled.title")}
              description={t("systemMicMuteAutomations.controllerBinding.enabled.description")}
            >
              <Switch
                testID="mic-controller-binding-switch"
                accessibilityLabel={t("systemMicMuteAutomations.controllerBinding.enabled.title")}
                checked={config().controllerBinding}
                onChange={(e) =>
                  updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
                    controllerBinding: e.checked,
                  })
                }
              />
            </SettingRow>

            <If when={config().controllerBinding}>
              <View class="gap-0 border-l-2 border-border pl-4">
                <Divider />

                <SettingRow
                  title={t("systemMicMuteAutomations.controllerBinding.binding.title")}
                  description={t("systemMicMuteAutomations.controllerBinding.binding.description")}
                >
                  <Button
                    testID="mic-open-binding-btn"
                    variant="outline"
                    size="sm"
                    icon="external-link"
                    label={t("shared.modals.open")}
                    onPress={() => void openSteamVRBindingConfiguration(true)}
                  />
                </SettingRow>

                <Divider />

                <SettingRow
                  title={t("systemMicMuteAutomations.controllerBinding.mode.title")}
                  description={t("systemMicMuteAutomations.controllerBinding.mode.description")}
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
                  description={t("systemMicMuteAutomations.controllerBinding.currentMode.description")}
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
                  bottom={
                    <View class="flex-row items-center gap-3">
                      <View class="min-w-0 flex-1">
                        <Slider
                          testID="mic-mute-sound-volume-slider"
                          accessibilityLabel={t("systemMicMuteAutomations.controllerBinding.volume.title")}
                          min={0}
                          max={200}
                          step={5}
                          value={config().muteSoundVolume}
                          onChange={(e) =>
                            updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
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

                <Divider />

                <SettingRow
                  title={t("systemMicMuteAutomations.controllerBinding.onSleepModeEnable.title")}
                  description={t(
                    "systemMicMuteAutomations.controllerBinding.onSleepModeEnable.description"
                  )}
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
                      if (
                        e.value === "NONE" ||
                        e.value === "TOGGLE" ||
                        e.value === "PUSH_TO_TALK"
                      ) {
                        updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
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
                      if (
                        e.value === "NONE" ||
                        e.value === "TOGGLE" ||
                        e.value === "PUSH_TO_TALK"
                      ) {
                        updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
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
                      if (
                        e.value === "NONE" ||
                        e.value === "TOGGLE" ||
                        e.value === "PUSH_TO_TALK"
                      ) {
                        updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
                          onSleepPreparationControllerBindingBehavior: e.value,
                        });
                      }
                    }}
                  />
                </SettingRow>
              </View>
            </If>
          </View>
        </CardContent>
      </Card>
    </Pane>
  );
}
