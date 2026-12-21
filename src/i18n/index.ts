import { signal } from "nsh";
import { createTranslator, FALLBACK_LOCALE, normalizeLocale } from "./translator";
import {
  CATALOG_KEY_COUNTS,
  LOCALE_METADATA,
  RAW_CATALOG_JSON,
  SUPPORTED_LOCALES,
  type LocaleCode,
  type LocaleMetadata,
} from "./catalogs.generated";
import { formatIcu, parseIcu, selectPluralCategory, type IcuNode, type IcuParamValue, type IcuParams, type PluralCategory } from "./icu";

const debugTranslations = signal<Readonly<Record<string, string>>>({});
export const { currentLocale, getRawCatalog, setAppLocale, t } = createTranslator(
  RAW_CATALOG_JSON,
  LOCALE_METADATA,
  debugTranslations,
);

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
  normalizeLocale,
  parseIcu,
  selectPluralCategory,
};
export type { IcuNode, IcuParamValue, IcuParams, LocaleCode, LocaleMetadata, PluralCategory };

/** Type guard for the 13 OyasumiVR locale codes. */
export function isSupportedLocale(code: string): code is LocaleCode {
  return Object.prototype.hasOwnProperty.call(RAW_CATALOG_JSON, code);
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
