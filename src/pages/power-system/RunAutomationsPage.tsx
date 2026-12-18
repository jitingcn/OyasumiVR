import { computed, signal, View } from "nsh";
import { t } from "../../i18n";
import {
  automationConfigs,
  testRunAutomationCommands,
  updateAutomationConfig,
  updateRunAutomationCommands,
  type RunAutomationSlot,
} from "../../services";
import {
  Button,
  Card,
  CardContent,
  CardFooter,
  Field,
  Pane,
  SectionHeader,
  SettingRow,
  Switch,
  Textarea,
  type IconName,
} from "../../ui";

interface RunSlotCardProps {
  slot: RunAutomationSlot;
  titleKey: string;
  descriptionKey: string;
  icon: IconName;
  enabled: boolean;
  commands: string;
  running: boolean;
  testIdPrefix: string;
  onToggle: (enabled: boolean) => void;
  onChangeCommands: (commands: string) => void;
  onTestRun: () => void;
}

function RunSlotCard(props: RunSlotCardProps) {
  return (
    <Card testID={`${props.testIdPrefix}-card`}>
      <CardContent>
        <SettingRow
          compact
          icon={props.icon}
          title={t(props.titleKey)}
          description={t(props.descriptionKey)}
        >
          <Switch
            testID={`${props.testIdPrefix}-switch`}
            accessibilityLabel={t(props.titleKey)}
            checked={props.enabled}
            onChange={(e) => props.onToggle(e.checked)}
          />
        </SettingRow>

        <Field label={t("runAutomations.commandsToRun")}>
          <Textarea
            testID={`${props.testIdPrefix}-commands`}
            accessibilityLabel={`${t(props.titleKey)} ${t("runAutomations.commandsToRun")}`}
            rows={3}
            class="font-mono"
            placeholder="echo Sleeping..."
            value={props.commands}
            onChange={(e) => props.onChangeCommands(e.value)}
          />
        </Field>
      </CardContent>

      <CardFooter>
        <Button
          testID={`${props.testIdPrefix}-test-btn`}
          variant="secondary"
          size="sm"
          icon="play"
          loading={props.running}
          disabled={!props.commands.trim() || props.running}
          label={t("runAutomations.testCommands")}
          onPress={props.onTestRun}
        />
      </CardFooter>
    </Card>
  );
}

/** Run Automations view for editing and testing shell commands executed across sleep events. */
export function RunAutomationsPage() {
  const runningSlot = signal<RunAutomationSlot | null>(null);
  const config = computed(() => automationConfigs().RUN_AUTOMATIONS);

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
    <Pane scrollable testID="run-automations-page">
      <SectionHeader
        icon="terminal"
        title={t("runAutomations.title")}
        description={t("runAutomations.description")}
      />

      <View class="gap-4">
        <RunSlotCard
          slot="onSleepModeEnable"
          titleKey="runAutomations.onSleepEnable.title"
          descriptionKey="runAutomations.onSleepEnable.description"
          icon="moon"
          testIdPrefix="run-enable"
          enabled={config().onSleepModeEnable}
          commands={config().onSleepModeEnableCommands}
          running={runningSlot() === "onSleepModeEnable"}
          onToggle={(enabled) =>
            updateAutomationConfig("RUN_AUTOMATIONS", { onSleepModeEnable: enabled })
          }
          onChangeCommands={(commands) =>
            updateRunAutomationCommands("onSleepModeEnable", commands)
          }
          onTestRun={() =>
            void handleTest("onSleepModeEnable", config().onSleepModeEnableCommands)
          }
        />

        <RunSlotCard
          slot="onSleepModeDisable"
          titleKey="runAutomations.onSleepDisable.title"
          descriptionKey="runAutomations.onSleepDisable.description"
          icon="sun"
          testIdPrefix="run-disable"
          enabled={config().onSleepModeDisable}
          commands={config().onSleepModeDisableCommands}
          running={runningSlot() === "onSleepModeDisable"}
          onToggle={(enabled) =>
            updateAutomationConfig("RUN_AUTOMATIONS", { onSleepModeDisable: enabled })
          }
          onChangeCommands={(commands) =>
            updateRunAutomationCommands("onSleepModeDisable", commands)
          }
          onTestRun={() =>
            void handleTest("onSleepModeDisable", config().onSleepModeDisableCommands)
          }
        />

        <RunSlotCard
          slot="onSleepPreparation"
          titleKey="runAutomations.onSleepPreparation.title"
          descriptionKey="runAutomations.onSleepPreparation.description"
          icon="sunset"
          testIdPrefix="run-prep"
          enabled={config().onSleepPreparation}
          commands={config().onSleepPreparationCommands}
          running={runningSlot() === "onSleepPreparation"}
          onToggle={(enabled) =>
            updateAutomationConfig("RUN_AUTOMATIONS", { onSleepPreparation: enabled })
          }
          onChangeCommands={(commands) =>
            updateRunAutomationCommands("onSleepPreparation", commands)
          }
          onTestRun={() =>
            void handleTest("onSleepPreparation", config().onSleepPreparationCommands)
          }
        />
      </View>
    </Pane>
  );
}
