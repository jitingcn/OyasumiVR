import { computed, effect, signal, Text, untracked } from "nsh";
import { t } from "../../i18n";
import { AUTOMATION_CONFIGS_DEFAULT } from "../../models";
import {
  automationConfigs,
  listUserGroups,
  updateAutomationConfig,
  VRCHAT_API_STALE_REQUEST,
  vrchatGroups,
  vrchatStatus,
} from "../../services";
import {
  Alert,
  Button,
  Divider,
  Pane,
  pushToast,
  Select,
  SettingCategory,
  SettingList,
  SettingRow,
  type SelectItem,
} from "../../ui";
import { VrchatLoginGuard } from "./shared";

/** VRChat Group Automations view for representing groups across sleep transitions. */
export function VrchatGroupAutomationsPage() {
  const refreshing = signal(false);
  const loadError = signal<string | null>(null);
  let autoFetchedWhileLoggedIn = false;

  const cfg = computed(() => automationConfigs().VRCHAT_GROUP_AUTOMATIONS);
  const defaults = AUTOMATION_CONFIGS_DEFAULT.VRCHAT_GROUP_AUTOMATIONS;
  const loggedIn = computed(() => vrchatStatus() === "LOGGED_IN");

  const update = (patch: Partial<ReturnType<typeof cfg>>) => {
    updateAutomationConfig("VRCHAT_GROUP_AUTOMATIONS", {
      enabled: true,
      ...patch,
    });
  };

  const loadGroups = async (force: boolean) => {
    if (vrchatStatus() !== "LOGGED_IN") return;
    refreshing.set(true);
    loadError.set(null);
    try {
      await listUserGroups(force);
    } catch (err) {
      if (err !== VRCHAT_API_STALE_REQUEST) {
        loadError.set(t("toasts.vrchat.requestFailed"));
        pushToast({
          tone: "destructive",
          title: t("toasts.vrchat.groupsFailed.title"),
          description: t("toasts.vrchat.requestFailed"),
        });
      }
    } finally {
      refreshing.set(false);
    }
  };

  effect(() => {
    const isLogged = loggedIn();
    if (!isLogged) {
      autoFetchedWhileLoggedIn = false;
      return;
    }
    const empty = untracked(() => vrchatGroups().length === 0);
    if (empty && !autoFetchedWhileLoggedIn) {
      autoFetchedWhileLoggedIn = true;
      queueMicrotask(() => {
        if (loggedIn() && vrchatGroups().length === 0) {
          void loadGroups(false);
        }
      });
    }
  });

  const groupItems = computed<SelectItem[]>(() => {
    const items: SelectItem[] = [
      { value: "DONT_CHANGE", title: t("vrchatGroupAutomations.options.dontChange") },
      { value: "CLEAR_GROUP", title: t("vrchatGroupAutomations.options.clearGroup") },
    ];
    const filtered = vrchatGroups()
      .filter((group) => group.privacy === undefined || group.privacy === "default")
      .slice()
      .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
    for (const group of filtered) {
      const value = group.groupId ?? group.id;
      if (value) items.push({ value, title: group.name ?? value });
    }
    return items;
  });

  return (
    <Pane
      scrollable
      testID="vrchat-group-page"
      title={t("vrchatGroupAutomations.title")}
      headerEnd={
        <Button
          testID="vrc-groups-refresh"
          variant="secondary"
          size="sm"
          icon="refresh"
          label={t("shared.modals.refresh")}
          loading={refreshing()}
          disabled={!loggedIn() || refreshing()}
          onPress={() => void loadGroups(true)}
        />
      }
    >
      <Text class="text-(length:--type-sm) text-muted-foreground">
        {t("vrchatGroupAutomations.description")}
      </Text>

      <VrchatLoginGuard testID="vrchat-group-login-guard" />

      <If when={loadError() !== null}>
        <Alert
          testID="vrc-groups-error-alert"
          tone="destructive"
          title={t("toasts.vrchat.groupsFailed.title")}
          description={loadError()!}
        />
      </If>

      <SettingCategory>
        <SettingList disabled={!loggedIn()}>
          <SettingRow
            title={t("vrchatGroupAutomations.onSleepEnable.title")}
            description={t("vrchatGroupAutomations.onSleepEnable.description")}
            disabled={!loggedIn()}
            onResetDefault={
              loggedIn() &&
              cfg().representGroupIdOnSleepModeEnable !==
                defaults.representGroupIdOnSleepModeEnable
                ? () =>
                    update({
                      representGroupIdOnSleepModeEnable:
                        defaults.representGroupIdOnSleepModeEnable,
                    })
                : undefined
            }
          >
            <Select
              testID="vrc-group-sleep-enable"
              accessibilityLabel={t("vrchatGroupAutomations.onSleepEnable.title")}
              size="sm"
              class="w-56"
              disabled={!loggedIn()}
              items={groupItems()}
              value={cfg().representGroupIdOnSleepModeEnable}
              onChange={(e) => {
                if (e.value) update({ representGroupIdOnSleepModeEnable: e.value });
              }}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("vrchatGroupAutomations.onSleepDisable.title")}
            description={t("vrchatGroupAutomations.onSleepDisable.description")}
            disabled={!loggedIn()}
            onResetDefault={
              loggedIn() &&
              cfg().representGroupIdOnSleepModeDisable !==
                defaults.representGroupIdOnSleepModeDisable
                ? () =>
                    update({
                      representGroupIdOnSleepModeDisable:
                        defaults.representGroupIdOnSleepModeDisable,
                    })
                : undefined
            }
          >
            <Select
              testID="vrc-group-sleep-disable"
              accessibilityLabel={t("vrchatGroupAutomations.onSleepDisable.title")}
              size="sm"
              class="w-56"
              disabled={!loggedIn()}
              items={groupItems()}
              value={cfg().representGroupIdOnSleepModeDisable}
              onChange={(e) => {
                if (e.value) update({ representGroupIdOnSleepModeDisable: e.value });
              }}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("vrchatGroupAutomations.onSleepPreparation.title")}
            description={t("vrchatGroupAutomations.onSleepPreparation.description")}
            disabled={!loggedIn()}
            onResetDefault={
              loggedIn() &&
              cfg().representGroupIdOnSleepPreparation !==
                defaults.representGroupIdOnSleepPreparation
                ? () =>
                    update({
                      representGroupIdOnSleepPreparation:
                        defaults.representGroupIdOnSleepPreparation,
                    })
                : undefined
            }
          >
            <Select
              testID="vrc-group-sleep-prep"
              accessibilityLabel={t("vrchatGroupAutomations.onSleepPreparation.title")}
              size="sm"
              class="w-56"
              disabled={!loggedIn()}
              items={groupItems()}
              value={cfg().representGroupIdOnSleepPreparation}
              onChange={(e) => {
                if (e.value) update({ representGroupIdOnSleepPreparation: e.value });
              }}
            />
          </SettingRow>
        </SettingList>
      </SettingCategory>
    </Pane>
  );
}
