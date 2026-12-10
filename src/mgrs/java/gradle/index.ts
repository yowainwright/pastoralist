import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import type { DependencyManifest } from "../../../core/dep-tracker";
import { GRADLE_BUILD_FILENAMES, GRADLE_SETTINGS_FILENAMES } from "../constants";
import type { JavaDeclaration, JavaManager, JavaProject } from "../types";
import { createJavaProject, isRegularFile, javaDeclaration, javaRelativePath } from "../utils";
import {
  callArguments,
  interpolateGradle,
  isSymbol,
  isWord,
  parseGradleScript,
  readGradleProperties,
  topLevelStrings,
  trailingBlock,
  type GradleScript,
} from "./utils";

type GradleCoordinate = { name: string; version: string; classifier?: string; extension?: string };
type GradleContext = { script: GradleScript; variables: Record<string, string>; source: string };
type GradleFinding = { declarations: JavaDeclaration[]; dependencies: Array<[string, string]> };
type GradleRecord = { kind: JavaDeclaration["kind"]; value: string; qualifier?: string };
type GradleHandler = (context: GradleContext, index: number) => GradleFinding;

const NO_DECLARATIONS: JavaDeclaration[] = [];
const NO_DEPENDENCIES: Array<[string, string]> = [];
const NO_STRINGS: string[] = [];
const NO_ENTRIES: Array<[string, string]> = [];
const OVERRIDE: JavaDeclaration["kind"] = "override";
const CONSTRAINT: JavaDeclaration["kind"] = "constraint";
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

export const detectGradleProject = (root: string): boolean => {
  const files = GRADLE_SETTINGS_FILENAMES.concat(GRADLE_BUILD_FILENAMES);
  const detected = files.some((file) => isRegularFile(resolve(root, file)));
  return detected;
};

export const loadGradleProject = (path: string, root = dirname(path)): JavaProject => {
  const { files, settings } = gradleBuildFiles(resolve(path));
  const inherited = readGradlePropertiesFile(resolve(root, "gradle.properties"));
  const scripts = files.map((file) => readGradleBuild(file, root, inherited));
  const declarations = scripts.flatMap((script) => script.declarations);
  const manifests = scripts.map((script) => script.manifest);
  const settingsSources = settings ? [javaRelativePath(root, settings)] : [];
  const sources = settingsSources.concat(scripts.map((script) => script.source));
  const packageCount = countGradleLockfiles(files);
  const manager: JavaManager = "gradle";
  const input = { path, root, manager, declarations, manifests, sources, packageCount };
  const project = createJavaProject(input);
  return project;
};

const gradleBuildFiles = (selected: string) => {
  const directory = dirname(selected);
  const selectedSettings = GRADLE_SETTINGS_FILENAMES.includes(basename(selected));
  const rootBuild = selectedSettings ? findGradleFile(directory, GRADLE_BUILD_FILENAMES) : selected;
  const settings = selectedSettings
    ? selected
    : findGradleFile(directory, GRADLE_SETTINGS_FILENAMES);
  const includes = settings ? readGradleIncludes(settings) : [];
  const subprojects = includes.flatMap((project) => subprojectBuild(directory, project));
  const roots = rootBuild ? [rootBuild] : [];
  const files = Array.from(new Set(roots.concat(subprojects)));
  if (files.length === 0) throw new Error(`No Gradle build files found for ${selected}`);
  const result = { files, settings };
  return result;
};

const subprojectBuild = (directory: string, project: string): string[] => {
  const relativePath = project.replace(/^:/, "").split(":").join("/");
  const build = findGradleFile(resolve(directory, relativePath), GRADLE_BUILD_FILENAMES);
  const found = build ? [build] : [];
  return found;
};

const findGradleFile = (directory: string, names: readonly string[]): string | undefined => {
  const name = names.find((file) => isRegularFile(resolve(directory, file)));
  if (!name) return undefined;
  const path = resolve(directory, name);
  return path;
};

const readGradleIncludes = (path: string): string[] => {
  const script = parseGradleScript(readFileSync(path, "utf8"));
  const includes = script.tokens.flatMap((token, index) => {
    if (!isWord(token, "include")) return NO_STRINGS;
    const { start, end } = callArguments(script, index);
    const projects = topLevelStrings(script, start, end);
    return projects;
  });
  return includes;
};

const readGradlePropertiesFile = (path: string): Record<string, string> => {
  const empty: Record<string, string> = {};
  if (!existsSync(path)) return empty;
  const properties = readGradleProperties(readFileSync(path, "utf8"));
  return properties;
};

