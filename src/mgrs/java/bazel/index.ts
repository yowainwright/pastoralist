import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, resolve } from "node:path";
import {
  trackDependencies,
  type DependencyDiagnostic,
  type DependencyManifest,
  type TrackedDependencies,
} from "../../../core/dep-tracker";
import {
  BAZEL_MODULE_FILENAME,
  BAZEL_WORKSPACE_FILENAMES,
  JAVA_MAX_INCLUDE_DEPTH,
} from "../constants";
import type { JavaDeclaration, JavaManager, JavaProject, MavenCoordinate } from "../types";
import {
  coordinateScope,
  createJavaProject,
  isRegularFile,
  javaDeclaration,
  javaRelativePath,
  joinScopes,
  parseMavenCoordinate,
} from "../utils";
import { groupBy } from "../../../utils";
import { readMavenInstallLock } from "./lockfile";
import { parseStarlark, type StarlarkValue } from "./starlark";
import {
  bazelWorkspaceRoot,
  booleanArgument,
  callCoordinate,
  classifyBazelCall,
  coordinateName,
  isArtifactSpec,
  listArgument,
  resolveLocalLabel,
  specCoordinate,
  stringArgument,
  type BazelCall,
} from "./utils";

type BazelReader = {
  root: string;
  sources: string[];
  exports: Map<string, Record<string, StarlarkValue>>;
  calls: BazelCall[];
};
type ArtifactSpec = { coordinate: MavenCoordinate; forced: boolean; source: string; dev: boolean };
type BazelRecord = { name: string; value: string; source: string; dev: boolean; scope?: string };
type BazelRepository = {
  name: string;
  artifacts: ArtifactSpec[];
  boms: BazelRecord[];
  targets: BazelRecord[];
  amended: string[];
  pinned: boolean;
  lock?: { label: string; file: string };
};
type BazelRepositories = Record<string, BazelRepository>;

const DEFAULT_REPOSITORY = "maven";
const NO_VALUES: Record<string, StarlarkValue> = {};
const NO_ARTIFACTS: ArtifactSpec[] = [];
const NO_RECORDS: BazelRecord[] = [];

export { bazelWorkspaceRoot } from "./utils";

export const detectBazelProject = (root: string): boolean => {
  const lockfile = isRegularFile(resolve(root, "maven_install.json"));
  if (lockfile) return true;
  const files = [BAZEL_MODULE_FILENAME].concat(BAZEL_WORKSPACE_FILENAMES);
  const detected = files.some((file) => declaresRulesJvmExternal(resolve(root, file)));
  return detected;
};

export const resolveBazelInput = (root: string): string | undefined => {
  const files = [BAZEL_MODULE_FILENAME].concat(BAZEL_WORKSPACE_FILENAMES);
  const paths = files.map((file) => resolve(root, file)).filter(isRegularFile);
  const declared = paths.filter(declaresRulesJvmExternal);
  const [input] = declared.concat(paths);
  return input;
};

const declaresRulesJvmExternal = (path: string): boolean => {
  if (!isRegularFile(path)) return false;
  const content = readFileSync(path, "utf8");
  const declared = /rules_jvm_external|maven_install/.test(content);
  return declared;
};

export const loadBazelProject = (path: string, root = bazelWorkspaceRoot(path)): JavaProject => {
  const selected = resolve(path);
  const reader = createBazelReader(root);
  readBazelFile(selected, reader, []);
  const repositories = collectRepositories(reader.calls);
  const declarations = Object.values(repositories).flatMap(repositoryDeclarations);
  const moduleName = bazelModuleName(reader.calls) ?? basename(root);
  const dependencies = bazelDependencies(repositories);
  const manifest: DependencyManifest = { path: selected, name: moduleName, dependencies };
  const { tracking, packageCount } = bazelTracking(repositories, manifest, root);
  const manager: JavaManager = "bazel";
  const manifests = [manifest];
  const { sources: files } = reader;
  const fields = { path, root, manager, declarations, manifests, sources: files, tracking };
  const input = Object.assign(fields, { packageCount, name: moduleName });
  const project = createJavaProject(input);
  return project;
};

const createBazelReader = (root: string): BazelReader => {
  const sources: string[] = [];
  const calls: BazelCall[] = [];
  const exports = new Map<string, Record<string, StarlarkValue>>();
  const reader: BazelReader = { root, sources, exports, calls };
  return reader;
};

