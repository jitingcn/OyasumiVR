import { computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  FrameLimitConfigOptions,
  FrameLimiterPresets,
  type FrameLimitAutomationsAppConfig,
  type FrameLimitConfigOption,
} from "../../models";
import {
  activeFrameLimits,
  automationConfigs,
  openvrDevices,
  openvrStatus,
  setFrameLimitForAppId,
  updateAutomationConfig,
} from "../../services";
import {
  Alert,
  AlertDialog,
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
  Input,
  NumberInput,
  Pane,
  SectionHeader,
  Select,
  SettingRow,
  Switch,
  type SelectItem,
} from "../../ui";

type FrameLimitEventField = "onSleepEnable" | "onSleepDisable" | "onSleepPreparation";

function encodeOption(opt: FrameLimitConfigOption): string {
  return String(opt);
}

function decodeOption(raw: string | null): FrameLimitConfigOption {
  if (raw === "AUTO" || raw === "DISABLED") return raw;
  const parsed = Number(raw);
  if (
    parsed === 0 ||
    parsed === 1 ||
    parsed === 2 ||
    parsed === 3 ||
    parsed === 4 ||
    parsed === 5
  ) {
    return parsed;
  }
  return "DISABLED";
}

function formatFrameLimitLabel(
  option: FrameLimitConfigOption,
  displayHz: number | null
): string {
  if (option === "DISABLED") return t("frame-limiter.selector.disabled");
  if (option === "AUTO") return t("frame-limiter.selector.auto");
  if (option === 0) return t("frame-limiter.selector.noLimit");
  const pct = Math.round((1 / (option + 1)) * 100);
  if (displayHz && displayHz > 0) {
    const fps = Math.round(displayHz / (option + 1));
    return `${fps} FPS (${pct}%)`;
  }
  return `${pct}% (1/${option + 1})`;
}

