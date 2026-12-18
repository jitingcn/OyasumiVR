import { computed, Scroll, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import type { PersistedAvatar } from "../../models";
import {
  automationConfigs,
  listUserAvatars,
  updateAutomationConfig,
  vrchatAvatars,
  vrchatStatus,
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
  EmptyState,
  Input,
  Pane,
  SectionHeader,
  SettingRow,
  Spinner,
} from "../../ui";
import { VrchatLoginGuard } from "./shared";

type AvatarSlot = "onSleepEnable" | "onSleepDisable" | "onSleepPreparation";

export function VrchatAvatarAutomationsPage() {
  const pickerSlot = signal<AvatarSlot | null>(null);
  const search = signal("");
  const loading = signal(false);

  const cfg = () => automationConfigs().VRCHAT_AVATAR_AUTOMATIONS;

  const filteredAvatars = computed(() => {
    const q = search().trim().toLowerCase();
    const list = vrchatAvatars();
    if (!q) return list;
    return list.filter(
      (a) => a.name.toLowerCase().includes(q) || a.id.toLowerCase().includes(q)
    );
  });

  const openPicker = (slot: AvatarSlot) => {
    pickerSlot.set(slot);
    search.set("");
    if (vrchatStatus() === "LOGGED_IN" && vrchatAvatars().length === 0) {
      loading.set(true);
      void listUserAvatars()
        .catch(() => undefined)
        .finally(() => loading.set(false));
    }
  };

  const selectAvatar = (avatar: PersistedAvatar) => {
    const slot = pickerSlot();
    if (!slot) return;
    updateAutomationConfig("VRCHAT_AVATAR_AUTOMATIONS", { [slot]: avatar });
    pickerSlot.set(null);
  };

  const clearSlot = (slot: AvatarSlot) => {
    updateAutomationConfig("VRCHAT_AVATAR_AUTOMATIONS", { [slot]: null });
  };

  const renderSlotRow = (slot: AvatarSlot, title: string) => {
    const selected = () => cfg()[slot];
    return (
      <SettingRow
        title={title}
        description={selected() ? selected()!.name : t("shared.common.none")}
        icon="user"
      >
        <View class="flex-row items-center gap-2">
          <If when={selected() !== null}>
            <Badge label={selected()!.id} tone="secondary" />
            <Button
              testID={`avatar-clear-${slot}`}
              variant="ghost"
              size="sm"
              icon="x"
              label={t("comp.event-log.clearLog")}
              onPress={() => clearSlot(slot)}
            />
          </If>
          <Button
            testID={`avatar-pick-${slot}`}
            variant="secondary"
            size="sm"
            icon="search"
            label={t("comp.vrc-avatar-select-modal.title")}
            onPress={() => openPicker(slot)}
          />
        </View>
      </SettingRow>
    );
  };

  return (
    <Pane scrollable testID="vrchat-avatar-page">
      <SectionHeader
        icon="user"
        title={t("vrchatAvatarAutomations.title")}
        description={t("vrchatAvatarAutomations.description")}
      />

      <VrchatLoginGuard testID="vrchat-avatar-login-guard" />

      <Card>
        <CardHeader>
          <CardTitle>{t("vrchatAvatarAutomations.title")}</CardTitle>
          <CardDescription>{t("vrchatAvatarAutomations.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          {renderSlotRow("onSleepEnable", t("vrchatAvatarAutomations.onSleepEnable.title"))}
          {renderSlotRow("onSleepDisable", t("vrchatAvatarAutomations.onSleepDisable.title"))}
          {renderSlotRow("onSleepPreparation", t("vrchatAvatarAutomations.onSleepPreparation.title"))}
        </CardContent>
      </Card>

      <Dialog
        testID="vrchat-avatar-picker-dialog"
        open={pickerSlot() !== null}
        title={t("comp.vrc-avatar-select-modal.title")}
        showCloseButton
        size="lg"
        onOpenChange={(e) => {
          if (!e.open) pickerSlot.set(null);
        }}
        footer={
          <Button
            variant="secondary"
            label={t("shared.modals.cancel")}
            onPress={() => pickerSlot.set(null)}
          />
        }
      >
        <View class="gap-3">
          <Input
            testID="avatar-picker-search"
            value={search()}
            placeholder={t("device-manager.search.placeholder")}
            onChange={(e) => search.set(e.value)}
          />

          <If when={loading()}>
            <Spinner label={t("comp.vrc-avatar-select-modal.refreshAvatars")} />
          </If>

          <If when={!loading() && filteredAvatars().length === 0}>
            <EmptyState
              icon="user"
              title={t("comp.vrc-avatar-select-modal.noAvatars")}
              description={t("shared.common.vrcLoginRequired")}
            />
          </If>

          <If when={!loading() && filteredAvatars().length > 0}>
            <Scroll class="max-h-72">
              <View class="gap-2">
                <Each of={filteredAvatars()} key={(a) => a.id}>
                  {(avatar) => (
                    <View class="flex-row items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2">
                      <View class="min-w-0 flex-1">
                        <Text class="truncate text-(length:--type-sm) font-medium text-foreground">
                          {avatar().name}
                        </Text>
                        <Text class="truncate font-mono text-(length:--type-xs) text-muted-foreground">
                          {avatar().id}
                        </Text>
                      </View>
                      <Button
                        testID={`avatar-select-${avatar().id}`}
                        variant="primary"
                        size="sm"
                        label={t("comp.vrc-avatar-select-button.select")}
                        onPress={() =>
                          selectAvatar({
                            id: avatar().id,
                            name: avatar().name,
                            imageUrl: avatar().imageUrl,
                          })
                        }
                      />
                    </View>
                  )}
                </Each>
              </View>
            </Scroll>
          </If>
        </View>
      </Dialog>
    </Pane>
  );
}
