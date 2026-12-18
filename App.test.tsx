import { expect, open, test } from "nsh/test";
import { OyasumiNative } from "oyasumi-native";

test("renders OyasumiVR desktop root", async () => {
  const info = OyasumiNative.runtimeInfo();
  expect(info.version).toBe("26.12.0-beta.8");
  const app = await open("./App.tsx", { width: 1200, height: 800, platform: "linux" });
  await app.waitFor("text:OyasumiVR");
});