/** SteamVR per-application frame limiter automation configuration page. */
export function FrameLimiterPage() {
  const addModalOpen = signal(false);
  const newAppId = signal<number | null>(null);
  const newAppLabel = signal("");
  const newOnSleepEnable = signal<FrameLimitConfigOption>("DISABLED");
  const newOnSleepDisable = signal<FrameLimitConfigOption>("DISABLED");
  const newOnSleepPreparation = signal<FrameLimitConfigOption>("DISABLED");
  const addError = signal<string | null>(null);

  const removeTarget = signal<FrameLimitAutomationsAppConfig | null>(null);

  const frameLimitConfig = computed(() => automationConfigs().FRAME_LIMIT_AUTOMATIONS);
  const hmdRefreshRate = computed<number | null>(() => {
    const hmd = openvrDevices().find((d) => d.class === "HMD" && d.isConnected);
    return hmd?.displayFrequency && hmd.displayFrequency > 0 ? hmd.displayFrequency : null;
  });

  const automationOptionItems = computed<SelectItem[]>(() =>
    FrameLimitConfigOptions.map((opt) => ({
      value: encodeOption(opt),
      title: formatFrameLimitLabel(opt, hmdRefreshRate()),
    }))
  );

  const directOptionItems = computed<SelectItem[]>(() =>
    FrameLimitConfigOptions.filter((opt) => opt !== "DISABLED").map((opt) => ({
      value: encodeOption(opt),
      title: formatFrameLimitLabel(opt, hmdRefreshRate()),
    }))
  );

  const openAddModal = () => {
    const existingIds = new Set(frameLimitConfig().configs.map((c) => c.appId));
    const nextPreset = FrameLimiterPresets.find((p) => !existingIds.has(p.appId));
    newAppId.set(nextPreset ? nextPreset.appId : null);
    newAppLabel.set(nextPreset ? nextPreset.appLabel : "");
    newOnSleepEnable.set("DISABLED");
    newOnSleepDisable.set("DISABLED");
    newOnSleepPreparation.set("DISABLED");
    addError.set(null);
    addModalOpen.set(true);
  };

  const applyPresetToModal = (appId: number, appLabel: string) => {
    newAppId.set(appId);
    newAppLabel.set(appLabel);
    addError.set(null);
  };

  const confirmAddApplication = () => {
    const appId = newAppId();
    const label = newAppLabel().trim();
    if (appId === null || !Number.isInteger(appId) || appId <= 0 || !label) {
      addError.set(t("frame-limiter.add-application-modal.instruction"));
      return;
    }
    const existing = frameLimitConfig().configs;
    if (existing.some((c) => c.appId === appId)) {
      addError.set(t("frame-limiter.add-application-modal.instruction"));
      return;
    }

    const entry: FrameLimitAutomationsAppConfig = {
      appId,
      appLabel: label,
      onSleepEnable: newOnSleepEnable(),
      onSleepDisable: newOnSleepDisable(),
      onSleepPreparation: newOnSleepPreparation(),
    };

    updateAutomationConfig("FRAME_LIMIT_AUTOMATIONS", {
      configs: [...existing, entry],
    });
    addModalOpen.set(false);
  };

  const updateAppEventOption = (
    appId: number,
    field: FrameLimitEventField,
    value: FrameLimitConfigOption
  ) => {
    const nextConfigs = frameLimitConfig().configs.map((entry) =>
      entry.appId === appId ? { ...entry, [field]: value } : entry
    );
    updateAutomationConfig("FRAME_LIMIT_AUTOMATIONS", { configs: nextConfigs });
  };

  const confirmRemoveApplication = () => {
    const target = removeTarget();
    if (!target) return;
    const nextConfigs = frameLimitConfig().configs.filter((c) => c.appId !== target.appId);
    updateAutomationConfig("FRAME_LIMIT_AUTOMATIONS", { configs: nextConfigs });
    removeTarget.set(null);
  };

  return (
    <Pane scrollable testID="frame-limiter-page">
      <SectionHeader
        title={t("frame-limiter.title")}
        description={t("frame-limiter.description")}
        icon="gauge"
        badge={
          <Badge
            size="sm"
            tone={openvrStatus() === "INITIALIZED" ? "success" : "secondary"}
            label={
              hmdRefreshRate() !== null
                ? `${Math.round(hmdRefreshRate()!)} Hz`
                : `${t("settings.troubleshooting.status.steamvr.label")}: ${t(`settings.troubleshooting.status.steamvr.${openvrStatus()}`)}`
            }
          />
        }
        actions={
          <View class="flex-row items-center gap-2">
            <Switch
              testID="frame-limiter-master-switch"
              checked={frameLimitConfig().enabled}
              accessibilityLabel={t("frame-limiter.title")}
              onChange={(e) =>
                updateAutomationConfig("FRAME_LIMIT_AUTOMATIONS", { enabled: e.checked })
              }
            />
            <Button
              testID="frame-limiter-add-btn"
              variant="primary"
              size="sm"
              icon="plus"
              label={t("frame-limiter.addLimiter")}
              onPress={openAddModal}
            />
          </View>
        }
      />

      <Alert
        tone="warning"
        description={t("frame-limiter.supportedHardwareWarning")}
      />

      <If when={openvrStatus() !== "INITIALIZED"}>
        <Alert
          tone="info"
          description={t("frame-limiter.steamvrRequired")}
        />
      </If>

      <If
        when={frameLimitConfig().configs.length > 0}
        else={
          <EmptyState
            testID="frame-limiter-empty"
            icon="gauge"
            title={t("frame-limiter.frameLimits")}
            description={t("frame-limiter.noLimits")}
            action={
              <Button
                variant="primary"
                icon="plus"
                label={t("frame-limiter.addLimiter")}
                onPress={openAddModal}
              />
            }
          />
        }
      >
        <View class="gap-3">
          <Each of={frameLimitConfig().configs} key={(app) => app.appId}>
            {(app) => {
              const liveLimit = () => activeFrameLimits()[app().appId] ?? null;

              return (
                <Card
                  testID={`frame-limiter-app-card-${app().appId}`}
                  class={frameLimitConfig().enabled ? "" : "opacity-60"}
                >
                  <CardHeader>
                    <View class="flex-row flex-wrap items-center justify-between gap-2">
                      <View class="min-w-0 flex-1 flex-row items-center gap-2">
                        <Icon name="gauge" size={18} tone="primary" />
                        <CardTitle>{app().appLabel}</CardTitle>
                        <Badge size="sm" tone="secondary" label={`#${app().appId}`} />
                        <If when={liveLimit() !== null}>
                          <Badge
                            size="sm"
                            tone="info"
                            label={formatFrameLimitLabel(liveLimit()!, hmdRefreshRate())}
                          />
                        </If>
                      </View>
                      <Button
                        testID={`frame-limiter-remove-${app().appId}`}
                        variant="ghost"
                        size="sm"
                        icon="trash"
                        label={t("frame-limiter.removeLimiter")}
                        onPress={() => removeTarget.set(app())}
                      />
                    </View>
                  </CardHeader>
                  <CardContent>
                    <SettingRow
                      compact
                      title={t("frame-limiter.onSleepEnable")}
                      icon="moon"
                      disabled={!frameLimitConfig().enabled}
                    >
                      <View class="w-48">
                        <Select
                          testID={`frame-limiter-sleep-enable-${app().appId}`}
                          accessibilityLabel={`${app().appLabel} ${t("frame-limiter.onSleepEnable")}`}
                          items={automationOptionItems()}
                          value={encodeOption(app().onSleepEnable)}
                          disabled={!frameLimitConfig().enabled}
                          onChange={(e) =>
                            updateAppEventOption(
                              app().appId,
                              "onSleepEnable",
                              decodeOption(e.value)
                            )
                          }
                        />
                      </View>
                    </SettingRow>

                    <Divider />

                    <SettingRow
                      compact
                      title={t("frame-limiter.onSleepDisable")}
                      icon="sun"
                      disabled={!frameLimitConfig().enabled}
                    >
                      <View class="w-48">
                        <Select
                          testID={`frame-limiter-sleep-disable-${app().appId}`}
                          accessibilityLabel={`${app().appLabel} ${t("frame-limiter.onSleepDisable")}`}
                          items={automationOptionItems()}
                          value={encodeOption(app().onSleepDisable)}
                          disabled={!frameLimitConfig().enabled}
                          onChange={(e) =>
                            updateAppEventOption(
                              app().appId,
                              "onSleepDisable",
                              decodeOption(e.value)
                            )
                          }
                        />
                      </View>
                    </SettingRow>

                    <Divider />

                    <SettingRow
                      compact
                      title={t("frame-limiter.onSleepPreparation")}
                      icon="bed"
                      disabled={!frameLimitConfig().enabled}
                    >
                      <View class="w-48">
                        <Select
                          testID={`frame-limiter-sleep-prep-${app().appId}`}
                          accessibilityLabel={`${app().appLabel} ${t("frame-limiter.onSleepPreparation")}`}
                          items={automationOptionItems()}
                          value={encodeOption(app().onSleepPreparation)}
                          disabled={!frameLimitConfig().enabled}
                          onChange={(e) =>
                            updateAppEventOption(
                              app().appId,
                              "onSleepPreparation",
                              decodeOption(e.value)
                            )
                          }
                        />
                      </View>
                    </SettingRow>

                    <Divider />

                    <SettingRow
                      compact
                      title={t("frame-limiter.frameLimits")}
                      description={
                        openvrStatus() === "INITIALIZED"
                          ? undefined
                          : t("frame-limiter.directControlRequiresSteamVR")
                      }
                      icon="play"
                      disabled={openvrStatus() !== "INITIALIZED"}
                    >
                      <View class="w-48">
                        <Select
                          testID={`frame-limiter-direct-${app().appId}`}
                          accessibilityLabel={`${app().appLabel} direct frame limit`}
                          items={directOptionItems()}
                          value={liveLimit() !== null ? encodeOption(liveLimit()!) : null}
                          placeholder={t("frame-limiter.selector.auto")}
                          disabled={openvrStatus() !== "INITIALIZED"}
                          onChange={(e) => {
                            if (e.value !== null) {
                              void setFrameLimitForAppId(app().appId, decodeOption(e.value)).catch(
                                () => {}
                              );
                            }
                          }}
                        />
                      </View>
                    </SettingRow>
                  </CardContent>
                </Card>
              );
            }}
          </Each>
        </View>
      </If>

      {/* Add Application Modal */}
      <Dialog
        testID="frame-limiter-add-dialog"
        open={addModalOpen()}
        size="md"
        title={t("frame-limiter.add-application-modal.title")}
        description={t("frame-limiter.add-application-modal.instruction")}
        showCloseButton
        onOpenChange={(e) => {
          if (!e.open) addModalOpen.set(false);
        }}
        footer={
          <>
            <Button
              testID="frame-limiter-add-cancel"
              variant="secondary"
              label={t("shared.modals.cancel")}
              onPress={() => addModalOpen.set(false)}
            />
            <Button
              testID="frame-limiter-add-confirm"
              variant="primary"
              icon="plus"
              label={t("frame-limiter.add-application-modal.add")}
              onPress={confirmAddApplication}
            />
          </>
        }
      >
        <View class="gap-3">
          <View class="gap-1.5">
            <Text class="text-(length:--type-xs) font-medium text-muted-foreground">
              {t("frame-limiter.add-application-modal.title")}
            </Text>
            <View class="flex-row flex-wrap gap-2">
              <Each of={FrameLimiterPresets} key={(p) => p.appId}>
                {(preset) => {
                  const alreadyAdded = () =>
                    frameLimitConfig().configs.some((c) => c.appId === preset().appId);
                  return (
                    <Button
                      testID={`frame-limiter-preset-${preset().appId}`}
                      variant={newAppId() === preset().appId ? "primary" : "outline"}
                      size="sm"
                      disabled={alreadyAdded()}
                      label={`${preset().appLabel} (${preset().appId})`}
                      onPress={() => applyPresetToModal(preset().appId, preset().appLabel)}
                    />
                  );
                }}
              </Each>
            </View>
          </View>

          <View class="flex-row flex-wrap gap-3">
            <Field label="Steam App ID" required class="w-40">
              <NumberInput
                testID="frame-limiter-add-appid"
                accessibilityLabel="Steam App ID"
                value={newAppId()}
                min={1}
                step={1}
                onChange={(e) => {
                  newAppId.set(e.value);
                  addError.set(null);
                }}
              />
            </Field>
            <Field label={t("frame-limiter.add-application-modal.title")} required class="min-w-44 flex-1">
              <Input
                testID="frame-limiter-add-appname"
                accessibilityLabel={t("frame-limiter.add-application-modal.title")}
                placeholder="Resonite"
                value={newAppLabel()}
                onChange={(e) => {
                  newAppLabel.set(e.value);
                  addError.set(null);
                }}
              />
            </Field>
          </View>

          <Field label={t("frame-limiter.onSleepEnable")}>
            <Select
              testID="frame-limiter-add-sleep-enable"
              accessibilityLabel={`Initial ${t("frame-limiter.onSleepEnable")}`}
              items={automationOptionItems()}
              value={encodeOption(newOnSleepEnable())}
              onChange={(e) => newOnSleepEnable.set(decodeOption(e.value))}
            />
          </Field>

          <Field label={t("frame-limiter.onSleepDisable")}>
            <Select
              testID="frame-limiter-add-sleep-disable"
              accessibilityLabel={`Initial ${t("frame-limiter.onSleepDisable")}`}
              items={automationOptionItems()}
              value={encodeOption(newOnSleepDisable())}
              onChange={(e) => newOnSleepDisable.set(decodeOption(e.value))}
            />
          </Field>

          <Field label={t("frame-limiter.onSleepPreparation")}>
            <Select
              testID="frame-limiter-add-sleep-prep"
              accessibilityLabel={`Initial ${t("frame-limiter.onSleepPreparation")}`}
              items={automationOptionItems()}
              value={encodeOption(newOnSleepPreparation())}
              onChange={(e) => newOnSleepPreparation.set(decodeOption(e.value))}
            />
          </Field>

          <If when={addError() !== null}>
            <Alert tone="destructive" description={addError()!} />
          </If>
        </View>
      </Dialog>

      {/* Remove Application Confirmation */}
      <AlertDialog
        testID="frame-limiter-remove-dialog"
        open={removeTarget() !== null}
        title={t("frame-limiter.removeLimiter")}
        description={
          removeTarget()
            ? `${removeTarget()!.appLabel} (#${removeTarget()!.appId})`
            : ""
        }
        confirmLabel={t("frame-limiter.removeLimiter")}
        cancelLabel={t("shared.modals.cancel")}
        destructive
        onConfirm={confirmRemoveApplication}
        onCancel={() => removeTarget.set(null)}
        onOpenChange={(e) => {
          if (!e.open) removeTarget.set(null);
        }}
      />
    </Pane>
  );
}
