import { realpathSync, statSync } from "node:fs";
import { relative, sep, win32 } from "node:path";
import type { DependencyManifest, DependencyTracking } from "../../core/dep-tracker";
import type { PastoralistJSON } from "../../types";
import type { NativeProject } from "../types";
import {
  BAZEL_MODULE_FILENAME,
  BAZEL_WORKSPACE_FILENAMES,
  GRADLE_BUILD_FILENAMES,
  GRADLE_SETTINGS_FILENAMES,
  JAVA_ECOSYSTEM,
  MAVEN_MANIFEST_FILENAME,
} from "./constants";
import type {
  JavaDeclaration,
  JavaManager,
  JavaProject,
  JavaProjectInput,
  MavenCoordinate,
} from "./types";

const MAVEN_PACKAGING_TYPES = new Set([
  "aar",
  "bundle",
  "dll",
  "dylib",
  "eclipse-plugin",
  "exe",
  "hk2-jar",
  "jar",
  "json",
  "maven-plugin",
  "pom",
  "scala-jar",
  "so",
  "test-jar",
  "zip",
]);

export const javaInputManager = (path: string): JavaManager | undefined => {
  const filename = win32.basename(path);
  const maven = filename === MAVEN_MANIFEST_FILENAME || filename.endsWith(".pom");
  if (maven) return "maven";
  const gradleFiles = GRADLE_SETTINGS_FILENAMES.concat(GRADLE_BUILD_FILENAMES);
  const gradle = gradleFiles.includes(filename) || /\.gradle(?:\.kts)?$/.test(filename);
  if (gradle) return "gradle";
  const workspace = BAZEL_WORKSPACE_FILENAMES.includes(filename);
  const module = filename === BAZEL_MODULE_FILENAME || filename.endsWith(".MODULE.bazel");
  const bazel = module || workspace || filename.endsWith(".bzl");
  if (bazel) return "bazel";
  return undefined;
};

export const isRegularFile = (path: string): boolean => {
  const stats = statSync(path, { throwIfNoEntry: false });
  const regular = stats?.isFile() ?? false;
  return regular;
};

export const isJavaInput = (path: string): boolean => {
  const manager = javaInputManager(path);
  const supported = manager !== undefined;
  return supported;
};

export const javaRelativePath = (root: string, path: string): string => {
  const local = relative(realpathSync(root), realpathSync(path));
  const escapes = local === ".." || local.startsWith(`..${sep}`);
  if (escapes) throw new Error("Java input escapes the selected project root");
  const normalized = local.split(sep).join("/");
  return normalized;
};

export const mavenName = (group: string, artifact: string): string => {
  const name = `${group.trim()}:${artifact.trim()}`;
  return name;
};

export const parseMavenCoordinate = (coordinates: string): MavenCoordinate => {
  const pieces = coordinates.trim().split(":");
  const unsupportedLength = pieces.length < 2 || pieces.length > 5;
  const invalid = unsupportedLength || pieces.some((piece) => !piece);
  if (invalid) throw new Error(`Unsupported Maven coordinate: ${coordinates}`);
  const [group, artifact] = pieces;
  const rest = pieces.slice(2);
  const fields = coordinateFields(rest);
  const coordinate = Object.assign({ group, artifact }, fields);
  return coordinate;
};

const coordinateFields = (rest: string[]): Omit<MavenCoordinate, "group" | "artifact"> => {
  const parsers = [noVersionFields, versionFields, fourPartFields, fivePartFields];
  const parser = parsers[rest.length];
  const fields = parser(rest);
  return fields;
};

const noVersionFields = (): Omit<MavenCoordinate, "group" | "artifact"> => {
  const fields = { version: "" };
  return fields;
};

const versionFields = ([value]: string[]): Omit<MavenCoordinate, "group" | "artifact"> => {
  const [version, packaging] = value.split("@");
  const fields = withOptional({ version }, { packaging });
  return fields;
};

