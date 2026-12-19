import { cleanup, computed, linkedSignal, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import { AUTOMATION_CONFIGS_DEFAULT } from "../../models";
import {
  automationConfigs,
  testRunAutomationCommands,
  updateAutomationConfig,
  updateRunAutomationCommands,
  type RunAutomationSlot,
} from "../../services";
import {
  Button,
  Divider,
  IconButton,
  Pane,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Switch,
  Textarea,
} from "../../ui";

interface RunSlotRowProps {
  slot: RunAutomationSlot;
  titleKey: string;
  descriptionKey: string;
  enabled: boolean;
  defaultEnabled: boolean;
  commands: string;
  running: boolean;
  testIdPrefix: string;
  onToggle: (enabled: boolean) => void;
  onCommitCommands: (commands: string) => void;
  onTestRun: (commands: string) => void;
}

function RunSlotRow(props: RunSlotRowProps) {
  const expanded = signal<boolean>(props.enabled);
  const draft = linkedSignal<string>(() => props.commands);

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingDraft: string | null = null;

  const flushPending = () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (pendingDraft !== null) {
      const value = pendingDraft;
      pendingDraft = null;
      props.onCommitCommands(value);
    }
  };

  cleanup(() => {
    flushPending();
  });

  const handleDraftChange = (next: string) => {
    draft.set(next);
    pendingDraft = next;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (pendingDraft !== null) {
        const value = pendingDraft;
        pendingDraft = null;
        props.onCommitCommands(value);
      }
    }, 600);
  };

  const handleToggle = (nextEnabled: boolean) => {
    if (nextEnabled) {
      expanded.set(true);
    } else {
      expanded.set(false);
    }
    props.onToggle(nextEnabled);
  };

  const handleReset = () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    pendingDraft = null;
    expanded.set(props.defaultEnabled);
    props.onToggle(props.defaultEnabled);
  };

  return (
    <View testID={`${props.testIdPrefix}-card`}>
      <SettingRow
        title={t(props.titleKey)}
        description={t(props.descriptionKey)}
        onResetDefault={props.enabled !== props.defaultEnabled ? handleReset : undefined}
      >
        <IconButton
          testID={`${props.testIdPrefix}-expand-btn`}
          icon={expanded() ? "chevron-up" : "chevron-down"}
          size="sm"
          variant="ghost"
          accessibilityLabel={t(props.titleKey)}
          onPress={() => expanded.update((v) => !v)}
        />
        <Switch
          testID={`${props.testIdPrefix}-switch`}
          accessibilityLabel={t(props.titleKey)}
          checked={props.enabled}
          onChange={(e) => handleToggle(e.checked)}
        />
      </SettingRow>

      <If when={expanded()}>
        <SettingRowGroup>
          <View class="gap-3 p-4">
            <Text class="text-(length:--type-sm) font-medium text-foreground">
              {t("runAutomations.commandsToRun")}
            </Text>
            <Textarea
              testID={`${props.testIdPrefix}-commands`}
              accessibilityLabel={`${t(props.titleKey)} ${t("runAutomations.commandsToRun")}`}
              rows={3}
              class="font-mono"
              value={draft()}
              onChange={(e) => handleDraftChange(e.value)}
              onBlur={flushPending}
            />
            <View class="flex-row items-center justify-end">
              <Button
                testID={`${props.testIdPrefix}-test-btn`}
                variant="secondary"
                size="sm"
                icon="play"
                loading={props.running}
                disabled={!draft().trim() || props.running}
                label={t("runAutomations.testCommands")}
                onPress={() => {
                  flushPending();
                  props.onTestRun(draft());
                }}
              />
            </View>
          </View>
        </SettingRowGroup>
      </If>
    </View>
  );
}

/** Run Automations view for editing and testing shell commands executed across sleep events. */
export function RunAutomationsPage() {
  const runningSlot = signal<RunAutomationSlot | null>(null);
  const config = computed(() => automationConfigs().RUN_AUTOMATIONS);
  const defaults = AUTOMATION_CONFIGS_DEFAULT.RUN_AUTOMATIONS;

  const handleTest = async (slot: RunAutomationSlot, commands: string) => {
    if (!commands.trim()) return;
    runningSlot.set(slot);
    try {
      await testRunAutomationCommands(commands);
    } finally {
      if (runningSlot() === slot) {
        runningSlot.set(null);
      }
    }
  };

  return (
    <Pane scrollable testID="run-automations-page" title={t("runAutomations.title")}>
      <SettingCategory description={t("runAutomations.description")}>
        <SettingList>
          <RunSlotRow
            slot="onSleepModeEnable"
            titleKey="runAutomations.onSleepEnable.title"
            descriptionKey="runAutomations.onSleepEnable.description"
            testIdPrefix="run-enable"
            enabled={config().onSleepModeEnable}
            defaultEnabled={defaults.onSleepModeEnable}
            commands={config().onSleepModeEnableCommands}
            running={runningSlot() === "onSleepModeEnable"}
            onToggle={(enabled) =>
              updateAutomationConfig("RUN_AUTOMATIONS", {
                enabled: true,
                onSleepModeEnable: enabled,
              })
            }
            onCommitCommands={(commands) =>
              updateRunAutomationCommands("onSleepModeEnable", commands)
            }
            onTestRun={(commands) => void handleTest("onSleepModeEnable", commands)}
          />

          <Divider />

          <RunSlotRow
            slot="onSleepModeDisable"
            titleKey="runAutomations.onSleepDisable.title"
            descriptionKey="runAutomations.onSleepDisable.description"
            testIdPrefix="run-disable"
            enabled={config().onSleepModeDisable}
            defaultEnabled={defaults.onSleepModeDisable}
            commands={config().onSleepModeDisableCommands}
            running={runningSlot() === "onSleepModeDisable"}
            onToggle={(enabled) =>
              updateAutomationConfig("RUN_AUTOMATIONS", {
                enabled: true,
                onSleepModeDisable: enabled,
              })
            }
            onCommitCommands={(commands) =>
              updateRunAutomationCommands("onSleepModeDisable", commands)
            }
            onTestRun={(commands) => void handleTest("onSleepModeDisable", commands)}
          />

          <Divider />

          <RunSlotRow
            slot="onSleepPreparation"
            titleKey="runAutomations.onSleepPreparation.title"
            descriptionKey="runAutomations.onSleepPreparation.description"
            testIdPrefix="run-prep"
            enabled={config().onSleepPreparation}
            defaultEnabled={defaults.onSleepPreparation}
            commands={config().onSleepPreparationCommands}
            running={runningSlot() === "onSleepPreparation"}
            onToggle={(enabled) =>
              updateAutomationConfig("RUN_AUTOMATIONS", {
                enabled: true,
                onSleepPreparation: enabled,
              })
            }
            onCommitCommands={(commands) =>
              updateRunAutomationCommands("onSleepPreparation", commands)
            }
            onTestRun={(commands) => void handleTest("onSleepPreparation", commands)}
          />
        </SettingList>
      </SettingCategory>
    </Pane>
  );
}
