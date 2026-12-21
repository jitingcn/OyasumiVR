#!/usr/bin/env python3
"""Generate flattened TypeScript i18n catalogs from assets/i18n/*.json."""
from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Iterator
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
I18N_DIR = ROOT / "assets" / "i18n"
OUT_PATH = ROOT / "src" / "i18n" / "catalogs.generated.ts"
OVERLAY_OUT_PATH = ROOT / "crates" / "oyasumi-vr-overlay" / "ui" / OUT_PATH.name

OVERLAY_PREFIXES = (
    "overlay.",
    "notifications.turningOff",
    "sleep-detection.modals.enableForSleepDetector.sensitivity.presets.",
    "steamvr-dashboard.desktopNotice.",
)
OVERLAY_KEYS = {
    "oscAutomations.sleepingAnimations.customPreset",
    "shared.logo.tagline",
    "shared.modals.back",
    "shared.modals.cancel",
    "shutdown-automations.overlay.cancel",
    "shutdown-automations.overlay.title",
    "sleep-detection.modals.enableForSleepDetector.calibration.action",
    "sleep-detection.modals.enableForSleepDetector.calibration.title",
    "sleep-detection.modals.enableForSleepDetector.sensitivity.title",
    "sleep-detection.modals.sleepDetectorCalibration.calibrating.instruction",
}

EXPECTED_LOCALES = (
    "cn",
    "de",
    "en",
    "es",
    "fr",
    "id",
    "ja",
    "ko",
    "nl",
    "ru",
    "th",
    "tw",
    "uk",
)

LOCALE_META: dict[str, dict[str, str]] = {
    "cn": {"bcp47": "zh-CN", "nativeName": "简体中文", "englishName": "Chinese (Simplified)"},
    "de": {"bcp47": "de", "nativeName": "Deutsch", "englishName": "German"},
    "en": {"bcp47": "en", "nativeName": "English", "englishName": "English"},
    "es": {"bcp47": "es", "nativeName": "Español", "englishName": "Spanish"},
    "fr": {"bcp47": "fr", "nativeName": "Français", "englishName": "French"},
    "id": {"bcp47": "id", "nativeName": "Bahasa Indonesia", "englishName": "Indonesian"},
    "ja": {"bcp47": "ja", "nativeName": "日本語", "englishName": "Japanese"},
    "ko": {"bcp47": "ko", "nativeName": "한국어", "englishName": "Korean"},
    "nl": {"bcp47": "nl", "nativeName": "Nederlands", "englishName": "Dutch"},
    "ru": {"bcp47": "ru", "nativeName": "Русский", "englishName": "Russian"},
    "th": {"bcp47": "th", "nativeName": "ไทย", "englishName": "Thai"},
    "tw": {"bcp47": "zh-TW", "nativeName": "繁體中文", "englishName": "Chinese (Traditional)"},
    "uk": {"bcp47": "uk", "nativeName": "Українська", "englishName": "Ukrainian"},
}


def flatten_dict(node: dict[str, object], prefix: str = "") -> dict[str, str]:
    flat: dict[str, str] = {}
    for key in sorted(node.keys()):
        value = node[key]
        full_key = f"{prefix}.{key}" if prefix else key
        if isinstance(value, dict):
            flat.update(flatten_dict(value, full_key))
        elif isinstance(value, str):
            flat[full_key] = value
        else:
            raise ValueError(f"Unsupported value at '{full_key}': {type(value).__name__}")
    return flat


def read_catalogs() -> dict[str, dict[str, str]]:
    json_files = sorted(I18N_DIR.glob("*.json"))
    found_codes = tuple(path.stem for path in json_files)
    missing = [code for code in EXPECTED_LOCALES if code not in found_codes]
    if missing:
        raise RuntimeError(f"Missing locale files in {I18N_DIR}: {', '.join(missing)}")

    catalogs: dict[str, dict[str, str]] = {}
    for path in json_files:
        code = path.stem
        raw = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            raise ValueError(f"{path}: root must be a JSON object")
        catalogs[code] = flatten_dict(raw)
    return catalogs


