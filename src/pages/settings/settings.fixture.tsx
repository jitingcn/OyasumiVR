import { mount, signal, Text, View, type Signal } from "nsh";
import type { RouteId } from "../../contracts/routes";
import {
  activeRoute,
  appSettings,
  applyOpenvrStatusUpdate,
  elevatedSidecarActive,
  elevatedSidecarFailure,
  initAppSettings,
  initAutomationConfigs,
  initEventLog,
  initHotkeysService,
  initLighthouseConsoleService,
  initOscService,
  initSleepModeState,
  modalStack,
  navigateTo,
  oscLastMessageAt,
  resetAllServicesForTest,
  seedStoreForTest,
  setMqttTransportFactory,
  setPulsoidWebSocketFactory,
  setTestCommandHandler,
  storesLoaded,
  type MqttTransport,
  type StoreCheckpointMetadata,
} from "../../services";
import { Button, ToastHost } from "../../ui";
import {
  SettingsGeneralPage,
  SettingsHotkeysPage,
  SettingsIntegrationsPage,
  SettingsNotificationsPage,
  SettingsOscPage,
  SettingsTranslationAndDataPage,
  SettingsTroubleshootingPage,
  SettingsUpdatesPage,
} from "./index";

type SettingsTabId =
  | "general"
  | "notifications"
  | "hotkeys"
  | "osc"
  | "integrations"
  | "updates"
  | "data"
  | "troubleshooting";

interface StoredCheckpoint {
  meta: StoreCheckpointMetadata;
  contents: string;
}

const simulateTooLargeReport = signal(false);
const pendingHostCheck = signal<((valid: boolean) => void) | null>(null);

