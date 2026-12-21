export type GradleToken = { type: "string" | "word" | "symbol"; value: string };

export type GradleScript = {
  tokens: GradleToken[];
  blocks: string[][];
  pairs: Map<number, number>;
};

const GRADLE_TOKENS =
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|[A-Za-z_$][\w$]*|\d[\w.]*|\S/g;
const OPENERS: Record<string, string> = { "(": ")", "{": "}", "[": "]" };

export const parseGradleScript = (content: string): GradleScript => {
  const tokens = tokenizeGradle(content);
  const pairs = matchGradlePairs(tokens);
  const blocks = gradleBlocks(tokens, pairs);
  const script = { tokens, blocks, pairs };
  return script;
};

export const isWord = (token: GradleToken | undefined, value: string): boolean => {
  const matches = token?.type === "word" && token.value === value;
  return matches;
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
  const end = close ?? args.end;
  const { values, named } = args;
  const result = { end, values, named };
  return result;
};

export const trailingBlock = (script: GradleScript, argumentsEnd: number) => {
  const closed = isSymbol(script.tokens[argumentsEnd], ")");
  const afterArguments = closed ? argumentsEnd + 1 : argumentsEnd;
  const opening = isSymbol(script.tokens[afterArguments], "{");
  if (!opening) return undefined;
  const end = script.pairs.get(afterArguments) ?? afterArguments;
  const start = afterArguments + 1;
  const range = { start, end };
  return range;
};

export const interpolateGradle = (value: string, variables: Record<string, string>): string => {
  const interpolated = value.replace(
    /\$\{([\w.]+)\}|\$([A-Za-z_][\w]*)/g,
    (match, braced: string | undefined, bare: string | undefined) => {
      const name = braced ?? bare ?? "";
      const resolved = variables[name] ?? match;
      return resolved;
    },
  );
  return interpolated;
};

export const readGradleProperties = (content: string): Record<string, string> => {
  const lines = content.split(/\r?\n/).map((line) => line.trim());
  const assignments = lines.filter((line) => line && !/^[#!]/.test(line));
  const entries = assignments.flatMap((line) => {
    const match = /^([^=:\s]+)\s*[=:]\s*(.*)$/.exec(line);
    const empty: Array<[string, string]> = [];
    if (!match) return empty;
    const entry: Array<[string, string]> = [[match[1], match[2].trim()]];
    return entry;
  });
  const properties = Object.fromEntries(entries);
  return properties;
};

export const isSymbol = (token: GradleToken | undefined, value: string): boolean => {
  const matches = token?.type === "symbol" && token.value === value;
  return matches;
};

const tokenizeGradle = (content: string): GradleToken[] => {
  const matches = Array.from(content.matchAll(GRADLE_TOKENS), ([token]) => token);
  const significant = matches.filter((token) => !/^\/[/*]/.test(token));
  const tokens = significant.map(gradleToken);
  return tokens;
};

const gradleToken = (token: string): GradleToken => {
  const quoted = /^["']/.test(token);
  if (quoted) {
    const value = unquoteGradle(token);
    const result: GradleToken = { type: "string", value };
    return result;
  }
  const word = /^[A-Za-z_$\d]/.test(token);
  const type = word ? "word" : "symbol";
  const result: GradleToken = { type, value: token };
  return result;
};

const unquoteGradle = (token: string): string => {
  const triple = token.startsWith('"""') || token.startsWith("'''");
  const width = triple ? 3 : 1;
  const body = token.slice(width, -width);
  const value = body.replace(/\\(.)/g, "$1");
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
  });
  if (open.length > 0) throw new Error("Unbalanced Gradle build script");
  return pairs;
};

const gradleBlocks = (tokens: GradleToken[], pairs: Map<number, number>): string[][] => {
  const closers = new Map(Array.from(pairs, ([start, end]) => [end, start]));
  let stack: string[] = [];
  const blocks: string[][] = [];
  tokens.forEach((token, index) => {
    blocks[index] = stack;
    const opening = isSymbol(token, "{");
    const closing = isSymbol(token, "}");
    if (opening) stack = stack.concat(blockName(tokens, index, closers));
    if (closing) stack = stack.slice(0, -1);
  });
  return blocks;
};

const blockName = (tokens: GradleToken[], index: number, closers: Map<number, number>): string => {
  const previous = tokens[index - 1];
  const call = isSymbol(previous, ")") && closers.has(index - 1);
  const callStart = closers.get(index - 1) ?? index;
  const nameIndex = call ? callStart - 1 : index - 1;
  const candidate = tokens[nameIndex];
  const named = candidate?.type === "word";
  const name = named ? candidate.value : "";
  return name;
};

const readArguments = (tokens: GradleToken[], start: number, variables: Record<string, string>) => {
  const values: string[] = [];
  const named: Record<string, string> = {};
  let end = start;
  while (tokens[end]) {
    const key = argumentKey(tokens, end);
    if (key) end += 2;
    const { value, next } = readExpression(tokens, end, variables);
    if (value === undefined) break;
    if (key) named[key] = value;
    else values[values.length] = value;
    end = next;
    if (!isSymbol(tokens[end], ",")) break;
    end += 1;
  }
  const result = { end, values, named };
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
    if (next === undefined) {
      value = undefined;
      break;
    }
    value += next;
    end += 2;
  }
  const result = { value, next: end };
  return result;
};

const argumentValue = (token: GradleToken | undefined, variables: Record<string, string>) => {
  if (!token) return undefined;
  const { type, value } = token;
  if (type === "string") return value;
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
