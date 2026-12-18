import { computed, signal, View } from "nsh";
import { t } from "../../i18n";
import {
  automationConfigs,
  listUserGroups,
  updateAutomationConfig,
  vrchatGroups,
  vrchatStatus,
} from "../../services";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  Pane,
  SectionHeader,
  Select,
  type SelectItem,
} from "../../ui";
import { VrchatLoginGuard } from "./shared";

export function VrchatGroupAutomationsPage() {
  const refreshing = signal(false);
  const cfg = () => automationConfigs().VRCHAT_GROUP_AUTOMATIONS;
  const update = (patch: Partial<ReturnType<typeof cfg>>) => {
    updateAutomationConfig("VRCHAT_GROUP_AUTOMATIONS", patch);
  };

  const groupItems = computed<SelectItem[]>(() => {
    const items: SelectItem[] = [
      { value: "DONT_CHANGE", title: t("vrchatGroupAutomations.options.dontChange") },
      { value: "CLEAR_GROUP", title: t("vrchatGroupAutomations.options.clearGroup") },
    ];
    for (const group of vrchatGroups()) {
      const value = group.groupId ?? group.id;
      if (value) items.push({ value, title: group.name ?? value });
    }
    return items;
  });

  const handleRefresh = () => {
    if (vrchatStatus() !== "LOGGED_IN") return;
    refreshing.set(true);
    void listUserGroups(true)
      .catch(() => undefined)
      .finally(() => refreshing.set(false));
  };

  return (
    <Pane scrollable testID="vrchat-group-page">
      <SectionHeader
        icon="users"
        title={t("vrchatGroupAutomations.title")}
        description={t("vrchatGroupAutomations.description")}
        actions={
          <Button
            testID="vrc-groups-refresh"
            variant="secondary"
            size="sm"
            icon="refresh"
            label={t("shared.modals.refresh")}
            loading={refreshing()}
            disabled={vrchatStatus() !== "LOGGED_IN"}
            onPress={handleRefresh}
          />
        }
      />

      <VrchatLoginGuard testID="vrchat-group-login-guard" />

      <Card>
        <CardHeader>
          <CardTitle>{t("vrchatGroupAutomations.title")}</CardTitle>
          <CardDescription>{t("vrchatGroupAutomations.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <View class="gap-4">
            <Field label={t("vrchatGroupAutomations.onSleepEnable.title")}>
              <Select
                testID="vrc-group-sleep-enable"
                accessibilityLabel={t("vrchatGroupAutomations.onSleepEnable.title")}
                items={groupItems()}
                value={cfg().representGroupIdOnSleepModeEnable}
                onChange={(e) => {
                  if (e.value) update({ representGroupIdOnSleepModeEnable: e.value });
                }}
              />
            </Field>

            <Field label={t("vrchatGroupAutomations.onSleepDisable.title")}>
              <Select
                testID="vrc-group-sleep-disable"
                accessibilityLabel={t("vrchatGroupAutomations.onSleepDisable.title")}
                items={groupItems()}
                value={cfg().representGroupIdOnSleepModeDisable}
                onChange={(e) => {
                  if (e.value) update({ representGroupIdOnSleepModeDisable: e.value });
                }}
              />
            </Field>

            <Field label={t("vrchatGroupAutomations.onSleepPreparation.title")}>
              <Select
                testID="vrc-group-sleep-prep"
                accessibilityLabel={t("vrchatGroupAutomations.onSleepPreparation.title")}
                items={groupItems()}
                value={cfg().representGroupIdOnSleepPreparation}
                onChange={(e) => {
                  if (e.value) update({ representGroupIdOnSleepPreparation: e.value });
                }}
              />
            </Field>
          </View>
        </CardContent>
      </Card>
    </Pane>
  );
}
