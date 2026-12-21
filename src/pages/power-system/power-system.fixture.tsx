import { mount, signal, Text, View } from "nsh";
import type { RouteId } from "../../contracts/routes";
import { setAppLocale } from "../../i18n";
import {
  activeWindowsPowerPolicy,
  audioDevices,
  automationConfigs,
  elevatedSidecarActive,
  hydrateAudioDevice,
  mainWindowOpen,
  nvmlDevices,
  nvmlStatus,
  pulsoidHeartRate,
  resetAppSettings,
  resetAutomationConfigs,
  resetHardwareSystemForTest,
  resetSocialIntegrationsForTest,
  setTestCommandHandler,
  systemMicMuted,
  windowsPowerPolicies,
} from "../../services";
import { Button } from "../../ui";
import {
  AudioVolumeAutomationsPage,
  GpuAutomationsPage,
  NightmareDetectionPage,
  PowerAutomationsPage,
  RunAutomationsPage,
  ShutdownAutomationsPage,
  SystemMicMuteAutomationsPage,
} from "./index";

type FixturePage =
  | "power"
  | "gpu"
  | "shutdown"
  | "mic"
  | "audio"
  | "nightmare"
  | "run";

const micLevelsEnabled = signal(false);
const lastSoundPlayed = signal("none");
const lastRunCommand = signal("none");
const lastNavigatedRoute = signal("none");

function seedFixtureState(): void {
  resetAppSettings();
  resetAutomationConfigs();
  resetHardwareSystemForTest();
  mainWindowOpen.set(true);
  resetSocialIntegrationsForTest();
  setAppLocale("en");

  const policies = [
    { guid: "BALANCED-GUID", name: "Balanced" },
    { guid: "SAVER-GUID", name: "Power Saver" },
  ];
  windowsPowerPolicies.set(policies);
  activeWindowsPowerPolicy.set(policies[0]);

  nvmlStatus.set("InitComplete");
  nvmlDevices.set([
    {
      uuid: "GPU-4090",
      name: "NVIDIA GeForce RTX 4090",
      powerLimit: 350000,
      minPowerLimit: 150000,
      maxPowerLimit: 450000,
      defaultPowerLimit: 450000,
      minGraphicsClockMhz: 210,
      maxGraphicsClockMhz: 3105,
      currentGraphicsClockMhz: 2610,
      supportsClockLocking: true,
    },
  ]);

  audioDevices.set([
    hydrateAudioDevice({
      id: "render-1",
      name: "Headphones (Index HMD)",
      deviceType: "Render",
      volume: 0.75,
      mute: false,
      default: true,
      defaultCommunications: false,
    }),
    hydrateAudioDevice({
      id: "capture-1",
      name: "Microphone (Index HMD)",
      deviceType: "Capture",
      volume: 1.0,
      mute: false,
      default: true,
      defaultCommunications: true,
    }),
  ]);

  pulsoidHeartRate.set(82);

  setTestCommandHandler((command, args) => {
    switch (command) {
      case "get_windows_power_policies":
        return policies;
      case "active_windows_power_policy":
        return policies[0];
      case "elevated_features_enable":
        return { result: "ok" };
      case "elevated_sidecar_release":
        return true;
      case "nvml_status":
        return "InitComplete";
      case "nvml_get_devices":
        return nvmlDevices();
      case "nvml_set_gpu_locked_clocks":
      case "nvml_reset_gpu_locked_clocks":
        return null;
      case "set_audio_device_mute":
        return true;
      case "set_mic_level_reporting_enabled":
        queueMicrotask(() => micLevelsEnabled.set(args?.enabled === true));
        return null;
      case "play_sound":
        lastSoundPlayed.set(String(args?.name ?? ""));
        return null;
      case "run_cmd_commands":
        lastRunCommand.set(String(args?.commands ?? ""));
        return null;
      default:
        return null;
    }
  });
}

seedFixtureState();

