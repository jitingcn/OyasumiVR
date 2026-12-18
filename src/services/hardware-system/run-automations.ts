import type {
  EventLogFailure,
  EventLogRunAutomationExecuted,
  Output,
  RunAutomationsConfig,
} from "../../models";
import {
  automationConfigs,
  invokeCore,
  logEvent,
  onSleepModeChange,
  onSleepPreparation,
  updateAutomationConfig,
} from "../foundation";

export type RunAutomationSlot =
  | "onSleepModeEnable"
  | "onSleepModeDisable"
  | "onSleepPreparation";

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let unsubscribers: Array<() => void> = [];
let initialized = false;

export function updateRunAutomationCommands(
  slot: RunAutomationSlot,
  commands: string
): void {
  const key = `${slot}Commands` as keyof RunAutomationsConfig;
  updateAutomationConfig("RUN_AUTOMATIONS", {
    [key]: commands,
  } as Partial<RunAutomationsConfig>);
}

export function getRunAutomationCommands(slot: RunAutomationSlot): string {
  const cfg = automationConfigs().RUN_AUTOMATIONS;
  switch (slot) {
    case "onSleepModeEnable":
      return cfg.onSleepModeEnableCommands ?? "";
    case "onSleepModeDisable":
      return cfg.onSleepModeDisableCommands ?? "";
    case "onSleepPreparation":
      return cfg.onSleepPreparationCommands ?? "";
  }
}

export async function testRunAutomationCommands(commands: string): Promise<boolean> {
  const trimmed = commands.trim();
  if (!trimmed) return false;
  try {
    await invokeCore("run_cmd_commands", { commands: trimmed });
    return true;
  } catch {
    return false;
  }
}

export async function runCustomCommand(
  command: string,
  args: string[] = []
): Promise<Output> {
  return await invokeCore<Output>("run_command", { command, args });
}

export async function executeRunAutomation(
  automationName: RunAutomationSlot,
  reason: EventLogRunAutomationExecuted["reason"]
): Promise<boolean> {
  const commands = getRunAutomationCommands(automationName).trim();
  if (!commands) return false;

  let failure: EventLogFailure | undefined;
  try {
    await invokeCore("run_cmd_commands", { commands });
  } catch {
    failure = "UNKNOWN";
  }

  logEvent({
    type: "runAutomationExecuted",
    automationName,
    reason,
    commands,
    failure,
  });
  return failure === undefined;
}

export function initRunAutomationsService(options?: { debounceMs?: number }): void {
  if (initialized) return;
  initialized = true;
  const debounceMs = options?.debounceMs ?? 0;

  const dispatchSleep = (asleep: boolean) => {
    const cfg = automationConfigs().RUN_AUTOMATIONS;
    if (!cfg.enabled) return;
    if (asleep && cfg.onSleepModeEnable) {
      void executeRunAutomation("onSleepModeEnable", "SLEEP_MODE_ENABLED");
    } else if (!asleep && cfg.onSleepModeDisable) {
      void executeRunAutomation("onSleepModeDisable", "SLEEP_MODE_DISABLED");
    }
  };

  unsubscribers = [
    onSleepModeChange((transition) => {
      if (debounceMs <= 0) {
        dispatchSleep(transition.enabled);
        return;
      }
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        dispatchSleep(transition.enabled);
      }, debounceMs);
    }),
    onSleepPreparation(() => {
      const cfg = automationConfigs().RUN_AUTOMATIONS;
      if (cfg.enabled && cfg.onSleepPreparation) {
        void executeRunAutomation("onSleepPreparation", "SLEEP_PREPARATION");
      }
    }),
  ];
}

export function resetRunAutomationsForTest(): void {
  initialized = false;
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
}
