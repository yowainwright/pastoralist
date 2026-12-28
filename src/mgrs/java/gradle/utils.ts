export type GradleToken = {
  type: "string" | "word" | "symbol";
  value: string;
  lineBreak: boolean;
  template?: boolean;
};
export type GradleCall = { name: string; start: number; end: number };

export type GradleScript = {
  tokens: GradleToken[];
  blocks: GradleCall[][];
  pairs: Map<number, number>;
};

const GRADLE_TOKENS =
  /\/\/[^\r\n]*|\/\*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|[A-Za-z_$][\w$]*|\d[\w.]*|\S/g;
const OPENERS: Record<string, string> = { "(": ")", "{": "}", "[": "]" };
const EXPRESSION_PREFIXES = new Set(["=", "?", ":", "&", "|", ">"]);
const GUARDS = new Set(["if", "else", "while", "for"]);
const PROPERTY_ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", f: "\f" };
const STRING_ESCAPES = /\\(u[0-9a-fA-F]{4}|.)/gs;
const STRING_TEMPLATE = /\\(u[0-9a-fA-F]{4}|.)|\$\{([\w.]+)\}|\$([A-Za-z_]\w*)|\$/gs;

export const parseGradleScript = (content: string, source = ""): GradleScript => {
  const kotlin = source.endsWith(".kts");
  const tokens = tokenizeGradle(content, kotlin);
  const pairs = matchGradlePairs(tokens);
  const blocks: GradleCall[][] = [];
  const script = { tokens, blocks, pairs };
  let stack: GradleCall[] = [];
  tokens.forEach((token, index) => {
    blocks[index] = stack;
    if (isWord(token, "apply")) checkApplication(script, index);
    const opening = isSymbol(token, "{");
    const closing = isSymbol(token, "}");
    if (opening) stack = stack.concat(gradleCall(script, index - 1));
    if (closing) stack = stack.slice(0, -1);
  });
  return script;
};

export const requiredArguments = (
  script: GradleScript,
  index: number,
  variables: Record<string, string> = {},
) => {
  const args = callArguments(script, index, variables);
  const failed = !args.complete || !args.values.length;
  if (failed) throw new Error(`Unresolved Gradle ${script.tokens[index].value} arguments`);
  const { values } = args;
  const empty = values.some((value) => !value.trim());
  if (empty) throw new Error(`Unresolved Gradle ${script.tokens[index].value} argument`);
  const { end } = args;
  const parenthesized = isSymbol(script.tokens[index + 1], "(");
  const next = parenthesized ? end + 1 : end;
  const result = { values, end, next };
  return result;
};

export const checkStatementEnd = (script: GradleScript, next: number) => {
  const token = script.tokens[next];
  if (isStatementEnd(token)) return;
  const quoted = token?.type === "string" && token.lineBreak;
  const invocation = quoted && isSymbol(script.tokens[next + 1], "(");
  if (!invocation) throw new Error("Unresolved Gradle expression after value");
};

export const callArguments = (
  script: GradleScript,
  index: number,
  variables: Record<string, string> = {},
) => {
  const next = index + 1;
  const parenthesized = isSymbol(script.tokens[next], "(");
  const close = parenthesized ? script.pairs.get(next) : undefined;
  const start = parenthesized ? next + 1 : next;
  const args = readArguments(script.tokens, start, variables);
  if (!args.complete) checkRemainingArguments(script, args.end, close);
  const end = close ?? args.end;
  const { values, named } = args;
  const closed = close === args.end;
  const terminated = isStatementEnd(script.tokens[end]) || isSymbol(script.tokens[end], "{");
  const consumed = parenthesized ? closed : terminated;
  const complete = args.complete && consumed;
  const result = { end, values, named, complete };
  return result;
};

export const trailingBlock = (script: GradleScript, argumentsEnd: number) => {
  const { tokens } = script;
  const closed = isSymbol(tokens[argumentsEnd], ")");
  const afterArguments = closed ? argumentsEnd + 1 : argumentsEnd;
  const block = blockRange(script, afterArguments);
  const next = block ? block.end + 1 : afterArguments;
  const chained = isSymbol(tokens[next], ".") && isWord(tokens[next + 1], "version");
  if (!chained) {
    const result = { block, next };
    return result;
  }
  const version = blockRange(script, next + 2);
  if (!version) throw new Error("Unresolved Gradle version configuration");
  const start = block?.start ?? version.start;
  const { end } = version;
  const range = { start, end };
  const afterVersion = end + 1;
  const result = { block: range, next: afterVersion };
  return result;
};

