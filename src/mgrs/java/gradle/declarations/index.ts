import type { MavenDeclaration } from "../../../types";
import { mavenDependencyKey } from "../../maven";
import {
  callArguments,
  continuesExpression,
  interpolateGradle,
  isSymbol,
  isWord,
  parseGradleScript,
  requiredArguments,
  trailingBlock,
  type GradleScript,
} from "../utils";

type GradleCoordinate = { name: string; version: string; classifier?: string; extension?: string };
type GradleContext = { script: GradleScript; variables: Record<string, string>; source: string };
type GradleFinding = { declarations: MavenDeclaration[]; dependencies: Array<[string, string]> };
type GradleRecord = { kind: MavenDeclaration["kind"]; value: string; qualifier?: string };
type GradleHandler = (context: GradleContext, index: number) => GradleFinding;

const NO_DECLARATIONS: MavenDeclaration[] = [];
const NO_DEPENDENCIES: Array<[string, string]> = [];
const OVERRIDE: MavenDeclaration["kind"] = "override";
const CONSTRAINT: MavenDeclaration["kind"] = "constraint";
const EMPTY_FINDING: GradleFinding = {
  declarations: NO_DECLARATIONS,
  dependencies: NO_DEPENDENCIES,
};
const PLATFORM_SCOPES: Record<string, string> = {
  platform: "platform",
  enforcedPlatform: "enforced-platform",
};
const DEPENDENCY_BLOCKS = new Set(["dependencies", "constraints"]);
const VARIABLE_KEYWORDS = new Set(["def", "val", "var"]);
const COORDINATE_NOTATION = /^[^:\s]+:[^:\s]+/;

const GRADLE_HANDLERS: Record<string, GradleHandler> = {
  force: forceFinding,
  platform: platformFinding,
  enforcedPlatform: platformFinding,
  substitute: substituteFinding,
};

export const readGradleBuild = (
  content: string,
  source: string,
  inherited: Record<string, string>,
) => {
  const script = parseGradleScript(content);
  const { extensions, locals } = gradleVariables(script);
  const variables = Object.assign({}, inherited, extensions, locals);
  const context = { script, variables, source };
  const findings = script.tokens.map((_token, index) => gradleFinding(context, index));
  const declarations = findings.flatMap((finding) => finding.declarations);
  const dependencies = Object.fromEntries(findings.flatMap((finding) => finding.dependencies));
  const result = { declarations, dependencies, extensions };
  return result;
};

const gradleVariables = (script: GradleScript) => {
  const { tokens, blocks } = script;
  const locals: Record<string, string> = Object.create(null);
  const extensions: Record<string, string> = Object.create(null);
  tokens.forEach((token, index) => {
    const value = tokens[index + 2];
    const named = token.type === "word" && value?.type === "string";
    const assigned = named && isSymbol(tokens[index + 1], "=");
    if (!assigned) return;
    const declared = VARIABLE_KEYWORDS.has(tokens[index - 1]?.value);
    const shared = isExtension(script, index);
    if (continuesExpression(tokens[index + 3])) return;
    const local = declared && !blocks[index].length;
    if (local) locals[token.value] = value.value;
    else if (shared) extensions[token.value] = value.value;
  });
  const result = { extensions, locals };
  return result;
};

const isExtension = (script: GradleScript, index: number) => {
  const { tokens, blocks } = script;
  const extension = isSymbol(tokens[index - 1], ".") && isWord(tokens[index - 2], "ext");
  const extBlock = blocks[index].at(-1) === "ext";
  const shared = extension || extBlock;
  return shared;
};

const gradleFinding = (context: GradleContext, index: number): GradleFinding => {
  const token = context.script.tokens[index];
  const word = token.type === "word";
  const known = word && Object.hasOwn(GRADLE_HANDLERS, token.value);
  const handler = known ? GRADLE_HANDLERS[token.value] : undefined;
  const run = handler ?? dependencyFinding;
  const finding = run(context, index);
  if (finding === EMPTY_FINDING) return finding;
  const scopes = context.script.blocks[index];
  const shared = scopes.some((scope) => ["allprojects", "subprojects", "project"].includes(scope));
  if (shared) throw new Error("Unsupported Gradle cross-project declaration");
  return finding;
};

