import { computed, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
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
  openvrDevices,
  reinstallSteamFrameHelper,
  removeSteamFramePairing,
  removeTagFromDevice,
  updateSteamFrameHelper,
  updateTag,
} from "../../services";
import { surfaceUi } from "../../services/surface-ui";
import {
  AlertDialog,
  Badge,
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  Icon,
  IconButton,
  Input,
  Pane,
  Select,
  SettingCategory,
  StatusDot,
  Tabs,
  Tooltip,
  controlMotion,
  focusRing,
  type IconName,
  type SelectItem,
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
  consumeNextDeviceManagerTab,
  deviceDisplayName,
  deviceRoleLabel,
  deviceSerialOf,
  deviceTypeIcon,
  findLiveLighthouseForKnown,
  findLiveOvrForKnown,
  formatBatteryPercent,
  getSteamFrameRow,
  sanitizeTagIdForTest,
  type SteamFramePill,
  type SteamFrameRowAction,
} from "./shared";
import { steamFrameEnrollment } from "../../services/hardware-system/steam-frame-enrollment";
import { openSteamFramePairing, SteamFramePairingModal } from "./SteamFramePairingModal";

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

interface DeviceRowProps {
  device: DMKnownDevice;
  liveOvr?: OVRDevice;
  liveLighthouse?: LighthouseDevice;
  observed: boolean;
  onOpen: (deviceId: string) => void;
  onRequestForget: (device: DMKnownDevice) => void;
  onRequestForceOnConfirm: (device: DMKnownDevice, lighthouse: LighthouseDevice) => void;
  onOpenV1IdWizard: (lighthouse: LighthouseDevice) => void;
  onSteamFramePill: (device: DMKnownDevice, pill: SteamFramePill, action?: SteamFrameRowAction) => void;
  onSteamFrameAction: (device: DMKnownDevice, action: SteamFrameRowAction) => void;
}

