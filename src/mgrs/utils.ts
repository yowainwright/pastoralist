import * as fs from "fs";
import type {
  DependencyManifest,
  DependencyDiagnostic,
  DependencyDiagnosticReporter,
  ResolvedDependencyGraph,
} from "../core/dep-tracker";
import type {
  DependencyGroups,
  EcosystemDeclaration,
  ManifestResolver,
  NativeManager,
} from "./types";
import { IS_DEBUGGING } from "../constants";
import { logger } from "../observability";
import { countBy } from "../utils";
import type {
  Options,
  OverrideValue,
  PastoralistJSON,
  SecurityPackage,
  PackageManagerEngine,
} from "../types";
import type { DependencyGraph, OverrideField } from "./types";

const log = logger({ file: "mgrs/utils.ts", isLogging: IS_DEBUGGING });
const ambiguousParentsByGraph = new WeakMap<DependencyGraph, Record<string, string[]>>();

export const nativeDeclarationKey = (
  manager: NativeManager,
  declaration: EcosystemDeclaration,
): string => {
  const { ecosystem, kind, source, scope, name, value } = declaration;
  const legacyManager = manager === "uv" || manager === "pdm";
  const legacySource = source === "pyproject.toml" && scope === "";
  const legacy = legacyManager && legacySource && kind === "override";
  const legacyKey = `${name}@${value}`;
  if (legacy) return legacyKey;
  const key = JSON.stringify([manager, ecosystem, kind, source, scope, name, value]);
  return key;
};

export const assertNativeTrackingOptions = (options: Options): void => {
  const bestCaseEnabled = options.bestCase?.enabled === true;
  const operations = [
    options.checkSecurity,
    options.forceSecurityRefactor,
    options.removeUnused,
    bestCaseEnabled,
  ];
  const unsupported = operations.some(Boolean);
  if (!unsupported) return;
  const manager = options.nativeProject?.manager ?? "uv";
  throw new Error(
    `${manager} supports override tracking only; security checks, fixes, and removal are not supported yet`,
  );
};

export const getDevPackageManager = (config: PastoralistJSON): PackageManagerEngine | undefined => {
  const engines = config.devEngines?.packageManager;
  if (!Array.isArray(engines)) return engines;
  const engine = engines.find(({ name }) => name === "pnpm") ?? engines[0];
  return engine;
};

export const getExistingOverrideField = (config: PastoralistJSON): OverrideField | null => {
  if (config.resolutions !== undefined) return "resolutions";
  if (config.overrides !== undefined) return "overrides";
  if (config.pnpm?.overrides !== undefined) return "pnpm";
  return null;
};

const applyPnpmOverrides = (
  config: PastoralistJSON,
  overrides: Record<string, OverrideValue>,
): PastoralistJSON => {
  const pnpm = Object.assign({}, config.pnpm, { overrides });
  const updated = Object.assign({}, config, { pnpm });
  return updated;
};

export const applyOverridesToConfig = (
  config: PastoralistJSON,
  overrides: Record<string, OverrideValue> | Record<string, string>,
  fieldType: OverrideField | null,
): PastoralistJSON => {
  if (fieldType === "pnpm") {
    const updated = applyPnpmOverrides(config, overrides);
    return updated;
  }
  const isRootField = fieldType === "resolutions" || fieldType === "overrides";
  if (!isRootField) return config;
  const updated = Object.assign({}, config, { [fieldType]: overrides });
  return updated;
};

export const getPopulatedPackages = (
  packages: SecurityPackage[],
): SecurityPackage[] | undefined => {
  if (packages.length === 0) return undefined;
  return packages;
};

export const addDependencyParent = (
  graph: DependencyGraph,
  dependency: string,
  parent: string,
): void => {
  const parents = graph[dependency] ?? [];
  graph[dependency] = parents.concat(parent);
};

export const addPackageDependencies = (
  graph: DependencyGraph,
  parent: string,
  dependencies: Record<string, unknown>,
): void => {
  Object.keys(dependencies).forEach((dependency) => {
    addDependencyParent(graph, dependency, parent);
  });
};

const findAmbiguousPackageNames = (packages: Pick<SecurityPackage, "name">[]): Set<string> => {
  const counts = countBy(packages, (pkg) => pkg.name);
  const duplicateNames = Array.from(counts)
    .filter(([, count]) => count > 1)
    .map(([name]) => name);
  const ambiguousNames = new Set(duplicateNames);
  return ambiguousNames;
};

const filterAmbiguousParents = (parents: string[], ambiguousNames: Set<string>): string[] => {
  const unambiguousParents = parents.filter((parent) => !ambiguousNames.has(parent));
  return unambiguousParents;
};

const filterAmbiguousEntry = (
  [dependency, parents]: [string, string[]],
  ambiguousNames: Set<string>,
): [string, string[]] => {
  const unambiguousParents = filterAmbiguousParents(parents, ambiguousNames);
  const filteredEntry: [string, string[]] = [dependency, unambiguousParents];
  return filteredEntry;
};

