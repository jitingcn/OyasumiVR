import { expect, open, test } from "nsh/test";

test("Standalone waits for onboarding and keeps the app usable if an update fails", async () => {
  let checks = 0;
  const steps: string[] = [];
  const app = await open("../../App.tsx", {
    width: 1280,
    height: 840,
    platform: "linux",
    reducedMotion: true,
    modules: {
      "oyasumi-native": {
        "OyasumiNative.runtimeInfo": {
          flavour: "Standalone",
          version: "26.11.0",
          os: "linux",
          buildId: "test",
          frameHelperVersion: "0.1.0",
        },
        "OyasumiNative.initCore": async () => undefined,
        "OyasumiNative.invoke": async (command: string) => {
          if (command === "osc_valid_addr") return true;
          if (command === "store_safety_list_checkpoints") return [];
          return null;
        },
        "OyasumiNative.syncOverlayState": () => undefined,
        "OyasumiNative.onEvent": () => () => undefined,
      },
      "nsh/updater": {
        checkForUpdate: () => {
          checks++;
          return { version: "26.12.0", canInstall: true, shell: false, url: "https://example.org/update.zip" };
        },
        downloadUpdate: () => { steps.push("download"); },
        installAndRestart: () => {
          steps.push("install");
          throw new Error("Update could not replace the running app");
        },
      },
    },
  });
  await app.waitFor("id:first-run-onboarding-modal");
  expect(checks).toBe(0);
  await app.press("id:onboarding-lang-en");
  await app.waitFor("id:update-available-modal");
  expect(checks).toBe(1);
  await app.press("text:Not now");
  await app.waitFor("id:update-available-modal", { state: "gone" });
  expect(steps).toEqual([]);
  await app.press("id:nav-group-settings");
  await app.press("id:nav-settingsUpdates");
  await app.press("id:updates-install-btn");
  await app.waitFor("id:updates-check-btn");
  expect(steps).toEqual(["download", "install"]);
  await app.press("id:updates-check-btn");
  await app.waitFor("id:updates-install-btn");
  expect(checks).toBe(2);
});
