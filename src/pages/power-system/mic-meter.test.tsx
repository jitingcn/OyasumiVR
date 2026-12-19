import { open, test } from "nsh/test";

test("raw microphone levels stop when the meter scrolls away or its page closes", async () => {
  const app = await open("./power-system.fixture.tsx", {
    width: 1280,
    height: 920,
    platform: "linux",
    reducedMotion: true,
  });
  await app.press("id:nav-mic");
  await app.press("label:Microphone audio device");
  await app.press("text:Default Device: Microphone");
  await app.press("id:mic-overlay-indicator-switch");
  await app.press("label:Voice activation mode");
  await app.press("text:By Mic Volume");
  await app.waitFor("id:mic-live-level-meter");
  await app.scroll("id:system-mic-mute-page", 3000);
  await app.waitFor("text:micLevels:true");
  await app.scroll("id:system-mic-mute-page", -3000);
  await app.waitFor("text:micLevels:false");
  await app.scroll("id:system-mic-mute-page", 3000);
  await app.waitFor("text:micLevels:true");
  await app.press("id:nav-power");
  await app.waitFor("text:micLevels:false");
});