const readGradleBuild = (path: string, root: string, inherited: Record<string, string>) => {
  const script = parseGradleScript(readFileSync(path, "utf8"));
  const local = readGradlePropertiesFile(resolve(dirname(path), "gradle.properties"));
  const variables = Object.assign({}, inherited, local, gradleVariables(script));
  const source = javaRelativePath(root, path);
  const context = { script, variables, source };
  const findings = script.tokens.map((_token, index) => gradleFinding(context, index));
  const declarations = findings.flatMap((finding) => finding.declarations);
  const dependencies = Object.fromEntries(findings.flatMap((finding) => finding.dependencies));
  const name = basename(dirname(path));
  const manifest: DependencyManifest = { path, name, dependencies };
  const result = { declarations, manifest, source };
  return result;
};

const gradleVariables = (script: GradleScript): Record<string, string> => {
  const { tokens } = script;
  const entries = tokens.flatMap((token, index) => {
    const value = tokens[index + 2];
    const assigned = isSymbol(tokens[index + 1], "=") && value?.type === "string";
    const named = assigned && isVariableName(script, index);
    if (!named) return NO_ENTRIES;
    const entry: Array<[string, string]> = [[token.value, value.value]];
    return entry;
  });
  const variables = Object.fromEntries(entries);
  return variables;
};

const isVariableName = (script: GradleScript, index: number): boolean => {
  const { tokens } = script;
  const previous = tokens[index - 1]?.value ?? "";
  const declared = VARIABLE_KEYWORDS.has(previous);
  const extension = isSymbol(tokens[index - 1], ".") && isWord(tokens[index - 2], "ext");
  const extBlock = script.blocks[index].at(-1) === "ext";
  const word = tokens[index].type === "word";
  const variable = word && (declared || extension || extBlock);
  return variable;
};

const gradleFinding = (context: GradleContext, index: number): GradleFinding => {
  const token = context.script.tokens[index];
  const word = token.type === "word";
  const handler = word ? GRADLE_HANDLERS[token.value] : undefined;
  const run = handler ?? dependencyFinding;
  const finding = run(context, index);
  return finding;
};

const declarationFinding = (declarations: JavaDeclaration[]): GradleFinding => {
  const finding = Object.assign({}, EMPTY_FINDING, { declarations });
  return finding;
};

const forceFinding = (context: GradleContext, index: number): GradleFinding => {
  const { script, variables } = context;
  const qualified = isWord(script.tokens[index - 2], "resolutionStrategy");
  const inStrategy = script.blocks[index].includes("resolutionStrategy");
  const assignment = isSymbol(script.tokens[index + 1], "=");
  const applies = (qualified || inStrategy) && !assignment;
  if (!applies) return EMPTY_FINDING;
  const { start, end } = callArguments(script, index);
  const values = topLevelStrings(script, start, end);
  const declarations = values.map((notation) => {
    const coordinate = gradleCoordinate(notation, variables);
    const { version: value } = coordinate;
    const record = { kind: OVERRIDE, value };
    const declaration = gradleDeclaration(context, coordinate, record);
    return declaration;
  });
  const finding = declarationFinding(declarations);
  return finding;
};

const platformFinding = (context: GradleContext, index: number): GradleFinding => {
  const { script, variables } = context;
  const inDependencies = script.blocks[index].includes("dependencies");
  if (!inDependencies) return EMPTY_FINDING;
  const { start, end } = callArguments(script, index);
  const [notation] = topLevelStrings(script, start, end);
  if (!notation) return EMPTY_FINDING;
  const coordinate = gradleCoordinate(notation, variables);
  const qualifier = PLATFORM_SCOPES[script.tokens[index].value];
  const { version: value } = coordinate;
  const record = { kind: CONSTRAINT, value, qualifier };
  const declaration = gradleDeclaration(context, coordinate, record);
  const finding = declarationFinding([declaration]);
  return finding;
};

const substituteFinding = (context: GradleContext, index: number): GradleFinding => {
  const window = context.script.tokens.slice(index, index + 16);
  const using = window.findIndex((token) => isWord(token, "using") || isWord(token, "with"));
  if (using < 1) return EMPTY_FINDING;
  const requested = window.slice(0, using).find((token) => token.type === "string");
  const replacement = window.slice(using).find((token) => token.type === "string");
  const complete = requested && replacement;
  if (!complete) return EMPTY_FINDING;
  const project = window.slice(using).some((token) => isWord(token, "project"));
  const target = project ? "project" : "module";
  const replacementValue = interpolateGradle(replacement.value, context.variables);
  const value = `${target}:${replacementValue}`;
  const coordinate = gradleCoordinate(requested.value, context.variables);
  const declaration = gradleDeclaration(context, coordinate, { kind: "source", value });
  const finding = declarationFinding([declaration]);
  return finding;
};

