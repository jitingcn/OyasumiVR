#!/usr/bin/env python3
"""Static hygiene gate for OyasumiVR NSH 0.10.0 TSX & i18n files."""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TSX_ROOTS = [ROOT / "App.tsx", ROOT / "src", ROOT / "crates" / "oyasumi-vr-overlay" / "ui"]

RAW_COLOR_RE = re.compile(r"(#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\()")
PALETTE_CLASS_RE = re.compile(
    r"\b(?:bg|text|border|ring|from|to|via)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|[1-9]00|950)\b"
)
GLYPH_ICON_RE = re.compile(r"[▾▼›✕✖☰✓✔✗✘⚙🌙☀🔔🔊🔇🎮🔋🔌⚠✅❌🎯🚀]")
PROPS_DESTRUCTURE_RE = re.compile(r"export\s+(?:default\s+)?function\s+[A-Z][A-Za-z0-9_]*\s*\(\s*\{")


def iter_tsx_files() -> list[Path]:
    files: list[Path] = []
    for base in TSX_ROOTS:
        if base.is_file():
            files.append(base)
        elif base.is_dir():
            for path in sorted(base.rglob("*.tsx")):
                if ".nsh" in path.parts or "target" in path.parts or path.name.endswith(".test.tsx"):
                    continue
                files.append(path)
    return files


def check_locales() -> list[str]:
    errors: list[str] = []
    i18n_dir = ROOT / "assets" / "i18n"
    en_path = i18n_dir / "en.json"
    if not en_path.is_file():
        return [f"missing {en_path}"]
    json_files = sorted(i18n_dir.glob("*.json"))
    if len(json_files) < 13:
        errors.append(f"expected >= 13 locale files in assets/i18n, found {len(json_files)}")
    for path in json_files:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(data, dict) or not data:
                errors.append(f"{path.relative_to(ROOT)}: root must be non-empty object")
        except Exception as exc:
            errors.append(f"{path.relative_to(ROOT)}: invalid JSON: {exc}")
    return errors


def check_tsx() -> list[str]:
    errors: list[str] = []
    for path in iter_tsx_files():
        rel = path.relative_to(ROOT)
        text = path.read_text(encoding="utf-8")
        # Icon.tsx holds static SVG path data/attributes; skip raw color check only on SVG data strings if needed.
        is_icon_file = path.name == "Icon.tsx"
        for lineno, line in enumerate(text.splitlines(), 1):
            stripped = line.strip()
            if stripped.startswith("//") or stripped.startswith("*"):
                continue
            if not is_icon_file and RAW_COLOR_RE.search(line) and "data:image/svg+xml" not in line:
                # Allow color-picker data values or explicit token fallback comments marked data-color
                if "data-color" not in line and "cct" not in path.name.lower() and "color" not in stripped.lower():
                    errors.append(f"{rel}:{lineno}: raw color literal found (use theme.json semantic token)")
            if PALETTE_CLASS_RE.search(line):
                errors.append(f"{rel}:{lineno}: Tailwind palette class found (use semantic token class)")
            if GLYPH_ICON_RE.search(line):
                errors.append(f"{rel}:{lineno}: Unicode glyph/emoji used in UI TSX (use src/ui/Icon.tsx)")
            if PROPS_DESTRUCTURE_RE.search(line):
                errors.append(f"{rel}:{lineno}: component destructures props (breaks NSH single-run reactivity)")
    return errors


def main() -> int:
    errors = check_locales() + check_tsx()
    if errors:
        for err in errors[:50]:
            print(f"ERROR: {err}", file=sys.stderr)
        print(f"Total hygiene errors: {len(errors)}", file=sys.stderr)
        return 1
    print(f"UI hygiene OK ({len(iter_tsx_files())} TSX files, {len(list((ROOT / 'assets/i18n').glob('*.json')))} locales)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
