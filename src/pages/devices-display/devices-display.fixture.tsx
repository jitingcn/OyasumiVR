import { mount, signal, Text, View } from "nsh";
import {
  activeRoute,
  applyOpenvrDeviceUpdate,
  applyOpenvrStatusUpdate,
  automationConfigs,
  brightnessAdvancedMode,
  bsbConnected,
  deviceManagerData,
  lighthouseDevices,
  lighthouseStatus,
  navigateTo,
  resetAllServicesForTest,
  setTestCommandHandler,
  steamFrameSupportedModels,
  syncDevicesFromLighthouse,
  syncDevicesFromOpenVR,
} from "../../services";
import { Button, ToastHost } from "../../ui";
import {
  BrightnessAutomationsPage,
  ChaperoneAutomationsPage,
  DeviceDetailPage,
  DeviceManagerPage,
  FrameLimiterPage,
  HmdAutomationsPage,
  ResolutionAutomationsPage,
} from "./index";

type FixtureScreen =
  | "deviceManager"
  | "deviceDetail"
  | "brightness"
  | "hmdAutomations"
  | "resolution"
  | "chaperone"
  | "frameLimiter";

const lastCoreCommand = signal("none");

function seedFixtureState(): void {
  resetAllServicesForTest();

  setTestCommandHandler((command, args) => {
    if (
      command !== "write_store_json" &&
      command !== "store_safety_save_snapshot" &&
      command !== "protect_secret" &&
      command !== "unprotect_secret"
    ) {
      lastCoreCommand.set(`${command}:${JSON.stringify(args ?? {})}`);
    }
    switch (command) {
      case "steam_frame_discover_headsets":
        return [{ name: "Steam Frame Living Room", address: "192.168.1.77" }];
      case "steam_frame_get_ssh_user":
        return "deck";
      case "steam_frame_create_pairing_keys":
        return {
          privateKey: "mock-private-key",
          publicKey: "ssh-ed25519 AAAA-mock-key",
          token: "mock-token-123",
        };
      case "steam_frame_request_approval":
        return "registered";
      case "steam_frame_check_ssh_access":
        return { status: "ok", hostKeyPin: "sha256:mock-host-pin" };
      case "steam_frame_set_up_helper":
        return {
          status: "complete",
          certPin: "sha256:mock-cert-pin",
          port: 51789,
          helperVersion: "1.2.0",
        };
      case "steam_frame_remove_access":
        return { status: "done" };
      case "steam_frame_sync_connections":
      case "steam_frame_fade":
      case "steam_frame_cancel_fade":
      case "steam_frame_update_helper":
      case "lighthouse_start_scan":
      case "lighthouse_set_device_power_state":
      case "lighthouse_set_disabled_devices":
      case "bigscreen_beyond_set_fan_speed":
      case "bigscreen_beyond_set_led_color":
      case "openvr_set_supersample_scale":
      case "openvr_set_fade_distance":
      case "openvr_set_app_framelimit":
      case "openvr_set_image_brightness":
      case "openvr_set_analog_color_temp":
        return null;
      case "protect_secret":
        return typeof args?.secret === "string" ? args.secret : "";
      case "unprotect_secret":
        return typeof args?.secret === "string" ? args.secret : null;
      case "get_sunrise_sunset_time":
        return ["06:45", "19:30"];
      default:
        return null;
    }
  });

  steamFrameSupportedModels.set([{ manufacturer: "Valve", model: "Steam Frame" }]);
  applyOpenvrStatusUpdate("INITIALIZED");

  applyOpenvrDeviceUpdate({
    index: 0,
    class: "HMD",
    role: "Invalid",
    isConnected: true,
    powerMethod: "None",
    manufacturerName: "Bigscreen",
    modelNumber: "Bigscreen Beyond",
    serialNumber: "BSB-001",
    hardwareRevision: "2.0",
    displayFrequency: 90,
    isTurningOff: false,
    battery: 0,
  });

  applyOpenvrDeviceUpdate({
    index: 1,
    class: "Controller",
    role: "LeftHand",
    isConnected: true,
    powerMethod: "Lighthouse",
    manufacturerName: "Valve",
    modelNumber: "Index Controller Left",
    serialNumber: "LHR-CTRL-L",
    providesBatteryStatus: true,
    battery: 0.84,
    isCharging: true,
    canPowerOff: true,
    isTurningOff: false,
  });

  applyOpenvrDeviceUpdate({
    index: 2,
    class: "GenericTracker",
    role: "Invalid",
    isConnected: true,
    powerMethod: "Lighthouse",
    manufacturerName: "HTC",
    modelNumber: "VIVE Tracker 3.0",
    serialNumber: "LHR-TRK-1",
    providesBatteryStatus: true,
    battery: 0.62,
    isCharging: false,
    canPowerOff: true,
    isTurningOff: false,
  });

  syncDevicesFromOpenVR();

  // Add a known Steam Frame HMD so both BSB and Steam Frame Device Detail panels can be opened.
  deviceManagerData.update((prev) => ({
    ...prev,
    knownDevices: [
      ...prev.knownDevices,
      {
        id: "OVR_HMD_SF-001",
        typeName: "Steam Frame",
        manufacturer: "Valve",
        defaultName: "SF-001",
        deviceType: "HMD",
        lastSeen: Date.now() - 1000,
        tagIds: [],
        disabled: false,
      },
    ],
  }));

  lighthouseStatus.set("ready");
  lighthouseDevices.set([
    {
      id: "LHB-01",
      deviceName: "LHB-AABBCCDD",
      powerState: "on",
      deviceType: "lighthouseV2",
      v1Timeout: null,
    },
  ]);
  syncDevicesFromLighthouse();
  bsbConnected.set(true);
}