function forceFinding(context: GradleContext, index: number): GradleFinding {
  const { script, variables } = context;
  const qualified = isWord(script.tokens[index - 2], "resolutionStrategy");
  const inStrategy = script.blocks[index].includes("resolutionStrategy");
  const assignment = isSymbol(script.tokens[index + 1], "=");
  const applies = (qualified || inStrategy) && !assignment;
  if (!applies) return EMPTY_FINDING;
  const { values } = requiredArguments(script, index, variables);
  const declarations = values.map((notation) => {
    const coordinate = gradleCoordinate(notation, variables);
    const { version: value } = coordinate;
    const record = { kind: OVERRIDE, value };
    const declaration = gradleDeclaration(context, coordinate, record);
    return declaration;
  });
  const finding = declarationFinding(declarations);
  return finding;
}

function platformFinding(context: GradleContext, index: number): GradleFinding {
  const { script, variables } = context;
  const inDependencies = script.blocks[index].includes("dependencies");
  if (!inDependencies) return EMPTY_FINDING;
  const { values } = requiredArguments(script, index, variables);
  const [notation] = values;
  const coordinate = gradleCoordinate(notation, variables);
  const qualifier = PLATFORM_SCOPES[script.tokens[index].value];
  const { version: value } = coordinate;
  const record = { kind: CONSTRAINT, value, qualifier };
  const declaration = gradleDeclaration(context, coordinate, record);
  const finding = declarationFinding([declaration]);
  return finding;
}

function substituteFinding(context: GradleContext, index: number): GradleFinding {
  const { script } = context;
  if (!script.blocks[index].includes("dependencySubstitution")) return EMPTY_FINDING;
  const requested = substitutionSelector(context, index);
  const dot = isSymbol(script.tokens[requested.end], ".");
  const next = dot ? requested.end + 1 : requested.end;
  const method = script.tokens[next];
  const separator = isWord(method, "using") || isWord(method, "with");
  if (!separator) throw new Error("Unresolved Gradle substitution");
  const replacement = substitutionSelector(context, next);
  const value = `${replacement.target}:${replacement.value}`;
  const coordinate = substitutionCoordinate(requested, context.variables);
  const declaration = gradleDeclaration(context, coordinate, { kind: "source", value });
  const finding = declarationFinding([declaration]);
  return finding;
}

const substitutionCoordinate = (
  requested: { target: string; value: string },
  variables: Record<string, string>,
) => {
  const { target, value } = requested;
  if (target === "project") {
    const name = `project:${value}`;
    const project = { name, version: "" };
    return project;
  }
  const coordinate = gradleCoordinate(value, variables);
  return coordinate;
};

const substitutionSelector = (context: GradleContext, index: number) => {
  const { script, variables } = context;
  const wrapped = isSymbol(script.tokens[index + 1], "(");
  const start = wrapped ? index + 2 : index + 1;
  const selector = script.tokens[start];
  const known = isWord(selector, "project") || isWord(selector, "module");
  if (!known) throw new Error("Unresolved Gradle selector");
  const args = requiredArguments(script, start, variables);
  const close = wrapped ? script.pairs.get(index + 1) : args.end;
  const extra = wrapped && close !== args.end + 1;
  const incomplete = !close || extra;
  if (incomplete) throw new Error("Unresolved Gradle substitution");
  const { value: target } = selector;
  const [value] = args.values;
  const end = close + 1;
  const result = { target, value, end };
  return result;
};

const declarationFinding = (declarations: MavenDeclaration[]): GradleFinding => {
  const finding = Object.assign({}, EMPTY_FINDING, { declarations });
  return finding;
};

const dependencyFinding = (context: GradleContext, index: number): GradleFinding => {
  const { script } = context;
  const block = script.blocks[index].at(-1) ?? "";
  if (!dependencyStatement(script, index, block)) return EMPTY_FINDING;
  const { values, named, end, complete } = callArguments(script, index, context.variables);
  const notation = dependencyNotation(values, named);
  const constraint = block === "constraints" && !isWord(script.tokens[index], "because");
  const configured = end > index + 1 && trailingBlock(script, end);
  const tracked = constraint || notation || configured;
  const unresolved = tracked && !complete;
  if (unresolved) throw new Error(`Unresolved Gradle dependency at ${script.tokens[index].value}`);
  if (!notation) return EMPTY_FINDING;
  const coordinate = gradleCoordinate(notation, context.variables);
  const strict = strictVersion(context, coordinate, end);
  const finding = dependencyDeclarations(context, coordinate, strict, block);
  return finding;
};

