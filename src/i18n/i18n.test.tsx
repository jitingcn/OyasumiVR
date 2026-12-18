import { computed } from "nsh";
import { afterEach, expect, test } from "nsh/test";
import {
  CATALOGS,
  SUPPORTED_LOCALES,
  addDebugTranslations,
  clearDebugTranslations,
  currentLocale,
  formatIcu,
  getRawCatalog,
  normalizeLocale,
  setAppLocale,
  t,
} from "./index";

afterEach(() => {
  clearDebugTranslations();
  setAppLocale("en");
});

test("formats simple placeholders and preserves missing placeholders", () => {
  expect(formatIcu("Hello, {name}!", { name: "Oyasumi" })).toBe("Hello, Oyasumi!");
  expect(formatIcu("{a} + {b} = {c}", { a: 2, b: 3, c: 5 })).toBe("2 + 3 = 5");
  expect(formatIcu("Missing {value}", {})).toBe("Missing {value}");
});

test("formats ICU plural expressions with exact matches, # substitution, offset, and locale rules", () => {
  const pattern = "{count, plural, =0 {No devices} one {1 device (#)} other {# devices}}";
  expect(formatIcu(pattern, { count: 0 }, "en")).toBe("No devices");
  expect(formatIcu(pattern, { count: 1 }, "en")).toBe("1 device (1)");
  expect(formatIcu(pattern, { count: 4 }, "en")).toBe("4 devices");

  const withOffset = "{count, plural, offset:1 =0 {Nobody} =1 {{name}} one {{name} and # other} other {{name} and # others}}";
  expect(formatIcu(withOffset, { count: 0, name: "Alice" }, "en")).toBe("Nobody");
  expect(formatIcu(withOffset, { count: 1, name: "Alice" }, "en")).toBe("Alice");
  expect(formatIcu(withOffset, { count: 2, name: "Alice" }, "en")).toBe("Alice and 1 other");
  expect(formatIcu(withOffset, { count: 5, name: "Alice" }, "en")).toBe("Alice and 4 others");

  const ruPattern = "{count, plural, one {# файл} few {# файла} many {# файлов} other {# файла}}";
  expect(formatIcu(ruPattern, { count: 1 }, "ru")).toBe("1 файл");
  expect(formatIcu(ruPattern, { count: 2 }, "ru")).toBe("2 файла");
  expect(formatIcu(ruPattern, { count: 5 }, "ru")).toBe("5 файлов");
  expect(formatIcu(ruPattern, { count: 11 }, "ru")).toBe("11 файлов");
  expect(formatIcu(ruPattern, { count: 21 }, "ru")).toBe("21 файл");
  expect(formatIcu(ruPattern, { count: 24 }, "ru")).toBe("24 файла");

  expect(formatIcu("{count, plural, one {# élément} other {# éléments}}", { count: 0 }, "fr")).toBe("0 élément");
  expect(formatIcu("{count, plural, one {# élément} other {# éléments}}", { count: 2 }, "fr")).toBe("2 éléments");
});

test("formats ICU select and nested plural/placeholder expressions", () => {
  const nested =
    "{role, select, host {{count, plural, =0 {Host {name} is alone} one {Host {name} with # guest} other {Host {name} with # guests}}} guest {Guest {name}} other {User {name}}}";
  expect(formatIcu(nested, { role: "host", name: "Mina", count: 0 }, "en")).toBe("Host Mina is alone");
  expect(formatIcu(nested, { role: "host", name: "Mina", count: 1 }, "en")).toBe("Host Mina with 1 guest");
  expect(formatIcu(nested, { role: "host", name: "Mina", count: 3 }, "en")).toBe("Host Mina with 3 guests");
  expect(formatIcu(nested, { role: "guest", name: "Ren" }, "en")).toBe("Guest Ren");
  expect(formatIcu(nested, { role: "unknown", name: "Sora" }, "en")).toBe("User Sora");
});

test("handles ICU escaped apostrophes, quoted literals, and contractions", () => {
  expect(formatIcu("Are you sure you want to delete ''{name}''?", { name: "Sleep" }, "en")).toBe(
    "Are you sure you want to delete 'Sleep'?",
  );
  expect(formatIcu("Your headset isn't ready for {name}", { name: "CCT" }, "en")).toBe(
    "Your headset isn't ready for CCT",
  );
  expect(formatIcu("Literal '{name}' and value {name}", { name: "VR" }, "en")).toBe(
    "Literal {name} and value VR",
  );
  expect(formatIcu("{count, plural, one {'#'1} other {'#'#}}", { count: 3 }, "en")).toBe("#3");
});

