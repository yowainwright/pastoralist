import type { MavenDeclaration } from "../../../types";
import { mavenDependencyKey } from "../../maven";
import {
  callArguments,
  checkStatementEnd,
  interpolateGradle,
  isGuarded,
  isStatementEnd,
  isSymbol,
  isWord,
  parseGradleScript,
  requiredArguments,
  resolveGradleValue,
  trailingBlock,
  type GradleScript,
} from "../utils";
import {
  checkExtensionAssignment,
  checkReceiver,
  checkUnconditional,
  gradleQualifier,
} from "./utils";

type GradleCoordinate = { name: string; version: string; classifier?: string; extension?: string };
type GradleContext = {
  script: GradleScript;
  variables: Record<string, string>;
  extensions: Record<string, string>;
  locals: Set<string>;
  source: string;
};
type GradleDependency = { key: string; scopedKey: string; version: string };
type DependencyVersion = { value: string; override: boolean };
type DependencyConfiguration = { start: number; end: number; force: boolean | undefined };
type DependencyTarget = { qualifier: string; direct: boolean };
type GradleFinding = { declarations: MavenDeclaration[]; dependencies: GradleDependency[] };
type GradleRecord = { kind: MavenDeclaration["kind"]; value: string; qualifier?: string };
type GradleHandler = (context: GradleContext, index: number) => GradleFinding;

const NO_DECLARATIONS: MavenDeclaration[] = [];
const NO_DEPENDENCIES: GradleDependency[] = [];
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
const FORCE_FLAGS = new Set(["force", "isForce", "setForce"]);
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
  const script = parseGradleScript(content, source);
  const extensions: Record<string, string> = Object.assign(Object.create(null), inherited);
  const variables: Record<string, string> = Object.assign(Object.create(null), inherited);
  const locals = new Set<string>();
  const context = { script, variables, extensions, locals, source };
  const findings = script.tokens.map((_token, index) => gradleFinding(context, index));
  const { declarations, dependencies: direct } = combineFindings(findings);
  const requestedVersions = new Map<string, string[]>();
  const dependencies = collectVersions(direct, "key", requestedVersions);
  const scoped = collectVersions(direct, "scopedKey", requestedVersions);
  const result = { declarations, dependencies, scoped, extensions, requestedVersions };
  return result;
};

const collectVersions = (
  direct: GradleDependency[],
  field: "key" | "scopedKey",
  requestedVersions: Map<string, string[]>,
) => {
  const grouped = new Map<string, Set<string>>();
  direct.forEach(({ [field]: key, version }) => {
    const versions = grouped.get(key) ?? new Set<string>();
    versions.add(version);
    grouped.set(key, versions);
  });
  const dependencies: Record<string, string> = {};
  grouped.forEach((versions, key) => {
    const sorted = Array.from(versions).toSorted();
    dependencies[key] = sorted.join(", ");
    requestedVersions.set(key, sorted);
  });
  return dependencies;
};

const gradleFinding = (context: GradleContext, index: number): GradleFinding => {
  const { tokens, blocks } = context.script;
  const token = tokens[index];
  const scopes = blocks[index];
  const quoted = token.type === "string" && isSymbol(tokens[index + 1], "(");
  const callable = quoted || token.type === "word";
  if (!callable) return EMPTY_FINDING;
  const buildscript = scopes.some(({ name }) => name === "buildscript");
  if (!buildscript) checkUnsupportedChanges(context.script, index);
  if (isAssignment(context.script, index)) {
    assignVariable(context, index);
    return EMPTY_FINDING;
  }
  if (buildscript) return EMPTY_FINDING;
  const known = !quoted && Object.hasOwn(GRADLE_HANDLERS, token.value);
  const handler = known ? GRADLE_HANDLERS[token.value] : dependencyFinding;
  const finding = handler(context, index);
  return finding;
};

const checkUnsupportedChanges = (script: GradleScript, index: number) => {
  const token = script.tokens[index];
  const version = isWord(token, "setVersion") || isWord(token, "version");
  const setterCall = version && isDependencyVersionSetter(script, index);
  if (setterCall) throw new Error("Unsupported Gradle dependency version setter");
  const setter = isWord(token, "setForcedModules");
  const assigned = isWord(token, "forcedModules") && isAssignment(script, index);
  const replaced = setter || assigned;
  if (!replaced) return;
  if (inResolutionStrategy(script, index))
    throw new Error("Unsupported Gradle forcedModules replacement");
};

