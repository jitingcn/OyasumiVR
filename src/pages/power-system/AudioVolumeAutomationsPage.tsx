import { computed, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { t } from "../../i18n";
import type {
  AudioDevice,
  AudioDeviceType,
  AudioVolumeAutomation,
  AudioVolumeAutomationType,
} from "../../models";
import {
  audioDevices,
  automationConfigs,
  getPersistentIdForAudioDevice,
  parseAudioDeviceName,
  updateAutomationConfig,
} from "../../services";
import {
  Badge,
  Button,
  Card,
  Dialog,
  Divider,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Pane,
  Select,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Slider,
  Switch,
  Tabs,
  controlMotion,
  focusRing,
  type SelectItem,
} from "../../ui";
import { sliderNumber } from "./shared";

type AudioSlot = "onSleepEnable" | "onSleepDisable" | "onSleepPreparation";

const AUDIO_ACTION_TYPES: readonly AudioVolumeAutomationType[] = [
  "SET_VOLUME",
  "MUTE",
  "UNMUTE",
];

function slotField(slot: AudioSlot) {
  switch (slot) {
    case "onSleepEnable":
      return "onSleepEnableAutomations" as const;
    case "onSleepDisable":
      return "onSleepDisableAutomations" as const;
    case "onSleepPreparation":
      return "onSleepPreparationAutomations" as const;
  }
}

/** Audio Volume Automations view for configuring playback and capture device volume/mute actions across sleep events. */
export function AudioVolumeAutomationsPage() {
  const activeSlot = signal<AudioSlot>("onSleepEnable");
  const pickerOpen = signal(false);
  const pickerDeviceType = signal<AudioDeviceType>("Render");
  const pickerActionType = signal<AudioVolumeAutomationType>("SET_VOLUME");

  const config = computed(() => automationConfigs().AUDIO_DEVICE_AUTOMATIONS);

  const activeAutomations = computed<AudioVolumeAutomation[]>(() => {
    const cfg = config();
    return cfg[slotField(activeSlot())];
  });

  const configuredPersistentIds = computed<ReadonlySet<string>>(
    () => new Set(activeAutomations().map((entry) => entry.audioDeviceRef.persistentId))
  );

  const actionOptions = computed<SelectItem[]>(() =>
    AUDIO_ACTION_TYPES.map((type) => ({
      value: type,
      title: t(`audio-volume-automations.actionOptions.${type}`),
    }))
  );

  const pickerCandidates = computed<AudioDevice[]>(() => {
    const type = pickerDeviceType();
    const matching = audioDevices().filter((device) => device.deviceType === type);
    const defaultDevice = matching.find((device) => device.default);
    const list: AudioDevice[] = [];
    if (defaultDevice) {
      list.push({
        ...defaultDevice,
        persistentId: type === "Render" ? "DEFAULT_RENDER" : "DEFAULT_CAPTURE",
        parsedName: defaultDevice.parsedName ?? parseAudioDeviceName(defaultDevice.name),
      });
    }
    for (const device of matching) {
      list.push({
        ...device,
        persistentId: device.persistentId ?? getPersistentIdForAudioDevice(device),
        parsedName: device.parsedName ?? parseAudioDeviceName(device.name),
      });
    }
    return list;
  });

  const commitSlotList = (nextList: AudioVolumeAutomation[]) => {
    updateAutomationConfig("AUDIO_DEVICE_AUTOMATIONS", {
      enabled: true,
      [slotField(activeSlot())]: nextList,
    });
  };

  const addDeviceAction = (device: AudioDevice) => {
    const persistentId = device.persistentId ?? getPersistentIdForAudioDevice(device);
    if (configuredPersistentIds().has(persistentId)) return;
    const actionType = pickerActionType();
    const ref = {
      persistentId,
      type: device.deviceType,
      name: device.parsedName ?? parseAudioDeviceName(device.name),
    };
    const nextItem: AudioVolumeAutomation =
      actionType === "SET_VOLUME"
        ? {
            type: "SET_VOLUME",
            volume: Math.round(device.volume * 100),
            applyOnStart: true,
            audioDeviceRef: ref,
          }
        : {
            type: actionType,
            applyOnStart: true,
            audioDeviceRef: ref,
          };
    commitSlotList([...activeAutomations(), nextItem]);
    pickerOpen.set(false);
  };

  const removeAction = (persistentId: string) => {
    commitSlotList(
      activeAutomations().filter((entry) => entry.audioDeviceRef.persistentId !== persistentId)
    );
  };

  const changeActionType = (persistentId: string, nextType: AudioVolumeAutomationType) => {
    commitSlotList(
      activeAutomations().map((entry) => {
        if (entry.audioDeviceRef.persistentId !== persistentId) return entry;
        if (nextType === "SET_VOLUME") {
          return {
            type: "SET_VOLUME",
            volume: entry.type === "SET_VOLUME" ? entry.volume : 100,
            applyOnStart: entry.applyOnStart,
            audioDeviceRef: entry.audioDeviceRef,
          };
        }
        return {
          type: nextType,
          applyOnStart: entry.applyOnStart,
          audioDeviceRef: entry.audioDeviceRef,
        };
      })
    );
  };

  const changeVolume = (persistentId: string, volume: number) => {
    commitSlotList(
      activeAutomations().map((entry) => {
        if (entry.audioDeviceRef.persistentId !== persistentId || entry.type !== "SET_VOLUME") {
          return entry;
        }
        return { ...entry, volume };
      })
    );
  };

  const toggleApplyOnStart = (persistentId: string, applyOnStart: boolean) => {
    commitSlotList(
      activeAutomations().map((entry) =>
        entry.audioDeviceRef.persistentId === persistentId
          ? { ...entry, applyOnStart }
          : entry
      )
    );
  };

  return (
    <Pane
      scrollable
      testID="audio-volume-automations-page"
      title={t("audio-volume-automations.title")}
      tabs={
        <Tabs
          testID="audio-volume-tabs"
          value={activeSlot()}
          onChange={(e) => activeSlot.set(e.value)}
          options={[
            {
              value: "onSleepEnable",
              label: t("audio-volume-automations.onSleepEnable.title"),
              badge: config().onSleepEnableAutomations.length,
            },
            {
              value: "onSleepDisable",
              label: t("audio-volume-automations.onSleepDisable.title"),
              badge: config().onSleepDisableAutomations.length,
            },
            {
              value: "onSleepPreparation",
              label: t("audio-volume-automations.onSleepPreparation.title"),
              badge: config().onSleepPreparationAutomations.length,
            },
          ]}
        />
      }
    >
      <Text class="text-(length:--type-sm) text-muted-foreground">
        {t("audio-volume-automations.description")}
      </Text>

      <SettingCategory
        testID="audio-volume-slot-card"
        title={t(`audio-volume-automations.${activeSlot()}.title`)}
        description={t(`audio-volume-automations.${activeSlot()}.description`)}
        headerEnd={
          <Button
            testID="audio-add-action-btn"
            variant="primary"
            size="sm"
            icon="plus"
            label={t("audio-volume-automations.selectDevice")}
            onPress={() => pickerOpen.set(true)}
          />
        }
      >
        <If
          when={activeAutomations().length > 0}
          else={
            <EmptyState
              testID="audio-slot-empty"
              icon="volume-x"
              title={t("audio-volume-automations.devices.title.noDevices")}
              description={t("audio-volume-automations.devices.description")}
              action={
                <Button
                  testID="audio-empty-add-btn"
                  variant="secondary"
                  size="sm"
                  icon="plus"
                  label={t("audio-volume-automations.selectDevice")}
                  onPress={() => pickerOpen.set(true)}
                />
              }
            />
          }
        >
          <View class="gap-3">
            <Text class="text-(length:--type-xs) font-medium text-muted-foreground">
              {t("audio-volume-automations.automations.label", {
                count: activeAutomations().length,
              })}
            </Text>

            <Each of={activeAutomations()} key={(entry) => entry.audioDeviceRef.persistentId}>
              {(entry) => (
                <SettingList testID={`audio-action-card-${entry().audioDeviceRef.persistentId}`}>
                  <SettingRow
                    leading={
                      <Icon
                        name={entry().audioDeviceRef.type === "Render" ? "volume-2" : "mic"}
                        size={18}
                        tone="primary"
                      />
                    }
                    title={
                      entry().audioDeviceRef.persistentId.startsWith("DEFAULT_")
                        ? `${t("audio-volume-automations.picker.defaultDevice")}: ${entry().audioDeviceRef.name.display}`
                        : entry().audioDeviceRef.name.display
                    }
                    description={entry().audioDeviceRef.name.driver || undefined}
                  >
                    <Select
                      testID={`audio-action-type-${entry().audioDeviceRef.persistentId}`}
                      accessibilityLabel={`${entry().audioDeviceRef.name.display} action`}
                      size="sm"
                      class="w-40"
                      items={actionOptions()}
                      value={entry().type}
                      onChange={(e) => {
                        if (
                          e.value === "SET_VOLUME" ||
                          e.value === "MUTE" ||
                          e.value === "UNMUTE"
                        ) {
                          changeActionType(entry().audioDeviceRef.persistentId, e.value);
                        }
                      }}
                    />
                    <IconButton
                      testID={`audio-remove-btn-${entry().audioDeviceRef.persistentId}`}
                      icon="trash"
                      size="sm"
                      variant="ghost"
                      accessibilityLabel={t("audio-volume-automations.removeDevice")}
                      onPress={() => removeAction(entry().audioDeviceRef.persistentId)}
                    />
                  </SettingRow>

                  <If
                    when={
                      entry().type === "SET_VOLUME" ||
                      activeSlot() === "onSleepEnable" ||
                      activeSlot() === "onSleepDisable"
                    }
                  >
                    <SettingRowGroup>
                      <If when={entry().type === "SET_VOLUME"}>
                        <SettingRow
                          compact
                          title={t("audio-volume-automations.volume.title")}
                          description={t("audio-volume-automations.volume.description")}
                          onResetDefault={
                            entry().type === "SET_VOLUME" &&
                            (entry() as { volume: number }).volume !== 100
                              ? () => changeVolume(entry().audioDeviceRef.persistentId, 100)
                              : undefined
                          }
                          bottom={
                            <View class="flex-row items-center gap-3">
                              <View class="min-w-0 flex-1">
                                <Slider
                                  testID={`audio-volume-slider-${entry().audioDeviceRef.persistentId}`}
                                  accessibilityLabel={`${entry().audioDeviceRef.name.display} ${t("audio-volume-automations.volume.title")}`}
                                  min={0}
                                  max={100}
                                  step={1}
                                  value={
                                    entry().type === "SET_VOLUME"
                                      ? (entry() as { volume: number }).volume
                                      : 100
                                  }
                                  onChange={(e) =>
                                    changeVolume(
                                      entry().audioDeviceRef.persistentId,
                                      Math.round(sliderNumber(e.value))
                                    )
                                  }
                                />
                              </View>
                              <Text
                                testID={`audio-volume-value-${entry().audioDeviceRef.persistentId}`}
                                class="w-12 text-right font-mono text-(length:--type-sm) tabular-nums text-foreground"
                              >
                                {`${entry().type === "SET_VOLUME" ? (entry() as { volume: number }).volume : 100}%`}
                              </Text>
                            </View>
                          }
                        />
                      </If>

                      <If
                        when={
                          entry().type === "SET_VOLUME" &&
                          (activeSlot() === "onSleepEnable" || activeSlot() === "onSleepDisable")
                        }
                      >
                        <Divider />
                      </If>

                      <If
                        when={
                          activeSlot() === "onSleepEnable" || activeSlot() === "onSleepDisable"
                        }
                      >
                        <SettingRow
                          compact
                          title={t("audio-volume-automations.applyOnStart.title")}
                          description={t(
                            `audio-volume-automations.applyOnStart.description.${activeSlot()}`
                          )}
                          onResetDefault={
                            !entry().applyOnStart
                              ? () => toggleApplyOnStart(entry().audioDeviceRef.persistentId, true)
                              : undefined
                          }
                        >
                          <Switch
                            testID={`audio-apply-start-${entry().audioDeviceRef.persistentId}`}
                            accessibilityLabel={t("audio-volume-automations.applyOnStart.title")}
                            checked={entry().applyOnStart}
                            onChange={(e) =>
                              toggleApplyOnStart(entry().audioDeviceRef.persistentId, e.checked)
                            }
                          />
                        </SettingRow>
                      </If>
                    </SettingRowGroup>
                  </If>
                </SettingList>
              )}
            </Each>
          </View>
        </If>
      </SettingCategory>

      <Dialog
        testID="audio-picker-dialog"
        open={pickerOpen()}
        onOpenChange={(e) => pickerOpen.set(e.open)}
        title={t("audio-volume-automations.picker.title")}
        showCloseButton
        size="md"
        footer={
          <Button
            variant="secondary"
            size="sm"
            label={t("shared.modals.close")}
            onPress={() => pickerOpen.set(false)}
          />
        }
      >
        <View class="gap-3">
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <View
              testID="audio-picker-type-segment"
              class="flex-row items-center gap-1 rounded-(--radius) bg-surface-0 p-1"
            >
              <BaseButton
                testID="audio-picker-tab-render"
                selected={pickerDeviceType() === "Render"}
                accessibilityLabel={t("audio-volume-automations.devices.description")}
                onPress={() => pickerDeviceType.set("Render")}
                class={`h-8 w-14 items-center justify-center rounded-(--radius) ${
                  pickerDeviceType() === "Render"
                    ? "bg-primary"
                    : "hover:bg-surface-2"
                } active:opacity-80 ${focusRing} ${controlMotion}`}
              >
                <Icon
                  name="volume"
                  size={16}
                  mono
                  tone={pickerDeviceType() === "Render" ? "primary-foreground" : "muted-foreground"}
                />
              </BaseButton>
              <BaseButton
                testID="audio-picker-tab-capture"
                selected={pickerDeviceType() === "Capture"}
                accessibilityLabel={t("audio-volume-automations.selectDevice")}
                onPress={() => pickerDeviceType.set("Capture")}
                class={`h-8 w-14 items-center justify-center rounded-(--radius) ${
                  pickerDeviceType() === "Capture"
                    ? "bg-primary"
                    : "hover:bg-surface-2"
                } active:opacity-80 ${focusRing} ${controlMotion}`}
              >
                <Icon
                  name="mic"
                  size={16}
                  mono
                  tone={
                    pickerDeviceType() === "Capture" ? "primary-foreground" : "muted-foreground"
                  }
                />
              </BaseButton>
            </View>

            <Field class="w-44">
              <Select
                testID="audio-picker-action-select"
                accessibilityLabel={t("audio-volume-automations.picker.title")}
                size="sm"
                items={actionOptions()}
                value={pickerActionType()}
                onChange={(e) => {
                  if (
                    e.value === "SET_VOLUME" ||
                    e.value === "MUTE" ||
                    e.value === "UNMUTE"
                  ) {
                    pickerActionType.set(e.value);
                  }
                }}
              />
            </Field>
          </View>

          <Divider />

          <If
            when={pickerCandidates().length > 0}
            else={
              <EmptyState
                icon="volume-x"
                title={
                  pickerDeviceType() === "Capture"
                    ? t("audio-volume-automations.picker.noCaptureDevices")
                    : t("audio-volume-automations.picker.noPlaybackDevices")
                }
              />
            }
          >
            <View class="gap-2">
              <Each of={pickerCandidates()} key={(device) => device.persistentId ?? device.id}>
                {(device) => {
                  const isAdded = () =>
                    configuredPersistentIds().has(
                      device().persistentId ?? getPersistentIdForAudioDevice(device())
                    );
                  return (
                    <Card variant="inset" padding="sm">
                      <View class="flex-row items-center justify-between gap-3">
                        <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
                          <Icon
                            name={device().deviceType === "Render" ? "volume-2" : "mic"}
                            size={16}
                            tone="muted-foreground"
                          />
                          <View class="min-w-0 flex-1 gap-0.5">
                            <View class="flex-row flex-wrap items-center gap-1.5">
                              <If when={Boolean(device().persistentId?.startsWith("DEFAULT_"))}>
                                <Badge
                                  size="sm"
                                  tone="primary"
                                  label={t("audio-volume-automations.picker.defaultDevice")}
                                />
                              </If>
                              <Text class="truncate text-(length:--type-sm) font-medium text-foreground">
                                {device().parsedName?.display ?? device().name}
                              </Text>
                            </View>
                            <If when={Boolean(device().parsedName?.driver)}>
                              <Text class="truncate text-(length:--type-xs) text-muted-foreground">
                                {device().parsedName?.driver ?? ""}
                              </Text>
                            </If>
                          </View>
                        </View>
                        <IconButton
                          testID={`audio-pick-device-${device().persistentId ?? device().id}`}
                          size="sm"
                          variant={isAdded() ? "secondary" : "primary"}
                          icon={isAdded() ? "check" : "add"}
                          disabled={isAdded()}
                          accessibilityLabel={t("audio-volume-automations.selectDevice")}
                          onPress={() => addDeviceAction(device())}
                        />
                      </View>
                    </Card>
                  );
                }}
              </Each>
            </View>
          </If>
        </View>
      </Dialog>
    </Pane>
  );
}
