import { parseIcu, type IcuNode, type IcuParams } from "../../i18n";

export interface TranslationValidationIssue {
  readonly id: string;
  readonly key: string;
  readonly message: string;
}

export interface TranslationValidationResult {
  readonly status: "empty" | "valid" | "invalid";
  readonly entries: Readonly<Record<string, string>>;
  readonly keyCount: number;
  readonly issues: readonly TranslationValidationIssue[];
}

const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function collectAndValidateEntries(
  source: Record<string, unknown>,
  prefix: string,
  entries: Record<string, string>,
  issues: TranslationValidationIssue[],
): void {
  for (const [rawKey, value] of Object.entries(source)) {
    const trimmedKey = rawKey.trim();
    if (!trimmedKey) {
      const keyPath = prefix || "$";
      issues.push({
        id: `${issues.length}:${keyPath}`,
        key: keyPath,
        message: "Translation key must not be empty.",
      });
      continue;
    }
    const fullKey = prefix ? `${prefix}.${trimmedKey}` : trimmedKey;
    if (typeof value === "string") {
      entries[fullKey] = value;
      const icuError = validateIcuMessage(value);
      if (icuError !== null) {
        issues.push({ id: `${issues.length}:${fullKey}`, key: fullKey, message: icuError });
      }
    } else if (isPlainObject(value)) {
      collectAndValidateEntries(value, fullKey, entries, issues);
    } else {
      issues.push({
        id: `${issues.length}:${fullKey}`,
        key: fullKey,
        message: "Value must be a string or nested object.",
      });
    }
  }
}

/** Validates an ICU MessageFormat pattern and returns an error string when malformed. */
export function validateIcuMessage(pattern: string): string | null {
  if (!pattern.includes("{") && !pattern.includes("}") && !pattern.includes("'")) {
    return null;
  }
  try {
    parseIcu(pattern);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Parses and validates a flat or nested JSON translation catalog including ICU syntax. */
export function validateTranslationCatalog(rawJson: string): TranslationValidationResult {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return { status: "empty", entries: {}, keyCount: 0, issues: [] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    return {
      status: "invalid",
      entries: {},
      keyCount: 0,
      issues: [
        {
          id: "0:$",
          key: "$",
          message: error instanceof Error ? error.message : "Invalid JSON syntax.",
        },
      ],
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      status: "invalid",
      entries: {},
      keyCount: 0,
      issues: [{ id: "0:$", key: "$", message: "Root JSON value must be an object." }],
    };
  }

  const entries: Record<string, string> = {};
  const issues: TranslationValidationIssue[] = [];
  collectAndValidateEntries(parsed, "", entries, issues);

  const keyCount = Object.keys(entries).length;
  if (keyCount === 0 && issues.length === 0) {
    issues.push({
      id: "0:$",
      key: "$",
      message: "Catalog must contain at least one translation string.",
    });
  }

  return {
    status: issues.length === 0 ? "valid" : "invalid",
    entries,
    keyCount,
    issues,
  };
}

/** Converts flat dot-notation keys into a sorted nested JSON object for export. */
export function unflattenTranslations(flat: Readonly<Record<string, string>>): Record<string, unknown> {
  const keys = Object.keys(flat)
    .filter((key) => flat[key].trim().length > 0)
    .sort((a, b) => a.localeCompare(b));

  const root: Record<string, unknown> = {};
  for (const key of keys) {
    const segments = key.split(".");
    if (segments.some((segment) => !segment || FORBIDDEN_SEGMENTS.has(segment))) {
      continue;
    }
    let cursor = root;
    for (let i = 0; i < segments.length; i += 1) {
      const segment = segments[i];
      if (i === segments.length - 1) {
        cursor[segment] = flat[key];
      } else {
        const existing = cursor[segment];
        if (isPlainObject(existing)) {
          cursor = existing;
        } else {
          const next: Record<string, unknown> = {};
          cursor[segment] = next;
          cursor = next;
        }
      }
    }
  }
  return root;
}

/** Serializes flat translation entries into indented nested JSON matching `assets/i18n/*.json`. */
export function serializeNestedTranslations(flat: Readonly<Record<string, string>>): string {
  return JSON.stringify(unflattenTranslations(flat), null, 2);
}

function collectSampleParams(
  nodes: readonly IcuNode[],
  countSample: number,
  params: IcuParams,
): void {
  for (const node of nodes) {
    switch (node.kind) {
      case "arg":
        if (params[node.name] === undefined) {
          params[node.name] = node.name === "count" ? countSample : node.name;
        }
        break;
      case "format":
        if (params[node.name] === undefined) {
          if (node.formatType === "number") {
            params[node.name] = node.style === "percent" ? 0.5 : countSample;
          } else {
            params[node.name] = node.name;
          }
        }
        break;
      case "plural":
        params[node.name] = countSample;
        for (const branch of Object.values(node.cases)) {
          collectSampleParams(branch, countSample, params);
        }
        break;
      case "select": {
        const keys = Object.keys(node.cases);
        const preferred = keys.find((candidate) => candidate !== "other") ?? "other";
        if (params[node.name] === undefined) {
          params[node.name] = preferred;
        }
        for (const branch of Object.values(node.cases)) {
          collectSampleParams(branch, countSample, params);
        }
        break;
      }
      case "literal":
      case "pound":
        break;
    }
  }
}

/** Extracts representative ICU parameters so translators can preview formatted output live. */
export function buildSampleIcuParams(pattern: string, countSample = 2): IcuParams {
  if (!pattern.includes("{")) {
    return {};
  }
  try {
    const ast = parseIcu(pattern);
    const params: IcuParams = {};
    collectSampleParams(ast, countSample, params);
    return params;
  } catch {
    return {};
  }
}

/** Returns true when an ICU pattern contains a plural or selectordinal branch. */
export function hasPluralExpression(pattern: string): boolean {
  if (!pattern.includes("{")) return false;
  try {
    const stack: IcuNode[] = [...parseIcu(pattern)];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node) continue;
      if (node.kind === "plural") return true;
      if (node.kind === "select") {
        for (const branch of Object.values(node.cases)) {
          stack.push(...branch);
        }
      }
    }
  } catch {
    return false;
  }
  return false;
}