const hasUnambiguousDependencyName = (
  [dependency]: [string, string[]],
  ambiguousNames: Set<string>,
): boolean => {
  const isUnambiguous = !ambiguousNames.has(dependency);
  return isUnambiguous;
};

const hasParents = ([, parents]: [string, string[]]): boolean => {
  const hasParentEntries = parents.length > 0;
  return hasParentEntries;
};

const getAmbiguousParentEntry = (
  [dependency, parents]: [string, string[]],
  ambiguousNames: Set<string>,
): [string, string[]] | undefined => {
  const isAmbiguousDependency = ambiguousNames.has(dependency);
  const ambiguousParents = parents.filter((parent) => ambiguousNames.has(parent));
  const parentsToKeep = isAmbiguousDependency ? parents : ambiguousParents;
  if (parentsToKeep.length === 0) return undefined;
  const entry: [string, string[]] = [dependency, parentsToKeep];
  return entry;
};

const getAmbiguousParentEntries = (
  graph: DependencyGraph,
  ambiguousNames: Set<string>,
): Array<[string, string[]]> => {
  const possibleEntries = Object.entries(graph).map((entry) =>
    getAmbiguousParentEntry(entry, ambiguousNames),
  );
  const entries = possibleEntries.filter(
    (entry): entry is [string, string[]] => entry !== undefined,
  );
  return entries;
};

export const getAmbiguousDependencyParents = (
  graph: DependencyGraph | undefined,
): Record<string, string[]> => {
  if (!graph) {
    const emptyParents: Record<string, string[]> = {};
    return emptyParents;
  }
  const ambiguousParents = ambiguousParentsByGraph.get(graph) ?? {};
  return ambiguousParents;
};

export const filterAmbiguousDependencyEdges = (
  graph: DependencyGraph,
  packages: Pick<SecurityPackage, "name">[],
): DependencyGraph => {
  const ambiguousNames = findAmbiguousPackageNames(packages);
  const unambiguousEntries = Object.entries(graph).filter((entry) =>
    hasUnambiguousDependencyName(entry, ambiguousNames),
  );
  const entries = unambiguousEntries
    .map((entry) => filterAmbiguousEntry(entry, ambiguousNames))
    .filter(hasParents);
  const filteredGraph = Object.fromEntries(entries);
  const ambiguousParentEntries = getAmbiguousParentEntries(graph, ambiguousNames);
  const hasAmbiguousParents = ambiguousParentEntries.length > 0;
  if (hasAmbiguousParents) {
    const ambiguousParents = Object.fromEntries(ambiguousParentEntries);
    ambiguousParentsByGraph.set(filteredGraph, ambiguousParents);
  }
  return filteredGraph;
};

export const countPatternLockPackages = (lockPath: string, pattern: RegExp): number => {
  try {
    const content = fs.readFileSync(lockPath, "utf8");
    const matches = content.match(pattern);
    const count = matches ? matches.length : 0;
    return count;
  } catch {
    log.debug("Could not count locked packages", "countPatternLockPackages", lockPath);
    return 0;
  }
};

export const mergeDependencyGroups = (groups: DependencyGroups): Record<string, string> =>
  Object.assign(
    {},
    groups.peerDependencies,
    groups.devDependencies,
    groups.dependencies,
    groups.optionalDependencies,
  );

export const unresolvedDependency = (parent: string, name: string): string => `\0${parent}>${name}`;

export const readLockGraph = (
  path: string,
  parse: (content: string) => ResolvedDependencyGraph,
  report?: DependencyDiagnosticReporter,
): ResolvedDependencyGraph | undefined => {
  const content = readGraphContent(path, report);
  if (content === undefined) return undefined;
  try {
    const graph = parse(content);
    return graph;
  } catch {
    report?.({ lockfile: path, reason: "invalid-or-unsupported-lockfile" });
    return undefined;
  }
};

const readGraphContent = (lockfile: string, report?: DependencyDiagnosticReporter) => {
  try {
    const content = fs.readFileSync(lockfile, "utf8");
    return content;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const reason = getLockReadFailureReason(code);
    report?.({ lockfile, reason });
    return undefined;
  }
};

const getLockReadFailureReason = (code?: string): DependencyDiagnostic["reason"] => {
  if (code === "ENOENT") return "missing-lockfile";
  return "unreadable-lockfile";
};

const createManifestRoot = (manifest: DependencyManifest, resolveDependency: ManifestResolver) => {
  const dependencies = Object.entries(manifest.dependencies).map(([name, range]) => {
    const id = resolveDependency(manifest, name, range);
    const entry = [name, id];
    return entry;
  });
  const directDependencies = Object.fromEntries(dependencies);
  const root = { directDependencies };
  return root;
};

export const createManifestRoots = (
  manifests: DependencyManifest[],
  resolveDependency: ManifestResolver,
): ResolvedDependencyGraph["roots"] => {
  const entries = manifests.map((manifest) => {
    const root = createManifestRoot(manifest, resolveDependency);
    const entry = [manifest.path, root];
    return entry;
  });
  const roots = Object.fromEntries(entries);
  return roots;
};
