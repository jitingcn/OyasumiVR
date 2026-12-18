import { signal } from "nsh";
import { setLocale as setNshLocale } from "nsh/i18n";
import {
  CATALOG_KEY_COUNTS,
  LOCALE_METADATA,
  RAW_CATALOG_JSON,
  SUPPORTED_LOCALES,
  type LocaleCode,
  type LocaleMetadata,
} from "./catalogs.generated";
import { formatIcu, parseIcu, selectPluralCategory, type IcuNode, type IcuParamValue, type IcuParams, type PluralCategory } from "./icu";

const FALLBACK_LOCALE: LocaleCode = "en";

const parsedCatalogCache = new Map<LocaleCode, Readonly<Record<string, string>>>();

/** Return the raw flattened catalog for a locale code (parsed lazily on first access). */
export function getRawCatalog(code: LocaleCode): Readonly<Record<string, string>> {
  const cached = parsedCatalogCache.get(code);
  if (cached) return cached;
  const raw = RAW_CATALOG_JSON[code];
  const parsed = raw ? (JSON.parse(raw) as Record<string, string>) : {};
  parsedCatalogCache.set(code, parsed);
  return parsed;
}

/** Lazy per-locale catalog proxy preserving `CATALOGS[code]` access without eager startup parsing. */
export const CATALOGS: Record<LocaleCode, Record<string, string>> = new Proxy(
  {} as Record<LocaleCode, Record<string, string>>,
  {
    get(_target, prop) {
      if (typeof prop === "string" && Object.prototype.hasOwnProperty.call(RAW_CATALOG_JSON, prop)) {
        return getRawCatalog(prop as LocaleCode);
      }
      return undefined;
    },
    has(_target, prop) {
      return typeof prop === "string" && Object.prototype.hasOwnProperty.call(RAW_CATALOG_JSON, prop);
    },
    ownKeys() {
      return [...SUPPORTED_LOCALES];
    },
    getOwnPropertyDescriptor(_target, prop) {
      if (typeof prop === "string" && Object.prototype.hasOwnProperty.call(RAW_CATALOG_JSON, prop)) {
        return {
          enumerable: true,
          configurable: true,
          value: getRawCatalog(prop as LocaleCode),
        };
      }
      return undefined;
    },
  },
);

export {
  CATALOG_KEY_COUNTS,
  LOCALE_METADATA,
  SUPPORTED_LOCALES,
  formatIcu,
  parseIcu,
  selectPluralCategory,
};
export type { IcuNode, IcuParamValue, IcuParams, LocaleCode, LocaleMetadata, PluralCategory };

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
  return Object.prototype.hasOwnProperty.call(RAW_CATALOG_JSON, code);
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
  for (const cachedCode of Array.from(parsedCatalogCache.keys())) {
    if (cachedCode !== FALLBACK_LOCALE && cachedCode !== normalized) {
      parsedCatalogCache.delete(cachedCode);
    }
  }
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

/** Check whether a key exists in debug overrides, the given/active locale, or English fallback. */
export function hasTranslation(key: string, locale?: LocaleCode): boolean {
  const debug = debugTranslations();
  if (Object.prototype.hasOwnProperty.call(debug, key)) return true;
  const target = locale ?? currentLocale();
  if (Object.prototype.hasOwnProperty.call(getRawCatalog(target), key)) return true;
  if (target === FALLBACK_LOCALE) return false;
  return Object.prototype.hasOwnProperty.call(getRawCatalog(FALLBACK_LOCALE), key);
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
  } else {
    const activeCatalog = getRawCatalog(activeLocale);
    if (Object.prototype.hasOwnProperty.call(activeCatalog, key)) {
      template = activeCatalog[key];
    } else if (activeLocale !== FALLBACK_LOCALE) {
      const fallbackCatalog = getRawCatalog(FALLBACK_LOCALE);
      if (Object.prototype.hasOwnProperty.call(fallbackCatalog, key)) {
        template = fallbackCatalog[key];
        templateLocale = FALLBACK_LOCALE;
      } else {
        return key;
      }
    } else {
      return key;
    }
  }

  return formatIcu(template, params, templateLocale);
}