const isDependencyVersionSetter = (script: GradleScript, index: number) => {
  if (!inDependencyConfiguration(script, index)) return false;
  const next = script.tokens[index + 1];
  const call = isSymbol(next, "(") || next?.type === "string";
  const command = next?.type === "word" && !next.lineBreak;
  const changed = call || command || isAssignment(script, index);
  return changed;
};

const inDependencyConfiguration = (script: GradleScript, index: number) => {
  const { blocks, tokens } = script;
  const scopes = blocks[index];
  const direct = DEPENDENCY_BLOCKS.has(scopes.at(-1)?.name ?? "");
  if (direct) {
    const chained = isSymbol(tokens[index - 1], ".");
    return chained;
  }
  const nested = scopes.some(
    ({ name, start }) => DEPENDENCY_BLOCKS.has(name) || addReceiver(script, start),
  );
  return nested;
};

const isAssignment = ({ tokens }: GradleScript, index: number) => {
  const next = tokens[index + 1];
  if (next?.type !== "symbol") return false;
  const previous = tokens[index - 1];
  const argument = isSymbol(previous, "(") || isSymbol(previous, ",");
  if (argument) return false;
  const equals = isSymbol(tokens[index + 2], "=");
  const simple = next.value === "=" && !equals;
  const compound = equals && ["+", "-", "*", "/"].includes(next.value);
  const assigned = simple || compound;
  return assigned;
};

const assignVariable = (context: GradleContext, index: number) => {
  const { script, variables, extensions, locals } = context;
  const { value: name } = script.tokens[index];
  const scope = assignmentScope(context, index);
  if (!scope) return;
  if (scope === "extension") checkExtensionAssignment(script, index);
  const value = assignmentValue(context, index);
  if (scope === "extension") {
    setVariable(extensions, name, value);
    if (locals.has(name)) return;
  } else {
    locals.add(name);
  }
  setVariable(variables, name, value);
};

const assignmentScope = (context: GradleContext, index: number) => {
  const { tokens, blocks } = context.script;
  const scopes = blocks[index];
  const previous = tokens[index - 1];
  if (isSymbol(previous, ".")) {
    if (isWord(tokens[index - 2], "ext")) return "extension";
    return undefined;
  }
  if (scopes.at(-1)?.name === "ext") return "extension";
  const buildscript = scopes.some(({ name }) => name === "buildscript");
  if (buildscript) return undefined;
  const { value: name } = tokens[index];
  const local = VARIABLE_KEYWORDS.has(previous?.value) || context.locals.has(name);
  if (local) return "local";
  if (Object.hasOwn(context.extensions, name)) return "extension";
  return undefined;
};

const assignmentValue = (context: GradleContext, index: number) => {
  const { tokens, blocks } = context.script;
  const scopes = blocks[index];
  const nested = scopes.some(({ name }) => name !== "ext" && name !== "buildscript");
  const start = isSymbol(tokens[index - 1], ".") ? index - 2 : index;
  if (isGuarded(context.script, start)) return undefined;
  const token = tokens[index + 2];
  const literal = token?.type === "string" && isStatementEnd(tokens[index + 3]);
  const supported = !nested && literal;
  if (!supported) return undefined;
  const value = resolveGradleValue(token, context.variables);
  return value;
};

const setVariable = (target: Record<string, string>, name: string, value?: string) => {
  if (value === undefined) delete target[name];
  else target[name] = value;
};

function forceFinding(context: GradleContext, index: number): GradleFinding {
  const { script, variables } = context;
  if (!inResolutionStrategy(script, index)) return EMPTY_FINDING;
  const qualifier = gradleQualifier(script, index);
  const { values, next } = requiredArguments(script, index, variables);
  checkStatementEnd(script, next);
  const declarations = values.map((notation) => {
    const coordinate = gradleCoordinate(notation);
    const { version: value } = coordinate;
    const record = { kind: OVERRIDE, value, qualifier };
    const declaration = gradleDeclaration(context, coordinate, record);
    return declaration;
  });
  const finding = declarationFinding(declarations);
  return finding;
}

const inResolutionStrategy = (script: GradleScript, index: number) => {
  const qualified = isWord(script.tokens[index - 2], "resolutionStrategy");
  const inStrategy = script.blocks[index].some(({ name }) => name === "resolutionStrategy");
  const applies = qualified || inStrategy;
  return applies;
};

