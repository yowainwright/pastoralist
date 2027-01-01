import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { trackDependencies } from "../../../core/dep-tracker";
import type { DependencyTracking, ResolvedDependencyGraph } from "../../../core/dep-tracker";
import {
  TRANSITIVE_DEPENDENCY_LABEL,
  UNKNOWN_DEPENDENCY_LABEL,
  UNUSED_OVERRIDE_LABEL,
} from "../../../core/appendix/constants";
import { isRecord } from "../../../utils";
import { isVersionRangeSupported, satisfiesVersionRange } from "../../../utils/semver";
import type { CargoPatch } from "../config";
import { cargoSourceIdentity } from "../utils";

type DependencyKind = { kind: string | null; target: string | null };
type CargoDependency = DependencyKind & {
  name: string;
  rename: string | null;
  source: string | null;
};
type CargoEdge = { name: string; pkg: string; dep_kinds: DependencyKind[] };
type CargoTarget = { name: string; kind: string[] };
type CargoPackage = {
  id: string;
  name: string;
  version: string;
  manifest_path: string;
  source: string | null;
  dependencies: CargoDependency[];
  targets: CargoTarget[];
};
type CargoNode = { id: string; dependencies: string[]; deps: CargoEdge[] };
type CargoResolution = {
  packages: CargoPackage[];
  nodes: Map<string, CargoNode>;
  tracking: DependencyTracking;
  members: CargoPackage[];
};
type Replacement = { kind: "path" | "git" | "registry"; value: string; range: string };

const stringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const nullableString = (value: unknown): value is string | null =>
  value === null || typeof value === "string";

const isKind = (value: unknown): value is DependencyKind =>
  isRecord(value) && nullableString(value.kind) && nullableString(value.target);

const isDependency = (value: unknown): value is CargoDependency => {
  if (!isRecord(value)) return false;
  const { name, rename, source } = value;
  const identity = typeof name === "string" && nullableString(rename);
  const valid = identity && nullableString(source) && isKind(value);
  return valid;
};

const isEdge = (value: unknown): value is CargoEdge => {
  if (!isRecord(value)) return false;
  const { name, pkg, dep_kinds: kinds } = value;
  const identity = typeof name === "string" && typeof pkg === "string";
  const validKinds = Array.isArray(kinds) && kinds.every(isKind);
  const valid = identity && validKinds;
  return valid;
};

const isTarget = (value: unknown): value is CargoTarget =>
  isRecord(value) && typeof value.name === "string" && stringArray(value.kind);

const isPackage = (value: unknown): value is CargoPackage => {
  if (!isRecord(value)) return false;
  const { id, name, version, manifest_path: path, source, dependencies, targets } = value;
  const identity = [id, name, version, path].every((field) => typeof field === "string");
  const validDependencies = Array.isArray(dependencies) && dependencies.every(isDependency);
  const validTargets = Array.isArray(targets) && targets.every(isTarget);
  const validSource = nullableString(source);
  const valid = identity && validSource && validDependencies && validTargets;
  return valid;
};

const isNode = (value: unknown): value is CargoNode => {
  if (!isRecord(value)) return false;
  const { id, dependencies, deps } = value;
  const validEdges = Array.isArray(deps) && deps.every(isEdge);
  const valid = typeof id === "string" && stringArray(dependencies) && validEdges;
  return valid;
};

const graphRoot = (id: string, dependencies: string[]) => {
  const entries = dependencies.map((pkg) => [pkg, pkg]);
  const directDependencies = Object.fromEntries(entries);
  const root = [id, { directDependencies }] as const;
  return root;
};

const buildGraph = (nodes: CargoNode[], members: CargoPackage[]): ResolvedDependencyGraph => {
  const packages = Object.fromEntries(
    nodes.map(({ id, dependencies }) => [id, { name: id, dependencies }]),
  );
  const memberRoots = members.map(({ id }) => {
    const dependencies = packages[id]?.dependencies ?? [];
    const root = graphRoot(id, dependencies);
    return root;
  });
  const roots = Object.fromEntries(memberRoots);
  const graph = { packages, roots };
  return graph;
};

