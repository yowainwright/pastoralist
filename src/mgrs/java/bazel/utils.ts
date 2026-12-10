import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { BAZEL_ROOT_FILENAMES } from "../constants";
import type { MavenCoordinate } from "../types";
import { isRegularFile, javaRelativePath, mavenName, parseMavenCoordinate } from "../utils";
import { isList, type StarlarkCall, type StarlarkValue } from "./starlark";

export type BazelCallKind =
  | "install"
  | "artifact"
  | "amend_artifact"
  | "override"
  | "workspace_install"
  | "module"
  | "include";

export type BazelCall = {
  kind: BazelCallKind;
  call: StarlarkCall;
  dev: boolean;
  file: string;
  source: string;
};

const RULES_JVM_EXTERNAL = /^@{0,2}rules_jvm_external\/\//;
const EXTENSION_METHODS = new Set(["install", "artifact", "amend_artifact", "override"]);
const BUILTIN_CALLS: Record<string, BazelCallKind> = { module: "module", include: "include" };

export const bazelWorkspaceRoot = (path: string, directory = dirname(path)): string => {
  const marker = BAZEL_ROOT_FILENAMES.some((file) => isRegularFile(resolve(directory, file)));
  if (marker) return directory;
  const parent = dirname(directory);
  if (parent === directory) {
    const fallback = dirname(path);
    return fallback;
  }
  const root = bazelWorkspaceRoot(path, parent);
  return root;
};

export const resolveLocalLabel = (label: string, root: string, from: string) => {
  const external = /^@{1,2}[^/@]/.test(label);
  if (external) return undefined;
  const local = label.replace(/^@{1,2}(?=\/\/)/, "");
  const absolute = local.startsWith("//");
  const [pkg, target] = absolute ? local.slice(2).split(":") : ["", local.replace(/^:/, "")];
  const base = absolute ? resolve(root, pkg) : dirname(from);
  const missingTarget = target === undefined || target === "";
  if (missingTarget) throw new Error(`Unsupported Bazel label: ${label}`);
  const path = resolve(base, target);
  javaRelativePath(root, existsSync(path) ? path : dirname(path));
  return path;
};

export const classifyBazelCall = (
  call: StarlarkCall,
  file: string,
  source: string,
): BazelCall | undefined => {
  const bare = call.path.length === 0;
  const builtin = bare ? BUILTIN_CALLS[call.base] : undefined;
  const workspace = isWorkspaceInstall(call);
  const extension = extensionMethod(call);
  const kind = builtin ?? (workspace ? "workspace_install" : extension);
  if (!kind) return undefined;
  const dev = isRecordCall(call.target) && call.target.kwargs.dev_dependency === true;
  const classified = { kind, call, dev, file, source };
  return classified;
};

const isRecordCall = (value: StarlarkValue | undefined): value is StarlarkCall => {
  const call = typeof value === "object" && value?.kind === "call";
  const matches = Boolean(call);
  return matches;
};

const isWorkspaceInstall = (call: StarlarkCall): boolean => {
  const bare = call.path.length === 0;
  const target = call.target;
  const symbol = typeof target === "object" && target?.kind === "symbol";
  if (!symbol) {
    const named = call.base === "maven_install";
    const fallback = bare && named && target === undefined;
    return fallback;
  }
  const loaded = RULES_JVM_EXTERNAL.test(target.label) && target.name === "maven_install";
  const matches = bare && loaded;
  return matches;
};

const extensionMethod = (call: StarlarkCall): BazelCallKind | undefined => {
  const [method] = call.path;
  const knownMethod = call.path.length === 1 && EXTENSION_METHODS.has(method);
  const target = call.target;
  const extension = knownMethod && isRecordCall(target) && target.base === "use_extension";
  if (!extension) return undefined;
  const [label, name] = target.args;
  const extensionName = name ?? target.kwargs.extension_name;
  const rje = typeof label === "string" && RULES_JVM_EXTERNAL.test(label);
  const maven = rje && extensionName === "maven";
  if (!maven) return undefined;
  const kind = method as BazelCallKind;
  return kind;
};

export const isArtifactSpec = (value: StarlarkValue): value is StarlarkCall => {
  if (!isRecordCall(value)) return false;
  const artifact = value.path.length === 1 && value.path[0] === "artifact";
  const target = value.target;
  const symbol = typeof target === "object" && target?.kind === "symbol";
  const specs = symbol && RULES_JVM_EXTERNAL.test(target.label) && target.name === "maven";
  const fallback = target === undefined && value.base === "maven";
  const matches = artifact && (specs || fallback);
  return matches;
};

export const stringArgument = (call: StarlarkCall, name: string, position = -1) => {
  const value = Object.hasOwn(call.kwargs, name) ? call.kwargs[name] : call.args[position];
  const missing = value === undefined || value === null;
  if (missing) return undefined;
  if (typeof value !== "string")
    throw new Error(`rules_jvm_external ${name} must be a literal string`);
  return value;
};

export const listArgument = (call: StarlarkCall, name: string): StarlarkValue[] => {
  const value = call.kwargs[name];
  const empty: StarlarkValue[] = [];
  if (value === undefined) return empty;
  if (!isList(value)) throw new Error(`rules_jvm_external ${name} must be a literal list`);
  const { items } = value;
  return items;
};

export const booleanArgument = (call: StarlarkCall, name: string): boolean => {
  const value = call.kwargs[name];
  const truthy = value === true || ["true", "on"].includes(String(value));
  return truthy;
};

export const specCoordinate = (value: StarlarkValue): MavenCoordinate => {
  if (typeof value === "string") {
    const coordinate = parseMavenCoordinate(value);
    return coordinate;
  }
  if (!isArtifactSpec(value)) throw new Error("rules_jvm_external artifacts must be literal");
  const coordinate = callCoordinate(value);
  return coordinate;
};

export const callCoordinate = (value: StarlarkCall): MavenCoordinate => {
  const group = stringArgument(value, "group", 0);
  const artifact = stringArgument(value, "artifact", 1);
  const complete = group && artifact;
  if (!complete) throw new Error("rules_jvm_external artifacts require group and artifact");
  const version = stringArgument(value, "version", 2) ?? "";
  const packaging = stringArgument(value, "packaging", 3);
  const classifier = stringArgument(value, "classifier", 4);
  const coordinate = { group, artifact, version, packaging, classifier };
  return coordinate;
};

export const coordinateName = (coordinate: Pick<MavenCoordinate, "group" | "artifact">) => {
  const name = mavenName(coordinate.group, coordinate.artifact);
  return name;
};