function DeviceRow(props: DeviceRowProps) {
  const tags = computed(() => getTagsForKnownDevice(props.device));
  const safeId = () => sanitizeTagIdForTest(props.device.id);
  const isOvrLive = () => props.liveOvr !== undefined && props.liveOvr.isConnected;
  const isLhLive = () => props.liveLighthouse !== undefined;
  const isActive = () => props.observed || isOvrLive() || isLhLive();
  const isRightController = () =>
    props.device.deviceType === "CONTROLLER" && props.liveOvr?.role === "RightHand";
  const roleLabel = computed(() => deviceRoleLabel(props.device, props.liveOvr));
  const serial = computed(() => deviceSerialOf(props.device, props.liveOvr, props.liveLighthouse));
  const showBattery = computed(
    () => Boolean(props.liveOvr && (props.liveOvr.providesBatteryStatus || props.liveOvr.isCharging))
  );
  const batteryPct = computed(() => formatBatteryPercent(props.liveOvr?.battery));
  const isLowBattery = computed(() => showBattery() && !props.liveOvr?.isCharging && batteryPct() < 15);
  const controllableLighthouse = computed(() =>
    !props.device.disabled && props.liveLighthouse ? props.liveLighthouse : undefined
  );
  const frameRow = computed(() => getSteamFrameRow(props.device, isActive()));

  return (
    <View
      testID={`dm-device-card-${safeId()}`}
      class={`flex-row overflow-hidden rounded-(--radius) bg-surface-1 ${
        props.device.disabled ? "opacity-65" : ""
      }`}
    >
      {/* Left multi-segment tag-color accent strip */}
      <If when={tags().length > 0}>
        <View
          testID={`dm-device-tag-strip-${safeId()}`}
          class="w-1.5 shrink-0 flex-col"
        >
          <Each of={tags()} key={(tag) => tag.id}>
            {(tag) => (
              <View
                class="flex-1"
                style={{ backgroundColor: tag().color }} // data-color
              />
            )}
          </Each>
        </View>
      </If>

      <View class="min-w-0 flex-1 flex-row items-center justify-between gap-3 px-4 py-3">
        {/* Clickable device summary opening DeviceDetailPage */}
        <BaseButton
          testID={`dm-device-row-body-${safeId()}`}
          accessibilityLabel={deviceDisplayName(props.device)}
          onPress={() => props.onOpen(props.device.id)}
          class={`min-w-0 flex-1 flex-col items-stretch gap-2 rounded-sm text-left hover:opacity-90 active:opacity-80 ${focusRing} ${controlMotion}`}
        >
          <View class="flex-row items-center gap-3">
            <View class="relative size-10 shrink-0 items-center justify-center rounded-(--radius) bg-surface-2">
              <Icon
                name={deviceTypeIcon(props.device.deviceType)}
                size={22}
                mirrored={isRightController()}
                tone={isActive() ? "primary" : "muted-foreground"}
              />
              <If when={frameRow()?.badge !== undefined}>
                <View class="absolute -bottom-0.5 -right-0.5 rounded-full bg-surface-1 p-0.5">
                  <StatusDot
                    testID={`dm-frame-badge-${safeId()}`}
                    size="sm"
                    status={frameRow()!.badge === "connected" ? "success" : "warning"}
                    pulse={frameRow()!.badge === "connecting"}
                    accessibilityLabel={t(`steamFrame.status.${frameRow()!.badge}`)}
                  />
                </View>
              </If>
            </View>

            <View class="min-w-0 flex-1 gap-0.5">
              <View class="flex-row flex-wrap items-center gap-2">
                <Text class="truncate text-(length:--type-sm) font-medium text-foreground">
                  {props.device.typeName}
                </Text>
                <If when={props.device.disabled}>
                  <View
                    tooltip={
                      <Tooltip
                        placement="right"
                        label={t("device-manager.config.disabled.tooltip")}
                      />
                    }
                  >
                    <Icon name="eye-off" size={14} mono tone="muted-foreground" />
                  </View>
                </If>
                <If when={Boolean(serial() && props.device.nickname)}>
                  <Text class="font-mono text-(length:--type-xs) text-muted-foreground">
                    {`S/N: ${serial()}`}
                  </Text>
                </If>
              </View>

              <View class="flex-row flex-wrap items-center gap-2">
                <Text class="truncate text-(length:--type-xs) text-muted-foreground">
                  {deviceDisplayName(props.device)}
                </Text>
                <If when={roleLabel() !== null}>
                  <Text class="text-(length:--type-xs) text-muted-foreground/60">·</Text>
                  <Text class="text-(length:--type-xs) text-muted-foreground">
                    {roleLabel()!}
                  </Text>
                </If>
              </View>
            </View>
          </View>

          <If when={tags().length > 0}>
            <View class="flex-row flex-wrap items-center gap-1.5 pl-[52px]">
              <Each of={tags()} key={(tag) => tag.id}>
                {(tag) => (
                  <View
                    testID={`dm-device-tag-${safeId()}-${sanitizeTagIdForTest(tag().id)}`}
                    class="flex-row items-center gap-1.5 rounded-full bg-surface-0 px-2 py-0.5 border border-surface-3"
                  >
                    <View
                      class="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: tag().color }} // data-color
                    />
                    <Text class="text-(length:--type-xs) text-foreground">{tag().name}</Text>
                  </View>
                )}
              </Each>
            </View>
          </If>
        </BaseButton>

        {/* Right-side battery + live power / Steam Frame / Forget actions */}
        <View class="shrink-0 flex-row flex-wrap items-center gap-2">
          <If when={showBattery()}>
            <View
              testID={`dm-device-battery-${safeId()}`}
              class="flex-row items-center gap-1 px-1.5"
            >
              <Text
                class={`font-mono text-(length:--type-xs) tabular-nums ${
                  isLowBattery() ? "text-destructive font-medium" : "text-muted-foreground"
                }`}
              >
                {`${batteryPct()}%`}
              </Text>
              <Icon
                name={props.liveOvr?.isCharging ? "battery" : "battery-level"}
                size={15}
                tone={
                  props.liveOvr?.isCharging
                    ? "success"
                    : isLowBattery()
                      ? "destructive"
                      : "muted-foreground"
                }
              />
            </View>
          </If>

          {/* Steam Frame status pill or action */}
          <If when={frameRow() !== null}>
            <If
              when={frameRow()!.pill !== undefined}
              else={
                <If when={frameRow()!.action !== undefined}>
                  <Button
                    testID={`dm-frame-action-${safeId()}`}
                    variant="primary"
                    size="sm"
                    label={t(`steamFrame.actions.${frameRow()!.action!}`)}
                    onPress={() => props.onSteamFrameAction(props.device, frameRow()!.action!)}
                  />
                </If>
              }
            >
              <SteamFrameStatusPill
                testID={`dm-frame-pill-${safeId()}`}
                pill={frameRow()!.pill!}
                onPress={
                  frameRow()!.pill!.detail || frameRow()!.pill!.startsUpdate
                    ? () =>
                        props.onSteamFramePill(
                          props.device,
                          frameRow()!.pill!,
                          frameRow()!.action
                        )
                    : undefined
                }
              />
            </If>
          </If>

          {/* Lighthouse compact force-state buttons (hidden when disabled or needing V1 ID; V1 never shows Standby) */}
          <If
            when={
              controllableLighthouse() !== undefined &&
              !deviceNeedsIdentifier(controllableLighthouse()!)
            }
          >
            <LighthouseForceStateButtons
              device={props.device}
              lighthouse={controllableLighthouse()!}
              onRequestForceOnConfirm={props.onRequestForceOnConfirm}
              testPrefix="dm-lh"
            />
          </If>

          {/* Single power toggle button (opens V1 ID wizard when V1 needs identifier) */}
          <DevicePowerActionButton
            testID={`dm-power-btn-${safeId()}`}
            device={props.device}
            liveOvr={props.liveOvr}
            liveLighthouse={props.liveLighthouse}
            onOpenV1IdWizard={props.onOpenV1IdWizard}
          />

          {/* Forget button for offline / previously seen devices */}
          <If when={!isActive()}>
            <IconButton
              testID={`dm-forget-${safeId()}`}
              disabled={steamFrameEnrollment.flow()?.deviceId === props.device.id && steamFrameEnrollment.flow()?.busy}
              icon="delete"
              size="sm"
              variant="ghost"
              accessibilityLabel={`${t("device-manager.actions.forget")} ${deviceDisplayName(props.device)}`}
              tooltip={<Tooltip placement="left" label={t("device-manager.actions.forget")} />}
              onPress={() => props.onRequestForget(props.device)}
            />
          </If>
        </View>
      </View>
    </View>
  );
}

