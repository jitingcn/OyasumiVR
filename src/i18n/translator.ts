import { signal } from "nsh";
import { setLocale as setNshLocale } from "nsh/i18n";
import type { LocaleCode, LocaleMetadata } from "./catalogs.generated";
import { formatIcu, type IcuParams } from "./icu";

export const FALLBACK_LOCALE: LocaleCode = "en";
type Catalog = Readonly<Record<string, string>>;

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

/** Normalize a locale code or BCP-47 tag (e.g. "zh-CN", "ja-JP") to a supported locale. */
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

export function createTranslator<Key extends string = string>(
  rawCatalogs: Record<LocaleCode, string>,
  metadata: Record<LocaleCode, LocaleMetadata>,
  debugTranslations?: () => Catalog,
) {
  const currentLocale = signal<LocaleCode>(FALLBACK_LOCALE);
  const parsedCatalogCache = new Map<LocaleCode, Catalog>();

  function getRawCatalog(code: LocaleCode): Catalog {
    const cached = parsedCatalogCache.get(code);
    if (cached) return cached;
    const raw = rawCatalogs[code];
    const parsed = raw ? (JSON.parse(raw) as Catalog) : {};
    parsedCatalogCache.set(code, parsed);
    return parsed;
  }

  function setAppLocale(code: string): LocaleCode {
    const normalized = normalizeLocale(code);
    for (const cachedCode of parsedCatalogCache.keys()) {
      if (cachedCode !== FALLBACK_LOCALE && cachedCode !== normalized) {
        parsedCatalogCache.delete(cachedCode);
      }
    }
    currentLocale.set(normalized);
    try {
      setNshLocale(metadata[normalized].bcp47);
    } catch {
      // Non-UI unit test contexts may not have a mounted surface to update.
    }
    return normalized;
  }

  function t(key: Key, params?: IcuParams, localeOverride?: LocaleCode): string {
    const activeLocale = localeOverride ?? currentLocale();
    const debug = debugTranslations?.();
    if (debug && Object.prototype.hasOwnProperty.call(debug, key)) {
      return formatIcu(debug[key], params, activeLocale);
    }
    const active = getRawCatalog(activeLocale);
    if (Object.prototype.hasOwnProperty.call(active, key)) {
      return formatIcu(active[key], params, activeLocale);
    }
    if (activeLocale !== FALLBACK_LOCALE) {
      const fallback = getRawCatalog(FALLBACK_LOCALE);
      if (Object.prototype.hasOwnProperty.call(fallback, key)) {
        return formatIcu(fallback[key], params, FALLBACK_LOCALE);
      }
    }
    return key;
  }

  return { currentLocale, getRawCatalog, setAppLocale, t };
}
