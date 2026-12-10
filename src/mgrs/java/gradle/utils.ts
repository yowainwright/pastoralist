export type GradleToken = { type: "string" | "word" | "symbol"; value: string };

export type GradleScript = {
  tokens: GradleToken[];
  blocks: string[][];
  pairs: Map<number, number>;
};

const GRADLE_TOKENS =
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|[A-Za-z_$][\w$]*|\d[\w.]*|\S/g;
const OPENERS: Record<string, string> = { "(": ")", "{": "}", "[": "]" };

export const tokenizeGradle = (content: string): GradleToken[] => {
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

export const parseGradleScript = (content: string): GradleScript => {
  const tokens = tokenizeGradle(content);
  const pairs = matchGradlePairs(tokens);
  const blocks = gradleBlocks(tokens, pairs);
  const script = { tokens, blocks, pairs };
  return script;
};

type PairState = { open: number[]; pairs: Array<[number, number]> };

const matchGradlePairs = (tokens: GradleToken[]): Map<number, number> => {
  const open: number[] = [];
  const matched: Array<[number, number]> = [];
  const initial: PairState = { open, pairs: matched };
  const state = tokens.reduce(pairToken, initial);
  if (state.open.length > 0) throw new Error("Unbalanced Gradle build script");
  const pairs = new Map(state.pairs);
  return pairs;
};

const pairToken = (state: PairState, token: GradleToken, index: number): PairState => {
  const delta = nestingDelta(token);
  if (delta > 0) {
    const open = state.open.concat(index);
    const { pairs } = state;
    const opened = { open, pairs };
    return opened;
  }
  if (delta === 0) return state;
  const start = state.open.at(-1);
  if (start === undefined) throw new Error("Unbalanced Gradle build script");
  const open = state.open.slice(0, -1);
  const pair: [number, number] = [start, index];
  const pairs = state.pairs.concat([pair]);
  const closed = { open, pairs };
  return closed;
};

const gradleBlocks = (tokens: GradleToken[], pairs: Map<number, number>): string[][] => {
  const closers = new Map(Array.from(pairs, ([start, end]) => [end, start]));
  const stack: string[] = [];
  const blocks: string[][] = [];
  const initial = { stack, blocks };
  const walked = tokens.reduce((state, token, index) => {
    const recorded = state.blocks.concat([state.stack]);
    const opening = isSymbol(token, "{");
    const closing = isSymbol(token, "}") && closers.has(index);
    const name = opening ? blockName(tokens, index, closers) : "";
    const opened = opening ? state.stack.concat(name) : state.stack;
    const next = closing ? opened.slice(0, -1) : opened;
    const result = { stack: next, blocks: recorded };
    return result;
  }, initial);
  const result = walked.blocks;
  return result;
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

export const isSymbol = (token: GradleToken | undefined, value: string): boolean => {
  const matches = token?.type === "symbol" && token.value === value;
  return matches;
};

export const isWord = (token: GradleToken | undefined, value: string): boolean => {
  const matches = token?.type === "word" && token.value === value;
  return matches;
};

export const callArguments = (script: GradleScript, index: number) => {
  const next = index + 1;
  const parenthesized = isSymbol(script.tokens[next], "(");
  if (parenthesized) {
    const end = script.pairs.get(next) ?? next;
    const start = next + 1;
    const range = { start, end };
    return range;
  }
  const end = commandArgumentsEnd(script.tokens, next);
  const range = { start: next, end };
  return range;
};

const commandArgumentsEnd = (tokens: GradleToken[], start: number): number => {
  const remaining = tokens.slice(start);
  const offset = remaining.findIndex((token, position) => {
    const even = position % 2 === 0;
    const expected = even ? "string" : "separator";
    const kind = isSymbol(token, ",") ? "separator" : token.type;
    const unexpected = kind !== expected;
    return unexpected;
  });
  const exhausted = offset < 0;
  const end = exhausted ? tokens.length : start + offset;
  return end;
};

export const topLevelStrings = (script: GradleScript, start: number, end: number): string[] => {
  const tokens = script.tokens.slice(start, end);
  const values: string[] = [];
  const initial = { depth: 0, values };
  const collected = tokens.reduce((state, token) => {
    const include = state.depth === 0 && token.type === "string";
    const next = include ? state.values.concat(token.value) : state.values;
    const delta = nestingDelta(token);
    const depth = state.depth + delta;
    const result = { depth, values: next };
    return result;
  }, initial);
  const strings = collected.values;
  return strings;
};

const nestingDelta = (token: GradleToken): number => {
  if (token.type !== "symbol") return 0;
  const opens = Object.hasOwn(OPENERS, token.value);
  if (opens) return 1;
  const closes = Object.values(OPENERS).includes(token.value);
  const delta = closes ? -1 : 0;
  return delta;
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
