import { createTranslator } from "../../../src/i18n/translator";
import { LOCALE_METADATA, RAW_CATALOG_JSON, type OverlayKey } from "./catalogs.generated";

export const { setAppLocale, t } = createTranslator<OverlayKey>(RAW_CATALOG_JSON, LOCALE_METADATA);
