import { mount, signal, Text, View } from "nsh";
import type { RouteId, RouteState } from "../../contracts/routes";
import { setAppLocale } from "../../i18n";
import { UserStatus } from "../../models";
import {
  addMessage,
  appSettings,
  applyOpenvrDeviceUpdate,
  applyOpenvrStatusUpdate,
  automationConfigs,
  closeAllModals,
  hasOneTimeFlag,
  injectHeartRateSampleForTest,
  lighthouseDevices,
  lighthouseStatus,
  logEvent,
  openModal,
  openvrStatus,
  oscServerRunning,
  pulsoidConnected,
  resetAppSettings,
  resetAutomationConfigs,
  resetBridgeForTest,
  resetEventLogForTest,
  resetHardwareSystemForTest,
  resetSleepDisplayForTest,
  resetSocialIntegrationsForTest,
  runShutdownSequence,
  setShutdownSequenceTimingsForTest,
  setTestCommandHandler,
  sleepDetectorState,
  sleepPreparationCount,
  updateAutomationConfig,
  updateSleepingPose,
  vrchatFriends,
} from "../../services";
import { DesktopShell } from "../../shell";
import { Button, Pane, SectionHeader } from "../../ui";
import { setSecretProtector } from "../../utils/secrets";
import { OverviewPage } from "./OverviewPage";
import { SleepDetectionPage } from "./SleepDetectionPage";

function getHeader(headers: unknown, target: string): string {
  if (!Array.isArray(headers)) return "";
  const lower = target.toLowerCase();
  for (const entry of headers) {
    if (Array.isArray(entry) && typeof entry[0] === "string" && entry[0].toLowerCase() === lower) {
      return String(entry[1] ?? "");
    }
  }
  return "";
}

const revokedSessions = signal(0);

