import { computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  DEVICE_MANAGER_TAG_COLORS,
  type DMDeviceTag,
  type DMDeviceType,
  type DMKnownDevice,
  type LighthouseDevice,
  type OVRDevice,
} from "../../models";
import {
  addTagToDevice,
  createTag,
  deleteTag,
  deviceNeedsIdentifier,
  deviceTags,
  forgetKnownDevice,
  getSteamFramePairingForDevice,
  getTagsForKnownDevice,
  isDeviceObserved,
  knownDevices,
  lighthouseDevices,
  lighthouseScanning,
  lighthouseStatus,
  navigateTo,
  openvrDevices,
  refreshLighthouseDevices,
  refreshOpenvrDevices,
  removeSteamFramePairing,
  removeTagFromDevice,
  scanLighthouses,
  setDeviceNickname,
  setLighthousePowerStateForUser,
  turnOffOvrDeviceForUser,
  updateTag,
} from "../../services";
import {
  AlertDialog,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Dialog,
  Divider,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Input,
  Pane,
  SectionHeader,
  Select,
  StatusDot,
  Tabs,
  type BadgeTone,
  type IconName,
  type SelectItem,
} from "../../ui";
import {
  batteryBadgeTone,
  deviceDisplayName,
  deviceTypeIcon,
  findLiveLighthouseForKnown,
  findLiveOvrForKnown,
  formatBatteryPercent,
  sanitizeTagIdForTest,
} from "./shared";

export interface DeviceManagerPageProps {
  onOpenDevice?: (deviceId: string) => void;
  initialTab?: "devices" | "tags";
}

type DeviceGroupType = DMDeviceType | "PREVIOUSLY_SEEN";

interface DeviceGroup {
  type: DeviceGroupType;
  icon: IconName;
  label: string;
  devices: DMKnownDevice[];
}

const LIVE_TYPE_ORDER: readonly DMDeviceType[] = ["HMD", "CONTROLLER", "TRACKER", "LIGHTHOUSE"];

function lighthousePowerTone(state: LighthouseDevice["powerState"]): BadgeTone {
  switch (state) {
    case "on":
      return "success";
    case "booting":
      return "info";
    case "sleep":
    case "standby":
      return "secondary";
    default:
      return "default";
  }
}

function lighthousePowerLabel(state: LighthouseDevice["powerState"]): string {
  switch (state) {
    case "on":
      return t("device-manager.actions.powerOn");
    case "booting":
      return t("device-manager.status.turningOn");
    case "sleep":
      return t("settings.general.lighthousePowerControl.powerOffMode.sleep.title");
    case "standby":
      return t("settings.general.lighthousePowerControl.powerOffMode.standby.title");
    default:
      return state;
  }
}

interface DeviceRowProps {
  device: DMKnownDevice;
  liveOvr?: OVRDevice;
  liveLighthouse?: LighthouseDevice;
  observed: boolean;
  onOpen: (deviceId: string) => void;
  onEditNickname: (device: DMKnownDevice) => void;
  onRequestForget: (device: DMKnownDevice) => void;
}

