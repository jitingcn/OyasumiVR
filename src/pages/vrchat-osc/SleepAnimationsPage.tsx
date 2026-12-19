import { computed, openUrl, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  SLEEPING_ANIMATION_PRESETS,
  type OscScript,
  type SleepingAnimationPreset,
  type SleepingAnimationPresetNote,
  type SleepingPose,
} from "../../models";
import {
  automationConfigs,
  currentSleepingPose,
  testOscScript,
  updateAutomationConfig,
  updateSleepingPose,
} from "../../services";
import { forceSleepingPose } from "../../services/social-integrations/sleeping-animations-automation";
import {
  Accordion,
  AccordionItem,
  Alert,
  Badge,
  Button,
  Dialog,
  Divider,
  Pane,
  Select,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Slider,
  Switch,
  type AlertTone,
  type SelectItem,
} from "../../ui";
import { deepClone } from "../../utils/object-utils";
import { OscScriptEditor } from "./OscScriptEditor";
import { resolveTString, stripHtmlTags } from "./shared";

type SleepingScriptSlot = SleepingPose | "FOOT_LOCK" | "FOOT_UNLOCK";

interface ManualPoseAction {
  id: "BACK" | "FRONT" | "SIDE_LEFT" | "SIDE_RIGHT";
  pose: SleepingPose;
  labelKey: string;
}

const MANUAL_POSE_ACTIONS: readonly ManualPoseAction[] = [
  {
    id: "BACK",
    pose: "SIDE_BACK",
    labelKey: "oscAutomations.sleepingAnimations.options.positions.SIDE_BACK",
  },
  {
    id: "FRONT",
    pose: "SIDE_FRONT",
    labelKey: "oscAutomations.sleepingAnimations.options.positions.SIDE_FRONT",
  },
  {
    id: "SIDE_LEFT",
    pose: "SIDE_LEFT",
    labelKey: "oscAutomations.sleepingAnimations.options.positions.SIDE_LEFT",
  },
  {
    id: "SIDE_RIGHT",
    pose: "SIDE_RIGHT",
    labelKey: "oscAutomations.sleepingAnimations.options.positions.SIDE_RIGHT",
  },
];

const POSITION_SCRIPT_SLOTS: readonly { slot: SleepingPose; labelKey: string }[] = [
  {
    slot: "SIDE_FRONT",
    labelKey: "oscAutomations.sleepingAnimations.options.positions.SIDE_FRONT",
  },
  {
    slot: "SIDE_BACK",
    labelKey: "oscAutomations.sleepingAnimations.options.positions.SIDE_BACK",
  },
  {
    slot: "SIDE_LEFT",
    labelKey: "oscAutomations.sleepingAnimations.options.positions.SIDE_LEFT",
  },
  {
    slot: "SIDE_RIGHT",
    labelKey: "oscAutomations.sleepingAnimations.options.positions.SIDE_RIGHT",
  },
];

const FOOT_LOCK_SCRIPT_SLOTS: readonly { slot: "FOOT_LOCK" | "FOOT_UNLOCK"; labelKey: string }[] = [
  {
    slot: "FOOT_LOCK",
    labelKey: "oscAutomations.sleepingAnimations.options.footLock.FOOT_LOCK",
  },
  {
    slot: "FOOT_UNLOCK",
    labelKey: "oscAutomations.sleepingAnimations.options.footLock.FOOT_UNLOCK",
  },
];

function mapNoteTone(noteType: SleepingAnimationPresetNote["type"]): AlertTone {
  switch (noteType) {
    case "CAUTION":
      return "destructive";
    case "WARNING":
      return "warning";
    case "SUCCESS":
      return "success";
    case "INFO":
    default:
      return "info";
  }
}

function resolveEffectiveScripts(
  presetId: string | null,
  customScripts: Partial<Record<SleepingScriptSlot, OscScript>>
): Partial<Record<SleepingScriptSlot, OscScript>> {
  const preset =
    presetId && presetId !== "CUSTOM"
      ? SLEEPING_ANIMATION_PRESETS.find((p) => p.id === presetId)
      : undefined;
  return {
    ...(preset?.oscScripts ?? {}),
    ...customScripts,
  };
}

