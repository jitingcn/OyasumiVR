import { computed, effect, Image, openUrl, signal, Text, untracked, View, type ImageAsset } from "nsh";
import { Button as BaseButton } from "nsh/base";
import cvrIcon from "../../../assets/images/cvr_icon.png";
import resoniteIcon from "../../../assets/images/resonite_icon.png";
import steamIcon from "../../../assets/images/steam_icon.png";
import vrcIcon from "../../../assets/images/vrc_icon.png";
import { t } from "../../i18n";
import {
  FrameLimiterPresets,
  type FrameLimitAutomationsAppConfig,
  type FrameLimitConfigOption,
} from "../../models";
import {
  activeFrameLimits,
  automationConfigs,
  mainWindowOpen,
  openvrDevices,
  openvrStatus,
  setFrameLimitForAppId,
  updateAutomationConfig,
  watchActiveFrameLimits,
} from "../../services";
import { surfaceUi } from "../../services/surface-ui";
import {
  Accordion,
  AccordionItem,
  Alert,
  Button,
  Checkbox,
  Dialog,
  Field,
  FrameLimiterSelector,
  Input,
  NumberInput,
  Pane,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  focusRing,
} from "../../ui";
import { stripHtmlTags } from "./shared";

type FrameLimitEventField = "onSleepEnable" | "onSleepDisable" | "onSleepPreparation";

const FRAME_LIMIT_EVENT_FIELDS: readonly FrameLimitEventField[] = [
  "onSleepEnable",
  "onSleepDisable",
  "onSleepPreparation",
];

const APP_ICONS: Record<number, ImageAsset> = {
  438100: vrcIcon,
  2519830: resoniteIcon,
  661130: cvrIcon,
};

const DISCORD_URL = "https://discord.gg/7MqdPJhYxC";

function appIconForId(appId: number): ImageAsset {
  return APP_ICONS[appId] ?? steamIcon;
}

let viewers = 0;
let stopPolling: () => void;

function watchFrameLimits() {
  if (++viewers === 1) stopPolling = watchActiveFrameLimits();
  return () => {
    if (--viewers === 0) stopPolling();
  };
}