const GRADLE_HANDLERS: Record<string, GradleHandler> = {
  force: forceFinding,
  platform: platformFinding,
  enforcedPlatform: platformFinding,
  substitute: substituteFinding,
};

const dependencyFinding = (context: GradleContext, index: number): GradleFinding => {
  const { script } = context;
  const block = script.blocks[index].at(-1) ?? "";
  const statement = !isSymbol(script.tokens[index - 1], ".");
  const word = script.tokens[index].type === "word";
  const candidate = word && statement && DEPENDENCY_BLOCKS.has(block);
  if (!candidate) return EMPTY_FINDING;
  const { start, end } = callArguments(script, index);
  const notation = dependencyNotation(script, start, end);
  if (!notation) return EMPTY_FINDING;
  const coordinate = gradleCoordinate(notation, context.variables);
  const strict = strictVersion(context, coordinate, end);
  const finding = dependencyDeclarations(context, coordinate, strict, block);
  return finding;
};

const dependencyNotation = (script: GradleScript, start: number, end: number) => {
  const strings = topLevelStrings(script, start, end);
  const coordinate = strings.find((value) => COORDINATE_NOTATION.test(value));
  if (coordinate) return coordinate;
  const named = namedArguments(script, start, end);
  const complete = named.group && named.name;
  if (!complete) return undefined;
  const version = named.version ? `:${named.version}` : "";
  const notation = `${named.group}:${named.name}${version}`;
  return notation;
};

const namedArguments = (script: GradleScript, start: number, end: number) => {
  const tokens = script.tokens.slice(start, end);
  const entries = tokens.flatMap((token, offset) => {
    const value = tokens[offset + 2];
    const named = token.type === "word" && isSymbol(tokens[offset + 1], ":");
    const literal = named && value?.type === "string";
    if (!literal) return NO_ENTRIES;
    const entry: Array<[string, string]> = [[token.value, value.value]];
    return entry;
  });
  const named: Record<string, string> = Object.fromEntries(entries);
  return named;
};

const strictVersion = (
  context: GradleContext,
  coordinate: GradleCoordinate,
  argumentsEnd: number,
): string | undefined => {
  const shorthand = coordinate.version.endsWith("!!");
  if (shorthand) {
    const version = coordinate.version.slice(0, -2);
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
  const range = callArguments(script, start + offset);
  const [value] = topLevelStrings(script, range.start, range.end);
  if (value === undefined) return undefined;
  const version = interpolateGradle(value, context.variables);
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
  const version = coordinate.version || "*";
  const dependency: [string, string] = [coordinate.name, version];
  const direct = block === "dependencies";
  const dependencies = direct ? [dependency] : NO_DEPENDENCIES;
  const constraint = !direct && coordinate.version !== "";
  const tracked = Boolean(strict) || constraint;
  const kind = strict ? "override" : "constraint";
  const value = strict ?? coordinate.version;
  const declaration = gradleDeclaration(context, coordinate, { kind, value });
  const declarations = tracked ? [declaration] : NO_DECLARATIONS;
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
): JavaDeclaration => {
  const { extension, classifier, name } = coordinate;
  const packaging = extension && `packaging=${extension}`;
  const classified = classifier && `classifier=${classifier}`;
  const scope = [record.qualifier, packaging, classified].filter(Boolean).join("; ");
  const { kind, value } = record;
  const { source } = context;
  const declaration = javaDeclaration({ name, value, kind, source, scope });
  return declaration;
};

const countGradleLockfiles = (files: string[]): number => {
  const locked = files.flatMap(lockedCoordinates);
  const { size } = new Set(locked);
  return size;
};

const lockedCoordinates = (file: string): string[] => {
  const lockfile = resolve(dirname(file), "gradle.lockfile");
  if (!existsSync(lockfile)) return NO_STRINGS;
  const lines = readFileSync(lockfile, "utf8").split(/\r?\n/);
  const entries = lines.map((line) => line.trim().split("=")[0]);
  const coordinates = entries.filter((entry) => /^[^#\s][^:]*:[^:]+:/.test(entry));
  return coordinates;
};