/** Sleeping Animations view for preset selection, manual pose control, foot lock options, and per-slot OSC scripts. */
export function SleepAnimationsPage() {
  const config = computed(() => automationConfigs().SLEEPING_ANIMATIONS);
  const defaults = AUTOMATION_CONFIGS_DEFAULT.SLEEPING_ANIMATIONS;
  const expandedPositionScripts = signal<string[]>([]);
  const expandedFootLockScripts = signal<string[]>([]);
  const infoLinksOpen = signal(false);

  const update = (patch: Partial<ReturnType<typeof config>>) => {
    updateAutomationConfig("SLEEPING_ANIMATIONS", patch);
  };

  const presetItems = computed<SelectItem[]>(() => [
    {
      value: "CUSTOM",
      title: t("oscAutomations.sleepingAnimations.customPreset"),
    },
    ...SLEEPING_ANIMATION_PRESETS.map((preset) => ({
      value: preset.id,
      title: `${preset.name} (${preset.versions}) — ${t("oscAutomations.sleepingAnimations.presetAuthor", { author: preset.author })}`,
    })),
  ]);

  const activePreset = computed<SleepingAnimationPreset | undefined>(() => {
    const id = config().preset;
    if (!id || id === "CUSTOM") return undefined;
    return SLEEPING_ANIMATION_PRESETS.find((p) => p.id === id);
  });

  const activeInfoLinks = computed(() => activePreset()?.infoLinks ?? []);

  const effectiveScripts = computed(() =>
    resolveEffectiveScripts(config().preset, config().oscScripts)
  );

  const currentPoseLabel = computed(() =>
    t(`oscAutomations.sleepingAnimations.options.positions.${currentSleepingPose()}`)
  );

  const hasCustomOrPresetConfig = computed(
    () => config().preset !== defaults.preset || Object.keys(config().oscScripts).length > 0
  );

  const handleSelectPreset = (presetId: string | null) => {
    if (!presetId) return;
    if (presetId === "CUSTOM") {
      update({ preset: "CUSTOM" });
      return;
    }
    const preset = SLEEPING_ANIMATION_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    update({
      preset: preset.id,
      oscScripts: deepClone(preset.oscScripts),
    });
  };

  const handleOpenPresetInfo = () => {
    const links = activeInfoLinks();
    if (links.length === 0) return;
    if (links.length === 1) {
      void openUrl(links[0].url).catch(() => undefined);
      return;
    }
    infoLinksOpen.set(true);
  };

  const handleUpdateScript = (slot: SleepingScriptSlot, script: OscScript | undefined) => {
    const nextScripts = { ...effectiveScripts() };
    if (script && script.commands.length > 0) {
      nextScripts[slot] = script;
    } else {
      delete nextScripts[slot];
    }
    update({
      preset: "CUSTOM",
      oscScripts: nextScripts,
    });
  };

  const handleForcePose = async (pose: SleepingPose) => {
    const script = effectiveScripts()[pose];
    if (!script) return;
    await forceSleepingPose(pose);
    updateSleepingPose(pose);
    if (!config().enabled) {
      await testOscScript(script).catch(() => undefined);
    }
  };

  const handleTriggerFootLock = async (lock: boolean) => {
    const script = lock ? effectiveScripts().FOOT_LOCK : effectiveScripts().FOOT_UNLOCK;
    if (!script) return;
    await testOscScript(script).catch(() => undefined);
  };

  return (
    <Pane
      scrollable
      testID="sleep-animations-page"
      title={t("sleepAnimations.title")}
      headerEnd={
        <Badge
          testID="sleep-anim-current-pose-badge"
          tone={currentSleepingPose() === "UNKNOWN" ? "default" : "primary"}
          icon="compass"
          label={`${t("oscAutomations.sleepingAnimations.currentPose")}: ${currentPoseLabel()}`}
        />
      }
    >
      <Text class="text-(length:--type-sm) text-muted-foreground">
        {stripHtmlTags(t("oscAutomations.sleepingAnimations.description"))}
      </Text>

      <SettingCategory testID="sleep-anim-preset-card">
        <SettingList>
          <SettingRow
            title={t("oscAutomations.sleepingAnimations.enable")}
            onResetDefault={
              config().enabled !== defaults.enabled
                ? () => update({ enabled: defaults.enabled })
                : undefined
            }
          >
            <Switch
              testID="sleep-anim-enable-switch"
              accessibilityLabel={t("oscAutomations.sleepingAnimations.enable")}
              checked={config().enabled}
              onChange={(e) => update({ enabled: e.checked })}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title="Preset"
            description={
              activePreset()
                ? `${activePreset()!.versions} — ${t("oscAutomations.sleepingAnimations.presetAuthor", { author: activePreset()!.author })}`
                : t("oscAutomations.sleepingAnimations.customPreset")
            }
            onResetDefault={
              hasCustomOrPresetConfig()
                ? () => update({ preset: defaults.preset, oscScripts: {} })
                : undefined
            }
          >
            <View class="flex-row flex-wrap items-center gap-2">
              <View class="w-72">
                <Select
                  testID="sleep-anim-preset-select"
                  accessibilityLabel="Sleeping animation preset"
                  size="sm"
                  items={presetItems()}
                  value={config().preset ?? "CUSTOM"}
                  placeholder={t("comp.select-box.defaultPlaceholder")}
                  onChange={(e) => handleSelectPreset(e.value)}
                />
              </View>
              <If when={activeInfoLinks().length > 0}>
                <Button
                  testID="sleep-anim-preset-info-btn"
                  variant="outline"
                  size="sm"
                  icon="external-link"
                  label={t("shared.modals.open")}
                  onPress={handleOpenPresetInfo}
                />
              </If>
            </View>
          </SettingRow>
        </SettingList>

        <If when={(activePreset()?.notes?.length ?? 0) > 0}>
          <View testID="sleep-anim-preset-notes" class="gap-2">
            <Each of={activePreset()?.notes ?? []} key={(note, idx) => `${note.type}-${idx}`}>
              {(note) => (
                <Alert
                  tone={mapNoteTone(note().type)}
                  description={resolveTString(note().text)}
                />
              )}
            </Each>
          </View>
        </If>
      </SettingCategory>

      <SettingCategory
        testID="sleep-anim-manual-card"
        title={t("oscAutomations.sleepingAnimations.manualControl")}
        headerEnd={
          <Badge
            testID="sleep-anim-manual-pose-badge"
            tone={currentSleepingPose() === "UNKNOWN" ? "secondary" : "primary"}
            label={currentPoseLabel()}
          />
        }
      >
        <SettingList>
          <SettingRow title={t("oscAutomations.sleepingAnimations.options.positions.title")}>
            <View class="flex-row flex-wrap items-center gap-2">
              <Each of={MANUAL_POSE_ACTIONS} key={(item) => item.id}>
                {(item) => {
                  const isActive = () => currentSleepingPose() === item().pose;
                  const hasScript = () => Boolean(effectiveScripts()[item().pose]);
                  return (
                    <Button
                      testID={`sleep-anim-pose-btn-${item().id}`}
                      variant={isActive() ? "primary" : "secondary"}
                      size="sm"
                      icon="play"
                      label={t(item().labelKey)}
                      disabled={!hasScript()}
                      onPress={() => void handleForcePose(item().pose)}
                    />
                  );
                }}
              </Each>
            </View>
          </SettingRow>

          <Divider />

          <SettingRow title={t("oscAutomations.sleepingAnimations.options.footLock.title")}>
            <View class="flex-row flex-wrap items-center gap-2">
              <Button
                testID="sleep-anim-foot-lock-test-btn"
                variant="outline"
                size="sm"
                icon="lock"
                label={t("oscAutomations.sleepingAnimations.options.footLock.FOOT_LOCK")}
                disabled={!effectiveScripts().FOOT_LOCK}
                onPress={() => void handleTriggerFootLock(true)}
              />
              <Button
                testID="sleep-anim-foot-unlock-test-btn"
                variant="outline"
                size="sm"
                icon="unlock"
                label={t("oscAutomations.sleepingAnimations.options.footLock.FOOT_UNLOCK")}
                disabled={!effectiveScripts().FOOT_UNLOCK}
                onPress={() => void handleTriggerFootLock(false)}
              />
            </View>
          </SettingRow>
        </SettingList>
      </SettingCategory>

      <SettingCategory
        testID="sleep-anim-general-card"
        title={t("oscAutomations.sleepingAnimations.options.general.title")}
      >
        <SettingList>
          <SettingRow
            title={t("oscAutomations.sleepingAnimations.options.general.onlySwitchAnimations")}
            description={t("oscAutomations.sleepingAnimations.options.general.onlyIfSleepModeEnabled")}
            onResetDefault={
              config().onlyIfSleepModeEnabled !== defaults.onlyIfSleepModeEnabled
                ? () => update({ onlyIfSleepModeEnabled: defaults.onlyIfSleepModeEnabled })
                : undefined
            }
          >
            <Switch
              testID="sleep-anim-only-sleep-switch"
              accessibilityLabel={t(
                "oscAutomations.sleepingAnimations.options.general.onlyIfSleepModeEnabled"
              )}
              checked={config().onlyIfSleepModeEnabled}
              onChange={(e) => update({ onlyIfSleepModeEnabled: e.checked })}
            />
          </SettingRow>
        </SettingList>
      </SettingCategory>

      <SettingCategory
        testID="sleep-anim-footlock-card"
        title={t("oscAutomations.sleepingAnimations.options.general.footLock.title")}
        description={t("oscAutomations.sleepingAnimations.options.general.footLock.description")}
      >
        <SettingList>
          <SettingRow
            title={t("oscAutomations.sleepingAnimations.options.general.lockFeetOnSleepModeEnable")}
            onResetDefault={
              config().lockFeetOnSleepModeEnable !== defaults.lockFeetOnSleepModeEnable
                ? () => update({ lockFeetOnSleepModeEnable: defaults.lockFeetOnSleepModeEnable })
                : undefined
            }
          >
            <Switch
              testID="sleep-anim-lock-enable-switch"
              accessibilityLabel={t(
                "oscAutomations.sleepingAnimations.options.general.lockFeetOnSleepModeEnable"
              )}
              checked={config().lockFeetOnSleepModeEnable}
              onChange={(e) => update({ lockFeetOnSleepModeEnable: e.checked })}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("oscAutomations.sleepingAnimations.options.general.unlockFeetOnSleepModeDisable")}
            onResetDefault={
              config().unlockFeetOnSleepModeDisable !== defaults.unlockFeetOnSleepModeDisable
                ? () =>
                    update({
                      unlockFeetOnSleepModeDisable: defaults.unlockFeetOnSleepModeDisable,
                    })
                : undefined
            }
          >
            <Switch
              testID="sleep-anim-unlock-disable-switch"
              accessibilityLabel={t(
                "oscAutomations.sleepingAnimations.options.general.unlockFeetOnSleepModeDisable"
              )}
              checked={config().unlockFeetOnSleepModeDisable}
              onChange={(e) => update({ unlockFeetOnSleepModeDisable: e.checked })}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("oscAutomations.sleepingAnimations.options.general.unlockFeetOnAutomationDisable")}
            onResetDefault={
              config().unlockFeetOnAutomationDisable !== defaults.unlockFeetOnAutomationDisable
                ? () =>
                    update({
                      unlockFeetOnAutomationDisable: defaults.unlockFeetOnAutomationDisable,
                    })
                : undefined
            }
          >
            <Switch
              testID="sleep-anim-unlock-auto-disable-switch"
              accessibilityLabel={t(
                "oscAutomations.sleepingAnimations.options.general.unlockFeetOnAutomationDisable"
              )}
              checked={config().unlockFeetOnAutomationDisable}
              onChange={(e) => update({ unlockFeetOnAutomationDisable: e.checked })}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("oscAutomations.sleepingAnimations.options.general.releaseFootLockOnPoseChange")}
            onResetDefault={
              config().releaseFootLockOnPoseChange !== defaults.releaseFootLockOnPoseChange
                ? () =>
                    update({
                      releaseFootLockOnPoseChange: defaults.releaseFootLockOnPoseChange,
                    })
                : undefined
            }
          >
            <Switch
              testID="sleep-anim-release-on-pose-switch"
              accessibilityLabel={t(
                "oscAutomations.sleepingAnimations.options.general.releaseFootLockOnPoseChange"
              )}
              checked={config().releaseFootLockOnPoseChange}
              onChange={(e) => update({ releaseFootLockOnPoseChange: e.checked })}
            />
          </SettingRow>

          <SettingRowGroup>
            <SettingRow
              compact
              title={t("oscAutomations.sleepingAnimations.options.general.footLockReleaseWindow")}
              disabled={!config().releaseFootLockOnPoseChange}
              onResetDefault={
                config().footLockReleaseWindow !== defaults.footLockReleaseWindow
                  ? () => update({ footLockReleaseWindow: defaults.footLockReleaseWindow })
                  : undefined
              }
              bottom={
                <Slider
                  testID="sleep-anim-release-window-slider"
                  accessibilityLabel={t(
                    "oscAutomations.sleepingAnimations.options.general.footLockReleaseWindow"
                  )}
                  min={100}
                  max={5000}
                  step={100}
                  value={config().footLockReleaseWindow}
                  disabled={!config().releaseFootLockOnPoseChange}
                  onChange={(e) => {
                    const val = Array.isArray(e.value) ? e.value[0] : e.value;
                    update({ footLockReleaseWindow: Math.round(val) });
                  }}
                />
              }
            >
              <Text
                testID="sleep-anim-release-window-value"
                class="font-mono text-(length:--type-xs) tabular-nums text-foreground"
              >
                {`${Math.round(config().footLockReleaseWindow)}ms`}
              </Text>
            </SettingRow>
          </SettingRowGroup>
        </SettingList>
      </SettingCategory>

      <SettingCategory
        testID="sleep-anim-positions-scripts-section"
        title={t("oscAutomations.sleepingAnimations.options.positions.title")}
        description={t("oscAutomations.sleepingAnimations.options.positions.description")}
      >
        <Accordion
          testID="sleep-anim-positions-accordion"
          value={expandedPositionScripts()}
          onChange={(e) => expandedPositionScripts.set(e.value)}
        >
          <Each of={POSITION_SCRIPT_SLOTS} key={(entry) => entry.slot}>
            {(entry) => (
              <AccordionItem
                value={entry().slot}
                label={t(entry().labelKey)}
                icon="code"
              >
                <OscScriptEditor
                  testIDPrefix={`sleep-anim-script-${entry().slot}`}
                  script={effectiveScripts()[entry().slot]}
                  minRows={3}
                  maxRows={8}
                  onChange={(next) => handleUpdateScript(entry().slot, next)}
                />
              </AccordionItem>
            )}
          </Each>
        </Accordion>
      </SettingCategory>

      <SettingCategory
        testID="sleep-anim-footlock-scripts-section"
        title={t("oscAutomations.sleepingAnimations.options.footLock.title")}
        description={t("oscAutomations.sleepingAnimations.options.footLock.description")}
      >
        <Accordion
          testID="sleep-anim-footlock-accordion"
          value={expandedFootLockScripts()}
          onChange={(e) => expandedFootLockScripts.set(e.value)}
        >
          <Each of={FOOT_LOCK_SCRIPT_SLOTS} key={(entry) => entry.slot}>
            {(entry) => (
              <AccordionItem
                value={entry().slot}
                label={t(entry().labelKey)}
                icon="code"
              >
                <OscScriptEditor
                  testIDPrefix={`sleep-anim-script-${entry().slot}`}
                  script={effectiveScripts()[entry().slot]}
                  minRows={3}
                  maxRows={8}
                  onChange={(next) => handleUpdateScript(entry().slot, next)}
                />
              </AccordionItem>
            )}
          </Each>
        </Accordion>
      </SettingCategory>

      <SettingCategory
        testID="sleep-anim-advanced-card"
        title={t("oscAutomations.sleepingAnimations.options.general.advanced.title")}
      >
        <SettingList>
          <SettingRow
            title={t(
              "oscAutomations.sleepingAnimations.options.general.advanced.avatarReloadWorkaround.title"
            )}
            description={stripHtmlTags(
              t(
                "oscAutomations.sleepingAnimations.options.general.advanced.avatarReloadWorkaround.description"
              )
            )}
            onResetDefault={
              config().enableAvatarReloadOnFBTDisableWorkaround !==
              defaults.enableAvatarReloadOnFBTDisableWorkaround
                ? () =>
                    update({
                      enableAvatarReloadOnFBTDisableWorkaround:
                        defaults.enableAvatarReloadOnFBTDisableWorkaround,
                    })
                : undefined
            }
          >
            <Switch
              testID="sleep-anim-fbt-workaround-switch"
              accessibilityLabel={t(
                "oscAutomations.sleepingAnimations.options.general.advanced.avatarReloadWorkaround.title"
              )}
              checked={config().enableAvatarReloadOnFBTDisableWorkaround}
              onChange={(e) =>
                update({ enableAvatarReloadOnFBTDisableWorkaround: e.checked })
              }
            />
          </SettingRow>
        </SettingList>
      </SettingCategory>

      <Dialog
        testID="sleep-anim-preset-links-dialog"
        open={infoLinksOpen()}
        size="md"
        title={activePreset()?.name ?? ""}
        description={
          activePreset()
            ? `${activePreset()!.versions} — ${t("oscAutomations.sleepingAnimations.presetAuthor", { author: activePreset()!.author })}`
            : undefined
        }
        showCloseButton
        closeLabel={t("shared.modals.close")}
        onOpenChange={(e) => infoLinksOpen.set(e.open)}
        footer={
          <Button
            testID="sleep-anim-preset-links-close-btn"
            variant="secondary"
            label={t("shared.modals.close")}
            onPress={() => infoLinksOpen.set(false)}
          />
        }
      >
        <View class="gap-2">
          <Each of={activeInfoLinks()} key={(link) => link.url}>
            {(link) => (
              <Button
                testID={`sleep-anim-preset-link-${activeInfoLinks().indexOf(link())}`}
                variant="outline"
                fullWidth
                trailingIcon="external-link"
                label={resolveTString(link().label)}
                onPress={() => void openUrl(link().url).catch(() => undefined)}
              />
            )}
          </Each>
        </View>
      </Dialog>
    </Pane>
  );
}
