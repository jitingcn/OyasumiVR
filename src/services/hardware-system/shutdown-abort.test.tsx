import { open, test } from "nsh/test";

test("Windows keeps the scheduled restart active until shutdown /a succeeds", async () => {
  const app = await open("./shutdown-abort.fixture.tsx", { platform: "windows", width: 720, height: 300 });
  await app.waitFor("text:running=true errors=0 cancelled=0");
  await app.press("id:abort");
  await app.waitFor("text:running=true errors=1 cancelled=0");
  await app.press("id:abort");
  await app.waitFor("text:running=true errors=2 cancelled=0");
  await app.press("id:abort");
  await app.waitFor("text:running=false errors=2 cancelled=1");
});
