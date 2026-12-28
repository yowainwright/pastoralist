import { IS_DEBUGGING } from "../../constants";
import { resolveDependencyTracking } from "./utils";
import { getProjectDependencyUsage, type DependencyManifest } from "../dep-tracker";
import type { DependencyGraphContext, RootDependencyContext } from "./types";
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, relative, resolve, sep } from "node:path";
import type {
  Appendix,
  Options,
  SecurityAlert,
  AppendixItem,
  PastoralistJSON,
  OverridesType,
  WriteResultContext,
} from "../../types";
import { logger } from "../../observability";
import { mavenDependencyKey } from "../../mgrs/java/maven";
import { assertNativeTrackingOptions, nativeDeclarationKey } from "../../mgrs/utils";
import type {
  DeclarationOwner,
  EcosystemDeclaration,
  MavenDeclaration,
  NativeDeclaration,
  NativeProject,
} from "../../mgrs/types";
import type { PythonDeclaration } from "../../mgrs/py/types";
import { pick } from "../../utils";
import {
  clearDependencyGraphCache,
  clearDependencyTreeCache,
  jsonCache,
  getFullDependencyCount,
  getDependencyGraphStatus,
  getLockfileDependencyTree,
} from "../package";
import {
  mergeOverridePaths,
  checkMonorepoOverrides,
  processWorkspacePackages,
} from "../workspaces";
import { attachPatchesToAppendix, detectPatches, findUnusedPatches } from "../patches";
import {
  getOverridesByType,
  resolveOverrideSource,
  resolveOverridesFromSource,
} from "../overrides";
import { updateAppendix, constructAppendix } from "../appendix";
import { UNKNOWN_DEPENDENCY_LABEL } from "../appendix/constants";
import {
  buildAppendixItem,
  carryExistingLedgers,
  dropSupersededUnusedDependents,
  mergeAppendixDependents,
  normalizeAppendix,
} from "../appendix/utils";
import {
  findUnusedAppendixEntries,
  removeAppendixKeys,
  removeOverrideKeys,
  isKeptEntry,
  parseOverridePackageName,
  isResolvablePackageName,
} from "../appendix/utils";
import { writeResult, determineProcessingMode, findPackageFiles } from "./utils";
import type { SecurityProviderType } from "../security/types";
import type {
  OverrideChangeCounts,
  ProcessingMode,
  SeverityCounts,
  UpdateContext,
  UpdateMetrics,
  UpdateRuntime,
  WritableUpdateContext,
} from "./types";

export const update = (options: Options): UpdateContext => {
  if (options.nativeProject) assertNativeTrackingOptions(options);
  if (options?.clearCache === true) clearUpdateCaches();

  const runtime = createUpdateRuntime(options);
  if (!options.config) {
    const result = createMissingConfigContext(options, runtime);
    return result;
  }

  const ctx = runUpdatePipeline(createInitialContext(options, runtime));
  logUpdateComplete(ctx);
  return ctx;
};

const stepDetectPatches = (ctx: UpdateContext): UpdateContext => {
  if (ctx.options.nativeProject) return ctx;
  const patchMap = detectPatches(ctx.root);
  const patchedPackages = Object.keys(patchMap);

  if (patchedPackages.length > 0) {
    ctx.log.debug(`Found patches for packages: ${patchedPackages.join(", ")}`, "stepDetectPatches");
  }

  const result = Object.assign({}, ctx, { patchMap });
  return result;
};

const stepPrepareOverrides = (ctx: UpdateContext): UpdateContext => {
  const { config, path: manifestPath } = ctx;
  if (!config) return ctx;

  if (ctx.options.nativeProject) {
    const overrides = config.overrides ?? {};
    const result = Object.assign({}, ctx, { overrides });
    return result;
  }

  const overrideSource = resolveOverrideSource({ config, manifestPath });
  const overridesData = resolveOverridesFromSource(overrideSource);
  let overrides = getOverridesByType(overridesData) || {};

  if (ctx.options?.securityOverrides) {
    ctx.log.debug("Merging security overrides", "stepPrepareOverrides");
    overrides = Object.assign({}, overrides, ctx.options.securityOverrides);
  }

  const result = Object.assign({}, ctx, { overrideSource, overridesData, overrides });
  return result;
};

const stepDetermineMode = (ctx: UpdateContext): UpdateContext => {
  if (!ctx.config) return ctx;
  if (ctx.options.nativeProject) {
    const mode = determineNativeMode(ctx);
    return mode;
  }

  const overrides = ctx.overrides || {};
  const hasRootOverrides = Object.keys(overrides).length > 0;
  const { dependencies, devDependencies, peerDependencies } = ctx.config;
  const rootDeps = Object.assign({}, dependencies, devDependencies, peerDependencies);

  const missingInRoot = checkMonorepoOverrides(overrides, rootDeps, ctx.log, ctx.options);
  const modeArgs = [hasRootOverrides, missingInRoot, ctx.log] as const;
  const mode = determineProcessingMode(ctx.options, ctx.config, ...modeArgs);

  const result = Object.assign({}, ctx, { hasRootOverrides, rootDeps, missingInRoot, mode });
  return result;
};

const determineNativeMode = (ctx: UpdateContext): UpdateContext => {
  const overrides = ctx.overrides ?? {};
  const hasRootOverrides = Object.keys(overrides).length > 0;
  const rootDeps = ctx.config?.dependencies ?? {};
  const missingInRoot: string[] = [];
  const mode: ProcessingMode = { mode: "root", depPaths: null, hasRootOverrides, missingInRoot };
  const result = Object.assign({}, ctx, { hasRootOverrides, rootDeps, missingInRoot, mode });
  return result;
};

const stepProcessWorkspaces = (ctx: UpdateContext): UpdateContext => {
  if (!canProcessWorkspaceStep(ctx)) return ctx;
  const { depPaths } = ctx.mode;
  const shouldProcessWorkspaces = depPaths && depPaths.length > 0;
  if (!shouldProcessWorkspaces) return ctx;

  const ignore = ctx.options?.ignore || [];
  const packageJsonFiles = findPackageFiles(depPaths, ctx.root, ignore, ctx.log);
  if (packageJsonFiles.length === 0) return ctx;

  const workspaceContext = buildWorkspaceContext(ctx, packageJsonFiles);
  return workspaceContext;
};

const canProcessWorkspaceStep = (
  ctx: UpdateContext,
): ctx is UpdateContext & {
  config: NonNullable<UpdateContext["config"]>;
  mode: NonNullable<UpdateContext["mode"]>;
} => {
  const hasConfig = Boolean(ctx.config);
  const hasMode = Boolean(ctx.mode);
  const canProcess = hasConfig && hasMode;
  return canProcess;
};

