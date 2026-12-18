import { signal } from "nsh";
import { setLocale as setNshLocale } from "nsh/i18n";
import {
  CATALOGS,
  LOCALE_METADATA,
  SUPPORTED_LOCALES,
  type LocaleCode,
  type LocaleMetadata,
} from "./catalogs.generated";
import { formatIcu, parseIcu, selectPluralCategory, type IcuNode, type IcuParamValue, type IcuParams, type PluralCategory } from "./icu";

export {
  CATALOGS,
  LOCALE_METADATA,
  SUPPORTED_LOCALES,
  formatIcu,
  parseIcu,
  selectPluralCategory,
};
export type { IcuNode, IcuParamValue, IcuParams, LocaleCode, LocaleMetadata, PluralCategory };

const FALLBACK_LOCALE: LocaleCode = "en";

const LOCALE_ALIASES: Readonly<Record<string, LocaleCode>> = {
  cn: "cn",
  zh: "cn",
  "zh-cn": "cn",
  "zh-hans": "cn",
  "zh-sg": "cn",
  tw: "tw",
  "zh-tw": "tw",
  "zh-hant": "tw",
  "zh-hk": "tw",
  "zh-mo": "tw",
  de: "de",
  en: "en",
  es: "es",
  fr: "fr",
  id: "id",
  ja: "ja",
  jp: "ja",
  ko: "ko",
  kr: "ko",
  nl: "nl",
  ru: "ru",
  th: "th",
  uk: "uk",
  ua: "uk",
};

/** Reactive active locale signal (default `"en"`). */
export const currentLocale = signal<LocaleCode>(FALLBACK_LOCALE);

const debugTranslations = signal<Readonly<Record<string, string>>>({});

/** Type guard for the 13 OyasumiVR locale codes. */
export function isSupportedLocale(code: string): code is LocaleCode {
  return Object.prototype.hasOwnProperty.call(CATALOGS, code);
}

/** Normalize a locale code or BCP-47 tag (e.g. `"zh-CN"`, `"ja-JP"`) to a supported `LocaleCode`. */
export function normalizeLocale(code: string | null | undefined): LocaleCode {
  if (!code) return FALLBACK_LOCALE;
  const cleaned = code.trim().toLowerCase().replace(/_/g, "-");
  if (cleaned in LOCALE_ALIASES) {
    return LOCALE_ALIASES[cleaned];
  }
  const primary = cleaned.split("-")[0];
  if (primary in LOCALE_ALIASES) {
    return LOCALE_ALIASES[primary];
  }
  return FALLBACK_LOCALE;
}

/** Switch the active application locale reactively and sync NSH's locale tag. */
export function setAppLocale(code: string): LocaleCode {
  const normalized = normalizeLocale(code);
  currentLocale.set(normalized);
  try {
    setNshLocale(LOCALE_METADATA[normalized].bcp47);
  } catch {
    // Non-UI unit test contexts may not have a mounted surface to update.
  }
  return normalized;
}

function flattenEntries(input: Record<string, unknown>, prefix = "", out: Record<string, string> = {}): Record<string, string> {
  for (const [key, value] of Object.entries(input)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      out[fullKey] = value;
    } else if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      flattenEntries(value as Record<string, unknown>, fullKey, out);
    }
  }
  return out;
}

/** Merge flat dot-notation or nested translation overrides into the active debug dictionary. */
export function addDebugTranslations(dict: Record<string, unknown>): void {
  const flattened = flattenEntries(dict);
  debugTranslations.update((prev) => ({ ...prev, ...flattened }));
}

/** Clear all runtime debug translation overrides. */
export function clearDebugTranslations(): void {
  debugTranslations.set({});
}

/** Return the raw flattened catalog for a locale code. */
export function getRawCatalog(code: LocaleCode): Readonly<Record<string, string>> {
  return CATALOGS[code];
}

/** Check whether a key exists in debug overrides, the given/active locale, or English fallback. */
export function hasTranslation(key: string, locale?: LocaleCode): boolean {
  const debug = debugTranslations();
  if (Object.prototype.hasOwnProperty.call(debug, key)) return true;
  const target = locale ?? currentLocale();
  if (Object.prototype.hasOwnProperty.call(CATALOGS[target], key)) return true;
  return Object.prototype.hasOwnProperty.call(CATALOGS[FALLBACK_LOCALE], key);
}

/**
 * Translate a dot-notation key reactively using ICU MessageFormat.
 * Lookup order: debug overrides -> active locale -> English fallback -> raw key.
 * When a key falls back to English, plural rules evaluate against `"en"` so English
 * plural categories resolve accurately even while a CJK/other locale is active.
 */
export function t(key: string, params?: IcuParams, localeOverride?: LocaleCode): string {
  const activeLocale = localeOverride ?? currentLocale();
  const debug = debugTranslations();

  let template: string | undefined;
  let templateLocale: LocaleCode = activeLocale;

  if (Object.prototype.hasOwnProperty.call(debug, key)) {
    template = debug[key];
  } else if (Object.prototype.hasOwnProperty.call(CATALOGS[activeLocale], key)) {
    template = CATALOGS[activeLocale][key];
  } else if (Object.prototype.hasOwnProperty.call(CATALOGS[FALLBACK_LOCALE], key)) {
    template = CATALOGS[FALLBACK_LOCALE][key];
    templateLocale = FALLBACK_LOCALE;
  } else {
    return key;
  }

  return formatIcu(template, params, templateLocale);
}