function platformFinding(context: GradleContext, index: number): GradleFinding {
  const { script, variables } = context;
  const inDependencies = script.blocks[index].some(({ name }) => name === "dependencies");
  if (!inDependencies) return EMPTY_FINDING;
  const target = platformTarget(context, index);
  const { values, end } = requiredArguments(script, index, variables);
  if (values.length !== 1) throw new Error("Unresolved Gradle platform arguments");
  const [notation] = values;
  const coordinate = gradleCoordinate(notation);
  const platform = PLATFORM_SCOPES[script.tokens[index].value];
  const qualifier = `${target.qualifier}; ${platform}`;
  const { value } = dependencyVersion(context, coordinate.version, end);
  const record = { kind: CONSTRAINT, value, qualifier };
  const declaration = gradleDeclaration(context, coordinate, record);
  const finding = declarationFinding([declaration]);
  return finding;
}

const platformTarget = (context: GradleContext, index: number) => {
  const { script, variables } = context;
  const { tokens } = script;
  const second = isSymbol(tokens[index - 1], ",");
  const first = second ? index - 2 : index;
  const wrapped = isSymbol(tokens[first - 1], "(");
  const method = wrapped ? first - 2 : first - 1;
  const add = isWord(tokens[method], "add");
  const callable = tokens[method]?.type === "word" || tokens[method]?.type === "string";
  const supported = callable && second === add;
  if (!supported) throw new Error("Unsupported Gradle platform configuration");
  const args = add ? callArguments(script, method, variables) : undefined;
  const target = dependencyTarget(context, method, args?.values);
  return target;
};

function substituteFinding(context: GradleContext, index: number): GradleFinding {
  const { script } = context;
  const substitution = script.blocks[index].some(({ name }) => name === "dependencySubstitution");
  if (!substitution) return EMPTY_FINDING;
  const configuration = gradleQualifier(script, index);
  const requested = substitutionSelector(context, index);
  const dot = isSymbol(script.tokens[requested.end], ".");
  const next = dot ? requested.end + 1 : requested.end;
  const method = script.tokens[next];
  const separator = isWord(method, "using") || isWord(method, "with");
  if (!separator) throw new Error("Unresolved Gradle substitution");
  const replacement = substitutionSelector(context, next);
  const value = `${replacement.target}:${replacement.value}`;
  const coordinate = substitutionCoordinate(requested);
  const version = coordinate.version && `requestedVersion=${coordinate.version}`;
  const qualifier = [configuration, version].filter(Boolean).join("; ");
  const declaration = gradleDeclaration(context, coordinate, { kind: "source", value, qualifier });
  const finding = declarationFinding([declaration]);
  return finding;
}

const substitutionCoordinate = (requested: { target: string; value: string }) => {
  const { target, value } = requested;
  if (target === "project") {
    const name = `project:${value}`;
    const project = { name, version: "" };
    return project;
  }
  const coordinate = gradleCoordinate(value);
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
  const receiver = addReceiver(script, index);
  const dependency = receiver || dependencyStatement(script, index);
  if (!dependency) return EMPTY_FINDING;
  const { values, notations, end } = dependencyArguments(context, index, receiver);
  if (!notations.length) return EMPTY_FINDING;
  const target = dependencyTarget(context, index, values, receiver);
  const findings = notations.map((notation) => {
    const coordinate = gradleCoordinate(notation);
    const version = dependencyVersion(context, coordinate.version, end);
    const finding = dependencyDeclarations(context, coordinate, version, target);
    return finding;
  });
  const finding = combineFindings(findings);
  return finding;
};

const addReceiver = (script: GradleScript, index: number) => {
  const { tokens, blocks } = script;
  const qualified = isWord(tokens[index], "add") && isSymbol(tokens[index - 1], ".");
  if (!qualified) return undefined;
  const receiver = tokens[index - 2];
  const constraint = isWord(receiver, "constraints");
  const chained = constraint && isSymbol(tokens[index - 3], ".");
  const start = chained ? index - 4 : index - 2;
  const inDependencies = blocks[index].at(-1)?.name === "dependencies";
  const local = constraint && !chained && inDependencies;
  const supported = local || isWord(tokens[start], "dependencies");
  if (!supported) return undefined;
  checkReceiver(script, start);
  const { value } = receiver;
  return value;
};

const dependencyArguments = (context: GradleContext, index: number, receiver?: string) => {
  const { script, variables } = context;
  const { values, named, end, complete } = callArguments(script, index, variables);
  const add = isWord(script.tokens[index], "add");
  const argumentsList = add ? values.slice(1) : values;
  const notations = dependencyNotations(argumentsList, named);
  const single = complete && notations.length === 1;
  const invalid = receiver && !single;
  if (invalid) throw new Error("Unresolved Gradle add arguments");
  if (!complete) checkIncompleteDependency(script, index, end, notations.length);
  const args = { values, notations, end };
  return args;
};

