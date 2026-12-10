import type {
  StarlarkCall,
  StarlarkList,
  StarlarkLoader,
  StarlarkModule,
  StarlarkParser,
  StarlarkStatement,
  StarlarkToken,
  StarlarkValue,
} from "./types";

export type * from "./types";

const STARLARK_TOKENS =
  /(#[^\n]*)|(\\\r?\n)|((?:[rR][bB]?|[bB][rR]?)?(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'))|([A-Za-z_]\w*)|(\d[\w.]*)|(\r?\n)|([ \t\f\r]+)|(\*\*=?|\/\/=?|->|[=!<>+\-*/%&|^]=|[()[\]{},:.;=<>+\-*/%&|^~@!])/g;
const OPENING = new Set(["(", "[", "{"]);
const CLOSING = new Set([")", "]", "}"]);
const TERMINATORS = new Set([",", ")", "]", "}", ":", "=", ";"]);
const CONSTANTS: Record<string, StarlarkValue> = { True: true, False: false, None: null };
const KEYWORDS = new Set(["not", "lambda", "if", "else", "for", "in", "and", "or"]);
const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", "\n": "" };

export const UNKNOWN: StarlarkValue = { kind: "unknown" };

export const tokenizeStarlark = (content: string): StarlarkToken[] => {
  const matches = Array.from(content.matchAll(STARLARK_TOKENS));
  const covered = matches.reduce((offset, match) => {
    const contiguous = match.index === offset;
    if (!contiguous) throw new Error("Unsupported Starlark syntax");
    const next = offset + match[0].length;
    return next;
  }, 0);
  if (covered !== content.length) throw new Error("Unsupported Starlark syntax");
  const tokens = matches.flatMap((match) => starlarkToken(match, content));
  return tokens;
};

const starlarkToken = (match: RegExpExecArray, content: string): StarlarkToken[] => {
  const [, comment, continuation, string, name, number, newline, , op] = match;
  const ignored = comment ?? continuation ?? match[7];
  const none: StarlarkToken[] = [];
  if (ignored !== undefined) return none;
  const column = match.index - (content.lastIndexOf("\n", match.index - 1) + 1);
  const kinds: Array<[StarlarkToken["type"], string | undefined]> = [
    ["string", string && decodeStarlarkString(string)],
    ["name", name],
    ["number", number],
    ["newline", newline],
    ["op", op],
  ];
  const [type, found] = kinds.find(([, candidate]) => candidate !== undefined) ?? ["op", ""];
  const value = found ?? "";
  const token: StarlarkToken = { type, value, column };
  const tokens = [token];
  return tokens;
};

const decodeStarlarkString = (literal: string): string => {
  const prefix = /^[rRbB]*/.exec(literal)?.[0] ?? "";
  const raw = /r/i.test(prefix);
  const quoted = literal.slice(prefix.length);
  const triple = /^("""|''')/.test(quoted);
  const width = triple ? 3 : 1;
  const body = quoted.slice(width, -width);
  if (raw) return body;
  const decoded = body.replace(/\\(?:x([0-9a-f]{2})|u([0-9a-f]{4})|([\s\S]))/gi, decodeEscape);
  return decoded;
};

const decodeEscape = (_match: string, hex?: string, unicode?: string, other?: string) => {
  const code = hex ?? unicode;
  if (code) {
    const character = String.fromCodePoint(parseInt(code, 16));
    return character;
  }
  const character = other ?? "";
  const escaped = ESCAPES[character] ?? character;
  return escaped;
};

type SplitState = { depth: number; current: StarlarkToken[]; statements: StarlarkStatement[] };

export const splitStatements = (tokens: StarlarkToken[]): StarlarkStatement[] => {
  const current: StarlarkToken[] = [];
  const statements: StarlarkStatement[] = [];
  const initial: SplitState = { depth: 0, current, statements };
  const state = tokens.reduce(splitToken, initial);
  const result = closeStatement(state.statements, state.current);
  return result;
};

const splitToken = (state: SplitState, token: StarlarkToken): SplitState => {
  const delta = bracketDelta(token);
  const depth = Math.max(state.depth + delta, 0);
  const newline = token.type === "newline";
  const separator = newline || isOp(token, ";");
  const boundary = separator && state.depth === 0;
  if (boundary) {
    const statements = closeStatement(state.statements, state.current);
    const current: StarlarkToken[] = [];
    const reset = { depth, current, statements };
    return reset;
  }
  const current = newline ? state.current : state.current.concat(token);
  const { statements } = state;
  const next = { depth, current, statements };
  return next;
};

const closeStatement = (statements: StarlarkStatement[], tokens: StarlarkToken[]) => {
  if (tokens.length === 0) return statements;
  const [{ column: indent }] = tokens;
  const statement = { indent, tokens };
  const result = statements.concat(statement);
  return result;
};

const bracketDelta = (token: StarlarkToken): number => {
  if (token.type !== "op") return 0;
  if (OPENING.has(token.value)) return 1;
  const delta = CLOSING.has(token.value) ? -1 : 0;
  return delta;
};

export const isOp = (token: StarlarkToken | undefined, value: string): boolean => {
  const matches = token?.type === "op" && token.value === value;
  return matches;
};

const peek = (parser: StarlarkParser, offset = 0): StarlarkToken | undefined => {
  const token = parser.tokens[parser.position + offset];
  return token;
};

const advance = (parser: StarlarkParser): StarlarkToken | undefined => {
  const token = parser.tokens[parser.position];
  parser.position += 1;
  return token;
};

const isTerminator = (token: StarlarkToken | undefined): boolean => {
  if (!token) return true;
  const terminator = token.type === "op" && TERMINATORS.has(token.value);
  return terminator;
};

export const parseExpression = (parser: StarlarkParser): StarlarkValue => {
  const value = parseSum(parser);
  const terminated = isTerminator(peek(parser));
  if (terminated) return value;
  skipExpression(parser);
  return UNKNOWN;
};

const skipExpression = (parser: StarlarkParser): void => {
  const state = { depth: 0 };
  const stop = () => {
    const token = peek(parser);
    const outer = state.depth === 0 && isTerminator(token);
    const finished = outer || !token;
    return finished;
  };
  while (!stop()) {
    const token = advance(parser)!;
    state.depth += bracketDelta(token);
  }
};

const parseSum = (parser: StarlarkParser): StarlarkValue => {
  const first = parsePostfix(parser);
  const value = continueSum(parser, first);
  return value;
};

const continueSum = (parser: StarlarkParser, left: StarlarkValue): StarlarkValue => {
  const operator = peek(parser);
  const binary = isOp(operator, "+") || isOp(operator, "%");
  if (!binary) return left;
  advance(parser);
  const right = parsePostfix(parser);
  const combined = combineValues(operator!.value, left, right);
  const value = continueSum(parser, combined);
  return value;
};

const combineValues = (operator: string, left: StarlarkValue, right: StarlarkValue) => {
  const strings = typeof left === "string" && typeof right === "string";
  const concatenated = strings && operator === "+";
  if (concatenated) {
    const value = (left as string) + (right as string);
    return value;
  }
  const lists = isList(left) && isList(right) && operator === "+";
  if (lists) {
    const items = (left as StarlarkList).items.concat((right as StarlarkList).items);
    const value: StarlarkValue = { kind: "list", items };
    return value;
  }
  const formatted = operator === "%" && typeof left === "string";
  const value = formatted ? formatString(left as string, right) : UNKNOWN;
  return value;
};

const formatString = (template: string, argument: StarlarkValue): StarlarkValue => {
  const values = isList(argument) ? (argument as StarlarkList).items : [argument];
  const primitive = values.every((value) => ["string", "number"].includes(typeof value));
  if (!primitive) return UNKNOWN;
  const state = { index: 0 };
  const formatted = template.replace(/%([sdr%])/g, (_match, directive: string) => {
    if (directive === "%") return "%";
    const value = String(values[state.index]);
    state.index += 1;
    return value;
  });
  return formatted;
};

export const isList = (value: StarlarkValue | undefined): value is StarlarkList => {
  const list = typeof value === "object" && value?.kind === "list";
  const matches = Boolean(list);
  return matches;
};

const parsePostfix = (parser: StarlarkParser): StarlarkValue => {
  const token = peek(parser);
  const reference = token?.type === "name" && !KEYWORDS.has(token.value);
  const value = reference ? parseReference(parser) : parseAtom(parser);
  const indexed = isOp(peek(parser), "[") || isOp(peek(parser), ".");
  if (!indexed) return value;
  skipExpression(parser);
  return UNKNOWN;
};

const parseReference = (parser: StarlarkParser): StarlarkValue => {
  const base = advance(parser)!.value;
  const path = readAttributePath(parser);
  const called = isOp(peek(parser), "(");
  if (called) {
    const call = parseCall(parser, base, path);
    return call;
  }
  const local = path.length === 0;
  if (!local) return UNKNOWN;
  const constant = Object.hasOwn(CONSTANTS, base);
  if (constant) {
    const value = CONSTANTS[base];
    return value;
  }
  const resolved = parser.globals[base] ?? UNKNOWN;
  return resolved;
};

const readAttributePath = (parser: StarlarkParser): string[] => {
  const attribute = isOp(peek(parser), ".") && peek(parser, 1)?.type === "name";
  const empty: string[] = [];
  if (!attribute) return empty;
  advance(parser);
  const name = advance(parser)!.value;
  const rest = readAttributePath(parser);
  const path = [name].concat(rest);
  return path;
};

const parseCall = (parser: StarlarkParser, base: string, path: string[]): StarlarkCall => {
  const { args, kwargs } = parseArguments(parser);
  const target = parser.globals[base];
  const call: StarlarkCall = { kind: "call", base, target, path, args, kwargs };
  return call;
};

const parseArguments = (parser: StarlarkParser) => {
  advance(parser);
  const args: StarlarkValue[] = [];
  const kwargs: Record<string, StarlarkValue> = {};
  const done = () => isOp(peek(parser), ")") || !peek(parser);
  while (!done()) {
    readArgument(parser, args, kwargs);
    if (isOp(peek(parser), ",")) advance(parser);
  }
  advance(parser);
  const result = { args, kwargs };
  return result;
};

const readArgument = (
  parser: StarlarkParser,
  args: StarlarkValue[],
  kwargs: Record<string, StarlarkValue>,
): void => {
  const token = peek(parser);
  const keyword = token?.type === "name" && isOp(peek(parser, 1), "=");
  const starred = isOp(token, "*") || isOp(token, "**");
  if (keyword) {
    parser.position += 2;
    kwargs[token.value] = parseExpression(parser);
    return;
  }
  if (starred) advance(parser);
  const value = parseExpression(parser);
  const positional = starred ? UNKNOWN : value;
  args[args.length] = positional;
};

const parseAtom = (parser: StarlarkParser): StarlarkValue => {
  const token = peek(parser);
  const parsers: Record<string, (current: StarlarkParser) => StarlarkValue> = {
    string: parseStrings,
    number: parseNumber,
  };
  const typed = token ? parsers[token.type] : undefined;
  if (typed) {
    const value = typed(parser);
    return value;
  }
  const operator = token?.type === "op";
  const bracket = operator ? BRACKET_PARSERS[token.value] : undefined;
  if (bracket) {
    const value = bracket(parser);
    return value;
  }
  skipExpression(parser);
  return UNKNOWN;
};

const parseStrings = (parser: StarlarkParser): StarlarkValue => {
  const state = { value: "" };
  while (peek(parser)?.type === "string") {
    state.value += advance(parser)!.value;
  }
  const { value } = state;
  return value;
};

const parseNumber = (parser: StarlarkParser): StarlarkValue => {
  const parsed = Number(advance(parser)!.value);
  const value = Number.isNaN(parsed) ? UNKNOWN : parsed;
  return value;
};

const parseSequence = (parser: StarlarkParser, close: string): StarlarkValue[] => {
  advance(parser);
  const items: StarlarkValue[] = [];
  const done = () => isOp(peek(parser), close) || !peek(parser);
  while (!done()) {
    items[items.length] = parseExpression(parser);
    const separated = isOp(peek(parser), ",") || isOp(peek(parser), ":");
    if (separated) advance(parser);
  }
  advance(parser);
  return items;
};

const parseList = (parser: StarlarkParser): StarlarkValue => {
  const items = parseSequence(parser, "]");
  const list: StarlarkValue = { kind: "list", items };
  return list;
};

const parseParenthesized = (parser: StarlarkParser): StarlarkValue => {
  const items = parseSequence(parser, ")");
  const beforeClose = parser.tokens[parser.position - 2];
  const trailingComma = isOp(beforeClose, ",");
  const tuple = trailingComma || items.length !== 1;
  const empty = isOp(beforeClose, "(");
  const sequence = tuple || empty;
  if (sequence) {
    const list: StarlarkValue = { kind: "list", items };
    return list;
  }
  const [value] = items;
  return value;
};

const parseDict = (parser: StarlarkParser): StarlarkValue => {
  const items = parseSequence(parser, "}");
  const pairs = items.flatMap((item, index) => {
    const even = index % 2 === 0;
    const key = even ? item : undefined;
    const valid = typeof key === "string";
    const none: Array<[string, StarlarkValue]> = [];
    if (!valid) return none;
    const entry: Array<[string, StarlarkValue]> = [[key, items[index + 1] ?? UNKNOWN]];
    return entry;
  });
  const entries = Object.fromEntries(pairs);
  const dict: StarlarkValue = { kind: "dict", entries };
  return dict;
};

const BRACKET_PARSERS: Record<string, (parser: StarlarkParser) => StarlarkValue> = {
  "[": parseList,
  "(": parseParenthesized,
  "{": parseDict,
};

export const parseStarlark = (content: string, loader: StarlarkLoader): StarlarkModule => {
  const statements = splitStatements(tokenizeStarlark(content));
  const globals: Record<string, StarlarkValue> = {};
  const topLevel = statements.filter((statement) => statement.indent === 0);
  topLevel.forEach((statement) => evaluateTopLevel(statement, globals, loader));
  const calls = collectCalls(statements, globals);
  const module = { calls, globals };
  return module;
};

const evaluateTopLevel = (
  statement: StarlarkStatement,
  globals: Record<string, StarlarkValue>,
  loader: StarlarkLoader,
): void => {
  const [first, second] = statement.tokens;
  const load = first?.value === "load" && isOp(second, "(");
  if (load) {
    bindLoad(statement, globals, loader);
    return;
  }
  assignStatement(statement, globals, globals);
};

const assignStatement = (
  statement: StarlarkStatement,
  scope: Record<string, StarlarkValue>,
  globals: Record<string, StarlarkValue>,
): void => {
  const [first, second] = statement.tokens;
  const assignment = first?.type === "name" && (isOp(second, "=") || isOp(second, "+="));
  if (!assignment) return;
  const tokens = statement.tokens.slice(2);
  const parser = { tokens, position: 0, globals };
  const value = parseExpression(parser);
  const augmented = isOp(second, "+=");
  const previous = scope[first.value] ?? UNKNOWN;
  scope[first.value] = augmented ? combineValues("+", previous, value) : value;
};

const bindLoad = (
  statement: StarlarkStatement,
  globals: Record<string, StarlarkValue>,
  loader: StarlarkLoader,
): void => {
  const { tokens } = statement;
  const parser = { tokens, position: 0, globals };
  const call = parsePostfix(parser) as StarlarkCall;
  const [label, ...symbols] = call.args;
  if (typeof label !== "string") throw new Error("Unsupported Starlark load label");
  const exports = loader(label);
  const named = symbols.filter((symbol): symbol is string => typeof symbol === "string");
  const aliases = Object.entries(call.kwargs).filter(([, symbol]) => typeof symbol === "string");
  const bindings = named.map((name) => [name, name]).concat(aliases as Array<[string, string]>);
  bindings.forEach(([local, name]) => {
    const symbol: StarlarkValue = { kind: "symbol", label, name };
    globals[local] = exports[name] ?? symbol;
  });
};

const collectCalls = (
  statements: StarlarkStatement[],
  globals: Record<string, StarlarkValue>,
): StarlarkCall[] => {
  const locals: Record<string, StarlarkValue> = {};
  const state = { locals };
  const found: StarlarkCall[][] = [];
  statements.forEach((statement) => {
    const nested = statement.indent > 0;
    if (!nested) state.locals = {};
    const scope = Object.assign({}, globals, state.locals);
    if (nested) assignStatement(statement, state.locals, scope);
    found[found.length] = statementCall(statement, scope);
  });
  const calls = found.flat();
  return calls;
};

const statementCall = (
  statement: StarlarkStatement,
  globals: Record<string, StarlarkValue>,
): StarlarkCall[] => {
  const [first] = statement.tokens;
  const none: StarlarkCall[] = [];
  const candidate = first?.type === "name" && !KEYWORDS.has(first.value);
  if (!candidate) return none;
  const { tokens } = statement;
  const parser = { tokens, position: 0, globals };
  const value = parseExpression(parser);
  const complete = parser.position === statement.tokens.length;
  const call = typeof value === "object" && value?.kind === "call";
  const found = complete && call && value.base !== "load";
  if (!found) return none;
  const calls = [value as StarlarkCall];
  return calls;
};
