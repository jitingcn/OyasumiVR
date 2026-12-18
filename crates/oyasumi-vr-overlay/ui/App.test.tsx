import { open, test } from "nsh/test";

test("overlay root renders title", async () => {
  const app = await open("./App.tsx", { width: 1024, height: 1024, platform: "linux" });
  await app.waitFor("text:OyasumiVR Overlay");
});