/** Device Manager page with full-bleed Devices/Tags tabs, grouped live devices, Steam Frame status pills, and Lighthouse controls. */
export function DeviceManagerPage(props: DeviceManagerPageProps) {
  const ui = surfaceUi();
  const initialTab = consumeNextDeviceManagerTab(ui.vr) ?? props.initialTab ?? "devices";
  const activeTab = signal<"devices" | "tags">(initialTab);
  const searchQuery = signal("");
  const selectedTagFilter = signal<string | null>("all");

  // Modal targets
  const forgetTarget = signal<DMKnownDevice | null>(null);
  const forceOnTarget = signal<{ device: DMKnownDevice; lighthouse: LighthouseDevice } | null>(null);
  const v1WizardTarget = signal<LighthouseDevice | null>(null);
  const sfStatusDetail = signal<{
    device: DMKnownDevice;
    pill: SteamFramePill;
    action?: SteamFrameRowAction;
  } | null>(null);

  // Tags tab state
  const newTagName = signal("");
  const newTagColor = signal<string>(DEVICE_MANAGER_TAG_COLORS[0]);
  const editingTagId = signal<string | null>(null);
  const editTagName = signal("");
  const editTagColor = signal<string>(DEVICE_MANAGER_TAG_COLORS[0]);
  const deleteTagTarget = signal<DMDeviceTag | null>(null);
  const bulkAssignTag = signal<DMDeviceTag | null>(null);

  const openDevice = (deviceId: string) => {
    if (props.onOpenDevice) {
      props.onOpenDevice(deviceId);
    } else {
      ui.navigate("deviceDetail", deviceId);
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
        icon: "history",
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

  const handleSteamFrameAction = (device: DMKnownDevice, action: SteamFrameRowAction) => {
    const pairing = getSteamFramePairingForDevice(device.id);
    switch (action) {
      case "pair":
      case "pairAgain":
        openSteamFramePairing(ui.vr, device);
        break;
      case "retryUpdate":
        if (pairing) void updateSteamFrameHelper(pairing.id).catch(() => {});
        break;
      case "reinstall":
        if (pairing) void reinstallSteamFrameHelper(pairing).catch(() => {});
        break;
    }
  };

  const handleSteamFramePill = (
    device: DMKnownDevice,
    pill: SteamFramePill,
    action?: SteamFrameRowAction
  ) => {
    if (pill.startsUpdate) {
      const pairing = getSteamFramePairingForDevice(device.id);
      if (pairing) void updateSteamFrameHelper(pairing.id).catch(() => {});
      return;
    }
    if (pill.detail) {
      sfStatusDetail.set({ device, pill, action });
    }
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
    const trimmed = newTagName().trim().slice(0, 32);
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
    const trimmed = editTagName().trim().slice(0, 32);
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
    if (bulkAssignTag()?.id === target.id) {
      bulkAssignTag.set(null);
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
    <Pane
      title={t("device-manager.title")}
      tabs={
        <Tabs
          testID="dm-tabs"
          value={activeTab()}
          onChange={(e) => activeTab.set(e.value)}
          options={[
            {
              value: "devices",
              label: t("device-manager.tabs.devices"),
            },
            {
              value: "tags",
              label: t("device-manager.tabs.tags"),
            },
          ]}
        />
      }
      scrollable
      testID="device-manager-page"
    >
      {/* Devices Tab */}
      <If when={activeTab() === "devices"}>
        <View class="gap-5" testID="dm-devices-tab-panel">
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
            <If when={deviceTags().length > 0}>
              <View class="w-52">
                <Select
                  testID="dm-tag-filter-select"
                  accessibilityLabel={t("device-manager.filter.allTags")}
                  items={tagFilterItems()}
                  value={selectedTagFilter()}
                  onChange={(e) => selectedTagFilter.set(e.value ?? "all")}
                />
              </View>
            </If>
          </View>

          <If
            when={deviceGroups().length > 0}
            else={
              <EmptyState
                testID="dm-empty-devices"
                icon="info"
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
                      <Icon name={group().icon} size={17} tone="muted-foreground" />
                      <Text role="header" class="text-(length:--type-base) font-normal text-foreground">
                        {group().label}
                      </Text>
                      <Text class="text-(length:--type-sm) text-muted-foreground">
                        {`(${group().devices.length})`}
                      </Text>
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
                            onRequestForget={(d) => forgetTarget.set(d)}
                            onRequestForceOnConfirm={(d, lh) =>
                              forceOnTarget.set({ device: d, lighthouse: lh })
                            }
                            onOpenV1IdWizard={(lh) => v1WizardTarget.set(lh)}
                            onSteamFramePill={handleSteamFramePill}
                            onSteamFrameAction={handleSteamFrameAction}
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

      {/* Tags Tab */}
      <If when={activeTab() === "tags"}>
        <View class="gap-5" testID="dm-tags-tab-panel">
          {/* Compact Single-Line Create Tag Form */}
          <SettingCategory title={t("device-manager.tags.create.title")}>
            <View class="flex-row flex-wrap items-center gap-3 rounded-(--radius) bg-surface-1 p-3">
              <View class="min-w-48 flex-1">
                <Input
                  testID="dm-new-tag-input"
                  size="sm"
                  maxLength={32}
                  placeholder={t("device-manager.tags.create.namePlaceholder")}
                  accessibilityLabel={t("device-manager.tags.create.namePlaceholder")}
                  value={newTagName()}
                  onChange={(e) => newTagName.set(e.value.slice(0, 32))}
                  onSubmit={handleCreateTag}
                />
              </View>
              <View class="flex-row flex-wrap items-center gap-1.5">
                <Each of={DEVICE_MANAGER_TAG_COLORS} key={(c) => c}>
                  {(color, idx) => (
                    <BaseButton
                      testID={`dm-new-tag-color-${idx()}`}
                      accessibilityLabel={`Tag color ${idx() + 1}`}
                      onPress={() => newTagColor.set(color())}
                      class={`size-6 items-center justify-center rounded-full border-2 ${
                        newTagColor() === color()
                          ? "border-foreground scale-110"
                          : "border-transparent hover:scale-105"
                      } ${focusRing} ${controlMotion}`}
                      style={{ backgroundColor: color() }} // data-color
                    >
                      <If when={newTagColor() === color()}>
                        <Icon name="check" size={11} mono tone="primary-foreground" />
                      </If>
                    </BaseButton>
                  )}
                </Each>
              </View>
              <Button
                testID="dm-create-tag-btn"
                variant="primary"
                size="sm"
                disabled={newTagName().trim().length === 0}
                label={t("device-manager.tags.create.button")}
                onPress={handleCreateTag}
              />
            </View>
          </SettingCategory>

          {/* Existing Tags List */}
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
            <SettingCategory title={t("device-manager.tags.existing.title")}>
              <View class="gap-2">
                <Each of={deviceTags()} key={(tag) => tag.id}>
                  {(tag) => {
                    const assignedCount = () =>
                      knownDevices().filter((d) => d.tagIds.includes(tag().id)).length;
                    const isEditing = () => editingTagId() === tag().id;
                    const safeTagId = () => sanitizeTagIdForTest(tag().id);

                    return (
                      <View
                        testID={`dm-tag-row-${safeTagId()}`}
                        class="flex-row flex-wrap items-center gap-3 rounded-(--radius) bg-surface-1 px-4 py-3"
                      >
                        <View
                          class="size-3.5 shrink-0 rounded-full"
                          style={{ backgroundColor: tag().color }} // data-color
                        />

                        <If
                          when={isEditing()}
                          else={
                            <View class="min-w-0 flex-1 flex-row flex-wrap items-center justify-between gap-2">
                              <View class="min-w-0 flex-1 flex-row items-center gap-2">
                                <Text class="truncate text-(length:--type-sm) font-medium text-foreground">
                                  {tag().name}
                                </Text>
                                <Badge
                                  size="sm"
                                  tone="secondary"
                                  label={`${assignedCount()} ${t("device-manager.tabs.devices")}`}
                                />
                              </View>
                              <View class="flex-row items-center gap-1">
                                <Button
                                  testID={`dm-tag-assign-btn-${safeTagId()}`}
                                  variant="secondary"
                                  size="sm"
                                  icon="sliders"
                                  label={t("device-manager.deviceSelector.selectDevices")}
                                  onPress={() => bulkAssignTag.set(tag())}
                                />
                                <IconButton
                                  testID={`dm-tag-edit-${safeTagId()}`}
                                  icon="edit"
                                  size="sm"
                                  variant="ghost"
                                  accessibilityLabel={`${t("device-manager.tags.edit")} ${tag().name}`}
                                  tooltip={<Tooltip placement="left" label={t("device-manager.tags.edit")} />}
                                  onPress={() => startEditTag(tag())}
                                />
                                <IconButton
                                  testID={`dm-tag-delete-${safeTagId()}`}
                                  icon="delete"
                                  size="sm"
                                  variant="ghost"
                                  accessibilityLabel={`${t("device-manager.tags.delete")} ${tag().name}`}
                                  tooltip={<Tooltip placement="left" label={t("device-manager.tags.delete")} />}
                                  onPress={() => deleteTagTarget.set(tag())}
                                />
                              </View>
                            </View>
                          }
                        >
                          <View class="min-w-0 flex-1 flex-row flex-wrap items-center gap-2">
                            <View class="min-w-40 flex-1">
                              <Input
                                testID={`dm-tag-edit-input-${safeTagId()}`}
                                size="sm"
                                maxLength={32}
                                value={editTagName()}
                                onChange={(e) => editTagName.set(e.value.slice(0, 32))}
                                onSubmit={saveEditTag}
                              />
                            </View>
                            <View class="flex-row flex-wrap items-center gap-1">
                              <Each of={DEVICE_MANAGER_TAG_COLORS} key={(c) => c}>
                                {(color, idx) => (
                                  <BaseButton
                                    accessibilityLabel={`Edit tag color ${idx() + 1}`}
                                    onPress={() => editTagColor.set(color())}
                                    class={`size-5 items-center justify-center rounded-full border-2 ${
                                      editTagColor() === color()
                                        ? "border-foreground scale-110"
                                        : "border-transparent"
                                    } ${focusRing} ${controlMotion}`}
                                    style={{ backgroundColor: color() }} // data-color
                                  />
                                )}
                              </Each>
                            </View>
                            <IconButton
                              testID={`dm-tag-edit-save-${safeTagId()}`}
                              icon="check"
                              size="sm"
                              variant="success"
                              disabled={editTagName().trim().length === 0}
                              accessibilityLabel={t("device-manager.tags.save")}
                              onPress={saveEditTag}
                            />
                            <IconButton
                              testID={`dm-tag-edit-cancel-${safeTagId()}`}
                              icon="close"
                              size="sm"
                              variant="ghost"
                              accessibilityLabel={t("device-manager.tags.cancel")}
                              onPress={() => editingTagId.set(null)}
                            />
                          </View>
                        </If>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </SettingCategory>
          </If>
        </View>
      </If>

      {/* Bulk Device Assignment Modal for Tags */}
      <Dialog
        testID="dm-tag-bulk-assign-dialog"
        open={bulkAssignTag() !== null}
        size="md"
        title={bulkAssignTag()?.name ?? t("device-manager.deviceSelector.title")}
        description={t("device-manager.deviceSelector.selectDevices")}
        showCloseButton
        onOpenChange={(e) => {
          if (!e.open) bulkAssignTag.set(null);
        }}
        footer={
          <Button
            variant="primary"
            label={t("shared.modals.close")}
            onPress={() => bulkAssignTag.set(null)}
          />
        }
      >
        <If
          when={knownDevices().length > 0}
          else={
            <Text class="text-(length:--type-sm) text-muted-foreground">
              {t("device-manager.deviceSelector.noApplicableDevicesKnown")}
            </Text>
          }
        >
          <View class="gap-2">
            <Each of={knownDevices()} key={(d) => d.id}>
              {(dev) => {
                const activeTag = () => bulkAssignTag();
                return (
                  <Checkbox
                    testID={`dm-assign-tag-${activeTag() ? sanitizeTagIdForTest(activeTag()!.id) : "none"}-${sanitizeTagIdForTest(dev().id)}`}
                    size="sm"
                    label={`${dev().typeName} (${deviceDisplayName(dev())})`}
                    checked={Boolean(activeTag() && dev().tagIds.includes(activeTag()!.id))}
                    onChange={() => {
                      const tag = activeTag();
                      if (tag) toggleTagOnDevice(dev(), tag.id);
                    }}
                  />
                );
              }}
            </Each>
          </View>
        </If>
      </Dialog>

      {/* Forget Device Confirmation */}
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

      {/* Delete Tag Confirmation */}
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

      {/* Force On Confirmation */}
      <LighthouseForceOnConfirmDialog
        target={forceOnTarget()}
        onClose={() => forceOnTarget.set(null)}
      />

      {/* Lighthouse V1 ID Wizard */}
      <LighthouseV1IdWizardModal
        device={v1WizardTarget()}
        onClose={() => v1WizardTarget.set(null)}
      />

      {/* Steam Frame Status Pill Detail Modal */}
      <SteamFrameStatusDetailDialog
        detail={sfStatusDetail()}
        onAction={handleSteamFrameAction}
        onClose={() => sfStatusDetail.set(null)}
      />

      {/* Steam Frame Pairing Modal */}
      <SteamFramePairingModal />
    </Pane>
  );
}
