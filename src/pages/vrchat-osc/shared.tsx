import { computed, Scroll, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  BUILT_IN_NOTIFICATION_SOUNDS,
  UserStatus,
  type NotificationSoundBuiltIn,
  type PlayerListPreset,
  type SoundEffectConfig,
  type TString,
} from "../../models";
import {
  appSettings,
  listFriends,
  playSound,
  updateAppSettings,
  vrchatFriends,
  vrchatIsFetchingFriends,
  vrchatStatus,
} from "../../services";
import { surfaceUi } from "../../services/surface-ui";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Dialog,
  Divider,
  EmptyState,
  Field,
  IconButton,
  Input,
  Select,
  SettingRow,
  Slider,
  Spinner,
  StatusDot,
  Switch,
  type SelectItem,
  type StatusDotKind,
} from "../../ui";
import { vrcStatusToString } from "../../utils/status-utils";

const MAX_RENDERED_FRIENDS = 50;

export function resolveTString(value: TString): string {
  if (typeof value === "string") {
    return t(value);
  }
  return t(value.string, value.values);
}

export function stripHtmlTags(value: string): string {
  return value.replace(/<[^>]+>/g, "");
}

export const VRC_SELECTABLE_STATUSES: readonly UserStatus[] = [
  UserStatus.JoinMe,
  UserStatus.Active,
  UserStatus.AskMe,
  UserStatus.Busy,
];

export const VRC_STATUS_SELECT_ITEMS: SelectItem[] = VRC_SELECTABLE_STATUSES.map((status) => ({
  value: status,
  title: vrcStatusToString(status),
}));

export function vrcStatusDotKind(status: UserStatus): StatusDotKind {
  switch (status) {
    case UserStatus.JoinMe:
      return "join-me";
    case UserStatus.Active:
      return "online";
    case UserStatus.AskMe:
      return "ask-me";
    case UserStatus.Busy:
      return "busy";
    case UserStatus.Offline:
    default:
      return "offline";
  }
}

export const USER_CONFIGURABLE_SOUNDS: readonly NotificationSoundBuiltIn[] =
  BUILT_IN_NOTIFICATION_SOUNDS.filter((sound) => sound.userConfigurable);

export const SOUND_SELECT_ITEMS: SelectItem[] = USER_CONFIGURABLE_SOUNDS.map((sound) => ({
  value: sound.id,
  title: sound.name,
}));

export interface VrchatLoginGuardProps {
  testID?: string;
  class?: string;
}

export function VrchatLoginGuard(props: VrchatLoginGuardProps) {
  const { openModal } = surfaceUi().modals;
  return (
    <If when={vrchatStatus() !== "LOGGED_IN"}>
      <Alert
        testID={props.testID ?? "vrc-login-guard"}
        tone="warning"
        description={t("shared.common.vrcLoginRequired")}
        class={props.class}
        action={
          <Button
            testID={props.testID ? `${props.testID}-btn` : "vrc-login-btn"}
            variant="secondary"
            size="sm"
            icon="log-in"
            label={t("shared.modals.login")}
            onPress={() => openModal("vrchatLogin")}
          />
        }
      />
    </If>
  );
}

export interface SoundConfigControlProps {
  title: string;
  description?: string;
  config: SoundEffectConfig;
  toggleable?: boolean;
  disabled?: boolean;
  onResetDefault?: () => void;
  testIDPrefix: string;
  onChange: (next: SoundEffectConfig) => void;
}

