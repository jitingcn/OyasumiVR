import { expect, open, test } from "nsh/test";

const openHarness = () =>
  open("./ui.fixture.tsx", {
    width: 1200,
    height: 900,
    platform: "linux",
    reducedMotion: true,
  });

test("Button and IconButton handle presses and disabled state", async () => {
  const app = await openHarness();
  await app.waitFor("text:Pressed 0");
  await app.press("id:counter-btn");
  await app.waitFor("text:Pressed 1");
  await app.press("id:counter-btn");
  await app.waitFor("text:Pressed 2");

  await expect(app.press("id:disabled-btn")).rejects.toMatchObject({ code: "ERR_NSH_TEST_DISABLED" });

  await app.press("id:icon-action-btn");
  await app.waitFor("text:Bell: 1");
});

test("Switch, Checkbox, and RadioGroup toggle and update state", async () => {
  const app = await openHarness();
  await app.waitFor("text:Sleep Off");
  await app.press("id:sleep-switch");
  await app.waitFor("text:Sleep On");
  await app.press("id:sleep-switch");
  await app.waitFor("text:Sleep Off");

  await app.waitFor("text:Auto Accept Disabled");
  await app.press("id:accept-checkbox");
  await app.waitFor("text:Auto Accept Enabled");

  await app.waitFor("text:Radio: whitelist");
  await app.press("text:Blacklist Mode");
  await app.waitFor("text:Radio: blacklist");
});

test("Select opens popup and picks an option", async () => {
  const app = await openHarness();
  await app.waitFor("text:Mode: simple");
  await app.press("label:Brightness Mode");
  await app.waitFor("text:Advanced Mode");
  await app.press("text:Advanced Mode");
  await app.waitFor("text:Mode: advanced");
});

test("Tabs, SegmentedControl, and Accordion switch and disclose content", async () => {
  const app = await openHarness();
  await app.waitFor("text:Tab: general");
  await app.waitFor("text:Segment: auto");
  await app.press("text:Manual Segment");
  await app.waitFor("text:Segment: manual");

  await app.press("text:Advanced Options");
  await app.waitFor("text:Accordion Panel Content");

  await app.press("text:Display Tab");
  await app.waitFor("text:Tab: display");
  await app.waitFor("id:basic-slider");
});

test("Slider, BrightnessSlider, ColorTempSlider, and text fields update values", async () => {
  const app = await openHarness();
  await app.press("text:Display Tab");
  await app.waitFor("text:Slider: 40");

  const box = app.layout("id:basic-slider");
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThan(100);

  // Drag the slider thumb (identified by accessibilityLabel) to the right.
  await app.drag("label:Volume Slider", { x: 160, y: 0 });
  await app.waitUntil(() => app.texts().some((line) => line.startsWith("Slider: ") && line !== "Slider: 40"));

  await app.waitFor("text:75%");
  await app.waitFor("text:3400K");

  await app.type("id:name-input", "Night");
  await app.waitFor("text:Name: Night");
  expect(app.value("id:name-input")).toBe("Night");
});

test("Dialog, AlertDialog, Popover, Menu, and ToastHost open and close", async () => {
  const app = await openHarness();

  await app.press("id:open-dialog-btn");
  await app.waitFor("text:Dialog Body Visible");
  await app.press("id:dialog-done-btn");
  await app.waitFor("text:Dialog Body Visible", { state: "gone" });

  await app.press("id:open-alert-btn");
  await app.waitFor("text:Delete Automation?");
  await app.press("text:Confirm Delete");
  await app.waitFor("text:Delete Automation?", { state: "gone" });
  await app.waitFor("text:AlertConfirmed: yes");

  await app.press("id:popover-trigger");
  await app.waitFor("text:Popover Details Visible");
  await app.press("id:popover-trigger");
  await app.waitFor("text:Popover Details Visible", { state: "gone" });

  await app.press("id:menu-trigger");
  await app.waitFor("text:Preset One");
  await app.press("text:Preset One");
  await app.waitFor("text:Menu: preset-1");

  await app.press("id:push-toast-btn");
  await app.waitFor("text:Sleep Mode Active");
});

test("Icon renders with configured dimensions and DataViews mount cleanly", async () => {
  const app = await openHarness();
  await app.waitFor("id:hero-icon");
  const iconBox = app.layout("id:hero-icon");
  expect(iconBox).not.toBeNull();
  expect(iconBox!.width).toBe(20);
  expect(iconBox!.height).toBe(20);

  await app.press("text:Data Tab");
  await app.waitFor("id:devices-table");
  await app.waitFor("id:osc-editor");
  await app.waitFor("id:hr-chart");
});