const cargoMetadata = (metadata: unknown) => {
  if (!isRecord(metadata)) return undefined;
  const { packages, workspace_members: ids, resolve: graphData } = metadata;
  if (!isRecord(graphData)) return undefined;
  const { nodes } = graphData;
  const validPackages = Array.isArray(packages) && packages.every(isPackage);
  const validNodes = Array.isArray(nodes) && nodes.every(isNode);
  const valid = validPackages && validNodes && stringArray(ids);
  if (!valid) return undefined;
  const parsed = { packages, nodes, ids };
  return parsed;
};

export const readCargoResolution = (metadata: unknown): CargoResolution | undefined => {
  const parsed = cargoMetadata(metadata);
  if (!parsed) return undefined;
  const { packages, nodes, ids } = parsed;
  const memberIds = new Set(ids);
  const members = packages.filter(({ id }) => memberIds.has(id));
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const complete = members.length === ids.length && ids.every((id) => nodeMap.has(id));
  if (!complete) return undefined;
  const graph = buildGraph(nodes, members);
  const tracking = trackDependencies(graph);
  const resolution = { packages, members, tracking, nodes: nodeMap };
  return resolution;
};

const canonicalPath = (path: string): string | undefined => {
  try {
    const canonical = realpathSync(path);
    return canonical;
  } catch {
    return undefined;
  }
};

const matchesGit = (
  source: string | null,
  git: string,
  target: Record<string, unknown>,
): boolean => {
  if (!source?.startsWith("git+")) return false;
  if (cargoSourceIdentity(source) !== cargoSourceIdentity(git)) return false;
  const url = source.slice(4);
  if (!URL.canParse(url)) return false;
  const query = new URL(url).searchParams;
  const refs = ["branch", "tag", "rev"];
  const matches = refs.every((key) => (target[key] ?? null) === query.get(key));
  return matches;
};

const cargoVersionRange = (range: string): string => {
  const comparators = range.split(",").map((item) => {
    const value = item.trim();
    const implicitCaret = /^\d/.test(value) && !value.includes("*");
    const comparator = implicitCaret ? `^${value}` : value;
    return comparator;
  });
  const normalized = comparators.join(" ");
  return normalized;
};

const registryReplacement = (registry: string, specification: unknown): Replacement | undefined => {
  if (typeof specification !== "string") return undefined;
  const range = cargoVersionRange(specification);
  if (!isVersionRangeSupported(range)) return undefined;
  const replacement: Replacement = { kind: "registry", value: registry, range };
  return replacement;
};

const pathReplacement = (base: string, path: string): Replacement | undefined => {
  const file = canonicalPath(resolve(base, path, "Cargo.toml"));
  if (!file) return undefined;
  const replacement: Replacement = { kind: "path", value: file, range: "" };
  return replacement;
};

const replacementIdentity = ({ target, base, registry }: CargoPatch): Replacement | undefined => {
  const table = isRecord(target) ? target : {};
  const { git, path, version } = table;
  if (typeof git === "string") {
    const replacement: Replacement = { kind: "git", value: git, range: "" };
    return replacement;
  }
  if (typeof path === "string") {
    const replacement = pathReplacement(base, path);
    return replacement;
  }
  const versionOnly = typeof target === "string";
  const specification = versionOnly ? target : version;
  const replacement = registryReplacement(registry, specification);
  return replacement;
};

const matchesRegistry = ({ source, version }: CargoPackage, replacement: Replacement): boolean => {
  if (!source) return false;
  const registrySource = source.startsWith("registry+") || source.startsWith("sparse+");
  if (!registrySource) return false;
  const sameRegistry = cargoSourceIdentity(source) === replacement.value;
  const matches = sameRegistry && satisfiesVersionRange(version, replacement.range);
  return matches;
};

const matchesReplacement = (
  pkg: CargoPackage,
  replacement: Replacement,
  target: CargoPatch["target"],
): boolean => {
  if (replacement.kind === "path") {
    const match = canonicalPath(pkg.manifest_path) === replacement.value;
    return match;
  }
  const git = replacement.kind === "git" && isRecord(target);
  if (git) {
    const match = matchesGit(pkg.source, replacement.value, target);
    return match;
  }
  const match = matchesRegistry(pkg, replacement);
  return match;
};

const matchingPackages = (
  patch: CargoPatch,
  packages: CargoPackage[],
): Map<string, CargoPackage> | undefined => {
  const replacement = replacementIdentity(patch);
  if (!replacement) return undefined;
  const { name } = patch.declaration;
  const matching = new Map<string, CargoPackage>();
  for (const pkg of packages) {
    if (pkg.name !== name) continue;
    if (matchesReplacement(pkg, replacement, patch.target)) matching.set(pkg.id, pkg);
  }
  return matching;
};