const readBazelFile = (path: string, reader: BazelReader, stack: string[]) => {
  const cached = reader.exports.get(path);
  if (cached) return cached;
  const real = realpathSync(path);
  if (stack.includes(real)) throw new Error("Bazel load cycle");
  const tooDeep = stack.length >= JAVA_MAX_INCLUDE_DEPTH;
  if (tooDeep) throw new Error(`Bazel load depth exceeds ${JAVA_MAX_INCLUDE_DEPTH}`);
  const source = javaRelativePath(reader.root, path);
  reader.sources = reader.sources.concat(source);
  const nested = stack.concat(real);
  const loader = (label: string) => loadBazelLabel(label, path, reader, nested);
  const module = parseStarlark(readFileSync(path, "utf8"), loader);
  reader.exports.set(path, module.globals);
  const classified = module.calls.flatMap((call) => classifyBazelCall(call, path, source) ?? []);
  reader.calls = reader.calls.concat(classified);
  classified.forEach((call) => includeBazelFile(call, reader, nested));
  const { globals } = module;
  return globals;
};

const loadBazelLabel = (label: string, from: string, reader: BazelReader, stack: string[]) => {
  const path = resolveLocalLabel(label, reader.root, from);
  const available = path !== undefined && existsSync(path);
  if (!available) return NO_VALUES;
  const exports = readBazelFile(path, reader, stack);
  return exports;
};

const includeBazelFile = (call: BazelCall, reader: BazelReader, stack: string[]): void => {
  if (call.kind !== "include") return;
  const [label] = call.call.args;
  if (typeof label !== "string") throw new Error("Bazel include labels must be literal strings");
  const path = resolveLocalLabel(label, reader.root, call.file);
  const missing = path === undefined || !existsSync(path);
  if (missing) throw new Error(`Bazel include not found: ${label}`);
  readBazelFile(path, reader, stack);
};

const bazelModuleName = (calls: BazelCall[]): string | undefined => {
  const module = calls.find((call) => call.kind === "module");
  if (!module) return undefined;
  const name = stringArgument(module.call, "name");
  return name;
};

const collectRepositories = (calls: BazelCall[]): BazelRepositories => {
  const repositories = calls.reduce<BazelRepositories>((result, call) => {
    const handler = REPOSITORY_HANDLERS[call.kind];
    if (!handler) return result;
    const name = stringArgument(call.call, "name") ?? DEFAULT_REPOSITORY;
    const current = result[name] ?? emptyRepository(name);
    const updated = handler(current, call);
    const next = Object.assign(result, { [name]: updated });
    return next;
  }, {});
  return repositories;
};

const emptyRepository = (name: string): BazelRepository => {
  const artifacts: ArtifactSpec[] = [];
  const boms: BazelRecord[] = [];
  const targets: BazelRecord[] = [];
  const amended: string[] = [];
  const repository = { name, artifacts, boms, targets, amended, pinned: false };
  return repository;
};

const installRepository = (repository: BazelRepository, call: BazelCall): BazelRepository => {
  const { dev, file, source } = call;
  const artifacts = listArgument(call.call, "artifacts").map((item) => {
    const coordinate = specCoordinate(item);
    const forced = isArtifactSpec(item) && booleanArgument(item, "force_version");
    const spec = { coordinate, forced, source, dev };
    return spec;
  });
  const boms = listArgument(call.call, "boms").map((item) => bomRecord(item, source, dev));
  const targets = overrideTargets(call);
  const policy = stringArgument(call.call, "version_conflict_policy");
  const pinned = repository.pinned || policy === "pinned";
  const lockLabel =
    stringArgument(call.call, "lock_file") ?? stringArgument(call.call, "maven_install_json");
  const lock = lockLabel ? { label: lockLabel, file } : repository.lock;
  const merged = mergeRepository(repository, { artifacts, boms, targets });
  const result = Object.assign(merged, { pinned, lock });
  return result;
};

const bomRecord = (item: StarlarkValue, source: string, dev: boolean): BazelRecord => {
  if (typeof item !== "string") throw new Error("rules_jvm_external boms must be literal strings");
  const coordinate = parseMavenCoordinate(item);
  const name = coordinateName(coordinate);
  const { version: value } = coordinate;
  const record = { name, value, source, dev };
  return record;
};

const overrideTargets = (call: BazelCall): BazelRecord[] => {
  const value = call.call.kwargs.override_targets;
  const empty: BazelRecord[] = [];
  if (value === undefined) return empty;
  const dict = typeof value === "object" && value?.kind === "dict";
  if (!dict) throw new Error("rules_jvm_external override_targets must be a literal dict");
  const { dev, source } = call;
  const records = Object.entries(value.entries).map(([coordinates, target]) => {
    if (typeof target !== "string") throw new Error("override_targets values must be labels");
    const name = coordinateName(parseMavenCoordinate(coordinates));
    const record = { name, value: target, source, dev };
    return record;
  });
  return records;
};

