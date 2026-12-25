import { readFileSync } from "node:fs";
import {
  trackDependencies,
  type DependencyDiagnostic,
  type DependencyPackageInstance,
  type TrackedDependencies,
} from "../../../../core/dep-tracker";
import { groupBy, isRecord } from "../../../../utils";

type MavenLock = {
  packages: Record<string, DependencyPackageInstance>;
  ids: Record<string, string[]>;
  count: number;
  legacy: boolean;
};

type LockEntry = readonly [string, DependencyPackageInstance];

export const readBazelTracking = (lockfile: string, direct: string[]) => {
  let lock: MavenLock;
  try {
    lock = readMavenInstallLock(lockfile);
  } catch (error) {
    const result = unknownTracking(lockfile, direct, error);
    return result;
  }
  const entries = direct.map((name) => [name, resolveId(lock, name)]);
  const directDependencies = Object.fromEntries(entries);
  const repository = { directDependencies };
  const roots = { repository };
  const { packages, count: packageCount } = lock;
  const tracking = trackDependencies({ packages, roots }).repository;
  const result = { tracking, packageCount };
  return result;
};

export const readMavenInstallLock = (path: string): MavenLock => {
  const document: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecord(document)) throw new Error("Expected a maven_install.json object");
  const { dependency_tree: tree, version } = document;
  const legacy = version === undefined && isRecord(tree);
  const data = legacy ? readLegacy(tree) : readCurrent(document);
  const { entries, count } = data;
  const packages = Object.fromEntries(entries);
  const keys = Object.keys(packages);
  if (keys.length !== entries.length) throw new Error("Duplicate Bazel lockfile coordinate");
  const ids = Object.fromEntries(groupBy(keys, lockedName));
  const lock = { packages, ids, count, legacy };
  return lock;
};

export const lockedName = (id: string): string => {
  const [group, artifact] = id.split(":");
  const name = `${group}:${artifact}`;
  return name;
};

const unknownTracking = (lockfile: string, direct: string[], error: unknown) => {
  const code = isRecord(error) ? error.code : undefined;
  const reason = lockFailure(code);
  const diagnostic: DependencyDiagnostic = { lockfile, reason };
  const dependents = Object.fromEntries(direct.map((name) => [name, [name]]));
  const tracking: TrackedDependencies = { dependents, complete: false, diagnostic };
  const result = { tracking, packageCount: 0 };
  return result;
};

const lockFailure = (code: unknown): DependencyDiagnostic["reason"] => {
  if (code === "ENOENT") return "missing-lockfile";
  if (code) return "unreadable-lockfile";
  return "invalid-or-unsupported-lockfile";
};

const resolveId = (lock: MavenLock, name: string): string => {
  if (!lock.legacy) return name;
  const ids = lock.ids[lockedName(name)] ?? [];
  const candidates = ids.filter((id) => id.slice(0, id.lastIndexOf(":")) === name);
  if (candidates.length !== 1) return name;
  const [id] = candidates;
  return id;
};

const readLegacy = (tree: Record<string, unknown>) => {
  const { version, dependencies } = tree;
  const populated = Array.isArray(dependencies) && dependencies.length > 0;
  const valid = version === "0.1.0" && populated;
  if (!valid) throw new Error("Unsupported Bazel dependency tree");
  const entries = dependencies.map(legacyEntry);
  const { length: count } = entries;
  const result = { entries, count };
  return result;
};

const legacyEntry = (node: unknown): LockEntry => {
  if (!isRecord(node)) throw new Error("Invalid Bazel dependency");
  const id = coordinate(node.coord, true);
  const { directDependencies = node.dependencies } = node;
  const dependencies = dependencyList(directDependencies, true);
  const entry = packageEntry(id, dependencies);
  return entry;
};

const readCurrent = (document: Record<string, unknown>) => {
  const { artifacts, dependencies, repositories, version } = document;
  const supported = version === "2" || version === "3";
  if (!supported) throw new Error("Unsupported maven_install.json version");
  const valid = isRecord(artifacts) && isRecord(dependencies) && isRecord(repositories);
  if (!valid) throw new Error("Invalid maven_install.json tables");
  const edges = new Map(Object.entries(dependencies).map(dependencyEntry));
  const artifactsById = Object.entries(artifacts);
  const keys = artifactsById.flatMap(artifactIds);
  const entries = keys.map((id) => packageEntry(id, edges.get(id) ?? []));
  const { length: count } = artifactsById;
  const result = { entries, count };
  return result;
};

const dependencyEntry = ([key, value]: [string, unknown]) => {
  const id = coordinate(key, false);
  const dependencies = dependencyList(value, false);
  const entry = [id, dependencies] as const;
  return entry;
};

const classifierName = ([name, checksum]: [string, unknown]) => {
  const validName = /^[^:\s]+$/.test(name);
  if (!validName) throw new Error(`Invalid Bazel classifier: ${name}`);
  const hasValue = typeof checksum === "string" && checksum.trim().length > 0;
  const invalid = checksum !== null && !hasValue;
  if (invalid) throw new Error(`Invalid checksum for ${name}`);
  return name;
};

const artifactIds = ([key, data]: [string, unknown]) => {
  const id = coordinate(key, false);
  if (!isRecord(data)) throw new Error("Invalid Bazel artifact");
  const versioned = typeof data.version === "string" && data.version.trim().length > 0;
  if (!versioned) throw new Error(`Missing artifact version for ${id}`);
  const { shasums } = data;
  if (!isRecord(shasums)) throw new Error(`Invalid classifiers for ${id}`);
  const classifiers = Object.entries(shasums).map(classifierName);
  if (!classifiers.length) throw new Error(`Missing classifiers for ${id}`);
  const [group, artifact, extension = "jar", extra] = id.split(":");
  if (extra) throw new Error(`Unexpected classifier in artifact key: ${id}`);
  const ids = classifiers.map((classifier) => {
    if (classifier === "jar") return id;
    const classified = `${group}:${artifact}:${extension}:${classifier}`;
    return classified;
  });
  return ids;
};

const dependencyList = (value: unknown, versioned: boolean): string[] => {
  if (!Array.isArray(value)) throw new Error("Expected a Bazel dependency list");
  const ids = value.map((item) => coordinate(item, versioned));
  return ids;
};

const coordinate = (value: unknown, versioned: boolean): string => {
  if (typeof value !== "string") throw new Error("Expected a Maven coordinate");
  const parts = value.split(":");
  const size = versioned ? parts.length - 1 : parts.length;
  const malformed = parts.some((part) => !part || /\s/.test(part));
  const supported = size >= 2 && size <= 4;
  const invalid = !supported || malformed;
  if (invalid) throw new Error(`Invalid Maven coordinate: ${value}`);
  return value;
};

const packageEntry = (id: string, dependencies: string[]): LockEntry => {
  const name = lockedName(id);
  const instance = { name, dependencies };
  const entry: LockEntry = [id, instance];
  return entry;
};
