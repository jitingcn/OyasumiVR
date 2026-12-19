import { expect, open, test } from "nsh/test";
import { LOCALE_METADATA, SUPPORTED_LOCALES } from "../../i18n";
import { runtimeInfo } from "../../services";

const openTools = () =>
  open("./tools.fixture.tsx", {
    width: 1280,
    height: 960,
    platform: "linux",
    reducedMotion: true,
  });

const FORBIDDEN_LEGACY_TERMS = [
  "chromium",
  "webview2",
  "cefsharp",
  "angular",
  "tauri",
  "dear imgui",
  "imgui",
] as const;

test("AboutPage renders atmospheric 2-column credits, version metadata, translator flags, and open-source licenses", async () => {
  const app = await openTools();
  const info = runtimeInfo();

  await app.waitFor("id:about-page");
  await app.waitFor("id:about-credits-rail");
  await app.waitFor("id:about-version-text");

  const initialText = app.texts().join("\n");
  expect(initialText).toContain(`v${info.version}`);
  expect(initialText).toContain(info.flavour.toUpperCase());
  expect(initialText).toContain("Raphii");
  expect(initialText).toContain("neuroblack");

  for (const code of SUPPORTED_LOCALES.filter((c) => c !== "en" && c !== "nl")) {
    expect(app.shows(`id:about-locale-row-${code}`)).toBe(true);
    expect(initialText).toContain(LOCALE_METADATA[code].nativeName);
  }

  // Expand collapsible open-source licenses accordion and verify native stack entries only.
  await app.press("text:Open-Source Licenses & Acknowledgements");
  await app.waitFor("id:about-licenses-list");
  const allText = app.texts().join("\n");
  expect(allText).toContain("Native Shell");
  expect(allText).toContain("OpenVR");
  expect(allText).toContain("rosc");
  expect(allText).toContain("russh");
  expect(allText).toContain("reqwest");
  expect(allText).toContain("tiny-skia");
  expect(allText).toContain("resvg");

  const lower = allText.toLowerCase();
  for (const forbidden of FORBIDDEN_LEGACY_TERMS) {
    expect(lower.includes(forbidden)).toBe(false);
  }

  await app.press("id:about-link-source");
  expect(app.openedUrls()).toContain("https://github.com/Raphiiko/OyasumiVR");

  await app.press("id:about-open-editor-btn");
  await app.waitFor("text:Route: translationEditor");
});

test("TranslationLoaderPage validates malformed JSON and ICU syntax, applies valid debug translations live, and clears them", async () => {
  const app = await openTools();
  await app.press("id:nav-loader");
  await app.waitFor("id:translation-loader-page");
  await app.waitFor("text:LiveRole: Developer");

  // 1. Malformed JSON should report validation errors and keep Apply disabled.
  await app.paste("id:translation-loader-input", { text: "{ invalid json" });
  await app.waitFor("id:translation-loader-errors");
  expect(app.enabled("id:apply-debug-translations-btn")).toBe(false);

  // 2. Valid JSON with invalid ICU syntax should also fail validation.
  await app.clear("id:translation-loader-input");
  await app.paste("id:translation-loader-input", {
    text: JSON.stringify({ "about.author.role": "Broken {count" }),
  });
  await app.waitFor("id:translation-loader-errors");
  expect(app.enabled("id:apply-debug-translations-btn")).toBe(false);

  // 3. Valid flat + nested JSON should pass validation and apply live preview.
  await app.clear("id:translation-loader-input");
  await app.paste("id:translation-loader-input", {
    text: JSON.stringify(
      {
        about: { author: { role: "Custom Sleep Architect" } },
        "shared.logo.tagline": "Dream Utilities Preview",
      },
      null,
      2,
    ),
  });
  await app.waitFor("id:translation-loader-valid");
  await app.waitFor("id:translation-loader-key-count");
  expect(app.texts()).toContain("2");
  expect(app.enabled("id:apply-debug-translations-btn")).toBe(true);

  await app.press("id:apply-debug-translations-btn");
  await app.waitFor("text:LiveRole: Custom Sleep Architect");
  await app.waitFor("text:Active: 2");
  await app.waitFor("text:Dream Utilities Preview");

  // 4. Clearing debug overrides restores bundled translations immediately.
  await app.press("id:clear-debug-translations-btn");
  await app.waitFor("text:LiveRole: Developer");
  await app.waitFor("text:None");

  // 5. Loading a JSON file through the system file picker populates and validates the catalog.
  const fileJson = JSON.stringify({ about: { author: { role: "Picked File Role" } } });
  app.onPick(() => [
    {
      name: "custom-locale.json",
      type: "application/json",
      data: new TextEncoder().encode(fileJson),
    },
  ]);
  await app.press("id:loader-pick-file-btn");
  await app.waitFor("text:custom-locale.json");
  await app.waitFor("id:translation-loader-valid");
  await app.press("id:apply-debug-translations-btn");
  await app.waitFor("text:LiveRole: Picked File Role");
  await app.press("id:clear-debug-translations-btn");
  await app.waitFor("text:LiveRole: Developer");

  // 6. Shortcut navigates directly to TranslationEditorPage.
  await app.press("id:loader-open-editor-btn");
  await app.waitFor("text:Route: translationEditor");
  await app.waitFor("id:translation-editor-page");
});