const mergeRepository = (
  repository: BazelRepository,
  additions: Pick<BazelRepository, "artifacts" | "boms" | "targets">,
): BazelRepository => {
  const artifacts = repository.artifacts.concat(additions.artifacts);
  const boms = repository.boms.concat(additions.boms);
  const targets = repository.targets.concat(additions.targets);
  const merged = Object.assign({}, repository, { artifacts, boms, targets });
  return merged;
};

const artifactRepository = (repository: BazelRepository, call: BazelCall): BazelRepository => {
  const coordinate = callCoordinate(call.call);
  const forced = booleanArgument(call.call, "force_version");
  const { dev, source } = call;
  const spec = { coordinate, forced, source, dev };
  const artifacts = [spec];
  const merged = mergeRepository(repository, { artifacts, boms: NO_RECORDS, targets: NO_RECORDS });
  return merged;
};

const amendRepository = (repository: BazelRepository, call: BazelCall): BazelRepository => {
  const coordinates = stringArgument(call.call, "coordinates");
  const forced = booleanArgument(call.call, "force_version");
  const applies = coordinates && forced;
  if (!applies) return repository;
  const name = coordinateName(parseMavenCoordinate(coordinates));
  const amended = repository.amended.concat(name);
  const result = Object.assign({}, repository, { amended });
  return result;
};

const overrideRepository = (repository: BazelRepository, call: BazelCall): BazelRepository => {
  const coordinates = stringArgument(call.call, "coordinates");
  const target = stringArgument(call.call, "target");
  const complete = coordinates && target;
  if (!complete) throw new Error("rules_jvm_external overrides require coordinates and target");
  const name = coordinateName(parseMavenCoordinate(coordinates));
  const { dev, source } = call;
  const record = { name, value: target, source, dev };
  const targets = [record];
  const merged = mergeRepository(repository, {
    artifacts: NO_ARTIFACTS,
    boms: NO_RECORDS,
    targets,
  });
  return merged;
};

const REPOSITORY_HANDLERS: Partial<
  Record<BazelCall["kind"], (repository: BazelRepository, call: BazelCall) => BazelRepository>
> = {
  install: installRepository,
  workspace_install: installRepository,
  artifact: artifactRepository,
  amend_artifact: amendRepository,
  override: overrideRepository,
};

const repositoryDeclarations = (repository: BazelRepository): JavaDeclaration[] => {
  const defaultRepository = repository.name === DEFAULT_REPOSITORY;
  const context = defaultRepository ? "" : `repository:${repository.name}`;
  const artifacts = repository.artifacts.flatMap((spec) =>
    artifactDeclaration(repository, spec, context),
  );
  const boms = repository.boms.map((record) => recordDeclaration(record, "constraint", context));
  const targets = repository.targets.map((record) => recordDeclaration(record, "source", context));
  const declarations = artifacts.concat(boms, targets);
  return declarations;
};

const artifactDeclaration = (
  repository: BazelRepository,
  spec: ArtifactSpec,
  context: string,
): JavaDeclaration[] => {
  const name = coordinateName(spec.coordinate);
  const forced = spec.forced || repository.amended.includes(name);
  const tracked = forced || repository.pinned;
  const none: JavaDeclaration[] = [];
  if (!tracked) return none;
  const kind = forced ? "override" : "pin";
  const scope = coordinateScope(spec.coordinate, joinScopes(context, spec.dev ? "dev" : ""));
  const { source, coordinate, dev } = spec;
  const { version: value } = coordinate;
  const record = { name, value, source, dev, scope };
  const declaration = recordDeclaration(record, kind, context);
  const declarations = [declaration];
  return declarations;
};

const recordDeclaration = (
  record: BazelRecord,
  kind: JavaDeclaration["kind"],
  context: string,
): JavaDeclaration => {
  const scope = record.scope ?? joinScopes(context, record.dev ? "dev" : "");
  const { name, value, source } = record;
  const declaration = javaDeclaration({ name, value, kind, source, scope });
  return declaration;
};

const bazelDependencies = (repositories: BazelRepositories): Record<string, string> => {
  const artifacts = Object.values(repositories).flatMap((repository) => repository.artifacts);
  const entries = artifacts.map((spec) => [
    coordinateName(spec.coordinate),
    spec.coordinate.version || "*",
  ]);
  const boms = Object.values(repositories).flatMap((repository) => repository.boms);
  const bomEntries = boms.map((bom) => [bom.name, bom.value]);
  const dependencies = Object.fromEntries(entries.concat(bomEntries));
  return dependencies;
};

