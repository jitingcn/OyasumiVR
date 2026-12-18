export type IcuParamValue = string | number | boolean | null | undefined;
export type IcuParams = Record<string, IcuParamValue>;

export type PluralCategory = "zero" | "one" | "two" | "few" | "many" | "other";

export type IcuNode =
  | { readonly kind: "literal"; readonly value: string }
  | { readonly kind: "pound" }
  | { readonly kind: "arg"; readonly name: string }
  | { readonly kind: "format"; readonly name: string; readonly formatType: string; readonly style?: string }
  | {
      readonly kind: "plural";
      readonly name: string;
      readonly offset: number;
      readonly ordinal: boolean;
      readonly cases: Readonly<Record<string, readonly IcuNode[]>>;
    }
  | {
      readonly kind: "select";
      readonly name: string;
      readonly cases: Readonly<Record<string, readonly IcuNode[]>>;
    };

class Parser {
  private readonly input: string;
  private pos = 0;

  constructor(input: string) {
    this.input = input;
  }

  parseMessage(stopAtCloseBrace: boolean, inPlural: boolean): IcuNode[] {
    const nodes: IcuNode[] = [];
    let literal = "";

    const flushLiteral = () => {
      if (literal.length > 0) {
        nodes.push({ kind: "literal", value: literal });
        literal = "";
      }
    };

    while (this.pos < this.input.length) {
      const ch = this.input[this.pos];

      if (ch === "'") {
        const next = this.input[this.pos + 1];
        if (next === "'") {
          literal += "'";
          this.pos += 2;
          continue;
        }
        if (next === "{" || next === "}" || (inPlural && next === "#")) {
          this.pos += 1;
          literal += this.readQuoted();
          continue;
        }
        literal += "'";
        this.pos += 1;
        continue;
      }

      if (ch === "}") {
        if (stopAtCloseBrace) {
          flushLiteral();
          return nodes;
        }
        throw new SyntaxError(`Unexpected '}' at index ${this.pos}`);
      }

      if (ch === "#" && inPlural) {
        flushLiteral();
        nodes.push({ kind: "pound" });
        this.pos += 1;
        continue;
      }

      if (ch === "{") {
        flushLiteral();
        nodes.push(this.parseArgument());
        continue;
      }

      literal += ch;
      this.pos += 1;
    }

    if (stopAtCloseBrace) {
      throw new SyntaxError("Unclosed '{' in ICU message");
    }
    flushLiteral();
    return nodes;
  }

  private readQuoted(): string {
    let out = "";
    while (this.pos < this.input.length) {
      const ch = this.input[this.pos];
      if (ch === "'") {
        if (this.input[this.pos + 1] === "'") {
          out += "'";
          this.pos += 2;
          continue;
        }
        this.pos += 1;
        return out;
      }
      out += ch;
      this.pos += 1;
    }
    return out;
  }

  private skipWhitespace() {
    while (this.pos < this.input.length && /\s/.test(this.input[this.pos])) {
      this.pos += 1;
    }
  }

  private readToken(stopChars: string): string {
    const start = this.pos;
    while (this.pos < this.input.length && !stopChars.includes(this.input[this.pos])) {
      this.pos += 1;
    }
    return this.input.slice(start, this.pos).trim();
  }