const buildWorkspaceContext = (ctx: UpdateContext, packageJsonFiles: string[]): UpdateContext => {
  ctx.log.debug(
    `Processing ${packageJsonFiles.length} workspace packages`,
    "stepProcessWorkspaces",
  );

  const { graphContext, workspaceOptions } = createWorkspaceAppendixOptions(ctx, packageJsonFiles);
  const { appendix: workspaceAppendix, allWorkspaceDeps } = processWorkspacePackages(
    packageJsonFiles,
    ctx.overridesData,
    ctx.log,
    workspaceOptions,
  );

  const result = Object.assign({}, ctx, graphContext, { workspaceAppendix, allWorkspaceDeps });
  return result;
};

const createWorkspaceAppendixOptions = (ctx: UpdateContext, files: string[]) => {
  const graphContext = resolveDependencyGraphContext(ctx, files);
  const dependencyContext = pick(graphContext, [
    "dependencyTree",
    "dependencyGraph",
    "dependencyGraphAmbiguousParents",
    "dependencyTracking",
  ]);
  const workspaceOptions = { constructAppendix, dependencyContext };
  const result = { graphContext, workspaceOptions };
  return result;
};

const stepExtractExistingAppendix = (ctx: UpdateContext): UpdateContext => {
  const { config, overrides } = ctx;
  const isMissingRequiredData = !config || !overrides;
  if (isMissingRequiredData) return ctx;

  const existingAppendix = normalizeAppendix(config.pastoralist?.appendix || {});

  const result = Object.assign({}, ctx, { existingAppendix });
  return result;
};

const buildNativeDeclaration = (
  ctx: UpdateContext,
  declaration: EcosystemDeclaration,
  graph: RootDependencyContext,
): [string, AppendixItem] => {
  const manager = ctx.options.nativeProject!.manager;
  const key = nativeDeclarationKey(manager, declaration);
  const native = createNativeDeclaration(ctx, declaration, key);
  const { ecosystem } = declaration;
  const entry = buildNativeEntry(ctx, declaration, graph, key);
  const item = Object.assign({}, entry, { ecosystem, native });
  const result: [string, AppendixItem] = [key, item];
  return result;
};

const buildNativeEntry = (
  ctx: UpdateContext,
  declaration: EcosystemDeclaration,
  graph: RootDependencyContext,
  key: string,
): AppendixItem => {
  if (declaration.ecosystem === "Maven") {
    const entry = buildMavenEntry(ctx, declaration, key);
    return entry;
  }
  const { name, value } = declaration;
  const overrides = { [name]: value };
  const built = buildNativeManifests(ctx, overrides, graph, declaration);
  const entry = Object.values(built)[0] ?? {};
  return entry;
};

const buildMavenEntry = (ctx: UpdateContext, declaration: MavenDeclaration, id: string) => {
  const owners = ctx.options.nativeProject?.declarationOwners?.get(id);
  const name = ctx.config?.name ?? "root";
  const dependencies = ctx.config?.dependencies ?? {};
  const { path } = ctx;
  const manifests = owners ? Array.from(owners) : [{ path, name, dependencies }];
  const dependents = mavenDependents(declaration, manifests);
  const entry = buildAppendixItem(dependents, undefined, undefined, {}, ctx.options.addedDate);
  return entry;
};

const directRequests = (owner: DeclarationOwner, key: string, name: string) => {
  const versions = owner.requestedVersions?.get(key) ?? [owner.dependencies[key]];
  const requests = versions.map((version) => `${name}@${version}`).join(", ");
  return requests;
};

const mavenDependents = (declaration: MavenDeclaration, manifests: DeclarationOwner[]) => {
  const { name, scope, kind } = declaration;
  const key = mavenDependencyKey(name, scope);
  const direct = manifests.filter((owner) => kind === "override" && owner.dependencies[key]);
  const selected = direct.length ? direct : manifests;
  const entries = selected.map((owner) => {
    const description = direct.length
      ? directRequests(owner, key, name)
      : `${name} ${UNKNOWN_DEPENDENCY_LABEL}`;
    const entry = [owner.name ?? "root", description] as const;
    return entry;
  });
  const dependents = Object.fromEntries(entries);
  return dependents;
};

const createNativeDeclaration = (
  ctx: UpdateContext,
  declaration: EcosystemDeclaration,
  key: string,
): NativeDeclaration => {
  const { manager, input } = ctx.options.nativeProject!;
  const previous = ctx.existingAppendix?.[key]?.native?.inputs ?? [];
  const owners = input ? previous.concat(input) : undefined;
  const inputs = owners ? Array.from(new Set(owners)) : undefined;
  const root = nativeProjectIdentity(ctx);
  const native = Object.assign({}, declaration, { manager, root, inputs });
  return native;
};

const buildNativeManifests = (
  ctx: UpdateContext,
  overrides: OverridesType,
  graph: RootDependencyContext,
  declaration: PythonDeclaration,
): Appendix => {
  const manifests = ctx.options.nativeProject?.manifests;
  if (!manifests) {
    const appendix = buildRootAppendix(ctx, ctx.config!, overrides, graph);
    return appendix;
  }
  const selected = selectNativeManifests(ctx, declaration, manifests);
  const built = selected.map((manifest) => buildNativeMember(ctx, manifest, overrides, graph));
  const appendix = built.reduce(mergeNativeAppendix, {});
  return appendix;
};

const selectNativeManifests = (
  ctx: UpdateContext,
  declaration: PythonDeclaration,
  manifests: DependencyManifest[],
): DependencyManifest[] => {
  const root = ctx.options.nativeProject?.root ?? ctx.root;
  const source = resolve(root, declaration.source);
  const memberSource =
    ctx.options.nativeProject?.manager === "uv" && declaration.source !== "pyproject.toml";
  const shadowed = shadowedNativeSources(ctx, declaration, root);
  const selected = manifests.filter(({ path }) => {
    const manifestPath = resolve(path);
    const matchesSource = manifestPath === source;
    if (memberSource) return matchesSource;
    const inherited = !shadowed.has(manifestPath);
    return inherited;
  });
  return selected;
};

const shadowedNativeSources = (
  ctx: UpdateContext,
  declaration: PythonDeclaration,
  root: string,
): Set<string> => {
  const empty = new Set<string>();
  if (declaration.kind !== "source") return empty;
  const declarations = ctx.options.nativeProject?.declarations ?? [];
  const overrides = declarations.filter((entry) => {
    const samePackage = entry.kind === "source" && entry.name === declaration.name;
    const otherOwner = entry.source !== declaration.source;
    const shadowed = samePackage && otherOwner;
    return shadowed;
  });
  const paths = overrides.map(({ source }) => resolve(root, source));
  const owners = new Set(paths);
  return owners;
};

const buildNativeMember = (
  ctx: UpdateContext,
  manifest: DependencyManifest,
  overrides: OverridesType,
  graph: RootDependencyContext,
): Appendix => {
  const { path, name, dependencies } = manifest;
  const config = Object.assign({}, ctx.config, { name, dependencies });
  const context = Object.assign({}, ctx, { path, config });
  const appendix = buildRootAppendix(context, config, overrides, graph);
  return appendix;
};