export const interpolateGradle = (
  token: GradleToken,
  variables: Record<string, string>,
): string => {
  const resolved = resolveGradleValue(token, variables);
  if (resolved === undefined) throw new Error(`Unresolved Gradle expression: ${token.value}`);
  return resolved;
};

export const resolveGradleValue = (token: GradleToken, variables: Record<string, string>) => {
  const pattern = token.template ? STRING_TEMPLATE : STRING_ESCAPES;
  let complete = true;
  const value = token.value.replace(pattern, (match, escape, braced, bare) => {
    if (escape) {
      const character = decodeStringEscape(escape);
      return character;
    }
    const name = braced ?? bare;
    const known = name && Object.hasOwn(variables, name);
    if (known) {
      const resolved = variables[name];
      return resolved;
    }
    complete = false;
    return match;
  });
  if (!complete) return undefined;
  return value;
};

export const readGradleProperties = (content: string): Record<string, string> => {
  const lines = propertyLines(content);
  const entries = lines.map((line) => {
    const match = /^((?:\\.|[^\\=: \t\f])*)[ \t\f]*[=:]?[ \t\f]*(.*)$/s.exec(line);
    if (!match) throw new Error("Invalid Gradle property");
    const key = decodeProperty(match[1]);
    const value = decodeProperty(match[2]);
    const entry = [key, value] as const;
    return entry;
  });
  const properties = Object.fromEntries(entries);
  return properties;
};

export const isGuarded = (script: GradleScript, index: number) => {
  const { tokens, pairs } = script;
  const previous = tokens[index - 1];
  const expression = previous?.type === "symbol" && EXPRESSION_PREFIXES.has(previous.value);
  if (expression) return true;
  const open = isSymbol(previous, ")") ? pairs.get(index - 1) : undefined;
  const guard = open ? tokens[open - 1] : previous;
  const guarded = guard?.type === "word" && GUARDS.has(guard.value);
  return guarded;
};

export const gradleCall = ({ tokens, pairs }: GradleScript, end: number): GradleCall => {
  const grouped = isSymbol(tokens[end], ")") || isSymbol(tokens[end], "]");
  const start = grouped ? pairs.get(end)! - 1 : end;
  const candidate = tokens[start];
  const named = candidate?.type === "word";
  const name = named ? candidate.value : "";
  const call = { name, start, end };
  return call;
};

export const isWord = (token: GradleToken | undefined, value: string): boolean => {
  const matches = token?.type === "word" && token.value === value;
  return matches;
};

export const isStatementEnd = (token: GradleToken | undefined) => {
  if (!token) return true;
  const boundary = isSymbol(token, ";") || isSymbol(token, "}");
  const statement = token.lineBreak && token.type === "word";
  const complete = boundary || statement;
  return complete;
};

export const isSymbol = (token: GradleToken | undefined, value: string): boolean => {
  const matches = token?.type === "symbol" && token.value === value;
  return matches;
};

const checkApplication = (script: GradleScript, index: number) => {
  const { tokens } = script;
  const receiver = tokens[index - 2];
  const plugins = isWord(receiver, "plugins") || isWord(receiver, "pluginManager");
  const pluginCall = plugins && isSymbol(tokens[index - 1], ".");
  if (pluginCall) return;
  const pluginBlock = script.blocks[index].at(-1)?.name === "plugins";
  if (pluginBlock) return;
  if (!appliesPlugin(script, index + 1)) throw new Error("Unsupported Gradle script application");
};

const appliesPlugin = ({ tokens, pairs }: GradleScript, index: number) => {
  const wrapped = isSymbol(tokens[index], "(");
  const start = wrapped ? index + 1 : index;
  const key = isWord(tokens[start], "plugin");
  const named = isSymbol(tokens[start + 1], ":") || isSymbol(tokens[start + 1], "=");
  const plugin = key && named;
  if (!plugin) return false;
  const end = start + 3;
  const closed = pairs.get(index) === end;
  const single = wrapped ? closed : isStatementEnd(tokens[end]);
  return single;
};

