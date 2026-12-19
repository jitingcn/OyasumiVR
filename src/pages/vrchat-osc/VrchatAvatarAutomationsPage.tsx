import { computed, Image, Scroll, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { t } from "../../i18n";
import type { AvatarEx, PersistedAvatar } from "../../models";
import {
  automationConfigs,
  listUserAvatars,
  updateAutomationConfig,
  VRCHAT_API_STALE_REQUEST,
  vrchatAvatars,
  vrchatStatus,
  vrchatUser,
} from "../../services";
import {
  AlertDialog,
  Button,
  Dialog,
  Divider,
  EmptyState,
  Icon,
  IconButton,
  Input,
  Pane,
  pushToast,
  SettingCategory,
  SettingList,
  SettingRow,
  Spinner,
  Tabs,
  controlMotion,
  focusRing,
  pressScale,
} from "../../ui";
import { VrchatLoginGuard } from "./shared";

type AvatarSlot = "onSleepEnable" | "onSleepDisable" | "onSleepPreparation";

const OWN_AVATARS_CATEGORY = "comp.vrc-avatar-select-modal.ownAvatars";

/** VRChat Avatar Automations view with thumbnail previews, Uploaded/Favorites picker tabs, and confirmed refresh. */
export function VrchatAvatarAutomationsPage() {
  const pickerSlot = signal<AvatarSlot | null>(null);
  const selectedCategory = signal<string>(OWN_AVATARS_CATEGORY);
  const search = signal("");
  const loading = signal(false);
  const refreshConfirmOpen = signal(false);

  const cfg = computed(() => automationConfigs().VRCHAT_AVATAR_AUTOMATIONS);

  const categorizedAvatars = computed<{
    categories: string[];
    byCategory: Record<string, AvatarEx[]>;
  }>(() => {
    const categories: string[] = [];
    const byCategory: Record<string, AvatarEx[]> = {};
    const currentUserId = vrchatUser()?.id;

    const addToCategory = (cat: string, avatar: AvatarEx) => {
      if (!categories.includes(cat)) {
        categories.push(cat);
      }
      byCategory[cat] ??= [];
      byCategory[cat].push(avatar);
    };

    for (const avatar of vrchatAvatars()) {
      let placed = false;
      if (avatar.favoriteGroup) {
        addToCategory(avatar.favoriteGroup, avatar);
        placed = true;
      }
      if (!currentUserId || avatar.authorId === currentUserId) {
        addToCategory(OWN_AVATARS_CATEGORY, avatar);
        placed = true;
      }
      if (!placed) {
        addToCategory(OWN_AVATARS_CATEGORY, avatar);
      }
    }

    return { categories, byCategory };
  });

  const activeCategory = computed(() => {
    const cats = categorizedAvatars().categories;
    if (cats.length === 0) return OWN_AVATARS_CATEGORY;
    const current = selectedCategory();
    return cats.includes(current) ? current : cats[0];
  });

  const categoryTabOptions = computed(() =>
    categorizedAvatars().categories.map((cat) => ({
      value: cat,
      label: cat === OWN_AVATARS_CATEGORY ? t(OWN_AVATARS_CATEGORY) : cat,
      badge: categorizedAvatars().byCategory[cat]?.length ?? 0,
    }))
  );

  const filteredAvatars = computed(() => {
    const list = categorizedAvatars().byCategory[activeCategory()] ?? [];
    const q = search().trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (a) => a.name.toLowerCase().includes(q) || a.id.toLowerCase().includes(q)
    );
  });

  const fetchAvatars = async (force: boolean) => {
    if (vrchatStatus() !== "LOGGED_IN") return;
    loading.set(true);
    try {
      await listUserAvatars(force);
    } catch (err) {
      if (err !== VRCHAT_API_STALE_REQUEST) {
        pushToast({
          tone: "destructive",
          title: t("toasts.vrchat.avatarsFailed.title"),
          description: t("toasts.vrchat.requestFailed"),
        });
      }
    } finally {
      loading.set(false);
    }
  };

  const openPicker = (slot: AvatarSlot) => {
    pickerSlot.set(slot);
    search.set("");
    const cats = categorizedAvatars().categories;
    if (cats.length > 0 && !cats.includes(selectedCategory())) {
      selectedCategory.set(cats[0]);
    }
    if (vrchatStatus() === "LOGGED_IN" && vrchatAvatars().length === 0) {
      void fetchAvatars(false);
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

  const renderSlotRow = (slot: AvatarSlot, titleKey: string, descriptionKey: string) => {
    const selected = () => cfg()[slot];
    return (
      <SettingRow
        title={t(titleKey)}
        description={t(descriptionKey)}
        onResetDefault={selected() !== null ? () => clearSlot(slot) : undefined}
      >
        <View class="flex-row items-center gap-2">
          <If when={selected() !== null}>
            <IconButton
              testID={`avatar-clear-${slot}`}
              variant="ghost"
              size="sm"
              icon="x"
              accessibilityLabel={t("shared.modals.close")}
              onPress={() => clearSlot(slot)}
            />
          </If>
          <BaseButton
            testID={`avatar-pick-${slot}`}
            accessibilityLabel={selected()?.name ?? t("comp.vrc-avatar-select-button.select")}
            onPress={() => openPicker(slot)}
            class={`h-10 min-w-[180px] max-w-[260px] flex-row items-center gap-2.5 rounded-(--radius) border border-surface-3 bg-surface-0 px-2.5 hover:bg-surface-2 active:opacity-80 ${focusRing} ${controlMotion} ${pressScale}`}
          >
            <If
              when={selected() !== null}
              else={
                <View class="flex-1 flex-row items-center justify-center gap-2">
                  <Icon name="avatar" size={16} tone="muted-foreground" />
                  <Text class="text-(length:--type-sm) font-medium text-muted-foreground">
                    {t("comp.vrc-avatar-select-button.select")}
                  </Text>
                </View>
              }
            >
              <View class="size-7 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-surface-2">
                <If
                  when={Boolean(selected()?.imageUrl)}
                  else={<Icon name="avatar" size={16} tone="muted-foreground" />}
                >
                  <Image
                    testID={`avatar-thumb-${slot}`}
                    src={selected()!.imageUrl}
                    class="size-7"
                    style={{ objectFit: "cover" }}
                  />
                </If>
              </View>
              <Text class="min-w-0 flex-1 truncate text-(length:--type-sm) font-medium text-foreground">
                {selected()!.name}
              </Text>
            </If>
          </BaseButton>
        </View>
      </SettingRow>
    );
  };

  return (
    <Pane
      scrollable
      testID="vrchat-avatar-page"
      title={t("vrchatAvatarAutomations.title")}
    >
      <Text class="text-(length:--type-sm) text-muted-foreground">
        {t("vrchatAvatarAutomations.description")}
      </Text>

      <VrchatLoginGuard testID="vrchat-avatar-login-guard" />

      <SettingCategory>
        <SettingList>
          {renderSlotRow(
            "onSleepEnable",
            "vrchatAvatarAutomations.onSleepEnable.title",
            "vrchatAvatarAutomations.onSleepEnable.description"
          )}
          <Divider />
          {renderSlotRow(
            "onSleepDisable",
            "vrchatAvatarAutomations.onSleepDisable.title",
            "vrchatAvatarAutomations.onSleepDisable.description"
          )}
          <Divider />
          {renderSlotRow(
            "onSleepPreparation",
            "vrchatAvatarAutomations.onSleepPreparation.title",
            "vrchatAvatarAutomations.onSleepPreparation.description"
          )}
        </SettingList>
      </SettingCategory>

      <Dialog
        testID="vrchat-avatar-picker-dialog"
        open={pickerSlot() !== null}
        title={t("comp.vrc-avatar-select-modal.title")}
        showCloseButton
        size="xl"
        onOpenChange={(e) => {
          if (!e.open) pickerSlot.set(null);
        }}
        footer={
          <>
            <Button
              testID="avatar-picker-refresh-btn"
              variant="secondary"
              icon="refresh"
              loading={loading()}
              disabled={vrchatStatus() !== "LOGGED_IN" || loading()}
              label={t("comp.vrc-avatar-select-modal.refreshAvatars")}
              onPress={() => refreshConfirmOpen.set(true)}
            />
            <Button
              testID="avatar-picker-cancel-btn"
              variant="secondary"
              label={t("shared.modals.cancel")}
              onPress={() => pickerSlot.set(null)}
            />
          </>
        }
      >
        <View class="gap-3">
          <If when={categoryTabOptions().length > 0}>
            <Tabs
              testID="avatar-picker-category-tabs"
              value={activeCategory()}
              onChange={(e) => selectedCategory.set(e.value)}
              options={categoryTabOptions()}
            />
          </If>

          <Input
            testID="avatar-picker-search"
            leadingIcon="search"
            value={search()}
            placeholder={t("comp.vrc-avatar-select-modal.title")}
            accessibilityLabel={t("comp.vrc-avatar-select-modal.title")}
            onChange={(e) => search.set(e.value)}
          />

          <If when={loading()}>
            <View class="items-center justify-center py-8">
              <Spinner size="lg" label={t("comp.vrc-avatar-select-modal.refreshAvatars")} />
            </View>
          </If>

          <If when={!loading() && filteredAvatars().length === 0}>
            <EmptyState
              testID="avatar-picker-empty"
              icon="avatar"
              title={t("comp.vrc-avatar-select-modal.noAvatars")}
              description={
                vrchatStatus() !== "LOGGED_IN"
                  ? t("shared.common.vrcLoginRequired")
                  : undefined
              }
            />
          </If>

          <If when={!loading() && filteredAvatars().length > 0}>
            <Scroll class="max-h-96" contentClass="flex-row flex-wrap gap-3 pr-1">
              <Each of={filteredAvatars()} key={(a) => a.id}>
                {(avatar) => {
                  const thumbUrl = () => avatar().thumbnailImageUrl || avatar().imageUrl;
                  return (
                    <BaseButton
                      testID={`avatar-select-${avatar().id}`}
                      accessibilityLabel={avatar().name}
                      onPress={() =>
                        selectAvatar({
                          id: avatar().id,
                          name: avatar().name,
                          imageUrl: thumbUrl(),
                        })
                      }
                      class={`w-[156px] overflow-hidden rounded-(--radius) border border-surface-3 bg-surface-1 hover:border-primary hover:bg-surface-2 active:opacity-85 ${focusRing} ${controlMotion} ${pressScale}`}
                    >
                      <View class="h-28 w-full items-center justify-center overflow-hidden bg-surface-0">
                        <If
                          when={Boolean(thumbUrl())}
                          else={<Icon name="avatar" size={32} tone="muted-foreground" />}
                        >
                          <Image
                            testID={`avatar-card-img-${avatar().id}`}
                            src={thumbUrl()}
                            class="h-28 w-full"
                            style={{ objectFit: "cover" }}
                          />
                        </If>
                      </View>
                      <View class="px-2.5 py-2">
                        <Text class="truncate text-(length:--type-sm) font-medium text-foreground">
                          {avatar().name}
                        </Text>
                      </View>
                    </BaseButton>
                  );
                }}
              </Each>
            </Scroll>
          </If>
        </View>
      </Dialog>

      <AlertDialog
        testID="avatar-refresh-confirm-dialog"
        open={refreshConfirmOpen()}
        onOpenChange={(e) => refreshConfirmOpen.set(e.open)}
        title={t("comp.vrc-avatar-select-modal.refreshWarning.title")}
        description={t("comp.vrc-avatar-select-modal.refreshWarning.message")}
        confirmLabel={t("shared.modals.refresh")}
        cancelLabel={t("shared.modals.cancel")}
        onConfirm={() => void fetchAvatars(true)}
      />
    </Pane>
  );
}