const mergeNativeAppendix = (appendix: Appendix, built: Appendix): Appendix => {
  const merged = Object.entries(built).reduce(
    (result, [key, item]) => mergeAppendixDependents(result, key, item),
    appendix,
  );
  return merged;
};

const stepBuildAppendix = (ctx: UpdateContext): UpdateContext => {
  const { config, overrides } = ctx;
  if (!config) return ctx;
  if (!overrides) return ctx;
  const graphContext = resolveDependencyGraphContext(ctx);
  const rootAppendix = buildProjectAppendix(ctx, graphContext);
  const mergedAppendix = dropSupersededUnusedDependents(mergeWorkspaceAppendix(ctx, rootAppendix));
  const refreshed = refreshEcosystemAppendix(ctx, mergedAppendix);
  const result = Object.assign({}, ctx, graphContext, refreshed);
  return result;
};

const mergeWorkspaceAppendix = (ctx: UpdateContext, appendix: Appendix): Appendix => {
  if (!ctx.workspaceAppendix) return appendix;
  ctx.log.debug("Merging workspace appendix with root appendix", "stepBuildAppendix");
  const mergedAppendix = Object.entries(ctx.workspaceAppendix).reduce(
    (acc, [key, value]) => mergeAppendixDependents(acc, key, value),
    appendix,
  );
  return mergedAppendix;
};

const refreshEcosystemAppendix = (ctx: UpdateContext, fresh: Appendix) => {
  if (ctx.options.nativeProject?.declarations) {
    const refreshed = refreshNativeAppendix(ctx, fresh);
    return refreshed;
  }
  if (hasSharedAppendix(ctx)) {
    const shared = getSharedAppendix(ctx, fresh);
    return shared;
  }
  const appendix = carryExistingLedgers(fresh, ctx.existingAppendix ?? {}, ctx.overrides);
  const result = { appendix };
  return result;
};

const getSharedAppendix = (ctx: UpdateContext, fresh: Appendix) => {
  const defaultEcosystem = ctx.options.nativeProject ? "PyPI" : "npm";
  const ecosystem = ctx.options.appendixEcosystem ?? defaultEcosystem;
  const existing = ctx.config?.pastoralist?.appendix ?? {};
  const legacyUvEntries = getLegacyUvEntries(ctx, fresh);
  const { selected, foreign } = partitionEcosystemAppendix(
    existing,
    ecosystem,
    legacyUvEntries,
    ctx,
  );
  const refreshed = carryExistingLedgers(fresh, normalizeAppendix(selected), ctx.overrides);
  const appendix = tagAppendix(refreshed, ecosystem);
  const result = { appendix, foreignAppendix: foreign };
  return result;
};

const partitionEcosystemAppendix = (
  existing: Appendix,
  ecosystem: AppendixItem["ecosystem"],
  legacyUvEntries: Appendix | undefined,
  ctx: UpdateContext,
) => {
  const selected: Appendix = {};
  const foreign: Appendix = {};
  const sources = nativeSourcePaths(ctx.options.nativeProject);
  Object.entries(existing).forEach(([key, item]) => {
    const matchesLegacyUv = legacyUvEntries && Object.hasOwn(legacyUvEntries, key);
    const legacyEcosystem = matchesLegacyUv ? "PyPI" : "npm";
    const matchesEcosystem = (item.ecosystem ?? legacyEcosystem) === ecosystem;
    const isSelected = item.native ? matchesNativeOwner(ctx, item, sources) : matchesEcosystem;
    const target = isSelected ? selected : foreign;
    target[key] = item;
  });
  const partitioned = { selected, foreign };
  return partitioned;
};

const tagAppendix = (appendix: Appendix, ecosystem: AppendixItem["ecosystem"]): Appendix => {
  const entries = Object.entries(appendix).map(([key, item]) => {
    const tagged = Object.assign({}, item, { ecosystem });
    const entry = [key, tagged] as const;
    return entry;
  });
  const tagged = Object.fromEntries(entries);
  return tagged;
};

const getLegacyUvEntries = (ctx: UpdateContext, fresh: Appendix): Appendix | undefined => {
  const { nativeProject, appendixEcosystem, path, root, appendixTarget } = ctx.options;
  const usesImplicitNativeEcosystem = nativeProject?.manager === "uv" && !appendixEcosystem;
  if (!usesImplicitNativeEcosystem) return undefined;
  const hasTaggedEntries = Object.values(ctx.existingAppendix ?? {}).some((item) => item.ecosystem);
  if (hasTaggedEntries) return undefined;
  const manifest = path ?? Object.keys(nativeProject.tracking)[0];
  const manifestDir = manifest ? dirname(manifest) : root;
  const ledgerDir = appendixTarget && dirname(appendixTarget.path);
  const hasJavaScriptManifest = [manifestDir, ledgerDir].some(
    (dir) => dir && existsSync(resolve(dir, "package.json")),
  );
  if (hasJavaScriptManifest) return undefined;
  return fresh;
};

const refreshNativeAppendix = (ctx: UpdateContext, fresh: Appendix) => {
  const { selected, foreignAppendix } = partitionNativeAppendix(ctx, fresh);
  const gradle = ctx.options.nativeProject?.manager === "gradle";
  const existing = gradle ? migrateGradleSubstitutions(fresh, selected) : selected;
  const appendix = carryExistingLedgers(fresh, existing);
  const refreshed = { appendix, foreignAppendix };
  return refreshed;
};

const legacySubstitutionKey = ({ native }: AppendixItem) => {
  const substitution = native?.manager === "gradle" && native.kind === "source";
  if (!substitution) return undefined;
  const parts = native.scope.split("; ");
  const scope = parts.filter((part) => !part.startsWith("requestedVersion=")).join("; ");
  if (scope === native.scope) return undefined;
  const previous = Object.assign({}, native, { scope });
  const key = nativeDeclarationKey("gradle", previous);
  return key;
};

const substitutionSuccessors = (fresh: Appendix, selected: Appendix) => {
  const alreadyVersioned = new Set(Object.values(selected).map(legacySubstitutionKey));
  const successors = new Map<string, string>();
  Object.entries(fresh).forEach(([key, item]) => {
    const legacy = legacySubstitutionKey(item);
    const oldEntry = legacy && selected[legacy];
    if (!oldEntry) return;
    if (alreadyVersioned.has(legacy)) return;
    const ambiguous = fresh[legacy] || successors.has(legacy);
    if (ambiguous) {
      const { name, source, value } = item.native!;
      throw new Error(
        `Ambiguous Gradle substitution for ${name} in ${source}. Multiple rules target ${value} and match the same old appendix key. No changes were written.`,
      );
    }
    successors.set(legacy, key);
  });
  return successors;
};

