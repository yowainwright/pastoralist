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

const GRADLE_HANDLERS: Record<string, GradleHandler> = {
  force: forceFinding,
  platform: platformFinding,
  enforcedPlatform: platformFinding,
  substitute: substituteFinding,
};

export const loadGradleProject = (path: string, root = dirname(path)): JavaProject => {
  const { files, settings, rootBuild } = gradleBuildFiles(resolve(path), root);
  const scripts = readGradleScripts(files, root, rootBuild);
  const declarations = scripts.flatMap((script) => script.declarations);
  const manifests = scripts.map((script) => script.manifest);
  const settingsSources = settings ? [javaRelativePath(root, settings)] : [];
  const sources = settingsSources.concat(scripts.map((script) => script.source));
  const packageCount = countGradleLockfiles(files);
  const manager: JavaManager = "gradle";
  const build = rootBuild ?? path;
  const input = { path: build, root, manager, declarations, manifests, sources, packageCount };
  const project = createJavaProject(input);
  return project;
};

const readGradleScripts = (files: string[], root: string, rootBuild?: string) => {
  const properties = readGradlePropertiesFile(resolve(root, "gradle.properties"), root);
  const parent = rootBuild ? readGradleBuild(rootBuild, root, properties) : undefined;
  const inherited = Object.assign({}, properties, parent?.extensions);
  const scripts = files.map((file) => {
    const isRoot = parent && file === rootBuild;
    if (isRoot) return parent;
    const build = readGradleBuild(file, root, inherited);
    return build;
  });
  return scripts;
};

