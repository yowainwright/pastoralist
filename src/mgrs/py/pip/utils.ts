import { readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pythonRelativePath } from "../utils";
import { getErrorMessage } from "../../../utils";

type RequirementEntry = { requirement: string; source: string; constraint: boolean };
type ReaderContext = { root: string; stack: string[]; constraint: boolean; sources: Set<string> };
type LogicalLine = { text: string; line: number; continued: boolean };

export const readPythonRequirementFile = (
  path: string,
  root: string,
  sources = new Set<string>(),
): RequirementEntry[] => {
  const stack: string[] = [];
  const context = { root, stack, constraint: false, sources };
  const entries = readRequirementFile(path, context);
  return entries;
};

const readRequirementFile = (path: string, context: ReaderContext): RequirementEntry[] => {
  const source = pythonRelativePath(context.root, path);
  context.sources.add(source);
  const real = realpathSync(path);
  if (context.stack.includes(real)) throw new Error("Requirement include cycle");
  if (context.stack.length >= 50) throw new Error("Requirement include depth exceeds 50");
  const stack = context.stack.concat(real);
  const input = Object.assign({}, context, { stack });
  const lines = logicalLines(readFileSync(path, "utf8"));
  const entries = lines.flatMap(({ text, line }) =>
    readRequirementLine({ text, line, source, path }, input),
  );
  return entries;
};

const logicalLines = (content: string): Array<{ text: string; line: number }> => {
  const lines = content.split(/\r?\n/);
  const entries = lines.map((text, index): LogicalLine => {
    const line = index + 1;
    const entry = { text, line, continued: false };
    return entry;
  });
  const context: { previous?: LogicalLine } = {};
  entries.forEach((entry) => joinLogicalLine(entry, context));
  const result = entries.filter((entry) => !entry.continued);
  return result;
};

const joinLogicalLine = (entry: LogicalLine, context: { previous?: LogicalLine }): void => {
  const { previous } = context;
  const continued = previous && previous.text.endsWith("\\");
  if (continued) {
    previous.text = previous.text.slice(0, -1) + entry.text;
    entry.continued = true;
    return;
  }
  context.previous = entry;
};

const readRequirementLine = (
  input: { text: string; line: number; source: string; path: string },
  context: ReaderContext,
): RequirementEntry[] => {
  const text = input.text.replace(/(^|\s+)#.*$/, "").trim();
  const empty: RequirementEntry[] = [];
  if (!text) return empty;
  try {
    const entries = parseRequirementLine(text, input, context);
    return entries;
  } catch (error) {
    const message = getErrorMessage(error);
    throw new Error(`${input.source}:${input.line}: ${message}`, { cause: error });
  }
};

const parseRequirementLine = (
  text: string,
  input: { source: string; path: string },
  context: ReaderContext,
): RequirementEntry[] => {
  const included = /^(-r\s*|--requirement(?:=|\s+)|-c\s*|--constraint(?:=|\s+))(.+)$/.exec(text);
  if (included) {
    const entries = readIncludedFile(included, input.path, context);
    return entries;
  }
  validateRequirementOptions(text);
  const { source } = input;
  const { constraint } = context;
  const entry = { requirement: text, source, constraint };
  const entries = [entry];
  return entries;
};

const readIncludedFile = (
  match: RegExpExecArray,
  path: string,
  context: ReaderContext,
): RequirementEntry[] => {
  const selected = match[2].replace(/^(["'])(.*)\1$/, "$2");
  const remote = /^[a-z][a-z0-9+.-]*:/i.test(selected);
  if (remote) throw new Error("Remote requirement includes are unsupported");
  const constraint = context.constraint || /^(?:-c|--constraint)/.test(match[1]);
  const nested = Object.assign({}, context, { constraint });
  const target = resolve(dirname(path), selected);
  const entries = readRequirementFile(target, nested);
  return entries;
};

export const stripRequirementHashes = (text: string): string => {
  const requirement = text.replace(/\s+--hash(?:=|\s+)[a-z0-9]+:[a-f0-9]+/gi, "").trim();
  return requirement;
};

const validateRequirementOptions = (text: string): void => {
  const requirement = stripRequirementHashes(text);
  const unsupported = requirement.startsWith("-") || /\s--?[a-z]/i.test(requirement);
  const interpolation = requirement.includes("${");
  const unfinished = requirement.endsWith("\\");
  const invalid = unsupported || interpolation || unfinished;
  if (invalid) throw new Error("Unsupported requirement option, interpolation, or continuation");
};