/** SteamVR per-application frame limiter automation page using upstream 5+2 visual selectors. */
export function FrameLimiterPage() {
  const ui = surfaceUi();
  const addModalOpen = signal(false);
  const customAppId = signal<number | null>(null);
  const customAppLabel = signal("");
  const customError = signal<string | null>(null);

  const frameLimitConfig = computed(() => automationConfigs().FRAME_LIMIT_AUTOMATIONS);

  effect(() => {
    if ((!ui.vr && !mainWindowOpen()) || openvrStatus() !== "INITIALIZED" || !frameLimitConfig().configs.length) return;
    return untracked(watchFrameLimits);
  });

  const hmdHz = computed<number | undefined>(() => {
    const hmd = openvrDevices().find((d) => d.class === "HMD" && d.isConnected);
    return hmd?.displayFrequency && hmd.displayFrequency > 0 ? hmd.displayFrequency : undefined;
  });

  const openAddModal = () => {
    customAppId.set(null);
    customAppLabel.set("");
    customError.set(null);
    addModalOpen.set(true);
  };

  const addLimiterEntry = (appId: number, appLabel: string) => {
    const existing = frameLimitConfig().configs;
    if (existing.some((c) => c.appId === appId)) {
      addModalOpen.set(false);
      return;
    }
    const entry: FrameLimitAutomationsAppConfig = {
      appId,
      appLabel,
      onSleepEnable: "DISABLED",
      onSleepDisable: "DISABLED",
      onSleepPreparation: "DISABLED",
    };
    updateAutomationConfig("FRAME_LIMIT_AUTOMATIONS", {
      enabled: true,
      configs: [...existing, entry],
    });
    addModalOpen.set(false);
  };

  const addCustomApplication = () => {
    const appId = customAppId();
    const label = customAppLabel().trim();
    if (appId === null || !Number.isInteger(appId) || appId <= 0 || !label) {
      customError.set(t("frame-limiter.add-application-modal.instruction"));
      return;
    }
    if (frameLimitConfig().configs.some((c) => c.appId === appId)) {
      customError.set(t("frame-limiter.add-application-modal.instruction"));
      return;
    }
    addLimiterEntry(appId, label);
  };

  const removeLimiter = (appId: number) => {
    const nextConfigs = frameLimitConfig().configs.filter((c) => c.appId !== appId);
    updateAutomationConfig("FRAME_LIMIT_AUTOMATIONS", {
      configs: nextConfigs,
    });
  };

  const setEventFrameLimit = (
    appId: number,
    value: FrameLimitConfigOption,
    field: FrameLimitEventField
  ) => {
    const nextConfigs = frameLimitConfig().configs.map((entry) => {
      if (entry.appId !== appId) return entry;
      const nextValue: FrameLimitConfigOption = entry[field] === value ? "DISABLED" : value;
      return { ...entry, [field]: nextValue };
    });
    updateAutomationConfig("FRAME_LIMIT_AUTOMATIONS", {
      enabled: true,
      configs: nextConfigs,
    });
  };

  const toggleEventFrameLimit = (appId: number, field: FrameLimitEventField) => {
    const entry = frameLimitConfig().configs.find((c) => c.appId === appId);
    if (!entry) return;
    const nextValue: FrameLimitConfigOption = entry[field] === "DISABLED" ? 1 : "DISABLED";
    setEventFrameLimit(appId, nextValue, field);
  };

  return (
    <Pane title={t("frame-limiter.title")} scrollable testID="frame-limiter-page">
      <Text class="text-(length:--type-sm) text-muted-foreground">
        {t("frame-limiter.description")}
      </Text>

      <If when={openvrStatus() !== "INITIALIZED"}>
        <Alert
          testID="frame-limiter-steamvr-alert"
          tone="warning"
          description={t("frame-limiter.steamvrRequired")}
        />
      </If>

      <SettingCategory
        title={t("frame-limiter.frameLimits")}
        headerEnd={
          <Button
            testID="frame-limiter-add-btn"
            variant="primary"
            size="sm"
            icon="add"
            label={t("frame-limiter.addLimiter")}
            onPress={openAddModal}
          />
        }
      >
        <If
          when={frameLimitConfig().configs.length > 0}
          else={
            <View
              testID="frame-limiter-empty"
              class="items-center justify-center rounded-(--radius) bg-surface-1 px-6 py-8"
            >
              <Text class="text-center text-(length:--type-sm) text-muted-foreground">
                {t("frame-limiter.noLimits")}
              </Text>
            </View>
          }
        >
          <View class="gap-4">
            <Each of={frameLimitConfig().configs} key={(app) => app.appId}>
              {(app) => {
                const liveLimit = () => activeFrameLimits()[app().appId] ?? undefined;
                const steamVrOffline = () => openvrStatus() !== "INITIALIZED";

                return (
                  <SettingList testID={`frame-limiter-app-card-${app().appId}`}>
                    {/* Top app row: icon, title + Remove link, live FrameLimiterSelector */}
                    <View class="flex-row flex-wrap items-center justify-between gap-3 px-4 py-2.5">
                      <View class="min-w-0 flex-1 flex-row items-center gap-3">
                        <Image
                          src={appIconForId(app().appId)}
                          class="shrink-0 rounded-(--radius)"
                          style={{ width: 38, height: 38 }}
                          accessibilityLabel={app().appLabel}
                        />
                        <View class="min-w-0 flex-1 gap-0.5">
                          <Text class="truncate text-(length:--type-base) font-medium text-foreground">
                            {app().appLabel}
                          </Text>
                          <BaseButton
                            testID={`frame-limiter-remove-${app().appId}`}
                            accessibilityLabel={`${t("frame-limiter.removeLimiter")} ${app().appLabel}`}
                            onPress={() => removeLimiter(app().appId)}
                            class={`self-start rounded-sm hover:opacity-85 active:opacity-70 ${focusRing}`}
                          >
                            <Text class="text-(length:--type-xs) font-medium text-destructive">
                              {t("frame-limiter.removeLimiter")}
                            </Text>
                          </BaseButton>
                        </View>
                      </View>

                      <FrameLimiterSelector
                        testID={`frame-limiter-direct-${app().appId}`}
                        activeValue={liveLimit()}
                        displayFrequency={hmdHz()}
                        disabled={steamVrOffline()}
                        disabledOverlayMessage={t("frame-limiter.directControlRequiresSteamVR")}
                        onSelect={(val) => {
                          void setFrameLimitForAppId(app().appId, val).catch(() => {});
                        }}
                      />
                    </View>

                    {/* Indented event trigger rows */}
                    <SettingRowGroup class="mb-2">
                      <Each of={FRAME_LIMIT_EVENT_FIELDS} key={(field) => field}>
                        {(field) => {
                          const configured = () => app()[field()];
                          return (
                            <View
                              testID={`frame-limiter-row-${field()}-${app().appId}`}
                              class="flex-row flex-wrap items-center justify-between gap-3 px-4 py-1.5"
                            >
                              <View class="min-w-0 flex-1">
                                <Checkbox
                                  testID={`frame-limiter-toggle-${field()}-${app().appId}`}
                                  size="sm"
                                  checked={configured() !== "DISABLED"}
                                  label={t(`frame-limiter.${field()}`)}
                                  accessibilityLabel={`${app().appLabel} ${t(`frame-limiter.${field()}`)}`}
                                  onChange={() => toggleEventFrameLimit(app().appId, field())}
                                />
                              </View>
                              <FrameLimiterSelector
                                testID={`frame-limiter-${field()}-${app().appId}`}
                                configuredValue={configured()}
                                displayFrequency={hmdHz()}
                                onSelect={(val) => setEventFrameLimit(app().appId, val, field())}
                              />
                            </View>
                          );
                        }}
                      </Each>
                    </SettingRowGroup>
                  </SettingList>
                );
              }}
            </Each>
          </View>
        </If>
      </SettingCategory>

      <Alert
        testID="frame-limiter-hardware-info"
        tone="info"
        description={t("frame-limiter.supportedHardwareWarning")}
      />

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
          <Button
            testID="frame-limiter-add-cancel"
            variant="secondary"
            label={t("shared.modals.cancel")}
            onPress={() => addModalOpen.set(false)}
          />
        }
      >
        <View class="gap-4">
          <SettingList>
            <Each of={FrameLimiterPresets} key={(preset) => preset.appId}>
              {(preset) => {
                const alreadyAdded = () =>
                  frameLimitConfig().configs.some((c) => c.appId === preset().appId);
                return (
                  <SettingRow
                    compact
                    title={preset().appLabel}
                    leading={
                      <Image
                        src={appIconForId(preset().appId)}
                        class="rounded-sm"
                        style={{ width: 28, height: 28 }}
                        accessibilityLabel={preset().appLabel}
                      />
                    }
                  >
                    <Button
                      testID={`frame-limiter-preset-${preset().appId}`}
                      variant="secondary"
                      size="sm"
                      disabled={alreadyAdded()}
                      label={t("frame-limiter.add-application-modal.add")}
                      onPress={() => addLimiterEntry(preset().appId, preset().appLabel)}
                    />
                  </SettingRow>
                );
              }}
            </Each>
          </SettingList>

          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <Text class="min-w-0 flex-1 text-(length:--type-xs) text-muted-foreground">
              {stripHtmlTags(t("frame-limiter.add-application-modal.notListedHelp"))}
            </Text>
            <Button
              variant="ghost"
              size="sm"
              icon="external-link"
              label="Discord"
              onPress={() => {
                void openUrl(DISCORD_URL).catch(() => {});
              }}
            />
          </View>

          <Accordion>
            <AccordionItem
              value="custom-app"
              label="Steam App ID"
              icon="add"
            >
              <View class="gap-3">
                <View class="flex-row flex-wrap items-end gap-2">
                  <Field label="Steam App ID" class="w-36">
                    <NumberInput
                      testID="frame-limiter-add-appid"
                      size="sm"
                      accessibilityLabel="Steam App ID"
                      value={customAppId()}
                      min={1}
                      step={1}
                      onChange={(e) => {
                        customAppId.set(e.value);
                        customError.set(null);
                      }}
                    />
                  </Field>
                  <Field label={t("frame-limiter.add-application-modal.title")} class="min-w-40 flex-1">
                    <Input
                      testID="frame-limiter-add-appname"
                      size="sm"
                      accessibilityLabel={t("frame-limiter.add-application-modal.title")}
                      placeholder="Resonite"
                      value={customAppLabel()}
                      onChange={(e) => {
                        customAppLabel.set(e.value);
                        customError.set(null);
                      }}
                      onSubmit={addCustomApplication}
                    />
                  </Field>
                  <Button
                    testID="frame-limiter-add-custom-btn"
                    variant="primary"
                    size="sm"
                    label={t("frame-limiter.add-application-modal.add")}
                    onPress={addCustomApplication}
                  />
                </View>
                <If when={customError() !== null}>
                  <Alert tone="destructive" description={customError()!} />
                </If>
              </View>
            </AccordionItem>
          </Accordion>
        </View>
      </Dialog>
    </Pane>
  );
}
