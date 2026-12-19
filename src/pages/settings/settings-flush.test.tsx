import { expect, open, test } from "nsh/test";

const options = {
  width: 1280,
  height: 960,
  platform: "linux",
  reducedMotion: true,
  modules: {
    "nsh/desktop": {
      "GlobalShortcut.register": () => true,
      "GlobalShortcut.unregister": () => undefined,
      "GlobalShortcut.unregisterAll": () => undefined,
    },
  },
} as const;

test("OSC keeps the latest endpoint when an older DNS lookup finishes after navigation", async () => {
  const app = await open("./settings.fixture.tsx", options);
  await app.press("id:nav-osc");
  await app.clear("id:osc-custom-host-input");
  await app.type("id:osc-custom-host-input", "slow.test");
  await app.press("id:nav-general");
  await app.waitFor("id:resolve-host");
  await app.press("id:nav-osc");
  await app.clear("id:osc-custom-port-input");
  await app.type("id:osc-custom-port-input", "9876");
  await app.clear("id:osc-custom-host-input");
  await app.type("id:osc-custom-host-input", "new.test");
  await app.press("id:nav-general");
  await app.waitUntil(() => app.texts().some((line) => line.includes("OSC:new.test:9876")));
  await app.press("id:resolve-host");
  await app.press("id:nav-osc");
  expect(app.value("id:osc-custom-host-input")).toBe("new.test");
});

test("leaving General immediately saves and validates the Lighthouse Console path", async () => {
  const app = await open("./settings.fixture.tsx", options);
  const path = "C:\\valid\\lighthouse_console.exe";
  await app.scroll("id:settings-general-page", 700);
  await app.clear("id:general-lighthouse-console-path-input");
  await app.type("id:general-lighthouse-console-path-input", path);
  await app.press("id:nav-osc");
  await app.press("id:nav-general");
  await app.scroll("id:settings-general-page", 700);
  expect(app.value("id:general-lighthouse-console-path-input")).toBe(path);
  await app.waitUntil(() => app.texts().some((line) => line.includes("found and is working correctly")));
});