  private parseArgument(): IcuNode {
    // Consume '{'
    this.pos += 1;
    this.skipWhitespace();
    const name = this.readToken(",}");
    if (!name) {
      throw new SyntaxError(`Empty argument name at index ${this.pos}`);
    }
    this.skipWhitespace();

    if (this.input[this.pos] === "}") {
      this.pos += 1;
      return { kind: "arg", name };
    }
    if (this.input[this.pos] !== ",") {
      throw new SyntaxError(`Expected ',' or '}' after argument '${name}' at index ${this.pos}`);
    }
    this.pos += 1;
    this.skipWhitespace();

    const argType = this.readToken(",}");
    this.skipWhitespace();

    if (argType === "plural" || argType === "selectordinal") {
      if (this.input[this.pos] !== ",") {
        throw new SyntaxError(`Expected ',' after '${argType}' at index ${this.pos}`);
      }
      this.pos += 1;
      return this.parsePlural(name, argType === "selectordinal");
    }

    if (argType === "select") {
      if (this.input[this.pos] !== ",") {
        throw new SyntaxError(`Expected ',' after 'select' at index ${this.pos}`);
      }
      this.pos += 1;
      return this.parseSelect(name);
    }

    let style: string | undefined;
    if (this.input[this.pos] === ",") {
      this.pos += 1;
      style = this.readToken("}");
    }
    if (this.input[this.pos] !== "}") {
      throw new SyntaxError(`Expected '}' to close '${argType}' argument at index ${this.pos}`);
    }
    this.pos += 1;
    return { kind: "format", name, formatType: argType, style };
  }

  private parsePlural(name: string, ordinal: boolean): IcuNode {
    let offset = 0;
    const cases: Record<string, readonly IcuNode[]> = {};

    this.skipWhitespace();
    if (this.input.startsWith("offset:", this.pos)) {
      this.pos += "offset:".length;
      const numStart = this.pos;
      while (this.pos < this.input.length && /[0-9]/.test(this.input[this.pos])) {
        this.pos += 1;
      }
      const parsed = Number(this.input.slice(numStart, this.pos));
      if (!Number.isFinite(parsed)) {
        throw new SyntaxError(`Invalid plural offset at index ${numStart}`);
      }
      offset = parsed;
    }

    while (this.pos < this.input.length) {
      this.skipWhitespace();
      if (this.input[this.pos] === "}") {
        this.pos += 1;
        return { kind: "plural", name, offset, ordinal, cases };
      }
      const selector = this.readSelector();
      if (!selector) {
        throw new SyntaxError(`Expected plural selector at index ${this.pos}`);
      }
      this.skipWhitespace();
      if (this.input[this.pos] !== "{") {
        throw new SyntaxError(`Expected '{' after plural selector '${selector}' at index ${this.pos}`);
      }
      this.pos += 1;
      cases[selector] = this.parseMessage(true, true);
      if (this.input[this.pos] !== "}") {
        throw new SyntaxError(`Expected '}' to close plural branch '${selector}'`);
      }
      this.pos += 1;
    }

    throw new SyntaxError(`Unclosed plural expression for '${name}'`);
  }

  private parseSelect(name: string): IcuNode {
    const cases: Record<string, readonly IcuNode[]> = {};

    while (this.pos < this.input.length) {
      this.skipWhitespace();
      if (this.input[this.pos] === "}") {
        this.pos += 1;
        return { kind: "select", name, cases };
      }
      const selector = this.readSelector();
      if (!selector) {
        throw new SyntaxError(`Expected select selector at index ${this.pos}`);
      }
      this.skipWhitespace();
      if (this.input[this.pos] !== "{") {
        throw new SyntaxError(`Expected '{' after select selector '${selector}' at index ${this.pos}`);
      }
      this.pos += 1;
      cases[selector] = this.parseMessage(true, false);
      if (this.input[this.pos] !== "}") {
        throw new SyntaxError(`Expected '}' to close select branch '${selector}'`);
      }
      this.pos += 1;
    }

    throw new SyntaxError(`Unclosed select expression for '${name}'`);
  }

  private readSelector(): string {
    const start = this.pos;
    while (this.pos < this.input.length && !/[\s{}]/.test(this.input[this.pos])) {
      this.pos += 1;
    }
    return this.input.slice(start, this.pos);
  }
}

const astCache = new Map<string, readonly IcuNode[]>();

/** Parse an ICU MessageFormat string into an AST. Throws SyntaxError on invalid syntax. */
export function parseIcu(pattern: string): readonly IcuNode[] {
  const cached = astCache.get(pattern);
  if (cached) return cached;
  const parsed = new Parser(pattern).parseMessage(false, false);
  astCache.set(pattern, parsed);
  return parsed;
}