const migrateGradleSubstitutions = (fresh: Appendix, selected: Appendix): Appendix => {
  const successors = substitutionSuccessors(fresh, selected);
  if (!successors.size) return selected;
  const entries = Object.entries(selected).map(
    ([key, item]) => [successors.get(key) ?? key, item] as const,
  );
  const migrated = Object.fromEntries(entries);
  return migrated;
};

const partitionNativeAppendix = (ctx: UpdateContext, fresh: Appendix) => {
  const selected: Appendix = {};
  const foreignAppendix: Appendix = {};
  const sources = nativeSourcePaths(ctx.options.nativeProject);
  const perInput = ctx.options.nativeProject?.manager !== "gradle";
  Object.entries(ctx.existingAppendix ?? {}).forEach(([key, item]) => {
    const owned = ownsNativeEntry(ctx, item, fresh[key], sources);
    const missing = !Object.hasOwn(fresh, key);
    const release = owned && missing;
    const previous = release ? withoutNativeInput(ctx, item) : item;
    const hasOwners = Boolean(previous.native?.inputs?.length);
    const shared = release && perInput && hasOwners;
    const selectedOwner = owned && !shared;
    const target = selectedOwner ? selected : foreignAppendix;
    target[key] = selectedOwner ? item : previous;
  });
  const partitioned = { selected, foreignAppendix };
  return partitioned;
};

const ownsNativeEntry = (
  ctx: UpdateContext,
  item: AppendixItem,
  fresh: AppendixItem | undefined,
  sources: Set<string>,
): boolean => {
  const legacy = !item.native && item.ecosystem === "PyPI";
  if (legacy) {
    const owned = Boolean(fresh) || ownsLegacyNativeAppendix(ctx);
    return owned;
  }
  const active = Boolean(fresh);
  const owned = matchesNativeOwner(ctx, item, sources, active);
  return owned;
};

const withoutNativeInput = (ctx: UpdateContext, item: AppendixItem): AppendixItem => {
  const owners = item.native?.inputs;
  const input = ctx.options.nativeProject?.input;
  const hasInput = owners !== undefined && input !== undefined;
  if (!hasInput) return item;
  const inputs = owners.filter((owner) => owner !== input);
  const native = Object.assign({}, item.native, { inputs });
  const result = Object.assign({}, item, { native });
  return result;
};

const matchesNativeOwner = (
  ctx: UpdateContext,
  item: AppendixItem,
  sources: Set<string>,
  active = false,
): boolean => {
  const project = ctx.options.nativeProject;
  const foreign = !project || item.native?.manager !== project.manager;
  if (foreign) return false;
  const sameProject = matchesNativeProject(ctx, item.native!);
  if (!sameProject) return false;
  if (active) return true;
  const legacyMember = isUnownedUvMember(item.native!);
  if (legacyMember) {
    const owned = ownsLegacyNativeAppendix(ctx);
    return owned;
  }
  const owned = matchesNativeInput(item.native!, project, sources);
  return owned;
};

const matchesNativeProject = (ctx: UpdateContext, native: NativeDeclaration): boolean => {
  const root = nativeProjectIdentity(ctx);
  if (native.root !== undefined) {
    const owned = native.root === root;
    return owned;
  }
  if (root === ".") return true;
  throw new Error(
    "Legacy native project ownership is ambiguous; use a project-local appendix or assign native.root before tracking",
  );
};

const nativeProjectIdentity = (ctx: UpdateContext): string => {
  const target = ctx.options.appendixTarget?.path ?? ctx.path;
  const root = nativeProjectPath(ctx.options.nativeProject?.root ?? ctx.root);
  const directory = nativeProjectPath(dirname(resolve(target)));
  const path = relative(directory, root);
  const identity = path.split(sep).join("/") || ".";
  return identity;
};

const nativeProjectPath = (path: string): string => {
  const absolute = resolve(path);
  if (existsSync(absolute)) {
    const canonical = realpathSync(absolute);
    return canonical;
  }
  const parent = dirname(absolute);
  const boundary = parent === absolute;
  if (boundary) return absolute;
  const directory = nativeProjectPath(parent);
  const canonical = resolve(directory, basename(absolute));
  return canonical;
};

const ownsLegacyNativeAppendix = (ctx: UpdateContext): boolean => {
  const project = ctx.options.nativeProject!;
  const supported = project.manager === "uv" || project.manager === "pdm";
  if (!supported) return false;
  const root = project.root ?? ctx.root;
  const target = ctx.options.appendixTarget?.path;
  const explicit = Boolean(ctx.config!.pastoralist?.appendixSource);
  const local = target && resolve(dirname(target)) === resolve(root);
  const unambiguous = Boolean(local) && !explicit;
  if (unambiguous) return true;
  throw new Error(
    "Legacy PyPI appendix ownership is ambiguous; assign native ownership before tracking",
  );
};

const isUnownedUvMember = (native: NativeDeclaration): boolean => {
  const uv = native.manager === "uv";
  const unknown = native.inputs === undefined;
  const scoped = native.kind === "source" && native.scope.startsWith("member:");
  const legacy = uv && unknown && scoped;
  return legacy;
};

const matchesNativeInput = (
  native: NativeDeclaration,
  project: NativeProject,
  sources: Set<string>,
): boolean => {
  if (project.manager === "gradle") return true;
  const inputs = native.inputs;
  const input = project.input;
  const knownInput = inputs !== undefined && input !== undefined;
  if (knownInput) {
    const owned = inputs.includes(input);
    return owned;
  }
  const owned = sources.has(native.source);
  return owned;
};

const nativeSourcePaths = (project: Options["nativeProject"]): Set<string> => {
  const declaredSources = project?.declarations?.map((declaration) => declaration.source);
  const paths = project?.sources ?? declaredSources ?? ["pyproject.toml"];
  const sources = new Set(paths);
  return sources;
};

const buildProjectAppendix = (ctx: UpdateContext, graph: RootDependencyContext): Appendix => {
  const declarations = ctx.options.nativeProject?.declarations;
  if (!declarations) {
    const appendix = buildRootAppendix(ctx, ctx.config!, ctx.overrides!, graph);
    return appendix;
  }
  const entries = declarations.map((declaration) =>
    buildNativeDeclaration(ctx, declaration, graph),
  );
  const appendix = Object.fromEntries(entries);
  return appendix;
};

const buildRootAppendix = (
  ctx: UpdateContext,
  config: PastoralistJSON,
  overrides: OverridesType,
  dependencyContext: RootDependencyContext,
): Appendix => {
  const deps = getRootPackageDependencies(config);
  const appendix: Appendix = {};
  const packageName = config.name || "root";
  const security = createRootSecurityOptions(ctx.options);
  const rootOptions = createRootOptions(dependencyContext, overrides, appendix, packageName);
  const trackedDependencies = dependencyContext.dependencyTracking?.[resolve(ctx.path)];
  const options = Object.assign({}, deps, security, rootOptions, { trackedDependencies });
  const rootAppendix = updateAppendix(options);
  return rootAppendix;
};