function seedFixtureState(): void {
  resetBridgeForTest();
  setSecretProtector({
    async protect(plain) { return btoa(plain); },
    async unprotect(stored) { return atob(stored); },
  });
  resetAppSettings();
  resetAutomationConfigs();
  resetEventLogForTest();
  resetSleepDisplayForTest();
  resetHardwareSystemForTest();
  resetSocialIntegrationsForTest();
  closeAllModals();
  setAppLocale("en");

  setTestCommandHandler(async (command, args) => {
    if (command === "http_request") {
      const url = String(args?.url ?? "");
      const headers = args?.headers;
      const auth = getHeader(headers, "Authorization");
      const cookie = getHeader(headers, "Cookie");

      if (url.endsWith("/auth/user")) {
        if (!revokedSessions() && cookie.includes("auth=auth-tok-1") && cookie.includes("twoFactorAuth=tfa-ok")) {
          return {
            status: 200,
            headers: [],
            body: JSON.stringify({
              id: "usr_sleepy",
              username: "vrc_2fa_user",
              displayName: "SleepyCat",
              status: UserStatus.Active,
              statusDescription: "Resting in VR",
            }),
          };
        }
        if (auth.startsWith("Basic ")) {
          const decoded = atob(auth.slice(6));
          if (decoded === "vrc_2fa_user:fixture-password") {
            return {
              status: 200,
              headers: [["set-cookie", "auth=auth-tok-1; Path=/"]],
              body: JSON.stringify({ requiresTwoFactorAuth: ["totp"] }),
            };
          }
        }
        return {
          status: 401,
          headers: [],
          body: JSON.stringify({ error: { message: "Invalid Username/Email or Password" } }),
        };
      }

      if (url.endsWith("/auth/twofactorauth/totp/verify") && cookie === "auth=auth-tok-1") {
        const body = JSON.parse(String(args?.body ?? "{}")) as { code?: string };
        if (body.code === "123456") {
          return {
            status: 200,
            headers: [["set-cookie", "twoFactorAuth=tfa-ok; Path=/"]],
            body: JSON.stringify({ verified: true }),
          };
        }
        return {
          status: 200,
          headers: [],
          body: JSON.stringify({ verified: false }),
        };
      }

      if (url.endsWith("/logout") && args?.method === "PUT" && cookie.includes("auth=auth-tok-1")) {
        revokedSessions.update((count) => count + 1);
        return { status: 200, headers: [], body: "{}" };
      }
    }
    return null;
  });

  // Enable one sleep-preparation automation so OverviewPage's Sleep Preparation button is active.
  updateAutomationConfig("BRIGHTNESS_AUTOMATIONS", {
    ...automationConfigs().BRIGHTNESS_AUTOMATIONS,
    SLEEP_PREPARATION: {
      ...automationConfigs().BRIGHTNESS_AUTOMATIONS.SLEEP_PREPARATION,
      enabled: true,
    },
  });

  // Seed connected OpenVR + Lighthouse devices and telemetry for Overview & Sleep Detection.
  applyOpenvrStatusUpdate("INITIALIZED");
  applyOpenvrDeviceUpdate({
    index: 0,
    class: "HMD",
    role: "Invalid",
    battery: 100,
    providesBatteryStatus: false,
    canPowerOff: false,
    isCharging: false,
    serialNumber: "HMD-001",
    manufacturerName: "Valve",
    modelNumber: "Index",
    isConnected: true,
    powerMethod: "None",
    isTurningOff: false,
  });
  applyOpenvrDeviceUpdate({
    index: 1,
    class: "Controller",
    role: "LeftHand",
    battery: 78,
    providesBatteryStatus: true,
    canPowerOff: true,
    isCharging: false,
    serialNumber: "CTRL-L-001",
    manufacturerName: "Valve",
    modelNumber: "Knuckles Left",
    isConnected: true,
    powerMethod: "Lighthouse",
    isTurningOff: false,
  });
  applyOpenvrDeviceUpdate({
    index: 2,
    class: "GenericTracker",
    role: "Invalid",
    battery: 1.0,
    providesBatteryStatus: true,
    canPowerOff: true,
    isCharging: false,
    serialNumber: "TRK-001",
    manufacturerName: "DangoFBT",
    modelNumber: "DangoFBT Tracker",
    isConnected: true,
    powerMethod: "Lighthouse",
    isTurningOff: false,
  });

  lighthouseStatus.set("ready");
  lighthouseDevices.set([
    {
      id: "LH-V2-001",
      deviceName: "LHB-12345678",
      deviceType: "lighthouseV2",
      powerState: "on",
      v1Timeout: null,
    },
  ]);

  oscServerRunning.set(true);
  pulsoidConnected.set(true);
  const now = Date.now();
  injectHeartRateSampleForTest(64, now - 120_000);
  injectHeartRateSampleForTest(61, now - 60_000);
  injectHeartRateSampleForTest(58, now);
  updateSleepingPose("SIDE_LEFT");

  sleepDetectorState.set({
    distanceInLast15Minutes: 0.25,
    distanceInLast10Minutes: 0.18,
    distanceInLast5Minutes: 0.08,
    distanceInLast1Minute: 0.03,
    distanceInLast10Seconds: 0.0245,
    rotationInLast15Minutes: 1,
    rotationInLast10Minutes: 1,
    rotationInLast5Minutes: 1,
    rotationInLast1Minute: 1,
    rotationInLast10Seconds: 0.5,
    startTime: now - 30_000,
    lastLog: now,
  });

  vrchatFriends.set([
    { id: "usr_alice", displayName: "AliceVR", status: UserStatus.Active },
    { id: "usr_bob", displayName: "BobSleepy", status: UserStatus.JoinMe },
  ]);

  addMessage({
    id: "fixture-warning",
    title: "message-center.messages.vrcLogMissing.title",
    message: "message-center.messages.vrcLogMissing.message",
    hideable: true,
    type: "warning",
  });
  addMessage({
    id: "fixture-info",
    title: "message-center.messages.sleepCalibrationRequired.title",
    message: "message-center.messages.sleepCalibrationRequired.message",
    closeable: true,
    type: "info",
  });
}