const dependencyStatement = (script: GradleScript, index: number, block: string) => {
  const { tokens } = script;
  const token = tokens[index];
  const statement = token.type === "word" && DEPENDENCY_BLOCKS.has(block);
  if (!statement) return false;
  if (isWord(token, "constraints")) return false;
  if (isSymbol(tokens[index + 1], ":")) return false;
  const previous = tokens[index - 1];
  const continued =
    previous?.type === "symbol" && [".", ",", "(", ":", "=", "+"].includes(previous.value);
  const start = !continued;
  return start;
};

const dependencyNotation = (values: string[], named: Record<string, string>) => {
  const coordinate = values.find((value) => COORDINATE_NOTATION.test(value));
  if (coordinate) return coordinate;
  const complete = named.group && named.name;
  if (!complete) return undefined;
  const version = named.version ?? "";
  const classifier = named.classifier ? `:${named.classifier}` : "";
  const extension = named.ext ? `@${named.ext}` : "";
  const notation = `${named.group}:${named.name}:${version}${classifier}${extension}`;
  return notation;
};

const strictVersion = (
  context: GradleContext,
  coordinate: GradleCoordinate,
  argumentsEnd: number,
): string | undefined => {
  const separator = coordinate.version.indexOf("!!");
  if (separator > 0) {
    const version = coordinate.version.slice(0, separator);
    return version;
  }
  const block = trailingBlock(context.script, argumentsEnd);
  if (!block) return undefined;
  const strictly = blockStrictly(context, block.start, block.end);
  if (strictly) return strictly;
  const forced = blockForced(context.script, block.start, block.end);
  const hasVersion = forced && coordinate.version !== "";
  if (!hasVersion) return undefined;
  const { version } = coordinate;
  return version;
};

const blockStrictly = (context: GradleContext, start: number, end: number) => {
  const { script } = context;
  const offset = script.tokens.slice(start, end).findIndex((token) => isWord(token, "strictly"));
  if (offset < 0) return undefined;
  const { values } = requiredArguments(script, start + offset, context.variables);
  const [version] = values;
  return version;
};

const blockForced = (script: GradleScript, start: number, end: number): boolean => {
  const tokens = script.tokens.slice(start, end);
  const forced = tokens.some((token, offset) => {
    const flag = isWord(token, "force") || isWord(token, "isForce");
    const assignment = isSymbol(tokens[offset + 1], "=");
    const valueOffset = assignment ? offset + 2 : offset + 1;
    const enabled = flag && isWord(tokens[valueOffset], "true");
    return enabled;
  });
  return forced;
};

const dependencyDeclarations = (
  context: GradleContext,
  coordinate: GradleCoordinate,
  strict: string | undefined,
  block: string,
): GradleFinding => {
  const version = strict || coordinate.version || "*";
  const key = mavenDependencyKey(coordinate.name, artifactScope(coordinate));
  const dependency: [string, string] = [key, version];
  const direct = block === "dependencies";
  const dependencies = direct ? [dependency] : NO_DEPENDENCIES;
  const tracked = strict || !direct;
  const kind = strict ? "override" : "constraint";
  const value = strict ?? coordinate.version;
  const declarations = tracked
    ? [gradleDeclaration(context, coordinate, { kind, value })]
    : NO_DECLARATIONS;
  const finding = { declarations, dependencies };
  return finding;
};

const gradleCoordinate = (
  notation: string,
  variables: Record<string, string>,
): GradleCoordinate => {
  const resolved = interpolateGradle(notation.trim(), variables);
  const [body, extension] = resolved.split("@");
  const [group, artifact, version = "", classifier] = body.split(":");
  const invalid = !group || !artifact;
  if (invalid) throw new Error(`Unsupported Gradle dependency notation: ${notation}`);
  const name = `${group}:${artifact}`;
  const coordinate: GradleCoordinate = { name, version, classifier, extension };
  return coordinate;
};

const gradleDeclaration = (
  context: GradleContext,
  coordinate: GradleCoordinate,
  record: GradleRecord,
): MavenDeclaration => {
  const { name } = coordinate;
  const { kind, value } = record;
  if (!value) throw new Error(`Unresolved Gradle version for ${name}`);
  const { source } = context;
  const scope = artifactScope(coordinate, record.qualifier);
  const declaration: MavenDeclaration = { name, value, kind, source, scope, ecosystem: "Maven" };
  return declaration;
};

const artifactScope = (coordinate: GradleCoordinate, qualifier?: string) => {
  const { extension, classifier } = coordinate;
  const packaging = extension && `packaging=${extension}`;
  const classified = classifier && `classifier=${classifier}`;
  const scope = [qualifier, packaging, classified].filter(Boolean).join("; ");
  return scope;
};