const createRootOptions = (
  dependencyContext: RootDependencyContext,
  overrides: OverridesType,
  appendix: Appendix,
  packageName: string,
) => {
  const rootDependencyContext = pick(dependencyContext, [
    "dependencyTree",
    "dependencyGraph",
    "dependencyGraphAmbiguousParents",
  ]);
  const options = Object.assign({}, rootDependencyContext, { overrides, appendix, packageName });
  return options;
};

const getRootPackageDependencies = (config: PastoralistJSON) => {
  const { dependencies = {}, devDependencies = {}, peerDependencies = {} } = config;
  const dependenciesByType = { dependencies, devDependencies, peerDependencies };
  return dependenciesByType;
};

const createRootSecurityOptions = (options: UpdateContext["options"]) => {
  const { securityOverrideDetails, manualOverrideReasons, addedDate } = options;
  const securityProvider = getPrimarySecurityProvider(options?.securityProvider);
  const security = { securityOverrideDetails, manualOverrideReasons, addedDate, securityProvider };
  return security;
};

const getPrimarySecurityProvider = (
  provider: Options["securityProvider"],
): SecurityProviderType | undefined => (Array.isArray(provider) ? provider[0] : provider);

const stepAttachPatches = (ctx: UpdateContext): UpdateContext => {
  const { appendix, patchMap } = ctx;
  const isMissingPatchData = !appendix || !patchMap;
  if (isMissingPatchData) return ctx;

  const appendixWithPatches = attachPatchesToAppendix(appendix, patchMap);

  const result = Object.assign({}, ctx, { appendix: appendixWithPatches });
  return result;
};

const stepMergeOverridePaths = (ctx: UpdateContext): UpdateContext => {
  if (!canMergeOverridePathsStep(ctx)) return ctx;

  const overridePaths =
    ctx.config.pastoralist?.overridePaths || ctx.config.pastoralist?.resolutionPaths;
  const appendix = mergeOverridePaths(ctx.appendix, overridePaths, ctx.missingInRoot, ctx.log);

  const result = Object.assign({}, ctx, { appendix, overridePaths });
  return result;
};

const canMergeOverridePathsStep = (
  ctx: UpdateContext,
): ctx is UpdateContext & {
  appendix: Appendix;
  config: NonNullable<UpdateContext["config"]>;
  missingInRoot: string[];
} => {
  const hasConfig = Boolean(ctx.config);
  const hasAppendix = Boolean(ctx.appendix);
  const hasMissingInRoot = Boolean(ctx.missingInRoot);
  const canMerge = hasConfig && hasAppendix && hasMissingInRoot;
  return canMerge;
};

const stepLogUnusedPatches = (ctx: UpdateContext): UpdateContext => {
  const { patchMap, rootDeps } = ctx;
  const isMissingPatchData = !patchMap || !rootDeps;
  if (isMissingPatchData) return ctx;

  const allDeps = Object.assign({}, rootDeps, ctx.allWorkspaceDeps || {});
  const unusedPatches = findUnusedPatches(patchMap, allDeps);

  if (unusedPatches.length > 0) {
    ctx.log.line(`Found ${unusedPatches.length} potentially unused patch files:`);
    unusedPatches.forEach((patch) => ctx.log.indent(`- ${patch}`));
    ctx.log.print("Consider removing these patches if the packages are no longer used.");
  }

  const { length: unusedPatchCount } = unusedPatches;
  const result = Object.assign({}, ctx, { allDeps, unusedPatchCount });
  return result;
};

const alertHasPatchedCve = (alert: SecurityAlert, entryCveSet: Set<string>): boolean => {
  if (!alert.patchedVersion) return false;
  const alertCves = alert.cves || [];
  const result = alertCves.some((cve) => entryCveSet.has(cve));
  return result;
};

const updateKeptAppendixItem = (item: AppendixItem, alerts: SecurityAlert[]): AppendixItem => {
  const ledger = getKeptOverrideLedger(item, alerts);
  if (ledger === item.ledger) return item;
  const keptAppendixItem = Object.assign({}, item, { ledger });
  return keptAppendixItem;
};

const getKeptOverrideLedger = (
  item: AppendixItem,
  alerts: SecurityAlert[],
): AppendixItem["ledger"] => {
  const { ledger } = item;
  if (!isKeptEntry(item)) return ledger;
  if (!ledger) return ledger;
  const entryCves = ledger.cves || [];
  if (entryCves.length === 0) return ledger;

  const matchingAlert = findAlertMatchingCves(alerts, entryCves);
  const newFixedIn = matchingAlert?.patchedVersion;
  if (ledger.potentiallyFixedIn === newFixedIn) return ledger;

  if (newFixedIn) {
    const updated = withPotentiallyFixedIn(ledger, newFixedIn);
    return updated;
  }
  const updated = withoutPotentiallyFixedIn(ledger);
  return updated;
};

const findAlertMatchingCves = (
  alerts: SecurityAlert[],
  entryCves: string[],
): SecurityAlert | undefined => {
  const entryCveSet = new Set(entryCves);
  const alertMatchingCves = alerts.find((alert) => alertHasPatchedCve(alert, entryCveSet));
  return alertMatchingCves;
};

const withPotentiallyFixedIn = (
  ledger: NonNullable<AppendixItem["ledger"]>,
  version: string,
): NonNullable<AppendixItem["ledger"]> =>
  Object.assign({}, ledger, { potentiallyFixedIn: version });

const withoutPotentiallyFixedIn = (
  ledger: NonNullable<AppendixItem["ledger"]>,
): NonNullable<AppendixItem["ledger"]> => {
  const { potentiallyFixedIn: _, ...rest } = ledger;
  return rest;
};

const stepUpdateKeptOverrides = (ctx: UpdateContext): UpdateContext => {
  const appendix = ctx.appendix;
  if (!appendix) return ctx;

  const alerts = ctx.securityAlerts || ctx.options?.securityAlerts || [];
  const updatedAppendix = refreshKeptAppendix(appendix, alerts);
  if (!didAppendixChange(appendix, updatedAppendix)) return ctx;
  const result = Object.assign({}, ctx, { appendix: updatedAppendix });
  return result;
};

const refreshKeptAppendix = (appendix: Appendix, alerts: SecurityAlert[]): Appendix =>
  Object.fromEntries(
    Object.entries(appendix).map(([key, item]) => [key, updateKeptAppendixItem(item, alerts)]),
  );

const didAppendixChange = (previous: Appendix, next: Appendix): boolean =>
  Object.keys(next).some((key) => previous[key] !== next[key]);