def build_output(
    catalogs: dict[str, dict[str, str]], *, overlay: bool
) -> tuple[str, dict[str, int]]:
    key_type = []
    if overlay:
        keys = OVERLAY_KEYS | {key for key in catalogs["en"] if key.startswith(OVERLAY_PREFIXES)}
        catalogs = {
            code: {key: value for key, value in flat.items() if key in keys}
            for code, flat in catalogs.items()
        }
        key_type = [
            "export type OverlayKey = " + " | ".join(map(json.dumps, catalogs["en"])) + ";",
            "",
        ]
    found_codes = tuple(catalogs)
    counts = {code: len(flat) for code, flat in catalogs.items()}

    locales_tuple = ", ".join(json.dumps(code) for code in found_codes)
    meta_entries: list[str] = []
    for code in found_codes:
        meta = LOCALE_META.get(
            code,
            {"bcp47": code, "nativeName": code, "englishName": code},
        )
        meta_entries.append(
            f"  {json.dumps(code)}: {{ code: {json.dumps(code)}, "
            f"bcp47: {json.dumps(meta['bcp47'])}, "
            f"nativeName: {json.dumps(meta['nativeName'], ensure_ascii=False)}, "
            f"englishName: {json.dumps(meta['englishName'], ensure_ascii=False)} }},"
        )

    count_entries = [
        f"  {json.dumps(code)}: {counts[code]}," for code in found_codes
    ]

    raw_json_entries: list[str] = []
    for code in found_codes:
        compact = json.dumps(catalogs[code], ensure_ascii=False, separators=(",", ":"))
        ts_literal = (
            json.dumps(compact, ensure_ascii=False)
            .replace("\u2028", "\\u2028")
            .replace("\u2029", "\\u2029")
        )
        raw_json_entries.append(f"  {json.dumps(code)}: {ts_literal},")

    content = "\n".join(
        [
            "// Generated by scripts/sync_locales.py from assets/i18n/*.json. Do not edit by hand.",
            "",
            f"export const SUPPORTED_LOCALES = [{locales_tuple}] as const;",
            "",
            "export type LocaleCode = (typeof SUPPORTED_LOCALES)[number];",
            "",
            *key_type,
            "export interface LocaleMetadata {",
            "  readonly code: LocaleCode;",
            "  readonly bcp47: string;",
            "  readonly nativeName: string;",
            "  readonly englishName: string;",
            "}",
            "",
            "export const LOCALE_METADATA: Record<LocaleCode, LocaleMetadata> = {",
            *meta_entries,
            "};",
            "",
            "export const CATALOG_KEY_COUNTS: Record<LocaleCode, number> = {",
            *count_entries,
            "};",
            "",
            "export const RAW_CATALOG_JSON: Record<LocaleCode, string> = {",
            *raw_json_entries,
            "};",
            "",
        ]
    )
    return content, counts


def catalog_outputs() -> Iterator[tuple[Path, str, dict[str, int]]]:
    catalogs = read_catalogs()
    for path in (OUT_PATH, OVERLAY_OUT_PATH):
        content, counts = build_output(catalogs, overlay=path == OVERLAY_OUT_PATH)
        yield path, content, counts


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check",
        action="store_true",
        help="Verify desktop and overlay locale catalogs are up to date without writing.",
    )
    args = parser.parse_args(argv)

    for path, content, counts in catalog_outputs():
        if args.check:
            if not path.is_file() or path.read_text(encoding="utf-8") != content:
                print(f"{path.relative_to(ROOT)} is out of date; run scripts/sync_locales.py", file=sys.stderr)
                return 1
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content, encoding="utf-8")
        status = "Up to date" if args.check else "Generated"
        print(f"{status}: {path.relative_to(ROOT)} ({len(counts)} locales, {sum(counts.values())} entries)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