function setupHarnessBackend(commandLog: Signal<string[]>): void {
  resetAllServicesForTest();

  const checkpoints: StoredCheckpoint[] = [];
  let checkpointSeq = 0;
  const storeFiles = new Map<string, string>();
  let pendingDebugReport: {
    sizeBytes: number;
    includeSteamvrLogs: boolean;
    includeVrchatLogs: boolean;
  } | null = null;
  let autoLaunchEnabled = false;

  const record = (cmd: string) => {
    queueMicrotask(() => {
      commandLog.update((prev) => [...prev, cmd]);
    });
  };

  setTestCommandHandler(async (command, args) => {
    record(command);
    switch (command) {
      case "read_store_json": {
        const name = String(args?.storeName ?? "");
        return storeFiles.get(name) ?? null;
      }
      case "write_store_json": {
        const name = String(args?.storeName ?? "");
        storeFiles.set(name, JSON.stringify(args?.value ?? {}));
        return null;
      }
      case "store_safety_save_snapshot":
        return null;
      case "store_safety_create_checkpoint": {
        checkpointSeq += 1;
        const id = `cp-${checkpointSeq}`;
        const contents = String(args?.contents ?? "{}");
        const meta: StoreCheckpointMetadata = {
          id,
          createdAt: `2026-12-18T14:0${checkpointSeq}:00Z`,
          reason: String(args?.reason ?? "manual"),
          appVersion: String(args?.appVersion ?? "26.12.0-beta.8"),
          schemaVersions: (args?.schemaVersions as Record<string, number>) ?? {},
          contentSizeBytes: contents.length,
        };
        checkpoints.unshift({ meta, contents });
        return meta;
      }
      case "store_safety_list_checkpoints":
        return checkpoints.map((entry) => entry.meta);
      case "store_safety_read_checkpoint": {
        const id = String(args?.checkpointId ?? "");
        return checkpoints.find((entry) => entry.meta.id === id)?.contents ?? null;
      }
      case "store_safety_replace_store": {
        const name = String(args?.storeFileName ?? "");
        storeFiles.set(name, String(args?.contents ?? "{}"));
        return null;
      }
      case "osc_valid_addr": {
        const addr = String(args?.addr ?? "");
        const colonIdx = addr.lastIndexOf(":");
        const host = colonIdx >= 0 ? addr.slice(0, colonIdx) : "";
        if (host === "slow.test") {
          return new Promise<boolean>((resolve) => pendingHostCheck.set(resolve));
        }
        const port = Number.parseInt(colonIdx >= 0 ? addr.slice(colonIdx + 1) : "", 10);
        if (!host || host.includes("invalid") || host.includes(" ")) return false;
        return Number.isInteger(port) && port >= 1 && port <= 65535;
      }
      case "start_osc_server":
        return ["127.0.0.1:9001", "127.0.0.1:9002"];
      case "stop_osc_server":
        return null;
      case "get_vrchat_osc_address":
        return "127.0.0.1:9000";
      case "get_vrchat_oscquery_address":
        return "127.0.0.1:9003";
      case "set_osc_receive_address_whitelist":
      case "add_osc_method":
      case "set_osc_method_value":
        return null;
      case "openvr_dashboard_render_mode":
        return "hardware";
      case "openvr_get_binding_origins":
        return [
          {
            localizedControllerType: "Index Controller",
            localizedHand: "Left",
            localizedInputSource: "B Button",
            slotName: "double",
          },
        ];
      case "openvr_launch_binding_configuration":
        return null;
      case "openvr_get_application_auto_launch":
        return autoLaunchEnabled;
      case "openvr_set_application_auto_launch":
        autoLaunchEnabled = Boolean(args?.enabled);
        return null;
      case "run_command": {
        const cmd = String(args?.command ?? "");
        if (cmd.includes("valid") && cmd.endsWith("lighthouse_console.exe")) {
          return {
            status: 0,
            stdout: "Version:  lighthouse_console.exe (build 1)\n",
            stderr: "",
          };
        }
        throw new Error("NOT_FOUND");
      }
      case "elevated_sidecar_started":
        return elevatedSidecarActive();
      case "elevated_features_enable":
        elevatedSidecarActive.set(true);
        return { result: "ok" };
      case "elevated_features_disable":
        elevatedSidecarActive.set(false);
        return { result: "ok" };
      case "overlay_add_notification":
        return { notificationId: "overlay-notif-1" };
      case "xsoverlay_send_message":
      case "play_sound":
      case "clean_image_cache":
      case "clear_log_files":
      case "openvr_reregister_manifest":
      case "openvr_set_init_delay_fix":
      case "lighthouse_reset":
      case "set_telemetry_enabled":
        return null;
      case "cn_compliance_mode":
        return false;
      case "protect_secret":
        return `protected:${String(args?.secret ?? "")}`;
      case "unprotect_secret": {
        const raw = String(args?.secret ?? "");
        return raw.startsWith("protected:") ? raw.slice("protected:".length) : raw;
      }
      case "http_request": {
        const url = String(args?.url ?? "");
        if (url.includes("pulsoid.net")) {
          return {
            status: 200,
            headers: [],
            body: JSON.stringify({ username: "pulsoid_tester" }),
          };
        }
        return { status: 200, headers: [], body: "{}" };
      }
      case "debug_report_create": {
        pendingDebugReport = {
          sizeBytes: 4096,
          includeSteamvrLogs: Boolean(args?.includeSteamvrLogs),
          includeVrchatLogs: Boolean(args?.includeVrchatLogs),
        };
        return {
          path: "/tmp/oyasumivr-debug-report.zip",
          sizeBytes: pendingDebugReport.sizeBytes,
        };
      }
      case "debug_report_save":
        return null;
      case "debug_report_upload":
        if (simulateTooLargeReport()) {
          throw new Error("REPORT_TOO_LARGE");
        }
        return "DBG-7742";
      case "debug_report_discard":
        pendingDebugReport = null;
        return null;
      default:
        return null;
    }
  });

  setMqttTransportFactory(async () => {
    let dataHandler: ((bytes: Uint8Array) => void) | null = null;
    const transport: MqttTransport = {
      async send(bytes) {
        if (bytes[0] === 0x10 && dataHandler) {
          dataHandler(Uint8Array.from([0x20, 0x02, 0x00, 0x00]));
        }
      },
      onData(handler) {
        dataHandler = handler;
      },
      onClose() {},
      close() {},
    };
    return transport;
  });

  setPulsoidWebSocketFactory(() => {
    let openHandler: (() => void) | null = null;
    let messageHandler: ((data: string) => void) | null = null;
    queueMicrotask(() => {
      openHandler?.();
      messageHandler?.(JSON.stringify({ measured_at: Date.now(), data: { heart_rate: 72 } }));
    });
    return {
      onOpen(handler) {
        openHandler = handler;
      },
      onMessage(handler) {
        messageHandler = handler;
      },
      onError() {},
      onClose() {},
      close() {},
    };
  });

  seedStoreForTest("settings", {});
  seedStoreForTest("event_log", {});
  storesLoaded.set(true);
  initAppSettings();
  initAutomationConfigs();
  initEventLog();
  initSleepModeState();
  void initHotkeysService();
  void initLighthouseConsoleService();
  void initOscService();
}