const blockRange = (script: GradleScript, opening: number) => {
  if (!isSymbol(script.tokens[opening], "{")) return undefined;
  const start = opening + 1;
  const end = script.pairs.get(opening)!;
  const range = { start, end };
  return range;
};

const checkRemainingArguments = (script: GradleScript, start: number, close?: number) => {
  const { tokens, pairs } = script;
  const end = close ?? tokens.length;
  let index = start;
  while (index < end) {
    const token = tokens[index];
    const command = close === undefined && index > start;
    const finished = command && isStatementEnd(token);
    if (finished) return;
    checkUnresolvedArgument(tokens, index, end);
    const paired = pairs.get(index) ?? index;
    if (paired < index) return;
    index = paired + 1;
  }
};

const checkUnresolvedArgument = (tokens: GradleToken[], index: number, end: number) => {
  const last = index + 1 >= end;
  if (last) return;
  const token = tokens[index];
  if (isSymbol(token, ",")) throw new Error("Unresolved Gradle argument list");
  const concatenation = isSymbol(token, "+") && hasStringSuffix(tokens, index);
  if (concatenation) throw new Error("Unresolved Gradle string concatenation");
};

const hasStringSuffix = (tokens: GradleToken[], index: number) => {
  let start = index + 1;
  while (isSymbol(tokens[start], "(")) start += 1;
  const suffix = tokens[start];
  if (suffix?.type === "string") return true;
  if (isSymbol(tokens[index - 1], "}")) return false;
  const variable = suffix?.type === "word" && !isSymbol(tokens[start + 1], "(");
  return variable;
};