const gradleBuildFiles = (selected: string, root: string) => {
  const directory = dirname(selected);
  const selectedSettings = GRADLE_SETTINGS_FILENAMES.includes(basename(selected));
  const rootBuild = selectedSettings ? findGradleFile(directory, GRADLE_BUILD_FILENAMES) : selected;
  const settings = selectedSettings
    ? selected
    : findGradleFile(directory, GRADLE_SETTINGS_FILENAMES);
  const includes = settings ? readGradleIncludes(settings, root) : [];
  const subprojects = includes.flatMap((project) => subprojectBuild(directory, project));
  const roots = rootBuild ? [rootBuild] : [];
  const files = Array.from(new Set(roots.concat(subprojects)));
  if (files.length === 0) throw new Error(`No Gradle build files found for ${selected}`);
  const result = { files, settings, rootBuild };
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

const readGradleIncludes = (path: string, root: string): string[] => {
  javaRelativePath(root, path);
  const script = parseGradleScript(readFileSync(path, "utf8"));
  const includes = script.tokens.flatMap((token, index) => {
    if (!isWord(token, "include")) return NO_STRINGS;
    const { values: projects } = callArguments(script, index);
    return projects;
  });
  return includes;
};

const readGradleBuild = (path: string, root: string, inherited: Record<string, string>) => {
  const source = javaRelativePath(root, path);
  const script = parseGradleScript(readFileSync(path, "utf8"));
  const local = readGradlePropertiesFile(resolve(dirname(path), "gradle.properties"), root);
  const { extensions, locals } = gradleVariables(script);
  const variables = Object.assign({}, inherited, local, extensions, locals);
  const context = { script, variables, source };
  const findings = script.tokens.map((_token, index) => gradleFinding(context, index));
  const declarations = findings.flatMap((finding) => finding.declarations);
  const dependencies = Object.fromEntries(findings.flatMap((finding) => finding.dependencies));
  const name = basename(dirname(path));
  const manifest: DependencyManifest = { path, name, dependencies };
  const result = { declarations, manifest, source, extensions };
  return result;
};

const readGradlePropertiesFile = (path: string, root: string): Record<string, string> => {
  const empty: Record<string, string> = {};
  if (!existsSync(path)) return empty;
  javaRelativePath(root, path);
  const properties = readGradleProperties(readFileSync(path, "utf8"));
  return properties;
};

const gradleVariables = (script: GradleScript) => {
  const { tokens, blocks } = script;
  const locals: Record<string, string> = {};
  const extensions: Record<string, string> = {};
  tokens.forEach((token, index) => {
    const value = tokens[index + 2];
    const assigned = isSymbol(tokens[index + 1], "=") && value?.type === "string";
    const named = assigned && token.type === "word";
    if (!named) return;
    const declared = VARIABLE_KEYWORDS.has(tokens[index - 1]?.value);
    const extension = isSymbol(tokens[index - 1], ".") && isWord(tokens[index - 2], "ext");
    const extBlock = blocks[index].at(-1) === "ext";
    const shared = extension || extBlock;
    if (declared) locals[token.value] = value.value;
    else if (shared) extensions[token.value] = value.value;
  });
  const result = { extensions, locals };
  return result;
};

const gradleFinding = (context: GradleContext, index: number): GradleFinding => {
  const token = context.script.tokens[index];
  const word = token.type === "word";
  const known = word && Object.hasOwn(GRADLE_HANDLERS, token.value);
  const handler = known ? GRADLE_HANDLERS[token.value] : undefined;
  const run = handler ?? dependencyFinding;
  const finding = run(context, index);
  return finding;
};

function forceFinding(context: GradleContext, index: number): GradleFinding {
  const { script, variables } = context;
  const qualified = isWord(script.tokens[index - 2], "resolutionStrategy");
  const inStrategy = script.blocks[index].includes("resolutionStrategy");
  const assignment = isSymbol(script.tokens[index + 1], "=");
  const applies = (qualified || inStrategy) && !assignment;
  if (!applies) return EMPTY_FINDING;
  const { values } = callArguments(script, index, variables);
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
  const { values } = callArguments(script, index, variables);
  const [notation] = values;
  if (!notation) return EMPTY_FINDING;
  const coordinate = gradleCoordinate(notation, variables);
  const qualifier = PLATFORM_SCOPES[script.tokens[index].value];
  const { version: value } = coordinate;
  const record = { kind: CONSTRAINT, value, qualifier };
  const declaration = gradleDeclaration(context, coordinate, record);
  const finding = declarationFinding([declaration]);
  return finding;
}

function substituteFinding(context: GradleContext, index: number): GradleFinding {
  const window = context.script.tokens.slice(index, index + 16);
  const separator = window.findIndex((token) => isWord(token, "using") || isWord(token, "with"));
  if (separator < 1) return EMPTY_FINDING;
  const requested = window.slice(0, separator).find((token) => token.type === "string");
  const replacement = window.slice(separator).find((token) => token.type === "string");
  const complete = requested && replacement;
  if (!complete) return EMPTY_FINDING;
  const project = window.slice(separator).some((token) => isWord(token, "project"));
  const target = project ? "project" : "module";
  const replacementValue = interpolateGradle(replacement.value, context.variables);
  const value = `${target}:${replacementValue}`;
  const coordinate = gradleCoordinate(requested.value, context.variables);
  const declaration = gradleDeclaration(context, coordinate, { kind: "source", value });
  const finding = declarationFinding([declaration]);
  return finding;
}

const declarationFinding = (declarations: JavaDeclaration[]): GradleFinding => {
  const finding = Object.assign({}, EMPTY_FINDING, { declarations });
  return finding;
};

const dependencyFinding = (context: GradleContext, index: number): GradleFinding => {
  const { script } = context;
  const block = script.blocks[index].at(-1) ?? "";
  const statement = !isSymbol(script.tokens[index - 1], ".");
  const word = script.tokens[index].type === "word";
  const candidate = word && statement && DEPENDENCY_BLOCKS.has(block);
  if (!candidate) return EMPTY_FINDING;
  const { values, named, end } = callArguments(script, index, context.variables);
  const notation = dependencyNotation(values, named);
  if (!notation) return EMPTY_FINDING;
  const coordinate = gradleCoordinate(notation, context.variables);
  const strict = strictVersion(context, coordinate, end);
  const finding = dependencyDeclarations(context, coordinate, strict, block);
  return finding;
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
  const { values } = callArguments(script, start + offset, context.variables);
  const [value] = values;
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
  const locked = files.flatMap((file) => lockedCoordinates(file));
  const size = new Set(locked).size;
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