const bazelTracking = (
  repositories: BazelRepositories,
  manifest: DependencyManifest,
  root: string,
) => {
  const tracked = Object.values(repositories)
    .filter((repository) => repository.artifacts.length > 0)
    .map((repository) => repositoryTracking(repository, root));
  const evidence = mergeTracking(
    tracked.map((entry) => entry.tracking),
    manifest,
  );
  const packageCount = tracked.reduce((total, entry) => total + entry.count, 0);
  const tracking = { [manifest.path]: evidence };
  const result = { tracking, packageCount };
  return result;
};

const repositoryTracking = (repository: BazelRepository, root: string) => {
  const lockfile = repositoryLockfile(repository, root);
  const direct = repository.artifacts.map((spec) => coordinateName(spec.coordinate));
  if (!existsSync(lockfile)) {
    const diagnostic: DependencyDiagnostic = { lockfile, reason: "missing-lockfile" };
    const tracking = unknownTracking(direct, diagnostic);
    const result = { tracking, count: 0 };
    return result;
  }
  const lock = readLockOrDiagnostic(lockfile, direct);
  return lock;
};

const repositoryLockfile = (repository: BazelRepository, root: string): string => {
  const fallback = resolve(root, `${repository.name}_install.json`);
  if (!repository.lock) return fallback;
  const { label, file } = repository.lock;
  const path = resolveLocalLabel(label, root, file) ?? fallback;
  return path;
};

const readLockOrDiagnostic = (lockfile: string, direct: string[]) => {
  try {
    const result = trackLockfile(lockfile, direct);
    return result;
  } catch {
    const diagnostic: DependencyDiagnostic = {
      lockfile,
      reason: "invalid-or-unsupported-lockfile",
    };
    const tracking = unknownTracking(direct, diagnostic);
    const result = { tracking, count: 0 };
    return result;
  }
};

const trackLockfile = (lockfile: string, direct: string[]) => {
  const lock = readMavenInstallLock(lockfile);
  const entries = direct.map((name) => [name, preferredId(lock.ids[name], name)] as const);
  const directDependencies = Object.fromEntries(entries);
  const root = { directDependencies };
  const roots = { lockfile: root };
  const { packages, count } = lock;
  const tracking = trackDependencies({ packages, roots }).lockfile;
  const result = { tracking, count };
  return result;
};

const preferredId = (ids: string[] | undefined, name: string): string => {
  const candidates = ids ?? [];
  const exact = candidates.find((id) => id === name);
  const id = exact ?? candidates[0] ?? name;
  return id;
};

const unknownTracking = (
  direct: string[],
  diagnostic: DependencyDiagnostic,
): TrackedDependencies => {
  const dependents = Object.fromEntries(direct.map((name) => [name, [name]]));
  const tracking: TrackedDependencies = { dependents, complete: false, diagnostic };
  return tracking;
};

const mergeTracking = (
  entries: TrackedDependencies[],
  manifest: DependencyManifest,
): TrackedDependencies => {
  const empty = Object.keys(manifest.dependencies).length === 0;
  const dependents = mergeDependents(entries);
  const complete = !empty && entries.every((entry) => entry.complete);
  const diagnostic = entries.find((entry) => entry.diagnostic)?.diagnostic;
  const missing = entries.flatMap((entry) => entry.missingReferences ?? []);
  const evidence: TrackedDependencies = { dependents, complete };
  const hasMissing = missing.length > 0;
  const missingReferences = hasMissing ? missing : undefined;
  const optional = Object.entries({ missingReferences, diagnostic }).filter(([, value]) => value);
  const result = Object.assign(evidence, Object.fromEntries(optional));
  return result;
};

type DependentEdge = { name: string; parent: string };

const mergeDependents = (entries: TrackedDependencies[]): Record<string, string[]> => {
  const edges = entries.flatMap((entry) => Object.entries(entry.dependents));
  const pairs = edges.flatMap(dependentEdges);
  const grouped = groupBy(pairs, (edge) => edge.name);
  const entriesByName = Array.from(grouped, ([name, group]) => {
    const parents = Array.from(new Set(group.map((edge) => edge.parent))).toSorted();
    const entry = [name, parents] as const;
    return entry;
  });
  const dependents = Object.fromEntries(entriesByName);
  return dependents;
};

const dependentEdges = ([name, parents]: [string, string[]]): DependentEdge[] => {
  const pairs = parents.map((parent): DependentEdge => ({ name, parent }));
  return pairs;
};
