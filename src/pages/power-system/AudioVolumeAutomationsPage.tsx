import { computed, signal, Text, View } from "nsh";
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
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  Divider,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Pane,
  SectionHeader,
  SegmentedControl,
  Select,
  SettingRow,
  Slider,
  Switch,
  Tabs,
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

  const commitSlotList = (nextList: AudioVolumeAutomation[], enableIfFirst = false) => {
    const cfg = config();
    const wasEmpty =
      cfg.onSleepEnableAutomations.length === 0 &&
      cfg.onSleepDisableAutomations.length === 0 &&
      cfg.onSleepPreparationAutomations.length === 0;
    updateAutomationConfig("AUDIO_DEVICE_AUTOMATIONS", {
      [slotField(activeSlot())]: nextList,
      ...(enableIfFirst && wasEmpty && nextList.length > 0 ? { enabled: true } : {}),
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
    commitSlotList([...activeAutomations(), nextItem], true);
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
            volume: entry.type === "SET_VOLUME" ? entry.volume : 50,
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
    <Pane scrollable testID="audio-volume-automations-page">
      <SectionHeader
        icon="volume-2"
        title={t("audio-volume-automations.title")}
        description={t("audio-volume-automations.description")}
        actions={
          <Switch
            testID="audio-automations-master-switch"
            accessibilityLabel={t("audio-volume-automations.title")}
            checked={config().enabled}
            onChange={(e) =>
              updateAutomationConfig("AUDIO_DEVICE_AUTOMATIONS", { enabled: e.checked })
            }
          />
        }
      />

      <Tabs
        testID="audio-volume-tabs"
        value={activeSlot()}
        onChange={(e) => activeSlot.set(e.value)}
        options={[
          {
            value: "onSleepEnable",
            label: t("audio-volume-automations.onSleepEnable.title"),
            icon: "moon",
            badge: config().onSleepEnableAutomations.length,
          },
          {
            value: "onSleepDisable",
            label: t("audio-volume-automations.onSleepDisable.title"),
            icon: "sun",
            badge: config().onSleepDisableAutomations.length,
          },
          {
            value: "onSleepPreparation",
            label: t("audio-volume-automations.onSleepPreparation.title"),
            icon: "sunset",
            badge: config().onSleepPreparationAutomations.length,
          },
        ]}
      />

      <Card testID="audio-volume-slot-card">
        <CardHeader>
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <View class="min-w-0 flex-1 gap-1">
              <CardTitle>{t(`audio-volume-automations.${activeSlot()}.title`)}</CardTitle>
              <CardDescription>
                {t(`audio-volume-automations.${activeSlot()}.description`)}
              </CardDescription>
            </View>
            <Button
              testID="audio-add-action-btn"
              variant="primary"
              size="sm"
              icon="plus"
              label={t("audio-volume-automations.selectDevice")}
              onPress={() => pickerOpen.set(true)}
            />
          </View>
        </CardHeader>

        <CardContent>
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
                  <Card
                    testID={`audio-action-card-${entry().audioDeviceRef.persistentId}`}
                    variant="inset"
                    padding="sm"
                  >
                    <View class="gap-2">
                      <View class="flex-row flex-wrap items-center justify-between gap-2">
                        <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
                          <Icon
                            name={entry().audioDeviceRef.type === "Render" ? "volume-2" : "mic"}
                            size={16}
                            tone="primary"
                          />
                          <View class="min-w-0 flex-1 gap-0.5">
                            <View class="flex-row flex-wrap items-center gap-1.5">
                              <If when={entry().audioDeviceRef.persistentId.startsWith("DEFAULT_")}>
                                <Badge
                                  size="sm"
                                  tone="primary"
                                  label={t("audio-volume-automations.picker.defaultDevice")}
                                />
                              </If>
                              <Text class="truncate text-(length:--type-sm) font-semibold text-foreground">
                                {entry().audioDeviceRef.name.display}
                              </Text>
                            </View>
                            <If when={Boolean(entry().audioDeviceRef.name.driver)}>
                              <Text class="truncate text-(length:--type-xs) text-muted-foreground">
                                {entry().audioDeviceRef.name.driver}
                              </Text>
                            </If>
                          </View>
                        </View>

                        <View class="flex-row items-center gap-2 shrink-0">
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
                        </View>
                      </View>

                      <If when={entry().type === "SET_VOLUME"}>
                        <View class="flex-row items-center gap-3 pt-1">
                          <Text class="text-(length:--type-xs) text-muted-foreground">
                            {t("audio-volume-automations.volume.title")}
                          </Text>
                          <View class="min-w-0 flex-1">
                            <Slider
                              testID={`audio-volume-slider-${entry().audioDeviceRef.persistentId}`}
                              accessibilityLabel={`${entry().audioDeviceRef.name.display} ${t("audio-volume-automations.volume.title")}`}
                              min={0}
                              max={100}
                              step={1}
                              value={entry().type === "SET_VOLUME" ? (entry() as { volume: number }).volume : 100}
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
                      </If>

                      <If
                        when={
                          activeSlot() === "onSleepEnable" || activeSlot() === "onSleepDisable"
                        }
                      >
                        <Divider />
                        <SettingRow
                          compact
                          title={t("audio-volume-automations.applyOnStart.title")}
                          description={t(
                            `audio-volume-automations.applyOnStart.description.${activeSlot()}`
                          )}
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
                    </View>
                  </Card>
                )}
              </Each>
            </View>
          </If>
        </CardContent>
      </Card>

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
            <SegmentedControl
              testID="audio-picker-type-segment"
              value={pickerDeviceType()}
              onChange={(e) => pickerDeviceType.set(e.value)}
              options={[
                {
                  value: "Render",
                  label: t("audio-volume-automations.volume.title"),
                  icon: "volume-2",
                },
                {
                  value: "Capture",
                  label: t("comp.event-log.filters.categories.systemMic"),
                  icon: "mic",
                },
              ]}
            />
            <Field class="w-44">
              <Select
                testID="audio-picker-action-select"
                accessibilityLabel={t("audio-volume-automations.volume.title")}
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
                        <Button
                          testID={`audio-pick-device-${device().persistentId ?? device().id}`}
                          size="sm"
                          variant={isAdded() ? "secondary" : "primary"}
                          icon={isAdded() ? "check" : "plus"}
                          disabled={isAdded()}
                          label={isAdded() ? t("shared.modals.ok") : t("frame-limiter.add-application-modal.add")}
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