test("switches locales reactively across en -> ja -> cn and updates computed readers", () => {
  expect(SUPPORTED_LOCALES.length).toBe(13);
  expect(currentLocale()).toBe("en");

  const sleepModeLabel = computed(() => t("comp.main-status-bar.sleepMode.label"));
  const enVal = sleepModeLabel();
  expect(enVal).toBe(getRawCatalog("en")["comp.main-status-bar.sleepMode.label"]);

  setAppLocale("ja");
  expect(currentLocale()).toBe("ja");
  const jaVal = sleepModeLabel();
  expect(jaVal).toBe(getRawCatalog("ja")["comp.main-status-bar.sleepMode.label"]);
  expect(jaVal).not.toBe(enVal);

  setAppLocale("cn");
  expect(currentLocale()).toBe("cn");
  const cnVal = sleepModeLabel();
  expect(cnVal).toBe(getRawCatalog("cn")["comp.main-status-bar.sleepMode.label"]);
  expect(cnVal).not.toBe(jaVal);

  expect(t("audio-volume-automations.automations.label", { count: 3 })).toBe("3 个自动化");
  expect(normalizeLocale("zh-CN")).toBe("cn");
  expect(normalizeLocale("zh-TW")).toBe("tw");
  expect(normalizeLocale("ja-JP")).toBe("ja");
});

test("supports debug overrides (flat and nested) and falls back to English then key", () => {
  setAppLocale("id");
  // Find a key present in English but absent in Indonesian (id has 698 of 1991 keys).
  const enCatalog = getRawCatalog("en");
  const idCatalog = getRawCatalog("id");
  const missingInId = Object.keys(enCatalog).find(
    (k) => !Object.prototype.hasOwnProperty.call(idCatalog, k) && enCatalog[k].includes(", plural,"),
  );
  expect(missingInId).toBeDefined();
  if (missingInId) {
    // Must evaluate English plural rules cleanly even though active locale is 'id' (CJK/no-one category).
    const rendered = t(missingInId, { count: 1, warnings: 1, playerCount: 1, threshold: 1, triggerCount: 1, hours: 1, minutes: 1, name: "Preset" });
    expect(rendered).not.toContain("plural");
    expect(rendered).toBe(
      formatIcu(enCatalog[missingInId], { count: 1, warnings: 1, playerCount: 1, threshold: 1, triggerCount: 1, hours: 1, minutes: 1, name: "Preset" }, "en"),
    );
  }

  expect(t("nonexistent.translation.key")).toBe("nonexistent.translation.key");

  addDebugTranslations({
    "comp.main-status-bar.sleepMode.label": "Debug Sleep {n}",
    nested: { debugKey: "Nested {v}" },
  });
  expect(t("comp.main-status-bar.sleepMode.label", { n: 42 })).toBe("Debug Sleep 42");
  expect(t("nested.debugKey", { v: "OK" })).toBe("Nested OK");

  clearDebugTranslations();
  expect(t("nested.debugKey")).toBe("nested.debugKey");
});

test("every ICU plural entry across all 13 locales parses and formats cleanly", () => {
  const sampleParams = {
    count: 2,
    warnings: 2,
    playerCount: 2,
    threshold: 2,
    triggerCount: 2,
    hours: 2,
    minutes: 2,
    name: "Night",
    mode: "Whitelist",
  };
  let checked = 0;
  for (const locale of SUPPORTED_LOCALES) {
    const catalog = CATALOGS[locale];
    for (const [key, pattern] of Object.entries(catalog)) {
      if (pattern.includes(", plural,") || pattern.includes(", select,")) {
        checked += 1;
        const result = formatIcu(pattern, sampleParams, locale);
        expect(result.length).toBeGreaterThan(0);
        expect(result.includes(", plural,")).toBe(false);
        expect(result.includes(", select,")).toBe(false);
        expect(t(key, sampleParams, locale)).toBe(result);
      }
    }
  }
  expect(checked).toBeGreaterThan(100);
});