export function SoundConfigControl(props: SoundConfigControlProps) {
  const isDisabled = () => Boolean(props.disabled || (props.toggleable && !props.config.enabled));

  const handleToggle = (checked: boolean) => {
    props.onChange({ ...props.config, enabled: checked });
  };

  const handleSoundChange = (soundId: string | null) => {
    if (!soundId) return;
    const found = USER_CONFIGURABLE_SOUNDS.find((s) => s.id === soundId);
    if (!found) return;
    props.onChange({ ...props.config, sound: found });
  };

  const handleVolumeChange = (volume: number) => {
    props.onChange({ ...props.config, volume: Math.round(volume) });
  };

  const handlePreview = () => {
    void playSound(props.config.sound, props.config.volume / 100);
  };

  return (
    <SettingRow
      title={props.title}
      description={props.description}
      disabled={props.disabled}
      onResetDefault={props.onResetDefault}
      bottom={
        <View class={`gap-3 pt-1 ${isDisabled() ? "opacity-50" : ""}`}>
          <View class="flex-row flex-wrap items-center gap-2">
            <View class="min-w-48 flex-1">
              <Select
                testID={`${props.testIDPrefix}-sound-select`}
                accessibilityLabel={`${props.title} sound`}
                size="sm"
                items={SOUND_SELECT_ITEMS}
                value={props.config.sound.id}
                disabled={isDisabled()}
                placeholder={t("notification-sound.title")}
                onChange={(e) => handleSoundChange(e.value)}
              />
            </View>
            <IconButton
              testID={`${props.testIDPrefix}-preview-btn`}
              variant="outline"
              size="sm"
              icon="play"
              accessibilityLabel={props.title}
              disabled={isDisabled()}
              onPress={handlePreview}
            />
          </View>

          <View class="flex-row items-center gap-3">
            <Text class="text-(length:--type-xs) font-medium text-muted-foreground">
              {t("notification-sound.volume")}
            </Text>
            <View class="min-w-0 flex-1">
              <Slider
                testID={`${props.testIDPrefix}-volume-slider`}
                accessibilityLabel={`${props.title} ${t("notification-sound.volume")}`}
                min={0}
                max={100}
                step={1}
                value={props.config.volume}
                disabled={isDisabled()}
                onChange={(e) => {
                  const raw = Array.isArray(e.value) ? e.value[0] : e.value;
                  handleVolumeChange(raw);
                }}
              />
            </View>
            <Text
              testID={`${props.testIDPrefix}-volume-label`}
              class="w-12 text-right font-mono text-(length:--type-xs) tabular-nums text-foreground"
            >
              {`${Math.round(props.config.volume)}%`}
            </Text>
          </View>
        </View>
      }
    >
      <If when={props.toggleable}>
        <Switch
          testID={`${props.testIDPrefix}-enabled-switch`}
          accessibilityLabel={props.title}
          checked={props.config.enabled}
          disabled={props.disabled}
          onChange={(e) => handleToggle(e.checked)}
        />
      </If>
    </SettingRow>
  );
}

export interface PlayerListSectionProps {
  title: string;
  playerIds: readonly string[];
  onChange: (playerIds: string[]) => void;
  showPresets?: boolean;
  testIDPrefix: string;
}