const fourPartFields = ([third, fourth]: string[]): Omit<MavenCoordinate, "group" | "artifact"> => {
  const [qualifier, suffix] = fourth.split("@");
  if (suffix !== undefined) {
    const fields = withOptional({ version: third }, { classifier: qualifier, packaging: suffix });
    return fields;
  }
  const knownPackaging = MAVEN_PACKAGING_TYPES.has(third);
  const versioned = /\d/.test(third) && !knownPackaging;
  if (versioned) {
    const fields = withOptional({ version: third }, { classifier: fourth });
    return fields;
  }
  const fields = withOptional({ version: fourth }, { packaging: third });
  return fields;
};

const fivePartFields = ([packaging, classifier, version]: string[]) => {
  const fields = withOptional({ version }, { packaging, classifier });
  return fields;
};

const withOptional = (
  base: { version: string },
  optional: Record<string, string | undefined>,
): Omit<MavenCoordinate, "group" | "artifact"> => {
  const entries = Object.entries(optional).filter(([, value]) => Boolean(value));
  const fields = Object.assign({}, base, Object.fromEntries(entries));
  return fields;
};

export const coordinateScope = (coordinate: Partial<MavenCoordinate>, context = ""): string => {
  const defaultPackaging = coordinate.packaging === "jar";
  const packaging = !defaultPackaging && coordinate.packaging;
  const qualifiers = [
    context,
    packaging && `packaging=${packaging}`,
    coordinate.classifier && `classifier=${coordinate.classifier}`,
  ];
  const scope = qualifiers.filter(Boolean).join("; ");
  return scope;
};

export const joinScopes = (...scopes: Array<string | undefined>): string => {
  const scope = scopes.filter(Boolean).join("; ");
  return scope;
};

export const javaDeclaration = (
  fields: Omit<JavaDeclaration, "ecosystem" | "scope"> & { scope?: string },
): JavaDeclaration => {
  const scope = fields.scope ?? "";
  const declaration: JavaDeclaration = Object.assign({}, fields, {
    scope,
    ecosystem: JAVA_ECOSYSTEM,
  });
  return declaration;
};

export const incompleteTracking = (manifests: DependencyManifest[]): DependencyTracking => {
  const entries = manifests.map((manifest) => {
    const dependents = {};
    const evidence = { dependents, complete: false };
    const entry = [manifest.path, evidence] as const;
    return entry;
  });
  const tracking = Object.fromEntries(entries);
  return tracking;
};

export const javaOverrides = (declarations: JavaDeclaration[], source: string) => {
  const global = declarations.filter((item) => {
    const owned = item.kind === "override" && item.source === source;
    const unscoped = owned && item.scope === "";
    return unscoped;
  });
  const entries = global.toReversed().map(({ name, value }) => [name, value] as const);
  const overrides: Record<string, string> = Object.fromEntries(entries);
  return overrides;
};

export const createJavaProject = (input: JavaProjectInput): JavaProject => {
  const { path, root, manager, declarations, manifests, sources } = input;
  const tracking = input.tracking ?? incompleteTracking(manifests);
  const packageCount = input.packageCount ?? 0;
  const inputSource = javaRelativePath(root, path);
  const nativeFields = { manager, declarations, manifests, root, sources, input: inputSource };
  const nativeProject: NativeProject = Object.assign({ tracking, packageCount }, nativeFields);
  const config = javaConfig(input, inputSource);
  const project = { config, nativeProject };
  return project;
};

const javaConfig = (input: JavaProjectInput, source: string): PastoralistJSON => {
  const rootManifest = input.manifests[0];
  const dependencies = rootManifest?.dependencies ?? {};
  const name = input.name ?? rootManifest?.name ?? "root";
  const version = input.version ?? "";
  const overrides = javaOverrides(input.declarations, source);
  const config = { name, version, dependencies, overrides };
  return config;
};

export const uniqueSources = (sources: string[]): string[] => {
  const unique = Array.from(new Set(sources));
  return unique;
};