const hasUnusedDependencyProof = (ctx: UpdateContext, override: string | undefined): boolean => {
  if (override === undefined) return false;
  const name = parseOverridePackageName(override);
  if (!isResolvablePackageName(name)) return false;
  const value = ctx.overrides?.[override];
  if (value === "-") return false;
  const usage = getProjectDependencyUsage(name, ctx.dependencyTracking);
  const usesTestFixture = ctx.isTesting && ctx.dependencyTracking === undefined;
  const unused = usage === "unused" || usesTestFixture;
  return unused;
};

const stepRemoveUnused = (ctx: UpdateContext): UpdateContext => {
  assertNoAppendixCollision(ctx);
  const context = resolveRemovalDependencyGraph(ctx);
  const base = createRemovalBaseContext(context);
  if (context.options?.removeUnused !== true) return base;
  const appendix = base.finalAppendix || {};
  const overrides = base.finalOverrides || {};
  const overrideNames = getAppendixOverrideNames(overrides);
  const removableKeys = getRemovableAppendixKeys(context, appendix, overrideNames);
  if (removableKeys.length === 0) return base;
  const packageNames = removableKeys.map((key) => overrideNames.get(key)!);

  warnCveRemovals(context, appendix, removableKeys);
  logUnusedRemoval(context, removableKeys, packageNames);

  const finalAppendix = removeAppendixKeys(appendix, removableKeys);
  const finalOverrides = removeOverrideKeys(overrides, packageNames);

  const result = Object.assign({}, base, { finalOverrides, finalAppendix });
  return result;
};

const createRemovalBaseContext = (ctx: UpdateContext): UpdateContext => {
  const appendix = ctx.finalAppendix || ctx.appendix || {};
  const overrides = ctx.finalOverrides || ctx.overrides || {};
  const removalBaseContext = Object.assign({}, ctx, {
    finalOverrides: overrides,
    finalAppendix: appendix,
  });
  return removalBaseContext;
};

const getRemovableAppendixKeys = (
  ctx: UpdateContext,
  appendix: Appendix,
  overrideNames: Map<string, string>,
): string[] => {
  const unusedKeys = findUnusedAppendixEntries(appendix, ctx.rootDeps);
  const provenUnusedKeys = unusedKeys.filter((key) => {
    const override = overrideNames.get(key);
    const unused = hasUnusedDependencyProof(ctx, override);
    return unused;
  });
  const verifiedKeys = filterVerifiedRemovalKeys(ctx, provenUnusedKeys);
  const skipKeys = new Set(ctx.options?.skipRemovalKeys || []);
  const removableAppendixKeys = verifiedKeys.filter((key) => !skipKeys.has(key));
  return removableAppendixKeys;
};

const filterVerifiedRemovalKeys = (ctx: UpdateContext, unusedKeys: string[]): string[] => {
  const comparison = ctx.options?.removalVerification;
  if (comparison) {
    const allowedKeys = new Set(comparison.allowedKeys);
    const verifiedRemovalKeys = unusedKeys.filter((key) => allowedKeys.has(key));
    return verifiedRemovalKeys;
  }
  return unusedKeys;
};

const getAppendixOverrideNames = (overrides: OverridesType): Map<string, string> => {
  const entries = Object.entries(overrides).flatMap(([name, value]) => {
    const nested: Array<[string, string]> = [];
    if (typeof value !== "string") return nested;
    const key = `${name}@${value}`;
    const entry: Array<[string, string]> = [[key, name]];
    return entry;
  });
  const names = new Map(entries);
  return names;
};

const warnCveRemovals = (ctx: UpdateContext, appendix: Appendix, removableKeys: string[]): void => {
  const keysWithCves = removableKeys.filter(appendixKeyHasCves(appendix));
  if (keysWithCves.length === 0) return;
  ctx.log.warn(
    `Removing ${keysWithCves.length} override(s) that had tracked CVEs: ${keysWithCves.join(", ")}. Verify the base versions are not vulnerable.`,
    "stepRemoveUnused",
  );
};

const appendixKeyHasCves =
  (appendix: Appendix) =>
  (key: string): boolean => {
    const cves = appendix[key]?.ledger?.cves;
    const result = Boolean(cves?.length);
    return result;
  };

const logUnusedRemoval = (
  ctx: UpdateContext,
  removableKeys: string[],
  packageNames: string[],
): void => {
  ctx.log.debug(
    `Removing ${removableKeys.length} unused overrides: ${packageNames.join(", ")}`,
    "stepRemoveUnused",
  );
};

const resolveRemovalDependencyGraph = (ctx: UpdateContext): UpdateContext => {
  if (ctx.options?.removeUnused !== true) return ctx;
  if (ctx.dependencyGraphAvailable !== undefined) return ctx;

  const removalDependencyGraph = Object.assign({}, ctx, resolveDependencyGraphContext(ctx));
  return removalDependencyGraph;
};

const resolveDependencyGraphContext = (
  ctx: UpdateContext,
  files: string[] = [],
): DependencyGraphContext => {
  const dependencyTree = resolveDependencyTree(ctx);
  if (ctx.isTesting) {
    const graphContext = createTestingDependencyGraphContext(dependencyTree);
    return graphContext;
  }
  const suppliedContext = resolveProvidedDependencyGraphContext(ctx, dependencyTree);
  if (!suppliedContext) {
    const graphContext = createProjectDependencyGraphContext(ctx, dependencyTree, files);
    return graphContext;
  }
  if (files.length === 0) return suppliedContext;
  const dependencyTracking = resolveDependencyTracking(ctx, files);
  const graphContext = Object.assign({}, suppliedContext, { dependencyTracking });
  return graphContext;
};

const resolveDependencyTree = (ctx: UpdateContext): Record<string, string> | undefined => {
  if (ctx.options.nativeProject) return undefined;
  const dependencyTree = ctx.dependencyTree;
  if (dependencyTree) return dependencyTree;
  if (ctx.isTesting) return undefined;
  const lockfileDependencyTree = getLockfileDependencyTree(ctx.root);
  return lockfileDependencyTree;
};

const resolveProvidedDependencyGraphContext = (
  ctx: UpdateContext,
  dependencyTree: Record<string, string> | undefined,
): DependencyGraphContext | undefined => {
  const nativeContext = resolveNativeGraphContext(ctx);
  if (nativeContext) return nativeContext;
  if (ctx.dependencyGraphAvailable === undefined) return undefined;
  const graphOptions = pick(ctx, [
    "dependencyGraph",
    "dependencyGraphAvailable",
    "dependencyGraphAmbiguousParents",
    "dependencyTracking",
  ]);
  const context = Object.assign({}, graphOptions, { dependencyTree });
  const graphContext = createDependencyGraphContext(context);
  return graphContext;
};