seedFixtureState();

function DevicesDisplayFixture() {
  const screen = signal<FixtureScreen>("deviceManager");
  const selectedDeviceId = signal<string>("OVR_HMD_BSB-001");

  const openDevice = (deviceId: string) => {
    selectedDeviceId.set(deviceId);
    navigateTo("deviceDetail", deviceId);
    screen.set("deviceDetail");
  };

  return (
    <View testID="devices-display-fixture" class="flex-1 bg-background">
      <View class="flex-row flex-wrap items-center gap-1.5 border-b border-border bg-surface-1 px-4 py-2">
        <Button
          testID="nav-device-manager"
          size="sm"
          variant={screen() === "deviceManager" ? "primary" : "ghost"}
          label="Device Manager"
          onPress={() => screen.set("deviceManager")}
        />
        <Button
          testID="nav-detail-bsb"
          size="sm"
          variant={
            screen() === "deviceDetail" && selectedDeviceId() === "OVR_HMD_BSB-001"
              ? "primary"
              : "ghost"
          }
          label="Detail BSB"
          onPress={() => openDevice("OVR_HMD_BSB-001")}
        />
        <Button
          testID="nav-detail-sf"
          size="sm"
          variant={
            screen() === "deviceDetail" && selectedDeviceId() === "OVR_HMD_SF-001"
              ? "primary"
              : "ghost"
          }
          label="Detail Steam Frame"
          onPress={() => openDevice("OVR_HMD_SF-001")}
        />
        <Button
          testID="nav-brightness"
          size="sm"
          variant={screen() === "brightness" ? "primary" : "ghost"}
          label="Brightness"
          onPress={() => screen.set("brightness")}
        />
        <Button
          testID="nav-hmd"
          size="sm"
          variant={screen() === "hmdAutomations" ? "primary" : "ghost"}
          label="HMD Automations"
          onPress={() => screen.set("hmdAutomations")}
        />
        <Button
          testID="nav-resolution"
          size="sm"
          variant={screen() === "resolution" ? "primary" : "ghost"}
          label="Resolution"
          onPress={() => screen.set("resolution")}
        />
        <Button
          testID="nav-chaperone"
          size="sm"
          variant={screen() === "chaperone" ? "primary" : "ghost"}
          label="Chaperone"
          onPress={() => screen.set("chaperone")}
        />
        <Button
          testID="nav-frame-limiter"
          size="sm"
          variant={screen() === "frameLimiter" ? "primary" : "ghost"}
          label="Frame Limiter"
          onPress={() => screen.set("frameLimiter")}
        />
      </View>

      <View class="flex-row flex-wrap items-center gap-3 border-b border-border bg-surface-0 px-4 py-1">
        <Text testID="fixture-brightness-state" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`Mode:${brightnessAdvancedMode() ? "advanced" : "simple"} SleepEnable:${automationConfigs().BRIGHTNESS_AUTOMATIONS.SLEEP_MODE_ENABLE.enabled ? "on" : "off"}`}
        </Text>
        <Text testID="fixture-res-chap-state" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`Res:${String(automationConfigs().RENDER_RESOLUTION_ON_SLEEP_MODE_ENABLE.resolution)} Chap:${automationConfigs().CHAPERONE_FADE_DISTANCE_ON_SLEEP_MODE_ENABLE.fadeDistance.toFixed(2)}`}
        </Text>
        <Text testID="fixture-route-state" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`Route:${activeRoute().id}:${activeRoute().deviceId ?? ""}`}
        </Text>
        <Text testID="fixture-last-cmd" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`Cmd:${lastCoreCommand()}`}
        </Text>
      </View>

      <View class="min-h-0 flex-1">
        <If when={screen() === "deviceManager"}>
          <DeviceManagerPage onOpenDevice={openDevice} />
        </If>
        <If when={screen() === "deviceDetail"}>
          <DeviceDetailPage
            deviceId={selectedDeviceId()}
            onBack={() => screen.set("deviceManager")}
          />
        </If>
        <If when={screen() === "brightness"}>
          <BrightnessAutomationsPage />
        </If>
        <If when={screen() === "hmdAutomations"}>
          <HmdAutomationsPage onOpenDevice={openDevice} />
        </If>
        <If when={screen() === "resolution"}>
          <ResolutionAutomationsPage />
        </If>
        <If when={screen() === "chaperone"}>
          <ChaperoneAutomationsPage />
        </If>
        <If when={screen() === "frameLimiter"}>
          <FrameLimiterPage />
        </If>
      </View>

      <ToastHost />
    </View>
  );
}

mount(DevicesDisplayFixture);
