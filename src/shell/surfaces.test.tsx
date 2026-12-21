import { expect, open, test } from "nsh/test";

test("SteamVR shares sleep mode but keeps its own navigation across dashboard sessions", async () => {
  const app = await open("./surfaces.fixture.tsx", {
    width: 2240,
    height: 860,
    platform: "linux",
    reducedMotion: true,
  });
  const desktop = "id:desktop >> id:";
  const dashboard = "id:dashboard >> id:";
  await app.waitFor(desktop + "shell-window-close");
  await app.waitFor(dashboard + "shell-message-center-btn");
  expect(app.shows(dashboard + "shell-window-close")).toBe(false);

  await app.press(dashboard + "nav-about");
  await app.press(dashboard + "about-open-loader-btn");
  await app.waitFor(dashboard + "translation-loader-page");
  await app.waitFor(desktop + "overview-sleep-card >> text:Inactive");
  await app.press(dashboard + "status-sleep-toggle");
  await app.waitFor(desktop + "overview-sleep-card >> text:Active");

  await app.press("id:toggle-dashboard");
  await app.waitFor("id:dashboard", { state: "gone" });
  await app.press(desktop + "nav-deviceManager");
  await app.press("id:toggle-dashboard");
  await app.waitFor(dashboard + "translation-loader-page");
  await app.press(dashboard + "loader-back-btn");
  await app.waitFor(dashboard + "overview-sleep-card >> text:Active");
  expect(app.shows(desktop + "device-manager-page")).toBe(true);
});