const createTestingDependencyGraphContext = (
  dependencyTree: Record<string, string> | undefined,
): DependencyGraphContext => {
  const context = { dependencyTree, dependencyGraph: undefined, dependencyGraphAvailable: true };
  const graphContext = createDependencyGraphContext(context);
  return graphContext;
};

const createProjectDependencyGraphContext = (
  ctx: UpdateContext,
  dependencyTree: Record<string, string> | undefined,
  files: string[] = [],
): DependencyGraphContext => {
  const { graph, available, ambiguousDependencyParents } = getDependencyGraphStatus(ctx.root);
  const dependencyTracking = resolveDependencyTracking(ctx, files);
  const context = {
    dependencyGraph: graph,
    dependencyGraphAvailable: available,
    dependencyGraphAmbiguousParents: ambiguousDependencyParents,
    dependencyTracking,
    dependencyTree,
  };
  const graphContext = createDependencyGraphContext(context);
  return graphContext;
};

const createDependencyGraphContext = (context: DependencyGraphContext): DependencyGraphContext => {
  const availableGraph = getAvailableDependencyGraph(
    context.dependencyGraph,
    context.dependencyGraphAvailable,
  );
  const { dependencyGraphAmbiguousParents, ...graphOptions } = context;
  const result = Object.assign({}, graphOptions, { dependencyGraph: availableGraph });
  const hasAmbiguousParents =
    availableGraph !== undefined && Object.keys(dependencyGraphAmbiguousParents ?? {}).length > 0;
  if (!hasAmbiguousParents) return result;
  const contextWithAmbiguousParents = Object.assign({}, result, {
    dependencyGraphAmbiguousParents,
  });
  return contextWithAmbiguousParents;
};

const getAvailableDependencyGraph = (
  dependencyGraph: UpdateContext["dependencyGraph"],
  dependencyGraphAvailable: boolean | undefined,
): UpdateContext["dependencyGraph"] => {
  if (dependencyGraphAvailable === false) return undefined;
  return dependencyGraph;
};

const resolveNativeGraphContext = (ctx: UpdateContext): DependencyGraphContext | undefined => {
  if (!ctx.options.nativeProject) return undefined;
  const { tracking: dependencyTracking } = ctx.options.nativeProject;
  const graphContext = { dependencyTracking, dependencyGraphAvailable: false };
  return graphContext;
};

const assertNoAppendixCollision = ({ appendix, foreignAppendix, options }: UpdateContext): void => {
  const hasSharedEntries = appendix && foreignAppendix;
  if (!hasSharedEntries) return;
  const collision = Object.keys(foreignAppendix).find((key) => Object.hasOwn(appendix, key));
  if (!collision) return;
  if (!foreignAppendix[collision].ecosystem) {
    const manager = options.nativeProject?.manager ?? "Python";
    const ecosystem = options.appendixEcosystem ?? "PyPI";
    throw new Error(
      `Untagged appendix entry ${collision} matches a ${manager} override. Set its ecosystem to "${ecosystem}" if it belongs to ${manager}, or use a separate appendixSource.`,
    );
  }
  const owner = foreignAppendix[collision].native ? "native owner" : "ecosystem";
  throw new Error(
    `Appendix key belongs to another ${owner}: ${collision}. Use a separate appendixSource.`,
  );
};

const stepWriteResult = (ctx: UpdateContext): UpdateContext => {
  if (ctx.isTesting) {
    const result = Object.assign({}, ctx, { writeSkipped: false, writeSuccess: true });
    return result;
  }
  if (!hasWritableResultData(ctx)) {
    ctx.log.debug("No changes to write - missing required data", "stepWriteResult");
    const result = Object.assign({}, ctx, { writeSkipped: true, writeSuccess: false });
    return result;
  }
  writeUpdateContext(ctx);
  const result = Object.assign({}, ctx, { writeSkipped: false, writeSuccess: true });
  return result;
};

const writeUpdateContext = (ctx: WritableUpdateContext): void => {
  const { options, finalAppendix, finalOverrides } = ctx;
  const { appendixTarget } = options;
  const fields = pick(ctx, [
    "path",
    "finalAppendix",
    "foreignAppendix",
    "finalOverrides",
    "overrideSource",
    "options",
    "isTesting",
  ]);
  const config = options.manifestConfig || ctx.config;
  const result: WriteResultContext = Object.assign({ appendixTarget, config }, fields);
  ctx.log.debug(
    `Writing results: appendix keys=${Object.keys(finalAppendix).length}, override keys=${Object.keys(finalOverrides).length}`,
    "stepWriteResult",
  );
  writeResult(result);
};

const hasWritableResultData = (ctx: UpdateContext): ctx is WritableUpdateContext => {
  const hasConfig = Boolean(ctx.config);
  const hasAppendix = ctx.finalAppendix !== undefined;
  const hasOverrides = ctx.finalOverrides !== undefined;
  const hasWritableData = hasConfig && hasAppendix && hasOverrides;
  return hasWritableData;
};

const normalizeSeverity = (value: string | undefined): keyof SeverityCounts => {
  const severity = (value || "medium").toLowerCase();
  if (severity === "critical") return severity;
  if (severity === "high") return severity;
  if (severity === "low") return severity;
  return "medium";
};

const stepCollectMetrics = (ctx: UpdateContext): UpdateContext => {
  const metrics = buildUpdateMetrics(ctx);
  const result = Object.assign({}, ctx, { metrics });
  return result;
};

const buildUpdateMetrics = (ctx: UpdateContext): UpdateMetrics => {
  const securityDetails = getSecurityDetails(ctx);
  const overrides = buildOverrideMetrics(ctx);
  const severities = buildSeverityMetrics(securityDetails);
  const appendixEntriesUpdated = countAppendixUpdates(ctx.existingAppendix, ctx.finalAppendix);
  const packagesScanned = getPackagesScanned(ctx);
  const workspacePackagesScanned = countKeys(ctx.allWorkspaceDeps);
  const { length: vulnerabilitiesBlocked } = securityDetails;
  const writeSuccess = ctx.writeSuccess || false;
  const writeSkipped = ctx.writeSkipped || false;
  const scanned = { packagesScanned, workspacePackagesScanned, appendixEntriesUpdated };
  const written = { vulnerabilitiesBlocked, writeSuccess, writeSkipped };
  const metrics = Object.assign({}, scanned, written, overrides, severities);
  return metrics;
};

const countKeys = (obj: Record<string, unknown> | undefined): number => {
  if (!obj) return 0;
  const result = Object.keys(obj).length;
  return result;
};

const countAppendixUpdates = (
  existing: Record<string, unknown> | undefined,
  final: Record<string, unknown> | undefined,
): number => {
  if (!final) return 0;
  if (!existing) {
    const result = Object.keys(final).length;
    return result;
  }

  const existingKeys = new Set(Object.keys(existing));
  const finalKeys = Object.keys(final);
  const newOrUpdated = finalKeys.filter((key) => !existingKeys.has(key));
  const result2 = newOrUpdated.length;
  return result2;
};