const combineFindings = (findings: GradleFinding[]): GradleFinding => {
  const declarations = findings.flatMap((finding) => finding.declarations);
  const dependencies = findings.flatMap((finding) => finding.dependencies);
  const result = { declarations, dependencies };
  return result;
};

const dependencyTarget = (
  context: GradleContext,
  index: number,
  values: string[] = [],
  scope = context.script.blocks[index].at(-1)?.name,
): DependencyTarget => {
  const { script } = context;
  gradleQualifier(script, index);
  const token = script.tokens[index];
  const quoted = token.type === "string";
  const name = quoted ? interpolateGradle(token, context.variables) : token.value;
  const configuration = isWord(token, "add") ? values[0] : name;
  if (!configuration) throw new Error("Unresolved Gradle dependency configuration");
  const qualifier = `configuration=${configuration}`;
  const direct = scope === "dependencies";
  const target = { qualifier, direct };
  return target;
};

const checkIncompleteDependency = (
  script: GradleScript,
  index: number,
  end: number,
  count: number,
) => {
  const block = script.blocks[index].at(-1)?.name;
  const constraint = block === "constraints" && !isWord(script.tokens[index], "because");
  const hasArguments = end > index + 1;
  const tracked = constraint || count || (hasArguments && dependencyConfiguration(script, end));
  if (tracked) throw new Error(`Unresolved Gradle dependency at ${script.tokens[index].value}`);
};

const dependencyStatement = (script: GradleScript, index: number) => {
  const { tokens } = script;
  const block = script.blocks[index].at(-1)?.name ?? "";
  const token = tokens[index];
  if (!DEPENDENCY_BLOCKS.has(block)) return false;
  if (isWord(token, "constraints")) return false;
  if (isSymbol(tokens[index + 1], ":")) return false;
  const previous = tokens[index - 1];
  const continued =
    previous?.type === "symbol" && [".", ",", "(", ":", "=", "+"].includes(previous.value);
  const start = !continued;
  return start;
};

const dependencyNotations = (values: string[], named: Record<string, string>) => {
  const coordinates = values.filter((value) => COORDINATE_NOTATION.test(value));
  const partial = coordinates.length > 0 && coordinates.length !== values.length;
  if (partial) throw new Error("Unresolved Gradle dependency list");
  const complete = named.group && named.name;
  if (!complete) return coordinates;
  if (coordinates.length) throw new Error("Unresolved Gradle mixed dependency notation");
  const version = named.version ?? "";
  const classifier = named.classifier ? `:${named.classifier}` : "";
  const extension = named.ext ? `@${named.ext}` : "";
  const notation = `${named.group}:${named.name}:${version}${classifier}${extension}`;
  const notations = [notation];
  return notations;
};

const dependencyVersion = (
  context: GradleContext,
  version: string,
  argumentsEnd: number,
): DependencyVersion => {
  const separator = version.indexOf("!!");
  const strict = separator > 0;
  const value = strict ? version.slice(0, separator) : version;
  const initial = { value, override: strict };
  const configuration = dependencyConfiguration(context.script, argumentsEnd);
  if (!configuration) return initial;
  const effective = dependencyRules(context, configuration, initial);
  return effective;
};

const dependencyConfiguration = (script: GradleScript, argumentsEnd: number) => {
  const { block, next } = trailingBlock(script, argumentsEnd);
  const force = chainedForce(script, next);
  const empty = !block && force === undefined;
  if (empty) return undefined;
  const start = block?.start ?? next;
  const end = block?.end ?? next;
  const configuration = { start, end, force };
  return configuration;
};

const chainedForce = (script: GradleScript, next: number) => {
  const { tokens } = script;
  const operator = tokens[next];
  if (operator?.type !== "symbol") return undefined;
  const boundary = [")", "}", ",", ";"].includes(operator.value);
  if (boundary) return undefined;
  if (operator.value !== ".") throw new Error("Unsupported Gradle dependency chain");
  const index = next + 1;
  const method = tokens[index];
  if (method?.type !== "word") throw new Error("Unsupported Gradle dependency chain");
  if (isWord(method, "setVersion")) throw new Error("Unsupported Gradle dependency version setter");
  if (FORCE_FLAGS.has(method.value)) {
    const enabled = forceFlag(script, index);
    return enabled;
  }
  checkDependencyChain(script, index + 1);
  return undefined;
};