const NAV_BUTTONS: readonly { id: SettingsTabId; label: string }[] = [
  { id: "general", label: "NavGeneral" },
  { id: "notifications", label: "NavNotifications" },
  { id: "hotkeys", label: "NavHotkeys" },
  { id: "osc", label: "NavOsc" },
  { id: "integrations", label: "NavIntegrations" },
  { id: "updates", label: "NavUpdates" },
  { id: "data", label: "NavData" },
  { id: "troubleshooting", label: "NavTroubleshooting" },
];

const commandLog = signal<string[]>([]);
setupHarnessBackend(commandLog);

function SettingsHarness() {
  const activeTab = signal<SettingsTabId>("general");
  const lastNavRoute = signal<RouteId | "none">("none");

  const handleNavigate = (route: RouteId) => {
    lastNavRoute.set(route);
    navigateTo(route);
  };

  return (
    <View testID="settings-harness" class="flex-1 bg-background">
      <View class="flex-row flex-wrap items-center gap-1 border-b border-border bg-surface-1 p-2">
        <Each of={NAV_BUTTONS} key={(item) => item.id}>
          {(item) => (
            <Button
              testID={`nav-${item().id}`}
              variant={activeTab() === item().id ? "primary" : "ghost"}
              size="sm"
              label={item().label}
              onPress={() => activeTab.set(item().id)}
            />
          )}
        </Each>
        <Button
          testID="harness-init-openvr"
          variant="outline"
          size="sm"
          label="InitOVR"
          onPress={() => applyOpenvrStatusUpdate("INITIALIZED")}
        />
        <Button
          testID="harness-seed-diag"
          variant="outline"
          size="sm"
          label="SeedDiag"
          onPress={() => {
            oscLastMessageAt.set(Date.now() - 12_000);
            elevatedSidecarFailure.set({
              operation: "enable",
              result: { result: "promptDeclined" },
            });
          }}
        />
        <If when={pendingHostCheck() !== null}>
          <Button
            testID="resolve-host"
            size="sm"
            label="Resolve host"
            onPress={() => {
              pendingHostCheck()?.(true);
              pendingHostCheck.set(null);
            }}
          />
        </If>
        <Button
          testID="harness-toggle-too-large"
          variant="outline"
          size="sm"
          label="TooLarge"
          onPress={() => simulateTooLargeReport.update((v) => !v)}
        />
      </View>

      <View class="min-h-0 flex-1">
        <If when={activeTab() === "general"}>
          <SettingsGeneralPage onNavigate={handleNavigate} />
        </If>
        <If when={activeTab() === "notifications"}>
          <SettingsNotificationsPage onNavigate={handleNavigate} />
        </If>
        <If when={activeTab() === "hotkeys"}>
          <SettingsHotkeysPage onNavigate={handleNavigate} />
        </If>
        <If when={activeTab() === "osc"}>
          <SettingsOscPage onNavigate={handleNavigate} />
        </If>
        <If when={activeTab() === "integrations"}>
          <SettingsIntegrationsPage onNavigate={handleNavigate} />
        </If>
        <If when={activeTab() === "updates"}>
          <SettingsUpdatesPage onNavigate={handleNavigate} />
        </If>
        <If when={activeTab() === "data"}>
          <SettingsTranslationAndDataPage onNavigate={handleNavigate} />
        </If>
        <If when={activeTab() === "troubleshooting"}>
          <SettingsTroubleshootingPage onNavigate={handleNavigate} />
        </If>
      </View>

      <View class="gap-0.5 border-t border-border bg-surface-1 px-3 py-1.5">
        <Text
          testID="harness-state-line"
          class="font-mono text-(length:--type-xs) text-muted-foreground"
        >
          {`Lang:${appSettings().userLanguage} Provider:${appSettings().notificationProvider} OscEnabled:${appSettings().oscServerEnabled} OscTargets:${appSettings().oscTargets.join("+")} Mqtt:${appSettings().mqttEnabled}/${appSettings().mqttHost ?? ""}:${appSettings().mqttPort ?? ""} Discord:${appSettings().discordActivityMode} DelayFix:${appSettings().openVrInitDelayFix} Elevated:${appSettings().elevatedFeaturesEnabled} Route:${lastNavRoute()} ActiveRoute:${activeRoute().id} Modal:${modalStack().map((m) => m.id).join(",") || "none"}`}
        </Text>
        <Text
          testID="harness-commands-line"
          class="font-mono text-(length:--type-xs) text-muted-foreground"
        >
          {`OSC:${appSettings().oscCustomTargetHost}:${appSettings().oscCustomTargetPort} Cmds:${commandLog().join(",")}`}
        </Text>
      </View>

      <ToastHost testID="settings-toast-host" />
    </View>
  );
}

mount(SettingsHarness);