const getPackagesScanned = (ctx: UpdateContext): number => {
  const opts = ctx.options;
  if (opts.nativeProject) {
    const { packageCount } = opts.nativeProject;
    return packageCount;
  }
  const securityPackagesScanned = opts?.securityPackagesScanned;
  if (securityPackagesScanned !== undefined) return securityPackagesScanned;
  const isJsonOutput = opts?.outputFormat === "json";
  const needsMetrics = Boolean(opts && (opts.summary || isJsonOutput));
  if (!needsMetrics) return 0;
  const packagesScanned = getFullDependencyCount(ctx.root);
  return packagesScanned;
};

const getSecurityDetails = (ctx: UpdateContext): NonNullable<Options["securityOverrideDetails"]> =>
  ctx.options?.securityOverrideDetails || [];

const buildSeverityMetrics = (details: Options["securityOverrideDetails"]) => {
  const {
    critical: severityCritical,
    high: severityHigh,
    medium: severityMedium,
    low: severityLow,
  } = countSeverities(details);
  const metrics = { severityCritical, severityHigh, severityMedium, severityLow };
  return metrics;
};

const countSeverities = (details: Array<{ severity?: string }> | undefined): SeverityCounts => {
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  details?.forEach((detail) => {
    const severity = normalizeSeverity(detail.severity);
    counts[severity] += 1;
  });
  return counts;
};

const buildOverrideMetrics = (ctx: UpdateContext) => {
  const {
    added: overridesAdded,
    removed: overridesRemoved,
    removedPackages: removedOverridePackages,
  } = countOverrideChanges(getExistingOverrides(ctx), ctx.finalOverrides);
  const metrics = { overridesAdded, overridesRemoved, removedOverridePackages };
  return metrics;
};

const countOverrideChanges = (
  previous: Record<string, unknown> | undefined,
  current: Record<string, unknown> | undefined,
): OverrideChangeCounts => {
  const prevKeys = new Set(Object.keys(previous || {}));
  const currKeys = new Set(Object.keys(current || {}));

  const added = Array.from(currKeys).filter((k) => !prevKeys.has(k)).length;
  const removedKeys = Array.from(prevKeys).filter((k) => !currKeys.has(k));
  const { length: removed } = removedKeys;

  const removedPackages = removedKeys.map((packageName) => {
    const version = String(previous?.[packageName] || "");
    const removedPackage = { packageName, version };
    return removedPackage;
  });

  const result: OverrideChangeCounts = { added, removed, removedPackages };
  return result;
};

const getExistingOverrides = (ctx: UpdateContext): Record<string, unknown> | undefined =>
  ctx.overrideSource?.overrides ?? ctx.config?.overrides;

const stepHandleNoOverrides = (ctx: UpdateContext): UpdateContext => {
  if (hasSharedAppendix(ctx)) return ctx;
  if (ctx.mode?.hasRootOverrides) return ctx;
  const isRootMode = ctx.mode?.mode === "root";
  const hasConfig = Boolean(ctx.config);
  const shouldWriteEmptyResult = isRootMode && hasConfig;

  if (!shouldWriteEmptyResult) {
    return ctx;
  }

  ctx.log.debug("No overrides found", "update");

  const finalOverrides = {};
  const finalAppendix = {};
  const result = Object.assign({}, ctx, { finalOverrides, finalAppendix });
  return result;
};

const hasSharedAppendix = (ctx: UpdateContext): boolean => {
  const hasEcosystem = ctx.options.appendixEcosystem || ctx.options.nativeProject;
  if (hasEcosystem) return true;
  const appendix = ctx.config?.pastoralist?.appendix ?? {};
  const hasPythonRecords = Object.values(appendix).some((item) => {
    const ecosystem = item.ecosystem ?? "npm";
    const native = ecosystem !== "npm";
    return native;
  });
  return hasPythonRecords;
};

const clearUpdateCaches = (): void => {
  clearDependencyTreeCache();
  clearDependencyGraphCache();
  jsonCache.clear();
};

const restoreForeignAppendix = (ctx: UpdateContext): UpdateContext => {
  const { appendix, finalAppendix, foreignAppendix } = ctx;
  const hasForeignEntries = foreignAppendix && Object.keys(foreignAppendix).length > 0;
  if (!hasForeignEntries) return ctx;
  const normalized = normalizeAppendix(foreignAppendix);
  const combined = Object.assign({}, normalized, appendix);
  const final = Object.assign({}, normalized, finalAppendix);
  const result = Object.assign({}, ctx, { appendix: combined, finalAppendix: final });
  return result;
};

const createUpdateRuntime = (options: Options): UpdateRuntime => {
  const path = options?.path || "package.json";
  const root = resolveUpdateRoot(options);
  const isTesting = options?.isTesting || false;
  const isLogging = Boolean(IS_DEBUGGING || options?.debug);
  const log = logger({ file: "update", isLogging });
  const updateRuntime: UpdateRuntime = { path, root, isTesting, isLogging, log };
  return updateRuntime;
};

const resolveUpdateRoot = (options: Options): string => {
  if (options.root) {
    const updateRoot = options.root;
    return updateRoot;
  }
  if (options.path) {
    const updateRoot2 = dirname(resolve(options.path));
    return updateRoot2;
  }
  return "./";
};

const createMissingConfigContext = (options: Options, runtime: UpdateRuntime): UpdateContext => {
  runtime.log.debug("No config provided", "update");
  const { path, root, isTesting, log } = runtime;
  const missingConfigContext = { options, path, root, isTesting, log };
  return missingConfigContext;
};

const createInitialContext = (options: Options, runtime: UpdateRuntime): UpdateContext => {
  const { path, root, isTesting, log } = runtime;
  const { config, securityAlerts } = options;
  const context = { options, path, root, isTesting, log, config, securityAlerts };
  return context;
};

const runUpdatePipeline = (initialContext: UpdateContext): UpdateContext =>
  pipe(
    initialContext,
    stepDetectPatches,
    stepPrepareOverrides,
    stepDetermineMode,
    stepProcessWorkspaces,
    stepHandleNoOverrides,
    stepExtractExistingAppendix,
    stepBuildAppendix,
    stepUpdateKeptOverrides,
    stepAttachPatches,
    stepMergeOverridePaths,
    stepLogUnusedPatches,
    stepRemoveUnused,
    stepWriteResult,
    stepCollectMetrics,
    restoreForeignAppendix,
  );

const pipe = <T>(initialValue: T, ...fns: Array<(value: T) => T>): T => {
  const result2 = fns.reduce((result, fn) => fn(result), initialValue);
  return result2;
};

const logUpdateComplete = (ctx: UpdateContext): void => {
  if (IS_DEBUGGING) {
    ctx.log.debug("Update complete", "update");
  }
};