const checkDependencyChain = ({ tokens, pairs }: GradleScript, argument: number) => {
  if (isSymbol(tokens[argument], "=")) return;
  const call = isSymbol(tokens[argument], "(");
  const end = pairs.get(argument);
  const terminal = call && end !== undefined && isStatementEnd(tokens[end + 1]);
  if (!terminal) throw new Error("Unsupported Gradle dependency chain");
};

const dependencyRules = (
  context: GradleContext,
  { start, end, force }: DependencyConfiguration,
  initial: DependencyVersion,
) => {
  const { script } = context;
  let version = initial;
  let forced = false;
  script.tokens.slice(start, end).forEach((_token, offset) => {
    const index = start + offset;
    const rule = dependencyRule(script, index);
    if (!rule) return;
    checkDependencyRule(script, start, index);
    if (rule === "version") version = versionArgument(context, index);
    else forced = forceFlag(script, index);
  });
  const override = version.override || (force ?? forced);
  const result = Object.assign({}, version, { override });
  return result;
};

const dependencyRule = (script: GradleScript, index: number) => {
  const token = script.tokens[index];
  if (token.type !== "word") return undefined;
  const rejectsAll = token.value === "rejectAll" && isSymbol(script.tokens[index + 1], "(");
  if (rejectsAll) throw new Error("Unsupported Gradle rejectAll() in dependency configuration");
  if (FORCE_FLAGS.has(token.value)) return "force";
  if (token.value === "strictly") return "version";
  if (token.value !== "require") return undefined;
  const inVersion = script.blocks[index].some(({ name }) => name === "version");
  const qualified = isWord(script.tokens[index - 2], "version");
  const version = inVersion || qualified;
  if (version) return "version";
  return undefined;
};

const versionArgument = (context: GradleContext, index: number): DependencyVersion => {
  const { values, next } = requiredArguments(context.script, index, context.variables);
  checkStatementEnd(context.script, next);
  if (values.length !== 1) throw new Error("Unresolved Gradle version arguments");
  const [value] = values;
  const override = isWord(context.script.tokens[index], "strictly");
  const version = { value, override };
  return version;
};

const forceFlag = (script: GradleScript, index: number) => {
  const { tokens } = script;
  const assignment = isSymbol(tokens[index + 1], "=");
  const call = isSymbol(tokens[index + 1], "(");
  const prefix = assignment || call;
  const position = prefix ? index + 2 : index + 1;
  const value = tokens[position];
  const enabled = isWord(value, "true");
  const literal = enabled || isWord(value, "false");
  const closed = !call || isSymbol(tokens[position + 1], ")");
  const supported = literal && closed;
  if (!supported) throw new Error("Unresolved Gradle force flag");
  const next = call ? position + 2 : position + 1;
  checkStatementEnd(script, next);
  return enabled;
};

const checkDependencyRule = (script: GradleScript, start: number, index: number) => {
  const depth = script.blocks[start].length;
  const nested = script.blocks[index].slice(depth);
  const unsupported = nested.some(({ name }) => name !== "version");
  if (unsupported) throw new Error("Unsupported Gradle conditional or deferred declaration");
  nested.forEach((block) => checkUnconditional(script, block.start));
  checkUnconditional(script, index);
};

const dependencyDeclarations = (
  context: GradleContext,
  coordinate: GradleCoordinate,
  version: DependencyVersion,
  target: DependencyTarget,
): GradleFinding => {
  const { direct, qualifier } = target;
  const { value, override } = version;
  const dependencies = direct ? [directDependency(coordinate, qualifier, value)] : NO_DEPENDENCIES;
  const tracked = override || !direct;
  const kind = override ? "override" : "constraint";
  const declarations = tracked
    ? [gradleDeclaration(context, coordinate, { kind, value, qualifier })]
    : NO_DECLARATIONS;
  const finding = { declarations, dependencies };
  return finding;
};

const directDependency = (coordinate: GradleCoordinate, qualifier: string, value: string) => {
  const version = value || "*";
  const key = mavenDependencyKey(coordinate.name, artifactScope(coordinate));
  const scope = artifactScope(coordinate, qualifier);
  const scopedKey = mavenDependencyKey(coordinate.name, scope);
  const dependency = { key, scopedKey, version };
  return dependency;
};

const gradleCoordinate = (notation: string): GradleCoordinate => {
  const [body, extension] = notation.trim().split("@");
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
