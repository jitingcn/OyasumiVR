import { computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import type { DMDeviceType, DeviceSelection } from "../../models";
import { deviceTags, knownDevices } from "../../services";
import { Badge, Button, Checkbox, Dialog, Divider } from "../../ui";
import {
  countDeviceSelection,
  EMPTY_DEVICE_SELECTION,
  hasDeviceSelection,
  toggleSelectionDevice,
  toggleSelectionTag,
  toggleSelectionType,
} from "./shared";

export interface DeviceSelectionControlProps {
  selection: DeviceSelection;
  allowedTypes: readonly DMDeviceType[];
  onChange: (next: DeviceSelection) => void;
  testID?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
}

/** Compact trigger button + modal dialog for picking device types, tags, and individual devices. */
export function DeviceSelectionControl(props: DeviceSelectionControlProps) {
  const open = signal(false);

  const applicableDevices = computed(() =>
    knownDevices().filter(
      (device) => !device.disabled && props.allowedTypes.includes(device.deviceType)
    )
  );

  const selectedCount = computed(() => countDeviceSelection(props.selection));

  const buttonLabel = computed(() => {
    const count = selectedCount();
    return count > 0
      ? t("comp.device-selector.withDevices", { count })
      : t("comp.device-selector.noSelection");
  });

  const summaryBadges = computed(() => {
    const labels: string[] = [];
    for (const type of props.selection.types) {
      labels.push(t(`device-manager.deviceSelector.deviceTypes.${type}`));
    }
    const tags = deviceTags();
    for (const tagId of props.selection.tagIds) {
      const tag = tags.find((entry) => entry.id === tagId);
      if (tag) labels.push(tag.name);
    }
    const devices = knownDevices();
    for (const deviceId of props.selection.devices) {
      const device = devices.find((entry) => entry.id === deviceId);
      if (device) labels.push(device.nickname || device.defaultName);
    }
    return labels;
  });

  return (
    <View class="flex-row flex-wrap items-center justify-end gap-2">
      <If when={summaryBadges().length > 0}>
        <View class="flex-row flex-wrap items-center justify-end gap-1">
          <Each of={summaryBadges().slice(0, 3)} key={(label) => label}>
            {(label) => <Badge label={label()} tone="primary" size="sm" />}
          </Each>
          <If when={summaryBadges().length > 3}>
            <Badge label={`+${summaryBadges().length - 3}`} tone="secondary" size="sm" />
          </If>
        </View>
      </If>

      <Button
        testID={props.testID}
        variant={selectedCount() > 0 ? "secondary" : "outline"}
        size="sm"
        icon="layers"
        label={buttonLabel()}
        disabled={props.disabled}
        accessibilityLabel={props.accessibilityLabel ?? buttonLabel()}
        onPress={() => open.set(true)}
      />

      <Dialog
        open={open()}
        onOpenChange={(e) => open.set(e.open)}
        title={t("device-manager.deviceSelector.title")}
        showCloseButton
        size="md"
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              label={t("device-manager.deviceSelector.deselectAll")}
              disabled={!hasDeviceSelection(props.selection)}
              onPress={() =>
                props.onChange({
                  devices: [...EMPTY_DEVICE_SELECTION.devices],
                  types: [...EMPTY_DEVICE_SELECTION.types],
                  tagIds: [...EMPTY_DEVICE_SELECTION.tagIds],
                })
              }
            />
            <Button
              variant="primary"
              size="sm"
              label={t("shared.modals.close")}
              onPress={() => open.set(false)}
            />
          </>
        }
      >
        <View class="gap-4">
          <View class="gap-2">
            <Text role="header" class="text-(length:--type-xs) font-semibold uppercase text-muted-foreground">
              {t("device-manager.tabs.devices")}
            </Text>
            <View class="gap-1">
              <Each of={props.allowedTypes} key={(deviceType) => deviceType}>
                {(deviceType) => (
                  <Checkbox
                    testID={props.testID ? `${props.testID}-type-${deviceType()}` : undefined}
                    label={t(`device-manager.deviceSelector.deviceTypes.${deviceType()}`)}
                    checked={props.selection.types.includes(deviceType())}
                    onChange={() => props.onChange(toggleSelectionType(props.selection, deviceType()))}
                  />
                )}
              </Each>
            </View>
          </View>

          <Divider />

          <View class="gap-2">
            <Text role="header" class="text-(length:--type-xs) font-semibold uppercase text-muted-foreground">
              {t("device-manager.deviceSelector.deviceTags")}
            </Text>
            <If
              when={deviceTags().length > 0}
              else={
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {t("device-manager.deviceSelector.noTagsConfigured")}
                </Text>
              }
            >
              <View class="gap-1">
                <Each of={deviceTags()} key={(tag) => tag.id}>
                  {(tag) => (
                    <Checkbox
                      testID={props.testID ? `${props.testID}-tag-${tag().id}` : undefined}
                      label={tag().name}
                      checked={props.selection.tagIds.includes(tag().id)}
                      onChange={() => props.onChange(toggleSelectionTag(props.selection, tag().id))}
                    />
                  )}
                </Each>
              </View>
            </If>
          </View>

          <Divider />

          <View class="gap-2">
            <Text role="header" class="text-(length:--type-xs) font-semibold uppercase text-muted-foreground">
              {t("device-manager.deviceSelector.individualDevices")}
            </Text>
            <If
              when={applicableDevices().length > 0}
              else={
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {t("device-manager.deviceSelector.noApplicableDevicesKnown")}
                </Text>
              }
            >
              <View class="gap-1">
                <Each of={applicableDevices()} key={(device) => device.id}>
                  {(device) => (
                    <Checkbox
                      testID={props.testID ? `${props.testID}-device-${device().id}` : undefined}
                      label={device().nickname || device().defaultName}
                      description={device().typeName}
                      checked={props.selection.devices.includes(device().id)}
                      onChange={() => props.onChange(toggleSelectionDevice(props.selection, device().id))}
                    />
                  )}
                </Each>
              </View>
            </If>
          </View>
        </View>
      </Dialog>
    </View>
  );
}