export function PlayerListSection(props: PlayerListSectionProps) {
  const pickerOpen = signal(false);
  const savePresetOpen = signal(false);
  const loadPresetOpen = signal(false);
  const searchQuery = signal("");
  const presetName = signal("");
  const loadError = signal<string | null>(null);

  const friendById = computed(() => {
    const map = new Map<string, { displayName: string; status: UserStatus }>();
    for (const friend of vrchatFriends()) {
      map.set(friend.id, { displayName: friend.displayName, status: friend.status });
    }
    return map;
  });

  const filteredFriends = computed(() => {
    const q = searchQuery().trim().toLowerCase();
    const list = vrchatFriends();
    if (!q) return list;
    return list.filter(
      (f) => f.displayName.toLowerCase().includes(q) || f.id.toLowerCase().includes(q),
    );
  });

  const visibleFriends = computed(() => filteredFriends().slice(0, MAX_RENDERED_FRIENDS));
  const hasMoreFriends = computed(() => filteredFriends().length > MAX_RENDERED_FRIENDS);
  const presets = computed(() => appSettings().playerListPresets);

  const refreshFriends = async (force: boolean) => {
    if (vrchatStatus() !== "LOGGED_IN") return;
    loadError.set(null);
    try {
      await listFriends(force);
    } catch {
      loadError.set(t("comp.friend-selection-modal.loadingError"));
    }
  };

  const openFriendPicker = () => {
    searchQuery.set("");
    pickerOpen.set(true);
    void refreshFriends(false);
  };

  const togglePlayerId = (id: string, checked: boolean) => {
    const current = props.playerIds;
    if (checked) {
      if (!current.includes(id)) {
        props.onChange([...current, id]);
      }
    } else {
      props.onChange(current.filter((item) => item !== id));
    }
  };

  const removePlayerId = (id: string) => {
    props.onChange(props.playerIds.filter((item) => item !== id));
  };

  const saveNewPreset = () => {
    const trimmed = presetName().trim();
    if (!trimmed) return;
    const nextPreset: PlayerListPreset = {
      id: `preset-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: trimmed,
      playerIds: [...props.playerIds],
    };
    updateAppSettings({
      playerListPresets: [...appSettings().playerListPresets, nextPreset],
    });
    presetName.set("");
    savePresetOpen.set(false);
  };

  const overwritePreset = (presetId: string) => {
    updateAppSettings({
      playerListPresets: appSettings().playerListPresets.map((preset) =>
        preset.id === presetId ? { ...preset, playerIds: [...props.playerIds] } : preset,
      ),
    });
    savePresetOpen.set(false);
  };

  const loadPreset = (preset: PlayerListPreset) => {
    props.onChange([...preset.playerIds]);
    loadPresetOpen.set(false);
  };

  const deletePreset = (presetId: string) => {
    updateAppSettings({
      playerListPresets: appSettings().playerListPresets.filter((p) => p.id !== presetId),
    });
  };

  return (
    <Card testID={`${props.testIDPrefix}-player-list-card`}>
      <CardHeader>
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row items-center gap-2">
            <CardTitle>{props.title}</CardTitle>
            <Badge
              testID={`${props.testIDPrefix}-player-count-badge`}
              tone="secondary"
              size="sm"
              label={String(props.playerIds.length)}
            />
          </View>
          <View class="flex-row flex-wrap items-center gap-2">
            <Button
              testID={`${props.testIDPrefix}-add-friends-btn`}
              variant="secondary"
              size="sm"
              icon="plus"
              label={t("comp.player-list.addFriends")}
              onPress={openFriendPicker}
            />
            <If when={props.showPresets}>
              <Button
                testID={`${props.testIDPrefix}-save-preset-btn`}
                variant="outline"
                size="sm"
                icon="save"
                label={t("comp.player-list.savePreset")}
                disabled={props.playerIds.length === 0}
                onPress={() => {
                  presetName.set("");
                  savePresetOpen.set(true);
                }}
              />
              <Button
                testID={`${props.testIDPrefix}-load-preset-btn`}
                variant="outline"
                size="sm"
                icon="folder"
                label={t("comp.player-list.loadPreset")}
                onPress={() => loadPresetOpen.set(true)}
              />
            </If>
            <Button
              testID={`${props.testIDPrefix}-clear-players-btn`}
              variant="ghost"
              size="sm"
              icon="trash"
              label={t("comp.player-list.clearPlayers")}
              disabled={props.playerIds.length === 0}
              onPress={() => props.onChange([])}
            />
          </View>
        </View>
      </CardHeader>

      <CardContent>
        <If
          when={props.playerIds.length > 0}
          else={
            <EmptyState
              testID={`${props.testIDPrefix}-empty-players`}
              icon="users"
              title={t("comp.player-list.noPlayersAdded")}
            />
          }
        >
          <View class="gap-1.5">
            <Each of={props.playerIds} key={(id) => id}>
              {(playerId) => {
                const info = () => friendById().get(playerId());
                const displayName = () => info()?.displayName ?? playerId();
                return (
                  <View
                    testID={`${props.testIDPrefix}-player-row-${playerId()}`}
                    class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-border bg-surface-1 px-3 py-2"
                  >
                    <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
                      <StatusDot
                        status={info() ? vrcStatusDotKind(info()!.status) : "offline"}
                        size="sm"
                      />
                      <Text class="min-w-0 flex-1 truncate text-(length:--type-sm) font-medium text-foreground">
                        {displayName()}
                      </Text>
                    </View>
                    <IconButton
                      testID={`${props.testIDPrefix}-remove-player-${playerId()}`}
                      icon="x"
                      size="sm"
                      accessibilityLabel={`${t("shared.modals.close")} ${displayName()}`}
                      onPress={() => removePlayerId(playerId())}
                    />
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </CardContent>

      <Dialog
        testID={`${props.testIDPrefix}-friend-picker-dialog`}
        open={pickerOpen()}
        size="lg"
        title={t("comp.friend-selection-modal.title")}
        showCloseButton
        closeLabel={t("shared.modals.close")}
        onOpenChange={(e) => pickerOpen.set(e.open)}
        footer={
          <Button
            testID={`${props.testIDPrefix}-friend-picker-done-btn`}
            variant="primary"
            label={t("shared.modals.ok")}
            onPress={() => pickerOpen.set(false)}
          />
        }
      >
        <View class="gap-3">
          <View class="flex-row items-center gap-2">
            <View class="min-w-0 flex-1">
              <Input
                testID={`${props.testIDPrefix}-friend-search-input`}
                leadingIcon="search"
                placeholder={t("comp.friend-selection-modal.searchPlaceholder")}
                value={searchQuery()}
                onChange={(e) => searchQuery.set(e.value)}
              />
            </View>
            <Button
              testID={`${props.testIDPrefix}-refresh-friends-btn`}
              variant="outline"
              size="md"
              icon="refresh"
              label={t("shared.modals.refresh")}
              disabled={vrchatStatus() !== "LOGGED_IN" || vrchatIsFetchingFriends()}
              loading={vrchatIsFetchingFriends()}
              onPress={() => void refreshFriends(true)}
            />
          </View>

          <If when={loadError() !== null}>
            <Alert tone="destructive" description={loadError()!} />
          </If>

          <If when={vrchatIsFetchingFriends()}>
            <Spinner label={t("comp.friend-selection-modal.loading")} />
          </If>

          <If
            when={visibleFriends().length > 0}
            else={
              <If when={!vrchatIsFetchingFriends()}>
                <EmptyState
                  icon="users"
                  title={
                    searchQuery().trim().length > 0
                      ? t("comp.friend-selection-modal.noResultsFor", {
                          query: searchQuery().trim(),
                        })
                      : t("comp.friend-selection-modal.noFriends")
                  }
                />
              </If>
            }
          >
            <Scroll class="max-h-72" contentClass="gap-1">
              <Each of={visibleFriends()} key={(friend) => friend.id}>
                {(friend) => {
                  const isChecked = () => props.playerIds.includes(friend().id);
                  return (
                    <View class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-border bg-surface-1 px-2.5 py-1.5">
                      <Checkbox
                        testID={`${props.testIDPrefix}-friend-checkbox-${friend().id}`}
                        checked={isChecked()}
                        label={friend().displayName}
                        onChange={(e) => togglePlayerId(friend().id, e.checked)}
                        class="min-w-0 flex-1"
                      />
                      <StatusDot status={vrcStatusDotKind(friend().status)} size="sm" />
                    </View>
                  );
                }}
              </Each>
            </Scroll>
          </If>

          <If when={hasMoreFriends()}>
            <Alert tone="info" description={t("comp.friend-selection-modal.moreResultsAvailable")} />
          </If>
        </View>
      </Dialog>

      <If when={props.showPresets}>
        <Dialog
          testID={`${props.testIDPrefix}-save-preset-dialog`}
          open={savePresetOpen()}
          size="md"
          title={t("comp.player-list-preset-modal.title.save")}
          showCloseButton
          closeLabel={t("shared.modals.close")}
          onOpenChange={(e) => savePresetOpen.set(e.open)}
          footer={
            <>
              <Button
                variant="secondary"
                label={t("shared.modals.cancel")}
                onPress={() => savePresetOpen.set(false)}
              />
              <Button
                testID={`${props.testIDPrefix}-save-preset-confirm-btn`}
                variant="primary"
                label={t("shared.modals.save")}
                disabled={presetName().trim().length === 0}
                onPress={saveNewPreset}
              />
            </>
          }
        >
          <View class="gap-3">
            <Field label={t("comp.player-list-preset-modal.namePlaceholder")}>
              <Input
                testID={`${props.testIDPrefix}-preset-name-input`}
                placeholder={t("comp.player-list-preset-modal.namePlaceholder")}
                value={presetName()}
                onChange={(e) => presetName.set(e.value)}
              />
            </Field>
            <If when={presets().length > 0}>
              <Divider />
              <Scroll class="max-h-52" contentClass="gap-1.5">
                <Each of={presets()} key={(preset) => preset.id}>
                  {(preset) => (
                    <View class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-border bg-surface-1 px-3 py-2">
                      <View class="min-w-0 flex-1 gap-0.5">
                        <Text class="truncate text-(length:--type-sm) font-medium text-foreground">
                          {preset().name}
                        </Text>
                        <Text class="text-(length:--type-xs) text-muted-foreground">
                          {t("comp.player-list-preset-modal.preset.subtitle", {
                            count: preset().playerIds.length,
                          })}
                        </Text>
                      </View>
                      <Button
                        variant="outline"
                        size="sm"
                        label={t("comp.player-list-preset-modal.overwrite")}
                        onPress={() => overwritePreset(preset().id)}
                      />
                    </View>
                  )}
                </Each>
              </Scroll>
            </If>
          </View>
        </Dialog>

        <Dialog
          testID={`${props.testIDPrefix}-load-preset-dialog`}
          open={loadPresetOpen()}
          size="md"
          title={t("comp.player-list-preset-modal.title.load")}
          showCloseButton
          closeLabel={t("shared.modals.close")}
          onOpenChange={(e) => loadPresetOpen.set(e.open)}
          footer={
            <Button
              variant="secondary"
              label={t("shared.modals.close")}
              onPress={() => loadPresetOpen.set(false)}
            />
          }
        >
          <If
            when={presets().length > 0}
            else={<EmptyState icon="folder" title={t("comp.player-list-preset-modal.noPresets")} />}
          >
            <Scroll class="max-h-64" contentClass="gap-1.5">
              <Each of={presets()} key={(preset) => preset.id}>
                {(preset) => (
                  <View class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-border bg-surface-1 px-3 py-2">
                    <View class="min-w-0 flex-1 gap-0.5">
                      <Text class="truncate text-(length:--type-sm) font-medium text-foreground">
                        {preset().name}
                      </Text>
                      <Text class="text-(length:--type-xs) text-muted-foreground">
                        {t("comp.player-list-preset-modal.preset.subtitle", {
                          count: preset().playerIds.length,
                        })}
                      </Text>
                    </View>
                    <View class="flex-row items-center gap-1.5 shrink-0">
                      <Button
                        testID={`${props.testIDPrefix}-load-preset-item-${preset().id}`}
                        variant="primary"
                        size="sm"
                        label={t("comp.player-list-preset-modal.load")}
                        onPress={() => loadPreset(preset())}
                      />
                      <IconButton
                        icon="trash"
                        size="sm"
                        variant="ghost"
                        accessibilityLabel={t("comp.player-list-preset-modal.delete")}
                        onPress={() => deletePreset(preset().id)}
                      />
                    </View>
                  </View>
                )}
              </Each>
            </Scroll>
          </If>
        </Dialog>
      </If>
    </Card>
  );
}