function CorePagesFixture() {
  const route = signal<RouteState>({ id: "overview" });
  const navigate = (id: RouteId, deviceId?: string) => {
    route.set({ id, deviceId });
  };

  const openShutdownPreview = () => {
    updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
      quitSteamVR: false,
      powerDownWindows: true,
      powerDownWindowsMode: "SHUTDOWN",
    });
    setShutdownSequenceTimingsForTest({
      powerDownCountdownSec: 12,
      postStageDelayMs: 0,
    });
    void runShutdownSequence("MANUAL");
  };

  return (
    <View class="flex-1 bg-background">
      <DesktopShell route={route()} onNavigate={navigate}>
        <If when={route().id === "overview"}>
          <OverviewPage onNavigate={navigate} />
        </If>
        <If when={route().id === "sleepDetection"}>
          <SleepDetectionPage onNavigate={navigate} calibrationTickMs={45} />
        </If>
        <If when={route().id !== "overview" && route().id !== "sleepDetection"}>
          <Pane testID={`placeholder-route-${route().id}`}>
            <SectionHeader title={`Route: ${route().id}`} icon="info" />
            <Text testID="fixture-prep-count" class="text-(length:--type-sm) text-muted-foreground">
              {`PrepCount: ${sleepPreparationCount()}`}
            </Text>
            <Text testID="fixture-onboarding-state" class="text-(length:--type-sm) text-muted-foreground">
              {`LangPicked: ${appSettings().userLanguagePicked ? "yes" : "no"} | Flag: ${hasOneTimeFlag("OSC_SCRIPT_SIMPLE_EDITOR_VRCHAT_AUTOCOMPLETE_INFO") ? "yes" : "no"} | Lang: ${appSettings().userLanguage}`}
            </Text>
            <Text class="text-(length:--type-sm) text-muted-foreground">
              {`Revoked sessions: ${revokedSessions()}`}
            </Text>
            <Text testID="fixture-steamvr-status" class="text-(length:--type-sm) text-muted-foreground">
              {`SteamVRStatus: ${openvrStatus()}`}
            </Text>
            <View class="flex-row flex-wrap gap-2">
              <Button
                testID="fixture-open-shutdown-btn"
                variant="outline"
                label="Preview Shutdown Modal"
                onPress={openShutdownPreview}
              />
              <Button
                testID="fixture-open-onboarding-btn"
                variant="outline"
                label="Preview Onboarding Modal"
                onPress={() => openModal("firstRunOnboarding")}
              />
              <Button
                testID="fixture-open-vrchat-login-btn"
                variant="outline"
                label="Open VRChat Login Modal"
                onPress={() => openModal("vrchatLogin")}
              />
              <Button
                testID="fixture-toggle-steamvr-btn"
                variant="outline"
                label="Toggle SteamVR Status"
                onPress={() =>
                  applyOpenvrStatusUpdate(
                    openvrStatus() === "INITIALIZED" ? "INACTIVE" : "INITIALIZED"
                  )
                }
              />
              <Button
                testID="fixture-seed-event-logs-btn"
                variant="outline"
                label="Seed Event Logs"
                onPress={() => {
                  logEvent({
                    type: "frameLimitChanged",
                    appName: "SteamVR",
                    limit: "30%",
                    reason: "SLEEP_MODE_ENABLED",
                  });
                  logEvent({
                    type: "renderResolutionChanged",
                    resolution: null,
                    reason: "SLEEP_MODE_DISABLED",
                  });
                  logEvent({
                    type: "renderResolutionChanged",
                    resolution: 150,
                    reason: "SLEEP_MODE_ENABLED",
                  });
                }}
              />
            </View>
          </Pane>
        </If>
      </DesktopShell>
    </View>
  );
}

seedFixtureState();
mount(CorePagesFixture);