function DeviceRow(props: DeviceRowProps) {
  const tags = computed(() => getTagsForKnownDevice(props.device));
  const displayName = () => deviceDisplayName(props.device);
  const safeId = () => sanitizeTagIdForTest(props.device.id);
  const isOvrLive = () => props.liveOvr !== undefined && props.liveOvr.isConnected;
  const isLhLive = () => props.liveLighthouse !== undefined;
  const isActive = () => props.observed || isOvrLive() || isLhLive();

  return (
    <Card
      testID={`dm-device-card-${safeId()}`}
      padding="sm"
      class={props.device.disabled ? "opacity-60" : ""}
    >
      <View class="flex-row flex-wrap items-center justify-between gap-3">
        <View class="min-w-0 flex-1 flex-row items-center gap-3">
          <View class="size-9 shrink-0 items-center justify-center rounded-(--radius) bg-surface-2 border border-border">
            <Icon
              name={deviceTypeIcon(props.device.deviceType)}
              size={18}
              tone={isActive() ? "primary" : "muted-foreground"}
            />
          </View>
          <View class="min-w-0 flex-1 gap-1">
            <View class="flex-row flex-wrap items-center gap-2">
              <StatusDot
                status={
                  props.device.disabled
                    ? "muted"
                    : isActive()
                      ? "online"
                      : "offline"
                }
                size="sm"
                accessibilityLabel={isActive() ? "Connected" : t("device-manager.detail.notConnected")}
              />
              <Text class="truncate text-(length:--type-base) font-semibold text-foreground">
                {displayName()}
              </Text>
              <If when={props.device.disabled}>
                <Badge size="sm" tone="warning" label={t("device-manager.config.disabled.tooltip")} />
              </If>
              <If when={!isActive()}>
                <Badge size="sm" tone="secondary" label={t("device-manager.detail.notConnected")} />
              </If>
            </View>
            <View class="flex-row flex-wrap items-center gap-2">
              <Text class="text-(length:--type-xs) text-muted-foreground">
                {props.device.nickname
                  ? `${props.device.typeName} - ${props.device.defaultName}`
                  : props.device.typeName}
              </Text>
              <If when={props.liveOvr !== undefined && (props.liveOvr.providesBatteryStatus || props.liveOvr.isCharging)}>
                <Badge
                  testID={`dm-device-battery-${safeId()}`}
                  size="sm"
                  tone={batteryBadgeTone(props.liveOvr?.battery, props.liveOvr?.isCharging)}
                  icon={props.liveOvr?.isCharging ? "battery-charging" : "battery"}
                  label={`${formatBatteryPercent(props.liveOvr?.battery)}%`}
                />
              </If>
              <If when={Boolean(props.liveOvr?.isCharging)}>
                <Badge
                  testID={`dm-device-charging-${safeId()}`}
                  size="sm"
                  tone="success"
                  icon="zap"
                  label="Charging"
                />
              </If>
              <If when={props.liveLighthouse !== undefined}>
                <Badge
                  testID={`dm-lh-state-${safeId()}`}
                  size="sm"
                  tone={lighthousePowerTone(props.liveLighthouse!.powerState)}
                  label={lighthousePowerLabel(props.liveLighthouse!.powerState)}
                />
              </If>
            </View>
            <If when={tags().length > 0}>
              <View class="flex-row flex-wrap items-center gap-1.5 pt-0.5">
                <Each of={tags()} key={(tag) => tag.id}>
                  {(tag) => (
                    <Badge size="sm" tone="default" testID={`dm-device-tag-${safeId()}-${sanitizeTagIdForTest(tag().id)}`}>
                      <View
                        class="size-2 shrink-0 rounded-full border border-border"
                        style={{ backgroundColor: tag().color }}
                      />
                      <Text class="text-(length:--type-xs) font-medium text-foreground">
                        {tag().name}
                      </Text>
                    </Badge>
                  )}
                </Each>
              </View>
            </If>
          </View>
        </View>

        <View class="shrink-0 flex-row flex-wrap items-center gap-1.5">
          <If when={props.liveOvr !== undefined && props.liveOvr.canPowerOff}>
            <Button
              testID={`dm-power-off-${safeId()}`}
              variant="secondary"
              size="sm"
              icon="power"
              loading={Boolean(props.liveOvr?.isTurningOff)}
              disabled={props.device.disabled || Boolean(props.liveOvr?.isTurningOff)}
              label={
                props.liveOvr?.isTurningOff
                  ? t("device-manager.status.turningOff")
                  : t("device-manager.actions.powerOff")
              }
              onPress={() => {
                if (props.liveOvr) {
                  void turnOffOvrDeviceForUser(props.liveOvr, displayName());
                }
              }}
            />
          </If>

          <If when={props.liveLighthouse !== undefined}>
            <View class="flex-row items-center gap-1">
              <Button
                testID={`dm-lh-on-${safeId()}`}
                variant={props.liveLighthouse?.powerState === "on" ? "success" : "secondary"}
                size="sm"
                icon="power"
                loading={props.liveLighthouse?.transitioningToPowerState === "on"}
                disabled={
                  props.device.disabled ||
                  (props.liveLighthouse !== undefined && deviceNeedsIdentifier(props.liveLighthouse)) ||
                  props.liveLighthouse?.transitioningToPowerState !== undefined
                }
                label={t("device-manager.actions.powerOn")}
                onPress={() => {
                  if (props.liveLighthouse) {
                    void setLighthousePowerStateForUser(props.liveLighthouse, "on", displayName());
                  }
                }}
              />
              <Button
                testID={`dm-lh-sleep-${safeId()}`}
                variant={props.liveLighthouse?.powerState === "sleep" ? "primary" : "secondary"}
                size="sm"
                icon="moon"
                loading={props.liveLighthouse?.transitioningToPowerState === "sleep"}
                disabled={
                  props.device.disabled ||
                  (props.liveLighthouse !== undefined && deviceNeedsIdentifier(props.liveLighthouse)) ||
                  props.liveLighthouse?.transitioningToPowerState !== undefined
                }
                label={t("settings.general.lighthousePowerControl.powerOffMode.sleep.title")}
                onPress={() => {
                  if (props.liveLighthouse) {
                    void setLighthousePowerStateForUser(props.liveLighthouse, "sleep", displayName());
                  }
                }}
              />
              <Button
                testID={`dm-lh-standby-${safeId()}`}
                variant={props.liveLighthouse?.powerState === "standby" ? "primary" : "secondary"}
                size="sm"
                icon="pause"
                loading={props.liveLighthouse?.transitioningToPowerState === "standby"}
                disabled={
                  props.device.disabled ||
                  (props.liveLighthouse !== undefined && deviceNeedsIdentifier(props.liveLighthouse)) ||
                  props.liveLighthouse?.transitioningToPowerState !== undefined
                }
                label={t("settings.general.lighthousePowerControl.powerOffMode.standby.title")}
                onPress={() => {
                  if (props.liveLighthouse) {
                    void setLighthousePowerStateForUser(props.liveLighthouse, "standby", displayName());
                  }
                }}
              />
            </View>
          </If>

          <IconButton
            testID={`dm-edit-nickname-${safeId()}`}
            icon="edit"
            size="sm"
            variant="ghost"
            accessibilityLabel={`Edit nickname for ${displayName()}`}
            onPress={() => props.onEditNickname(props.device)}
          />

          <If when={!isActive()}>
            <IconButton
              testID={`dm-forget-${safeId()}`}
              icon="trash"
              size="sm"
              variant="ghost"
              accessibilityLabel={`${t("device-manager.actions.forget")} ${displayName()}`}
              onPress={() => props.onRequestForget(props.device)}
            />
          </If>

          <Button
            testID={`dm-open-device-${safeId()}`}
            variant="outline"
            size="sm"
            trailingIcon="chevron-right"
            label={t("shared.modals.open")}
            onPress={() => props.onOpen(props.device.id)}
          />
        </View>
      </View>
    </Card>
  );
}