const dependencyKey = (alias: string, { kind, target }: DependencyKind) => {
  const name = alias.replaceAll("-", "_");
  const key = JSON.stringify([name, kind, target]);
  return key;
};

const LIBRARY_KINDS = new Set(["lib", "rlib", "dylib", "cdylib", "staticlib", "proc-macro"]);

const libraryNameMatches = (target: CargoTarget, name: string): boolean => {
  const library = target.kind.some((kind) => LIBRARY_KINDS.has(kind));
  const matches = library && target.name.replaceAll("-", "_") === name;
  return matches;
};

const dependencyMatches = (
  edge: CargoEdge,
  keys: ReadonlySet<string>,
  replacement: CargoPackage,
): boolean => {
  const usesLibraryName = replacement.targets.some((target) =>
    libraryNameMatches(target, edge.name),
  );
  const matches = edge.dep_kinds.some((kind) => {
    const renamed = keys.has(dependencyKey(edge.name, kind));
    const unrenamed = usesLibraryName && keys.has(dependencyKey("", kind));
    const found = renamed || unrenamed;
    return found;
  });
  return matches;
};

const sourceDependencies = (owner: CargoPackage, patch: CargoPatch): ReadonlySet<string> => {
  const { name } = patch.declaration;
  const { origin } = patch;
  const declared = owner.dependencies.filter((dependency) => {
    const { source } = dependency;
    const sameName = dependency.name === name;
    const matches = source && sameName && cargoSourceIdentity(source) === origin;
    return matches;
  });
  const keys = new Set(
    declared.map((dependency) => dependencyKey(dependency.rename ?? "", dependency)),
  );
  return keys;
};

const patchConsumer = (
  owner: CargoPackage,
  node: CargoNode | undefined,
  replacements: ReadonlyMap<string, CargoPackage>,
  patch: CargoPatch,
) => {
  const keys = sourceDependencies(owner, patch);
  for (const edge of node?.deps ?? []) {
    const replacement = replacements.get(edge.pkg);
    const used = replacement && dependencyMatches(edge, keys, replacement);
    if (used) return replacement;
  }
  return undefined;
};

const findConsumers = (patch: CargoPatch, resolution: CargoResolution) => {
  const replacements = matchingPackages(patch, resolution.packages);
  if (!replacements) return undefined;
  const consumers = new Map<string, CargoPackage>();
  if (!replacements.size) return consumers;
  for (const owner of resolution.packages) {
    const node = resolution.nodes.get(owner.id);
    const used = patchConsumer(owner, node, replacements, patch);
    if (used) consumers.set(owner.id, used);
  }
  return consumers;
};

const describeTransitiveUsage = (
  name: string,
  consumers: Map<string, CargoPackage>,
  tracking: DependencyTracking[string],
) => {
  for (const [parent, used] of consumers) {
    if (!Object.hasOwn(tracking.dependents, parent)) continue;
    const version = `${name}@${used.version} ${TRANSITIVE_DEPENDENCY_LABEL}`;
    return version;
  }
  return undefined;
};

const describeUsage = (
  name: string,
  member: string,
  consumers: Map<string, CargoPackage> | undefined,
  tracking: DependencyTracking[string],
): string => {
  const unknown = `${name} ${UNKNOWN_DEPENDENCY_LABEL}`;
  if (!consumers) return unknown;
  const direct = consumers.get(member);
  if (direct) {
    const version = `${name}@${direct.version}`;
    return version;
  }
  const transitive = describeTransitiveUsage(name, consumers, tracking);
  if (transitive) return transitive;
  const unused = `${name} ${UNUSED_OVERRIDE_LABEL}`;
  const description = tracking.complete ? unused : unknown;
  return description;
};

export const cargoPatchDependents = (
  patch: CargoPatch,
  resolution: CargoResolution,
): Record<string, string> => {
  const consumers = findConsumers(patch, resolution);
  const entries = resolution.members.map(({ id, name }) => {
    const usage = describeUsage(patch.declaration.name, id, consumers, resolution.tracking[id]);
    const entry = [name, usage] as const;
    return entry;
  });
  const dependents = Object.fromEntries(entries);
  return dependents;
};