test("TranslationEditorPage filters keys, edits an entry with live ICU preview, and exports formatted nested JSON", async () => {
  const app = await openTools();
  await app.press("id:nav-editor");
  await app.waitFor("id:translation-editor-page");
  await app.waitFor("id:editor-translations-table");

  // Switch target locale to Indonesian ("id") which has partial coverage for missing-only filtering.
  await app.press("label:Language");
  await app.waitFor("text:Bahasa Indonesia — Indonesian (id)");
  await app.press("text:Bahasa Indonesia — Indonesian (id)");
  await app.waitFor("text:Bahasa Indonesia (id)");

  // Toggle Missing / Untranslated Only checkbox and verify filtered count changes.
  const beforeMissingCount = app.texts().find((line) => line.includes(" / ") && line.includes(" · "));
  await app.press("id:editor-missing-only-checkbox");
  await app.waitUntil(() => {
    const line = app.texts().find((entry) => entry.includes(" / ") && entry.includes(" · "));
    return line !== undefined && line !== beforeMissingCount;
  });
  await app.press("id:editor-missing-only-checkbox");

  // Search for an ICU plural key and select it in the virtualized DataTable.
  await app.type("id:editor-search-input", "audio-volume-automations.automations.label");
  await app.waitFor("text:audio-volume-automations.automations.label");
  await app.press("text:audio-volume-automations.automations.label");
  await app.waitFor("id:editor-selected-key");
  expect(app.texts()).toContain("audio-volume-automations.automations.label");

  // Edit the target ICU translation, check invalid ICU feedback, then apply valid plural message.
  await app.clear("id:editor-value-textarea");
  await app.paste("id:editor-value-textarea", { text: "{count, plural, unclosed" });
  await app.waitFor("id:editor-icu-error-alert");

  await app.clear("id:editor-value-textarea");
  await app.paste("id:editor-value-textarea", {
    text: "{count, plural, =0 {Tidak ada otomasi} =1 {1 Otomasi Audio} other {# Otomasi Audio}}",
  });
  await app.waitFor("id:editor-icu-error-alert", { state: "gone" });
  await app.waitFor("text:2 Otomasi Audio");
  await app.press("id:editor-plural-sample-0");
  await app.waitFor("text:Tidak ada otomasi");
  await app.press("id:editor-plural-sample-1");
  await app.waitFor("text:1 Otomasi Audio");

  // Also edit about.author.role and apply live preview to confirm reactive i18n update.
  await app.clear("id:editor-search-input");
  await app.type("id:editor-search-input", "about.author.role");
  await app.waitFor("text:about.author.role");
  await app.press("text:about.author.role");
  await app.clear("id:editor-value-textarea");
  await app.paste("id:editor-value-textarea", { text: "Pengembang Utama" });
  await app.waitFor("text:Pengembang Utama");

  await app.press("id:editor-apply-live-btn");
  await app.waitFor("text:LiveRole: Pengembang Utama");

  // Export formatted nested JSON via Export Dialog and copy to clipboard.
  await app.press("id:editor-export-btn");
  await app.waitFor("id:editor-export-dialog");
  await app.waitFor("id:export-json-textarea");

  const exportedText = app.value("id:export-json-textarea");
  expect(exportedText).not.toBeNull();
  const parsed = JSON.parse(exportedText!) as Record<string, unknown>;
  const about = parsed.about as Record<string, unknown>;
  const author = about.author as Record<string, unknown>;
  expect(author.role).toBe("Pengembang Utama");

  const audio = parsed["audio-volume-automations"] as Record<string, unknown>;
  const automations = audio.automations as Record<string, unknown>;
  expect(automations.label).toBe(
    "{count, plural, =0 {Tidak ada otomasi} =1 {1 Otomasi Audio} other {# Otomasi Audio}}",
  );

  await app.press("id:export-copy-btn");
  await app.waitFor("text:Disalin");
  expect(app.clipboard()).toBe(exportedText);

  await app.press("id:export-close-btn");
  await app.waitFor("id:editor-export-dialog", { state: "gone" });
});