const propertyLines = (content: string) => {
  const lines: string[] = [];
  const physical = content.split(/\r\n?|\n/);
  let pending = "";
  physical.forEach((raw, index) => {
    const part = raw.replace(/^[ \t\f]+/, "");
    const blankOrComment = !part || /^[#!]/.test(part);
    const ignored = !pending && blankOrComment;
    if (ignored) return;
    const slashes = /\\+$/.exec(part)?.[0].length ?? 0;
    const continued = slashes % 2 === 1;
    pending += continued ? part.slice(0, -1) : part;
    const more = continued && index + 1 < physical.length;
    if (more) return;
    lines[lines.length] = pending;
    pending = "";
  });
  return lines;
};

const decodeProperty = (text: string) => {
  const decoded = text.replace(STRING_ESCAPES, (_, escape: string) => {
    if (escape === "u") throw new Error("Invalid Gradle property Unicode escape");
    const value = decodeEscape(escape);
    return value;
  });
  return decoded;
};

const decodeStringEscape = (escape: string) => {
  if (escape === "b") return "\b";
  if (escape === "s") return " ";
  const supported = escape.length === 5 || /^[nrtf\\'"$]$/.test(escape);
  if (!supported) throw new Error("Unresolved Gradle string escape");
  const character = decodeEscape(escape);
  return character;
};

const decodeEscape = (escape: string) => {
  const unicode = escape.length === 5;
  if (unicode) {
    const code = Number.parseInt(escape.slice(1), 16);
    const character = String.fromCharCode(code);
    return character;
  }
  const value = PROPERTY_ESCAPES[escape] ?? escape;
  return value;
};

const tokenizeGradle = (content: string, kotlin: boolean): GradleToken[] => {
  const pattern = new RegExp(GRADLE_TOKENS);
  const tokens: GradleToken[] = [];
  let previousEnd = 0;
  let match = pattern.exec(content);
  while (match) {
    const [raw] = match;
    if (raw === "/*") {
      pattern.lastIndex = commentEnd(content, pattern.lastIndex, kotlin);
    } else if (!raw.startsWith("//")) {
      const lineBreak = /[\r\n]/.test(content.slice(previousEnd, match.index));
      tokens[tokens.length] = gradleToken(raw, lineBreak, kotlin);
      previousEnd = pattern.lastIndex;
    }
    match = pattern.exec(content);
  }
  return tokens;
};

const commentEnd = (content: string, start: number, kotlin: boolean) => {
  const markers = kotlin ? /\/\*|\*\//g : /\*\//g;
  markers.lastIndex = start;
  let depth = 1;
  let marker = markers.exec(content);
  while (marker) {
    const opened = marker[0] === "/*";
    const delta = opened ? 1 : -1;
    depth += delta;
    const end = markers.lastIndex;
    if (depth === 0) return end;
    marker = markers.exec(content);
  }
  throw new Error("Unclosed Gradle comment");
};

const gradleToken = (token: string, lineBreak: boolean, kotlin: boolean): GradleToken => {
  const quoted = /^["']/.test(token);
  if (quoted) {
    if (token.length < 2) throw new Error("Unclosed Gradle string");
    const value = unquoteGradle(token, kotlin);
    const template = token.startsWith('"');
    const result: GradleToken = { type: "string", value, lineBreak, template };
    return result;
  }
  const word = /^[A-Za-z_$\d]/.test(token);
  const type = word ? "word" : "symbol";
  const result: GradleToken = { type, value: token, lineBreak };
  return result;
};

const unquoteGradle = (token: string, kotlin: boolean): string => {
  const triple = token.startsWith('"""') || token.startsWith("'''");
  const width = triple ? 3 : 1;
  const body = token.slice(width, -width);
  const raw = kotlin && triple;
  const value = raw ? body.replaceAll("\\", "\\\\") : body;
  return value;
};

const matchGradlePairs = (tokens: GradleToken[]): Map<number, number> => {
  const open: number[] = [];
  const pairs = new Map<number, number>();
  tokens.forEach((token, index) => {
    const delta = nestingDelta(token);
    if (delta > 0) open[open.length] = index;
    if (delta >= 0) return;
    const start = open.at(-1);
    const invalid = start === undefined || OPENERS[tokens[start].value] !== token.value;
    if (invalid) throw new Error("Unbalanced Gradle build script");
    open.length -= 1;
    pairs.set(start, index);
    pairs.set(index, start);
  });
  const unbalanced = open.length > 0;
  if (unbalanced) throw new Error("Unbalanced Gradle build script");
  return pairs;
};

const readArguments = (tokens: GradleToken[], start: number, variables: Record<string, string>) => {
  const values: string[] = [];
  const named: Record<string, string> = Object.create(null);
  let complete = true;
  let end = start;
  while (tokens[end] && !isSymbol(tokens[end], ")")) {
    const key = argumentKey(tokens, end);
    if (key) end += 2;
    const { value, next } = readExpression(tokens, end, variables);
    complete = value !== undefined;
    if (value === undefined) break;
    if (key) named[key] = value;
    else values[values.length] = value;
    end = next;
    if (!isSymbol(tokens[end], ",")) break;
    end += 1;
  }
  const result = { end, values, named, complete };
  return result;
};

const argumentKey = (tokens: GradleToken[], index: number) => {
  const separator = tokens[index + 1];
  const named = isSymbol(separator, ":") || isSymbol(separator, "=");
  const hasKey = named && tokens[index].type === "word";
  const key = hasKey ? tokens[index].value : undefined;
  return key;
};

const readExpression = (
  tokens: GradleToken[],
  start: number,
  variables: Record<string, string>,
) => {
  let end = start;
  let value = argumentValue(tokens[end], variables);
  if (value !== undefined) end += 1;
  while (value !== undefined && isSymbol(tokens[end], "+")) {
    const next = argumentValue(tokens[end + 1], variables);
    if (next === undefined) throw new Error("Unresolved Gradle string concatenation");
    value += next;
    end += 2;
  }
  const result = { value, next: end };
  return result;
};

const argumentValue = (token: GradleToken | undefined, variables: Record<string, string>) => {
  if (!token) return undefined;
  const { type, value } = token;
  if (type === "string") {
    const resolved = interpolateGradle(token, variables);
    return resolved;
  }
  const known = type === "word" && Object.hasOwn(variables, value);
  if (!known) return undefined;
  const resolved = variables[value];
  return resolved;
};

const nestingDelta = (token: GradleToken): number => {
  if (token.type !== "symbol") return 0;
  const opens = Object.hasOwn(OPENERS, token.value);
  if (opens) return 1;
  const closes = Object.values(OPENERS).includes(token.value);
  const delta = closes ? -1 : 0;
  return delta;
};
