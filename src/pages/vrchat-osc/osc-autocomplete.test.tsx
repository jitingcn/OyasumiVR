import { expect, open, test } from "nsh/test";

const options = { width: 1200, height: 850, platform: "linux", reducedMotion: true } as const;

test("avatar suggestions set the quick command and existing command parameter types", async () => {
  const app = await open("./vrchat-osc.fixture.tsx", options);
  await app.press("id:load-osc-avatar");
  await app.type("id:osc-sleep-enable-quick-address", "Po");
  await app.press("text:/Pose$/");
  await app.press("id:osc-sleep-enable-quick-add-btn");
  await app.press("id:osc-sleep-enable-mode-toggle >> text:Script");
  expect(app.value("id:osc-sleep-enable-editor")).toBe("i 1 /avatar/parameters/Pose");

  await app.press("id:osc-sleep-enable-mode-toggle >> text:Simple");
  await app.clear("id:osc-sleep-enable-cmd-0-address");
  await app.type("id:osc-sleep-enable-cmd-0-address", "blink");
  await app.press("text:/Blink$/");
  await app.press("id:osc-sleep-enable-mode-toggle >> text:Script");
  expect(app.value("id:osc-sleep-enable-editor")).toBe("b true /avatar/parameters/Blink");
});

test("offline help appears once across editors and still allows a manual address", async () => {
  const app = await open("./vrchat-osc.fixture.tsx", options);
  await app.press("id:stop-vrchat");
  await app.waitFor("id:osc-autocomplete-help");
  await app.press("id:osc-autocomplete-acknowledge");
  await app.waitFor("id:osc-autocomplete-help", { state: "gone" });
  await app.press("id:nav-status");
  await app.press("id:nav-osc");
  await app.wait(1100);
  expect(app.count("id:osc-autocomplete-help")).toBe(0);
  await app.clear("id:osc-sleep-enable-quick-address");
  await app.type("id:osc-sleep-enable-quick-address", "/custom/manual");
  await app.press("id:osc-sleep-enable-quick-add-btn");
  await app.waitFor("text:oscEnableCount:1");
});
