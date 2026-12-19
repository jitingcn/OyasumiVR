import { expect, open, test } from "nsh/test";

const openOverview = (time: Date, reducedMotion = false) =>
  open("./core.fixture.tsx", {
    width: 1280,
    height: 900,
    platform: "linux",
    clock: { time },
    reducedMotion,
  });

test("December snowfall pauses in the background and the snow toggle leaves Sleep Mode usable", async () => {
  const app = await openOverview(new Date(2026, 11, 15));
  await app.waitFor("id:shell-snowfall");
  await app.setLifecycle("background");
  expect(app.shows("id:shell-snowfall")).toBe(false);
  await app.setLifecycle("active");
  await app.waitFor("id:shell-snowfall");
  await app.press("id:status-snow-toggle");
  expect(app.accessibility("id:status-snow-toggle")?.pressed).toBe("false");
  expect(app.shows("id:shell-snowfall")).toBe(false);
  await app.press("id:overview-sleep-illustration");
  await app.waitFor("id:overview-sleep-card >> text:Active");
  await app.press("id:status-snow-toggle");
  await app.waitFor("id:shell-snowfall");
  await app.press("id:status-sleep-toggle");
  await app.waitFor("id:overview-sleep-card >> text:Inactive");
});

test("reduced motion suppresses falling snow without changing the saved preference", async () => {
  const app = await openOverview(new Date(2026, 11, 15), true);
  await app.waitFor("id:status-snow-toggle");
  expect(app.accessibility("id:status-snow-toggle")?.pressed).toBe("true");
  expect(app.shows("id:shell-snowfall")).toBe(false);
});

test("the seasonal controls follow local midnight and a wake across New Year", async () => {
  const app = await openOverview(new Date(2026, 10, 30, 23, 59, 55), true);
  await app.waitFor("id:overview-page");
  expect(app.shows("id:status-snow-toggle")).toBe(false);
  await app.clock!.fastForward(5000);
  await app.waitFor("id:status-snow-toggle");
  app.clock!.setSystemTime(new Date(2027, 0, 1, 8));
  await app.wake();
  expect(app.shows("id:status-snow-toggle")).toBe(false);
});
