import { mount } from "nsh";
import { Button } from "../../ui";
import { eventLog, setTestCommandHandler, updateAutomationConfig } from "../foundation";
import { cancelShutdownSequence, runShutdownSequence, shutdownSequenceRunning } from "./shutdown-automations";

let attempts = 0;
setTestCommandHandler((command, args) => {
  if (command !== "run_command" || args?.command !== "shutdown" || !Array.isArray(args.args) || args.args[0] !== "/a") return null;
  attempts++;
  if (attempts === 1) return { status: 1116 };
  if (attempts === 2) throw new Error("access denied");
  return { status: 0 };
});
updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
  quitSteamVR: false, powerDownWindows: true, powerDownWindowsMode: "REBOOT",
});
void runShutdownSequence();

function AbortFixture() {
  const failed = () => eventLog().logs.filter((e) => e.type === "shutdownSequenceStepFailed" && e.step === "ABORT");
  const cancelled = () => eventLog().logs.filter((e) => e.type === "shutdownSequenceCancelled");
  return <Button testID="abort" onPress={() => void cancelShutdownSequence()}
    label={`running=${shutdownSequenceRunning()} errors=${failed().length} cancelled=${cancelled().length}`}
  />;
}

mount(AbortFixture);