/** Device Manager page listing live/known VR devices and device tag management. */
export function DeviceManagerPage(props: DeviceManagerPageProps) {
  const activeTab = signal<"devices" | "tags">(props.initialTab ?? "devices");
  const searchQuery = signal("");
  const selectedTagFilter = signal<string | null>("all");

  // Nickname edit modal state
  const nicknameModalDevice = signal<DMKnownDevice | null>(null);
  const nicknameDraft = signal("");

  // Forget device confirmation modal state
  const forgetTarget = signal<DMKnownDevice | null>(null);

  // Tags tab state
  const newTagName = signal("");
  const newTagColor = signal<string>(DEVICE_MANAGER_TAG_COLORS[0]);
  const editingTagId = signal<string | null>(null);
  const editTagName = signal("");
  const editTagColor = signal<string>(DEVICE_MANAGER_TAG_COLORS[0]);
  const deleteTagTarget = signal<DMDeviceTag | null>(null);
  const assigningTagId = signal<string | null>(null);

  const openDevice = (deviceId: string) => {
    if (props.onOpenDevice) {
      props.onOpenDevice(deviceId);
    } else {
      navigateTo("deviceDetail", deviceId);
    }
  };

  const tagFilterItems = computed<SelectItem[]>(() => [
    { value: "all", title: t("device-manager.filter.allTags") },
    ...deviceTags().map((tag) => ({ value: tag.id, title: tag.name })),
  ]);

  const filteredDevices = computed<DMKnownDevice[]>(() => {
    const query = searchQuery().trim().toLowerCase();
    const tagFilter = selectedTagFilter();
    return knownDevices().filter((device) => {
      if (tagFilter && tagFilter !== "all" && !device.tagIds.includes(tagFilter)) {
        return false;
      }
      if (!query) return true;
      return (
        deviceDisplayName(device).toLowerCase().includes(query) ||
        device.defaultName.toLowerCase().includes(query) ||
        device.typeName.toLowerCase().includes(query) ||
        device.deviceType.toLowerCase().includes(query)
      );
    });
  });

  const deviceGroups = computed<DeviceGroup[]>(() => {
    const liveOvr = openvrDevices();
    const liveLh = lighthouseDevices();
    const filtered = filteredDevices();

    const isLive = (device: DMKnownDevice) =>
      isDeviceObserved(device.id) ||
      findLiveOvrForKnown(device, liveOvr) !== undefined ||
      findLiveLighthouseForKnown(device, liveLh) !== undefined;

    const observed = filtered.filter(isLive).sort((a, b) => b.lastSeen - a.lastSeen);
    const unobserved = filtered.filter((d) => !isLive(d)).sort((a, b) => b.lastSeen - a.lastSeen);

    const groups: DeviceGroup[] = [];
    for (const type of LIVE_TYPE_ORDER) {
      const members = observed.filter((d) => d.deviceType === type);
      if (members.length > 0) {
        groups.push({
          type,
          icon: deviceTypeIcon(type),
          label: t(`device-manager.deviceType.${type}`),
          devices: members,
        });
      }
    }
    if (unobserved.length > 0) {
      groups.push({
        type: "PREVIOUSLY_SEEN",
        icon: "clock",
        label: t("device-manager.deviceType.PREVIOUSLY_SEEN"),
        devices: unobserved,
      });
    }
    return groups;
  });

  const hasActiveFilters = computed(
    () =>
      searchQuery().trim().length > 0 ||
      (selectedTagFilter() !== null && selectedTagFilter() !== "all")
  );

  const openNicknameModal = (device: DMKnownDevice) => {
    nicknameModalDevice.set(device);
    nicknameDraft.set(deviceDisplayName(device));
  };

  const saveNickname = () => {
    const target = nicknameModalDevice();
    if (!target) return;
    const trimmed = nicknameDraft().trim();
    const nextNickname = trimmed === target.defaultName ? "" : trimmed;
    setDeviceNickname(target.id, nextNickname);
    nicknameModalDevice.set(null);
  };

  const confirmForget = () => {
    const target = forgetTarget();
    if (!target) return;
    const pairing = getSteamFramePairingForDevice(target.id);
    if (pairing) {
      void removeSteamFramePairing(pairing.deviceId).catch(() => {});
    }
    forgetKnownDevice(target.id);
    forgetTarget.set(null);
  };

  const handleCreateTag = () => {
    const trimmed = newTagName().trim();
    if (!trimmed) return;
    createTag(trimmed, newTagColor());
    newTagName.set("");
    newTagColor.set(DEVICE_MANAGER_TAG_COLORS[0]);
  };

  const startEditTag = (tag: DMDeviceTag) => {
    editingTagId.set(tag.id);
    editTagName.set(tag.name);
    editTagColor.set(tag.color);
  };

  const saveEditTag = () => {
    const id = editingTagId();
    const trimmed = editTagName().trim();
    if (!id || !trimmed) return;
    updateTag(id, trimmed, editTagColor());
    editingTagId.set(null);
  };

  const confirmDeleteTag = () => {
    const target = deleteTagTarget();
    if (!target) return;
    deleteTag(target.id);
    if (selectedTagFilter() === target.id) {
      selectedTagFilter.set("all");
    }
    if (assigningTagId() === target.id) {
      assigningTagId.set(null);
    }
    deleteTagTarget.set(null);
  };

  const toggleTagOnDevice = (device: DMKnownDevice, tagId: string) => {
    if (device.tagIds.includes(tagId)) {
      removeTagFromDevice(device.id, tagId);
    } else {
      addTagToDevice(device.id, tagId);
    }
  };

  return (
    <Pane scrollable testID="device-manager-page">
      <SectionHeader
        title={t("device-manager.title")}
        icon="glasses"
        badge={
          <Badge
            size="sm"
            tone={lighthouseStatus() === "ready" ? "success" : "secondary"}
            icon="bluetooth"
            label={`BLE: ${lighthouseStatus()}`}
          />
        }
        actions={
          <View class="flex-row items-center gap-2">
            <Button
              testID="dm-scan-bluetooth-btn"
              variant="secondary"
              size="sm"
              icon="bluetooth"
              loading={lighthouseScanning()}
              label={lighthouseScanning() ? "Scanning..." : "Scan Lighthouses"}
              onPress={() => {
                void scanLighthouses().catch(() => {});
              }}
            />
            <IconButton
              testID="dm-refresh-devices-btn"
              icon="refresh"
              size="sm"
              variant="outline"
              accessibilityLabel={t("shared.modals.refresh")}
              onPress={() => {
                void refreshOpenvrDevices();
                void refreshLighthouseDevices();
              }}
            />
          </View>
        }
      />

      <Tabs
        testID="dm-tabs"
        value={activeTab()}
        onChange={(e) => activeTab.set(e.value)}
        options={[
          {
            value: "devices",
            label: t("device-manager.tabs.devices"),
            icon: "glasses",
            badge: knownDevices().length,
          },
          {
            value: "tags",
            label: t("device-manager.tabs.tags"),
            icon: "tag",
            badge: deviceTags().length,
          },
        ]}
      />

      <If when={activeTab() === "devices"}>
        <View class="gap-4" testID="dm-devices-tab-panel">
          <View class="flex-row flex-wrap items-center gap-3">
            <View class="min-w-56 flex-1">
              <Input
                testID="dm-search-input"
                leadingIcon="search"
                placeholder={t("device-manager.search.placeholder")}
                value={searchQuery()}
                onChange={(e) => searchQuery.set(e.value)}
              />
            </View>
            <View class="w-52">
              <Select
                testID="dm-tag-filter-select"
                accessibilityLabel={t("device-manager.filter.allTags")}
                items={tagFilterItems()}
                value={selectedTagFilter()}
                onChange={(e) => selectedTagFilter.set(e.value ?? "all")}
              />
            </View>
          </View>

          <If
            when={deviceGroups().length > 0}
            else={
              <EmptyState
                testID="dm-empty-devices"
                icon="glasses"
                title={t("device-manager.title")}
                description={
                  hasActiveFilters()
                    ? t("device-manager.empty.noDevicesMatchingSearch")
                    : t("device-manager.empty.noDevices")
                }
              />
            }
          >
            <View class="gap-5">
              <Each of={deviceGroups()} key={(group) => group.type}>
                {(group) => (
                  <View class="gap-2.5" testID={`dm-group-${group().type}`}>
                    <View class="flex-row items-center gap-2">
                      <Icon name={group().icon} size={16} tone="muted-foreground" />
                      <Text role="header" class="text-(length:--type-sm) font-semibold text-foreground">
                        {group().label}
                      </Text>
                      <Badge size="sm" tone="secondary" label={String(group().devices.length)} />
                    </View>
                    <View class="gap-2">
                      <Each of={group().devices} key={(d) => d.id}>
                        {(dev) => (
                          <DeviceRow
                            device={dev()}
                            liveOvr={findLiveOvrForKnown(dev())}
                            liveLighthouse={findLiveLighthouseForKnown(dev())}
                            observed={isDeviceObserved(dev().id)}
                            onOpen={openDevice}
                            onEditNickname={openNicknameModal}
                            onRequestForget={(d) => forgetTarget.set(d)}
                          />
                        )}
                      </Each>
                    </View>
                  </View>
                )}
              </Each>
            </View>
          </If>
        </View>
      </If>

      <If when={activeTab() === "tags"}>
        <View class="gap-4" testID="dm-tags-tab-panel">
          <Card>
            <CardHeader>
              <CardTitle>{t("device-manager.tags.create.title")}</CardTitle>
              <CardDescription>{t("device-manager.config.tags.description")}</CardDescription>
            </CardHeader>
            <CardContent>
              <View class="flex-row flex-wrap items-end gap-3">
                <Field
                  label={t("device-manager.tags.create.namePlaceholder")}
                  class="min-w-56 flex-1"
                >
                  <Input
                    testID="dm-new-tag-input"
                    placeholder={t("device-manager.tags.create.namePlaceholder")}
                    value={newTagName()}
                    onChange={(e) => newTagName.set(e.value)}
                    onSubmit={handleCreateTag}
                  />
                </Field>
                <Button
                  testID="dm-create-tag-btn"
                  variant="primary"
                  icon="plus"
                  disabled={newTagName().trim().length === 0}
                  label={t("device-manager.tags.create.button")}
                  onPress={handleCreateTag}
                />
              </View>
              <View class="flex-row flex-wrap items-center gap-2">
                <Each of={DEVICE_MANAGER_TAG_COLORS} key={(c) => c}>
                  {(color, idx) => (
                    <Button
                      testID={`dm-new-tag-color-${idx()}`}
                      variant={newTagColor() === color() ? "outline" : "ghost"}
                      size="sm"
                      accessibilityLabel={`Tag color ${idx() + 1}`}
                      onPress={() => newTagColor.set(color())}
                    >
                      <View
                        class="size-4 items-center justify-center rounded-full border border-border"
                        style={{ backgroundColor: color() }}
                      >
                        <If when={newTagColor() === color()}>
                          <Icon name="check" size={11} tone="primary-foreground" />
                        </If>
                      </View>
                    </Button>
                  )}
                </Each>
              </View>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("device-manager.tags.existing.title")}</CardTitle>
            </CardHeader>
            <CardContent>
              <If
                when={deviceTags().length > 0}
                else={
                  <EmptyState
                    testID="dm-empty-tags"
                    icon="tag"
                    title={t("device-manager.tags.existing.title")}
                    description={t("device-manager.tags.empty.noTags")}
                  />
                }
              >
                <View class="gap-2.5">
                  <Each of={deviceTags()} key={(tag) => tag.id}>
                    {(tag) => {
                      const assignedCount = () =>
                        knownDevices().filter((d) => d.tagIds.includes(tag().id)).length;
                      const isEditing = () => editingTagId() === tag().id;
                      const isAssigning = () => assigningTagId() === tag().id;
                      const safeTagId = () => sanitizeTagIdForTest(tag().id);

                      return (
                        <View
                          testID={`dm-tag-row-${safeTagId()}`}
                          class="gap-2 rounded-(--radius) border border-border bg-surface-1 p-3"
                        >
                          <If
                            when={isEditing()}
                            else={
                              <View class="flex-row flex-wrap items-center justify-between gap-2">
                                <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
                                  <View
                                    class="size-3.5 shrink-0 rounded-full border border-border"
                                    style={{ backgroundColor: tag().color }}
                                  />
                                  <Text class="truncate text-(length:--type-sm) font-semibold text-foreground">
                                    {tag().name}
                                  </Text>
                                  <Badge
                                    size="sm"
                                    tone="secondary"
                                    label={`${assignedCount()} ${t("device-manager.tabs.devices")}`}
                                  />
                                </View>
                                <View class="flex-row items-center gap-1.5">
                                  <Button
                                    testID={`dm-tag-assign-toggle-${safeTagId()}`}
                                    variant={isAssigning() ? "primary" : "outline"}
                                    size="sm"
                                    icon="sliders"
                                    label={t("device-manager.deviceSelector.selectDevices")}
                                    onPress={() =>
                                      assigningTagId.set(isAssigning() ? null : tag().id)
                                    }
                                  />
                                  <IconButton
                                    testID={`dm-tag-edit-${safeTagId()}`}
                                    icon="edit"
                                    size="sm"
                                    variant="ghost"
                                    accessibilityLabel={`${t("device-manager.tags.edit")} ${tag().name}`}
                                    onPress={() => startEditTag(tag())}
                                  />
                                  <IconButton
                                    testID={`dm-tag-delete-${safeTagId()}`}
                                    icon="trash"
                                    size="sm"
                                    variant="ghost"
                                    accessibilityLabel={`${t("device-manager.tags.delete")} ${tag().name}`}
                                    onPress={() => deleteTagTarget.set(tag())}
                                  />
                                </View>
                              </View>
                            }
                          >
                            <View class="gap-2">
                              <View class="flex-row flex-wrap items-center gap-2">
                                <View class="min-w-44 flex-1">
                                  <Input
                                    testID={`dm-tag-edit-input-${safeTagId()}`}
                                    value={editTagName()}
                                    onChange={(e) => editTagName.set(e.value)}
                                    onSubmit={saveEditTag}
                                  />
                                </View>
                                <Button
                                  testID={`dm-tag-edit-save-${safeTagId()}`}
                                  variant="primary"
                                  size="sm"
                                  icon="save"
                                  disabled={editTagName().trim().length === 0}
                                  label={t("device-manager.tags.save")}
                                  onPress={saveEditTag}
                                />
                                <Button
                                  testID={`dm-tag-edit-cancel-${safeTagId()}`}
                                  variant="secondary"
                                  size="sm"
                                  label={t("device-manager.tags.cancel")}
                                  onPress={() => editingTagId.set(null)}
                                />
                              </View>
                              <View class="flex-row flex-wrap items-center gap-1.5">
                                <Each of={DEVICE_MANAGER_TAG_COLORS} key={(c) => c}>
                                  {(color, idx) => (
                                    <Button
                                      variant={editTagColor() === color() ? "outline" : "ghost"}
                                      size="sm"
                                      accessibilityLabel={`Edit tag color ${idx() + 1}`}
                                      onPress={() => editTagColor.set(color())}
                                    >
                                      <View
                                        class="size-3.5 rounded-full border border-border"
                                        style={{ backgroundColor: color() }}
                                      />
                                    </Button>
                                  )}
                                </Each>
                              </View>
                            </View>
                          </If>

                          <If when={isAssigning()}>
                            <View class="gap-2 pt-1">
                              <Divider />
                              <If
                                when={knownDevices().length > 0}
                                else={
                                  <Text class="text-(length:--type-xs) text-muted-foreground">
                                    {t("device-manager.deviceSelector.noApplicableDevicesKnown")}
                                  </Text>
                                }
                              >
                                <View class="flex-row flex-wrap gap-2">
                                  <Each of={knownDevices()} key={(d) => d.id}>
                                    {(dev) => (
                                      <Checkbox
                                        testID={`dm-assign-tag-${safeTagId()}-${sanitizeTagIdForTest(dev().id)}`}
                                        size="sm"
                                        label={deviceDisplayName(dev())}
                                        checked={dev().tagIds.includes(tag().id)}
                                        onChange={() => toggleTagOnDevice(dev(), tag().id)}
                                      />
                                    )}
                                  </Each>
                                </View>
                              </If>
                            </View>
                          </If>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </If>
            </CardContent>
          </Card>
        </View>
      </If>

      <Dialog
        testID="dm-nickname-dialog"
        open={nicknameModalDevice() !== null}
        title={nicknameModalDevice() ? deviceDisplayName(nicknameModalDevice()!) : ""}
        description={nicknameModalDevice()?.defaultName}
        showCloseButton
        onOpenChange={(e) => {
          if (!e.open) nicknameModalDevice.set(null);
        }}
        footer={
          <>
            <Button
              variant="secondary"
              label={t("shared.modals.cancel")}
              onPress={() => nicknameModalDevice.set(null)}
            />
            <Button
              testID="dm-nickname-save-btn"
              variant="primary"
              icon="save"
              label={t("shared.modals.save")}
              onPress={saveNickname}
            />
          </>
        }
      >
        <Field label="Nickname" description="Leave empty to restore the default device name.">
          <Input
            testID="dm-nickname-input"
            value={nicknameDraft()}
            placeholder={nicknameModalDevice()?.defaultName ?? ""}
            onChange={(e) => nicknameDraft.set(e.value)}
            onSubmit={saveNickname}
          />
        </Field>
      </Dialog>

      <AlertDialog
        testID="dm-forget-dialog"
        open={forgetTarget() !== null}
        title={t("device-manager.forget.title")}
        description={t("device-manager.forget.message")}
        confirmLabel={t("device-manager.forget.confirm")}
        cancelLabel={t("shared.modals.cancel")}
        destructive
        onConfirm={confirmForget}
        onCancel={() => forgetTarget.set(null)}
        onOpenChange={(e) => {
          if (!e.open) forgetTarget.set(null);
        }}
      />

      <AlertDialog
        testID="dm-delete-tag-dialog"
        open={deleteTagTarget() !== null}
        title={t("device-manager.deleteTag.title")}
        description={t("device-manager.deleteTag.message")}
        confirmLabel={t("device-manager.deleteTag.confirm")}
        cancelLabel={t("shared.modals.cancel")}
        destructive
        onConfirm={confirmDeleteTag}
        onCancel={() => deleteTagTarget.set(null)}
        onOpenChange={(e) => {
          if (!e.open) deleteTagTarget.set(null);
        }}
      />
    </Pane>
  );
}