function PowerSystemFixture() {
  const page = signal<FixturePage>("power");
  const handleNavigate = (route: RouteId) => {
    lastNavigatedRoute.set(route);
  };

  return (
    <View class="flex-1 bg-background">
      <View class="flex-row flex-wrap items-center gap-1.5 border-b border-border bg-surface-1 px-4 py-2">
        <Button
          testID="nav-power"
          size="sm"
          variant={page() === "power" ? "primary" : "ghost"}
          label="Nav Power"
          onPress={() => page.set("power")}
        />
        <Button
          testID="nav-gpu"
          size="sm"
          variant={page() === "gpu" ? "primary" : "ghost"}
          label="Nav GPU"
          onPress={() => page.set("gpu")}
        />
        <Button
          testID="nav-shutdown"
          size="sm"
          variant={page() === "shutdown" ? "primary" : "ghost"}
          label="Nav Shutdown"
          onPress={() => page.set("shutdown")}
        />
        <Button
          testID="nav-mic"
          size="sm"
          variant={page() === "mic" ? "primary" : "ghost"}
          label="Nav Mic"
          onPress={() => page.set("mic")}
        />
        <Button
          testID="nav-audio"
          size="sm"
          variant={page() === "audio" ? "primary" : "ghost"}
          label="Nav Audio"
          onPress={() => page.set("audio")}
        />
        <Button
          testID="nav-nightmare"
          size="sm"
          variant={page() === "nightmare" ? "primary" : "ghost"}
          label="Nav Nightmare"
          onPress={() => page.set("nightmare")}
        />
        <Button
          testID="nav-run"
          size="sm"
          variant={page() === "run" ? "primary" : "ghost"}
          label="Nav Run"
          onPress={() => page.set("run")}
        />
      </View>

      <View class="flex-row flex-wrap items-center gap-3 border-b border-border bg-surface-0 px-4 py-1">
        <Text testID="diag-power-only-asleep" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`onlyWhileAsleep:${automationConfigs().DEVICE_POWER_AUTOMATIONS.turnOffDevicesBelowBatteryLevel_onlyWhileAsleep}`}
        </Text>
        <Text testID="diag-power-policy" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`policyEnable:${automationConfigs().WINDOWS_POWER_POLICY_ON_SLEEP_MODE_ENABLE.powerPolicy ?? "none"}`}
        </Text>
        <Text testID="diag-gpu-elevated" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`elevated:${elevatedSidecarActive() ? "active" : "inactive"}`}
        </Text>
        <Text testID="diag-afterburner" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`afterburnerEnable:${automationConfigs().MSI_AFTERBURNER.onSleepEnableProfile}`}
        </Text>
        <Text testID="diag-gpu-clock" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`clockEnable:${!automationConfigs().GPU_CLOCK_LIMITS.onSleepEnable.enabled ? "off" : automationConfigs().GPU_CLOCK_LIMITS.onSleepEnable.resetToDefault ? "reset" : (automationConfigs().GPU_CLOCK_LIMITS.onSleepEnable.maxClockMhz ?? "default")}`}
        </Text>
        <Text testID="diag-shutdown-mode" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`shutdownMode:${automationConfigs().SHUTDOWN_AUTOMATIONS.powerDownWindowsMode}`}
        </Text>
        <Text testID="diag-mic-overlay" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`micOverlay:${automationConfigs().SYSTEM_MIC_MUTE_AUTOMATIONS.overlayMuteIndicator}`}
        </Text>
        <Text testID="diag-mic-muted" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`micMuted:${String(systemMicMuted())}`}
        </Text>
        <Text testID="diag-mic-levels" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`micLevels:${micLevelsEnabled()}`}
        </Text>
        <Text testID="diag-audio-count" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`audioEnableCount:${automationConfigs().AUDIO_DEVICE_AUTOMATIONS.onSleepEnableAutomations.length}`}
        </Text>
        <Text testID="diag-nightmare-bpm" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`nightmareBpm:${automationConfigs().NIGHTMARE_DETECTION.heartRateThreshold}`}
        </Text>
        <Text testID="diag-nightmare-nav" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`navigated:${lastNavigatedRoute()}`}
        </Text>
        <Text testID="diag-sound" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`lastSound:${lastSoundPlayed()}`}
        </Text>
        <Text testID="diag-run-cmd" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`runCmd:${automationConfigs().RUN_AUTOMATIONS.onSleepModeEnableCommands}`}
        </Text>
        <Text testID="diag-last-run" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`lastRun:${lastRunCommand()}`}
        </Text>
      </View>

      <View class="min-h-0 flex-1">
        <If when={page() === "power"}>
          <PowerAutomationsPage />
        </If>
        <If when={page() === "gpu"}>
          <GpuAutomationsPage />
        </If>
        <If when={page() === "shutdown"}>
          <ShutdownAutomationsPage />
        </If>
        <If when={page() === "mic"}>
          <SystemMicMuteAutomationsPage />
        </If>
        <If when={page() === "audio"}>
          <AudioVolumeAutomationsPage />
        </If>
        <If when={page() === "nightmare"}>
          <NightmareDetectionPage onNavigate={handleNavigate} />
        </If>
        <If when={page() === "run"}>
          <RunAutomationsPage />
        </If>
      </View>
    </View>
  );
}

mount(PowerSystemFixture);
