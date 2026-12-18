import { computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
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
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Divider,
  Pane,
  SectionHeader,
  Select,
  SettingRow,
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
  id: "BACK" | "FRONT" | "SIDE_LEFT" | "SIDE_RIGHT" | "UPRIGHT";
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
  {
    id: "UPRIGHT",
    pose: "UNKNOWN",
    labelKey: "oscAutomations.sleepingAnimations.options.positions.UNKNOWN",
  },
];

const SCRIPT_SLOTS: readonly { slot: SleepingScriptSlot; labelKey: string }[] = [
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
  customScripts: Partial<Record<SleepingScriptSlot, OscScript>>,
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

export function SleepAnimationsPage() {
  const config = computed(() => automationConfigs().SLEEPING_ANIMATIONS);
  const expandedScripts = signal<string[]>([]);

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

  const effectiveScripts = computed(() =>
    resolveEffectiveScripts(config().preset, config().oscScripts),
  );

  const currentPoseLabel = computed(() =>
    t(`oscAutomations.sleepingAnimations.options.positions.${currentSleepingPose()}`),
  );

  const handleSelectPreset = (presetId: string | null) => {
    if (!presetId) return;
    if (presetId === "CUSTOM") {
      updateAutomationConfig("SLEEPING_ANIMATIONS", { preset: "CUSTOM" });
      return;
    }
    const preset = SLEEPING_ANIMATION_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    updateAutomationConfig("SLEEPING_ANIMATIONS", {
      preset: preset.id,
      oscScripts: deepClone(preset.oscScripts),
    });
  };

  const handleUpdateScript = (slot: SleepingScriptSlot, script: OscScript | undefined) => {
    const nextScripts = { ...config().oscScripts };
    if (script && script.commands.length > 0) {
      nextScripts[slot] = script;
    } else {
      delete nextScripts[slot];
    }
    updateAutomationConfig("SLEEPING_ANIMATIONS", {
      preset: "CUSTOM",
      oscScripts: nextScripts,
    });
  };

  const handleForcePose = async (pose: SleepingPose) => {
    await forceSleepingPose(pose);
    updateSleepingPose(pose);
    const script = effectiveScripts()[pose];
    if (script && !config().enabled) {
      await testOscScript(script).catch(() => undefined);
    }
  };

  const handleTriggerFootLock = async (lock: boolean) => {
    const script = lock ? effectiveScripts().FOOT_LOCK : effectiveScripts().FOOT_UNLOCK;
    if (!script) return;
    await testOscScript(script).catch(() => undefined);
  };

  return (
    <Pane scrollable testID="sleep-animations-page">
      <SectionHeader
        title={t("sleepAnimations.title")}
        description={stripHtmlTags(t("oscAutomations.sleepingAnimations.description"))}
        icon="bed"
        badge={
          <Badge
            testID="sleep-anim-current-pose-badge"
            tone={currentSleepingPose() === "UNKNOWN" ? "default" : "primary"}
            icon="compass"
            label={`${t("oscAutomations.sleepingAnimations.currentPose")}: ${currentPoseLabel()}`}
          />
        }
      />

      <Card testID="sleep-anim-preset-card">
        <CardContent>
          <SettingRow
            title={t("oscAutomations.sleepingAnimations.enable")}
            icon="sparkles"
          >
            <Switch
              testID="sleep-anim-enable-switch"
              accessibilityLabel={t("oscAutomations.sleepingAnimations.enable")}
              checked={config().enabled}
              onChange={(e) => updateAutomationConfig("SLEEPING_ANIMATIONS", { enabled: e.checked })}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("oscAutomations.sleepingAnimations.options.positions.title")}
            description={t("oscAutomations.sleepingAnimations.options.positions.description")}
            icon="layers"
          >
            <View class="w-72">
              <Select
                testID="sleep-anim-preset-select"
                accessibilityLabel="Sleeping animation preset"
                items={presetItems()}
                value={config().preset ?? "CUSTOM"}
                placeholder={t("comp.select-box.defaultPlaceholder")}
                onChange={(e) => handleSelectPreset(e.value)}
              />
            </View>
          </SettingRow>

          <If when={(activePreset()?.notes?.length ?? 0) > 0}>
            <View class="gap-2">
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
        </CardContent>
      </Card>

      <Card testID="sleep-anim-manual-card">
        <CardHeader>
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle>{t("oscAutomations.sleepingAnimations.manualControl")}</CardTitle>
            <Badge
              testID="sleep-anim-manual-pose-badge"
              tone={currentSleepingPose() === "UNKNOWN" ? "secondary" : "primary"}
              label={currentPoseLabel()}
            />
          </View>
          <CardDescription>
            {t("oscAutomations.sleepingAnimations.options.positions.description")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <View class="flex-row flex-wrap items-center gap-2">
            <Each of={MANUAL_POSE_ACTIONS} key={(item) => item.id}>
              {(item) => {
                const isActive = () => currentSleepingPose() === item().pose;
                return (
                  <Button
                    testID={`sleep-anim-pose-btn-${item().id}`}
                    variant={isActive() ? "primary" : "secondary"}
                    size="sm"
                    icon="play"
                    label={t(item().labelKey)}
                    onPress={() => void handleForcePose(item().pose)}
                  />
                );
              }}
            </Each>
          </View>

          <Divider />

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
        </CardContent>
      </Card>

      <Card testID="sleep-anim-general-card">
        <CardHeader>
          <CardTitle>{t("oscAutomations.sleepingAnimations.options.general.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <SettingRow
            title={t("oscAutomations.sleepingAnimations.options.general.onlySwitchAnimations")}
            description={t("oscAutomations.sleepingAnimations.options.general.onlyIfSleepModeEnabled")}
            icon="moon"
          >
            <Switch
              testID="sleep-anim-only-sleep-switch"
              accessibilityLabel={t("oscAutomations.sleepingAnimations.options.general.onlyIfSleepModeEnabled")}
              checked={config().onlyIfSleepModeEnabled}
              onChange={(e) =>
                updateAutomationConfig("SLEEPING_ANIMATIONS", {
                  onlyIfSleepModeEnabled: e.checked,
                })
              }
            />
          </SettingRow>
        </CardContent>
      </Card>

      <Card testID="sleep-anim-footlock-card">
        <CardHeader>
          <CardTitle>{t("oscAutomations.sleepingAnimations.options.general.footLock.title")}</CardTitle>
          <CardDescription>
            {t("oscAutomations.sleepingAnimations.options.general.footLock.description")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <SettingRow
            title={t("oscAutomations.sleepingAnimations.options.general.lockFeetOnSleepModeEnable")}
            icon="lock"
          >
            <Switch
              testID="sleep-anim-lock-enable-switch"
              accessibilityLabel={t("oscAutomations.sleepingAnimations.options.general.lockFeetOnSleepModeEnable")}
              checked={config().lockFeetOnSleepModeEnable}
              onChange={(e) =>
                updateAutomationConfig("SLEEPING_ANIMATIONS", {
                  lockFeetOnSleepModeEnable: e.checked,
                })
              }
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title={t("oscAutomations.sleepingAnimations.options.general.unlockFeetOnSleepModeDisable")}
            icon="unlock"
          >
            <Switch
              testID="sleep-anim-unlock-disable-switch"
              accessibilityLabel={t("oscAutomations.sleepingAnimations.options.general.unlockFeetOnSleepModeDisable")}
              checked={config().unlockFeetOnSleepModeDisable}
              onChange={(e) =>
                updateAutomationConfig("SLEEPING_ANIMATIONS", {
                  unlockFeetOnSleepModeDisable: e.checked,
                })
              }
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title={t("oscAutomations.sleepingAnimations.options.general.unlockFeetOnAutomationDisable")}
            icon="unlock"
          >
            <Switch
              testID="sleep-anim-unlock-auto-disable-switch"
              accessibilityLabel={t("oscAutomations.sleepingAnimations.options.general.unlockFeetOnAutomationDisable")}
              checked={config().unlockFeetOnAutomationDisable}
              onChange={(e) =>
                updateAutomationConfig("SLEEPING_ANIMATIONS", {
                  unlockFeetOnAutomationDisable: e.checked,
                })
              }
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title={t("oscAutomations.sleepingAnimations.options.general.releaseFootLockOnPoseChange")}
            icon="refresh"
          >
            <Switch
              testID="sleep-anim-release-on-pose-switch"
              accessibilityLabel={t("oscAutomations.sleepingAnimations.options.general.releaseFootLockOnPoseChange")}
              checked={config().releaseFootLockOnPoseChange}
              onChange={(e) =>
                updateAutomationConfig("SLEEPING_ANIMATIONS", {
                  releaseFootLockOnPoseChange: e.checked,
                })
              }
            />
          </SettingRow>
          <View class={`gap-1.5 pl-7 ${config().releaseFootLockOnPoseChange ? "" : "opacity-50"}`}>
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-(length:--type-xs) font-medium text-muted-foreground">
                {t("oscAutomations.sleepingAnimations.options.general.footLockReleaseWindow")}
              </Text>
              <Text
                testID="sleep-anim-release-window-value"
                class="font-mono text-(length:--type-xs) tabular-nums text-foreground"
              >
                {`${Math.round(config().footLockReleaseWindow)}ms`}
              </Text>
            </View>
            <Slider
              testID="sleep-anim-release-window-slider"
              accessibilityLabel={t("oscAutomations.sleepingAnimations.options.general.footLockReleaseWindow")}
              min={100}
              max={5000}
              step={50}
              value={config().footLockReleaseWindow}
              disabled={!config().releaseFootLockOnPoseChange}
              onChange={(e) => {
                const val = Array.isArray(e.value) ? e.value[0] : e.value;
                updateAutomationConfig("SLEEPING_ANIMATIONS", {
                  footLockReleaseWindow: Math.round(val),
                });
              }}
            />
          </View>
        </CardContent>
      </Card>

      <Card testID="sleep-anim-advanced-card">
        <CardHeader>
          <CardTitle>{t("oscAutomations.sleepingAnimations.options.general.advanced.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <SettingRow
            title={t("oscAutomations.sleepingAnimations.options.general.advanced.avatarReloadWorkaround.title")}
            description={stripHtmlTags(
              t("oscAutomations.sleepingAnimations.options.general.advanced.avatarReloadWorkaround.description"),
            )}
            icon="wrench"
          >
            <Switch
              testID="sleep-anim-fbt-workaround-switch"
              accessibilityLabel={t("oscAutomations.sleepingAnimations.options.general.advanced.avatarReloadWorkaround.title")}
              checked={config().enableAvatarReloadOnFBTDisableWorkaround}
              onChange={(e) =>
                updateAutomationConfig("SLEEPING_ANIMATIONS", {
                  enableAvatarReloadOnFBTDisableWorkaround: e.checked,
                })
              }
            />
          </SettingRow>
        </CardContent>
      </Card>

      <Accordion
        testID="sleep-anim-scripts-accordion"
        value={expandedScripts()}
        onChange={(e) => expandedScripts.set(e.value)}
      >
        <Each of={SCRIPT_SLOTS} key={(entry) => entry.slot}>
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
    </Pane>
  );
}
