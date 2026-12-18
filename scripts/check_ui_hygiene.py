#!/usr/bin/env python3
"""Static hygiene gate for OyasumiVR NSH 0.10.0 TSX & i18n files."""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import sync_locales  # noqa: E402

TSX_ROOTS = [ROOT / "App.tsx", ROOT / "src", ROOT / "crates" / "oyasumi-vr-overlay" / "ui"]

RAW_COLOR_RE = re.compile(r"(#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\()")
PALETTE_CLASS_RE = re.compile(
    r"\b(?:bg|text|border|ring|from|to|via)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|[1-9]00|950)\b"
)
GLYPH_ICON_RE = re.compile(r"[▾▼›✕✖☰✓✔✗✘⚙🌙☀🔔🔊🔇🎮🔋🔌⚠✅❌🎯🚀]")
PROPS_DESTRUCTURE_RE = re.compile(r"export\s+(?:default\s+)?function\s+[A-Z][A-Za-z0-9_]*\s*\(\s*\{")

JS_TOKEN_RE = re.compile(
    r'"(?:\\.|[^"\\])*"'
    r"|'(?:\\.|[^'\\])*'"
    r"|`(?:\\.|[^`\\])*`"
    r"|/\*[\s\S]*?\*/"
    r"|//[^\n]*"
)
T_LITERAL_RE = re.compile(r"""(?<![.\w$])t\(\s*["']([^"'`${}\n]+)["']""")
T_TEMPLATE_RE = re.compile(r"""(?<![.\w$])t\(\s*`([A-Za-z0-9_.-]+)\$\{[^`]*\}([A-Za-z0-9_.-]*)`""")
TSTRING_PROP_RE = re.compile(
    r"""\b(?:title|message|label|string)\s*:\s*["']([A-Za-z0-9_-]+\.[A-Za-z0-9_.-]+)["']"""
)
IGNORED_FILE_EXTENSIONS = (".png", ".svg", ".jpg", ".jpeg", ".gif", ".json", ".exe", ".dll", ".ts", ".tsx", ".js", ".wav", ".ogg", ".mp3")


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


def iter_source_files() -> list[Path]:
    files: list[Path] = []
    for base in TSX_ROOTS:
        if base.is_file():
            files.append(base)
        elif base.is_dir():
            for ext in ("*.ts", "*.tsx"):
                for path in sorted(base.rglob(ext)):
                    if (
                        ".nsh" in path.parts
                        or "target" in path.parts
                        or path.name.endswith(".test.ts")
                        or path.name.endswith(".test.tsx")
                        or path.name == "catalogs.generated.ts"
                    ):
                        continue
                    files.append(path)
    return sorted(set(files))


def strip_comments_preserve_lines(source: str) -> str:
    def _replace(match: re.Match[str]) -> str:
        token = match.group(0)
        if token.startswith("//"):
            return ""
        if token.startswith("/*"):
            return "\n" * token.count("\n")
        return token

    return JS_TOKEN_RE.sub(_replace, source)


def check_locales() -> tuple[list[str], dict[str, str], set[str]]:
    errors: list[str] = []
    i18n_dir = ROOT / "assets" / "i18n"
    en_path = i18n_dir / "en.json"
    cn_path = i18n_dir / "cn.json"
    if not en_path.is_file():
        return [f"missing {en_path}"], {}, set()
    json_files = sorted(i18n_dir.glob("*.json"))
    if len(json_files) < 13:
        errors.append(f"expected >= 13 locale files in assets/i18n, found {len(json_files)}")

    en_flat: dict[str, str] = {}
    en_namespaces: set[str] = set()
    cn_flat: dict[str, str] = {}
    for path in json_files:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(data, dict) or not data:
                errors.append(f"{path.relative_to(ROOT)}: root must be non-empty object")
                continue
            if path == en_path:
                en_namespaces = set(data.keys())
                en_flat = sync_locales.flatten_dict(data)
            elif path == cn_path:
                cn_flat = sync_locales.flatten_dict(data)
        except Exception as exc:
            errors.append(f"{path.relative_to(ROOT)}: invalid JSON: {exc}")

    missing_cn = sorted(set(en_flat) - set(cn_flat))
    for key in missing_cn:
        errors.append(f"assets/i18n/cn.json: missing key '{key}' present in en.json")

    expected_catalog, _ = sync_locales.build_output()
    out_path = sync_locales.OUT_PATH
    if not out_path.is_file() or out_path.read_text(encoding="utf-8") != expected_catalog:
        errors.append(
            f"{out_path.relative_to(ROOT)}: out of date with assets/i18n/*.json (run scripts/sync_locales.py)"
        )

    return errors, en_flat, en_namespaces


def check_i18n_references(en_flat: dict[str, str], en_namespaces: set[str]) -> list[str]:
    if not en_flat:
        return []
    errors: list[str] = []
    en_keys = list(en_flat.keys())
    for path in iter_source_files():
        rel = path.relative_to(ROOT)
        stripped_src = strip_comments_preserve_lines(path.read_text(encoding="utf-8"))
        for match in T_LITERAL_RE.finditer(stripped_src):
            key = match.group(1)
            if key not in en_flat:
                lineno = stripped_src.count("\n", 0, match.start()) + 1
                errors.append(f"{rel}:{lineno}: i18n key '{key}' does not exist in assets/i18n/en.json")
        for match in T_TEMPLATE_RE.finditer(stripped_src):
            prefix, suffix = match.group(1), match.group(2)
            if not any(k.startswith(prefix) and k.endswith(suffix) for k in en_keys):
                lineno = stripped_src.count("\n", 0, match.start()) + 1
                errors.append(
                    f"{rel}:{lineno}: i18n template prefix '{prefix}' / suffix '{suffix}' matches no key in assets/i18n/en.json"
                )
        for match in TSTRING_PROP_RE.finditer(stripped_src):
            key = match.group(1)
            if key.lower().endswith(IGNORED_FILE_EXTENSIONS):
                continue
            root_ns = key.split(".", 1)[0]
            if root_ns in en_namespaces and key not in en_flat:
                lineno = stripped_src.count("\n", 0, match.start()) + 1
                errors.append(
                    f"{rel}:{lineno}: TString key '{key}' does not exist in assets/i18n/en.json"
                )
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
    locale_errors, en_flat, en_namespaces = check_locales()
    errors = locale_errors + check_i18n_references(en_flat, en_namespaces) + check_tsx()
    if errors:
        for err in errors[:50]:
            print(f"ERROR: {err}", file=sys.stderr)
        print(f"Total hygiene errors: {len(errors)}", file=sys.stderr)
        return 1
    print(
        f"UI hygiene OK ({len(iter_tsx_files())} TSX files, {len(iter_source_files())} TS/TSX i18n-checked files, {len(list((ROOT / 'assets/i18n').glob('*.json')))} locales)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