/** Select the CLDR cardinal plural category for a locale code. */
export function selectPluralCategory(value: number, locale: string, ordinal = false): PluralCategory {
  const abs = Math.abs(value);
  const isInt = Number.isInteger(abs);
  const lang = locale.toLowerCase().split(/[-_]/)[0];

  if (ordinal) {
    if (lang === "en") {
      const mod10 = abs % 10;
      const mod100 = abs % 100;
      if (isInt && mod10 === 1 && mod100 !== 11) return "one";
      if (isInt && mod10 === 2 && mod100 !== 12) return "two";
      if (isInt && mod10 === 3 && mod100 !== 13) return "few";
      return "other";
    }
    return "other";
  }

  if (lang === "cn" || lang === "tw" || lang === "zh" || lang === "ja" || lang === "ko" || lang === "th" || lang === "id") {
    return "other";
  }

  if (lang === "fr") {
    const intPart = Math.floor(abs);
    return intPart === 0 || intPart === 1 ? "one" : "other";
  }

  if (lang === "ru" || lang === "uk") {
    if (!isInt) return "other";
    const mod10 = abs % 10;
    const mod100 = abs % 100;
    if (mod10 === 1 && mod100 !== 11) return "one";
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "few";
    if (mod10 === 0 || (mod10 >= 5 && mod10 <= 9) || (mod100 >= 11 && mod100 <= 14)) return "many";
    return "other";
  }

  // English, German, Spanish, Dutch, and default Western cardinal rule
  return abs === 1 ? "one" : "other";
}

function renderNodes(
  nodes: readonly IcuNode[],
  params: IcuParams | undefined,
  locale: string,
  pluralCount: number | undefined,
): string {
  let out = "";
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    switch (node.kind) {
      case "literal":
        out += node.value;
        break;
      case "pound":
        out += pluralCount !== undefined ? String(pluralCount) : "#";
        break;
      case "arg": {
        const val = params?.[node.name];
        out += val === undefined || val === null ? `{${node.name}}` : String(val);
        break;
      }
      case "format": {
        const val = params?.[node.name];
        if (val === undefined || val === null) {
          out += `{${node.name}}`;
        } else if (node.formatType === "number" && typeof val === "number") {
          out += node.style === "percent" ? `${Math.round(val * 100)}%` : String(val);
        } else {
          out += String(val);
        }
        break;
      }
      case "plural": {
        const raw = params?.[node.name];
        const numeric = typeof raw === "number" ? raw : Number(raw ?? 0);
        const safeNum = Number.isFinite(numeric) ? numeric : 0;
        const exactKey = `=${safeNum}`;
        const adjusted = safeNum - node.offset;
        const category = selectPluralCategory(adjusted, locale, node.ordinal);
        const branch = node.cases[exactKey] ?? node.cases[category] ?? node.cases.other;
        if (branch) {
          out += renderNodes(branch, params, locale, adjusted);
        }
        break;
      }
      case "select": {
        const raw = params?.[node.name];
        const key = raw === undefined || raw === null ? "other" : String(raw);
        const branch = node.cases[key] ?? node.cases.other;
        if (branch) {
          out += renderNodes(branch, params, locale, pluralCount);
        }
        break;
      }
    }
  }
  return out;
}

/**
 * Format an ICU MessageFormat pattern with `params` and `locale`.
 * Never throws on malformed user-supplied messages; returns `pattern` verbatim on parse error.
 */
export function formatIcu(pattern: string, params?: IcuParams, locale = "en"): string {
  if (!pattern.includes("{") && !pattern.includes("'")) {
    return pattern;
  }
  try {
    const ast = parseIcu(pattern);
    return renderNodes(ast, params, locale, undefined);
  } catch {
    return pattern;
  }
}
