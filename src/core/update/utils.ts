import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { detectPackageManager, getJsManager } from "../../mgrs";
import { mergeDependencyGroups } from "../../mgrs/utils";
import {
  trackDependencies,
  type DependencyManifest,
  type DependencyTracking,
  type TrackedDependencies,
  type DependencyDiagnostic,
} from "../dep-tracker";
import { resolveJSON } from "../package";
import type { UpdateContext } from "./types";
import { findPackageJsonFiles, updatePackageJSON } from "../package";
import { writeOverrideSource } from "../overrides";
import { findUnusedAppendixEntries, toCompactAppendix } from "../appendix/utils";
import { writeTargetAppendix } from "../appendix";
import { clearConfigCache } from "../../config";
import { resolveWorkspaceManifestPaths } from "../workspaces";
import { WORKSPACE_MODES } from "./constants";
import type {
  PastoralistJSON,
  Appendix,
  PersistedAppendix,
  Options,
  UpdatePackageJSONOptions,
} from "../../types";
import type { ProcessingModeArguments } from "./types";
import type { WriteResultContext, ProcessingMode } from "../../types";
import type { Logger } from "../../observability";
import { omit, pick } from "../../utils";

type AppendixResult = Pick<UpdateContext, "finalAppendix" | "foreignAppendix">;

export { WORKSPACE_MODES } from "./constants";

const createManifest = (path: string, config: PastoralistJSON): DependencyManifest => {
  const dependencies = mergeDependencyGroups(config);
  const name = pick(config, ["name"]);
  const manifest = Object.assign({ path, dependencies }, name);
  return manifest;
};

const readManifest = (path: string): DependencyManifest[] => {
  const absolutePath = resolve(path);
  const config = resolveJSON(absolutePath);
  const missing: DependencyManifest[] = [];
  if (!config) return missing;
  const manifest = createManifest(absolutePath, config);
  const manifests = [manifest];
  return manifests;
};

export const resolveDependencyTracking = (
  ctx: UpdateContext,
  files: string[] = [],
): DependencyTracking | undefined => {
  if (ctx.isTesting) return undefined;
  if (!ctx.config) return undefined;
  const path = resolve(ctx.path);
  const manifest = createManifest(path, ctx.config);
  const paths = getTrackingManifestPaths(ctx, files);
  const workspaces = paths
    .filter((file) => file !== path)
    .flatMap((manifestPath) => {
      const manifests = readManifest(manifestPath);
      return manifests;
    });
  const manifests = [manifest].concat(workspaces);
  const tracking = readManifestTracking(ctx.root, paths, manifests);
  return tracking;
};

const readManifestTracking = (root: string, paths: string[], manifests: DependencyManifest[]) => {
  const manager = getJsManager(detectPackageManager(root));
  const lockfile = resolve(root, manager.lockfiles[0]);
  let diagnostic: DependencyDiagnostic = { lockfile };
  const graph = manager.readResolvedGraph(root, manifests, (failure) => {
    diagnostic = failure;
  });
  const resolvedTracking = graph ? trackDependencies(graph) : {};
  const tracking = fillMissingTracking(paths, manifests, resolvedTracking, diagnostic);
  return tracking;
};

const getTrackingManifestPaths = (ctx: UpdateContext, files: string[]): string[] => {
  const patterns = resolveWorkspaceManifestPaths(ctx.config!, ctx.root, ctx.log);
  const workspaceFiles = patterns.length ? findPackageFiles(patterns, ctx.root, [], ctx.log) : [];
  const paths = [ctx.path].concat(files, workspaceFiles).map((path) => resolve(path));
  const uniquePaths = Array.from(new Set(paths));
  return uniquePaths;
};

const unknownManifestTracking = (manifest: DependencyManifest): TrackedDependencies => {
  const entries = Object.keys(manifest.dependencies).map((name) => [name, [name]]);
  const dependents = Object.fromEntries(entries);
  const tracking = { dependents, complete: false };
  return tracking;
};

const unknownManifestEntry = (manifest: DependencyManifest) => {
  const tracking = unknownManifestTracking(manifest);
  const entry = [manifest.path, tracking] as const;
  return entry;
};

const fillMissingTracking = (
  paths: string[],
  manifests: DependencyManifest[],
  tracking: DependencyTracking,
  diagnostic: DependencyDiagnostic,
): DependencyTracking => {
  const dependents = {};
  const missing: TrackedDependencies = { dependents, complete: false };
  const unknownEntries = manifests.map(unknownManifestEntry);
  const unknown = new Map(unknownEntries);
  const entries = paths.map((path) => {
    const result = tracking[path] ?? unknown.get(path) ?? missing;
    const traced = withManifestDiagnostic(result, unknown.has(path), diagnostic);
    const entry = [path, traced];
    return entry;
  });
  const result = Object.fromEntries(entries);
  return result;
};

const withManifestDiagnostic = (
  tracking: TrackedDependencies,
  readable: boolean,
  diagnostic: DependencyDiagnostic,
): TrackedDependencies => {
  if (tracking.complete) return tracking;
  const failure = getManifestDiagnostic(tracking, readable, diagnostic);
  const traced = Object.assign({}, tracking, { diagnostic: failure });
  return traced;
};

const getManifestDiagnostic = (
  tracking: TrackedDependencies,
  readable: boolean,
  diagnostic: DependencyDiagnostic,
): DependencyDiagnostic => {
  const { lockfile } = diagnostic;
  const unreadable: DependencyDiagnostic = { lockfile, reason: "unreadable-manifest" };
  if (!readable) return unreadable;
  if (diagnostic.reason) return diagnostic;
  if (tracking.missingReferences?.length) return diagnostic;
  const missing: DependencyDiagnostic = { lockfile, reason: "missing-manifest-root" };
  return missing;
};

export const findPackageFiles = (
  patterns: string[],
  root: string,
  ignore: string[],
  log: Logger,
): string[] => {
  const packageFiles = findPackageJsonFiles(patterns, ignore, root, log);
  return packageFiles;
};

const getSelectedAppendix = ({ finalAppendix = {}, foreignAppendix }: AppendixResult): Appendix => {
  if (!foreignAppendix) return finalAppendix;
  const foreignKeys = Object.keys(foreignAppendix);
  const selected = omit(finalAppendix, foreignKeys);
  return selected;
};

export const resolvePersistedAppendix = (
  ctx: AppendixResult,
  config: PastoralistJSON | undefined,
): PersistedAppendix => {
  const selected = getSelectedAppendix(ctx);
  const useCompact = config?.pastoralist?.compactAppendix === true;
  const formatted = useCompact ? toCompactAppendix(selected) : selected;
  if (!ctx.foreignAppendix) return formatted;
  const appendix = Object.assign({}, ctx.foreignAppendix, formatted);
  return appendix;
};

export const getUnusedOverrides = (ctx: UpdateContext): string[] => {
  const selected = getSelectedAppendix(ctx);
  const unused = findUnusedAppendixEntries(selected, ctx.rootDeps);
  return unused;
};

const writeExternalAppendix = (ctx: WriteResultContext, appendix: Appendix): void => {
  if (!ctx.appendixTarget) return;
  if (ctx.isTesting) return;
  const nothingToCreate =
    Object.keys(appendix).length === 0 && !existsSync(ctx.appendixTarget.path);
  if (nothingToCreate) return;

  const dryRun = ctx.options?.dryRun || false;
  writeTargetAppendix(ctx.appendixTarget, appendix, dryRun);
  if (!dryRun) clearConfigCache();
};

const buildPackageUpdate = (
  ctx: WriteResultContext,
  appendix: PersistedAppendix | undefined,
  silent: boolean,
): UpdatePackageJSONOptions => {
  const { path, config, isTesting, finalOverrides: overrides } = ctx;
  const dryRun = ctx.options?.dryRun || false;
  const manageOverrides = !ctx.overrideSource || ctx.overrideSource.kind === "manifest";
  const update = { appendix, path, config, overrides, dryRun, silent, isTesting, manageOverrides };
  return update;
};

export const writeResult = (ctx: WriteResultContext): void => {
  const isJsonOutput = ctx.options?.outputFormat === "json";
  const outputConfig = ctx.options?.config ?? ctx.config;
  const appendix = resolvePersistedAppendix(ctx, outputConfig);
  const packageAppendix = ctx.appendixTarget ? undefined : appendix;

  if (ctx.options?.nativeProject) {
    writeExternalAppendix(ctx, appendix);
    return;
  }

  if (ctx.overrideSource) {
    const { dryRun } = ctx.options ?? {};
    writeOverrideSource(ctx.overrideSource, ctx.finalOverrides, { dryRun });
  }

  writeExternalAppendix(ctx, appendix);

  updatePackageJSON(buildPackageUpdate(ctx, packageAppendix, isJsonOutput));
};

export const determineProcessingMode = (
  options: Options,
  config: PastoralistJSON,
  ...[hasRootOverrides, missingInRoot, log]: ProcessingModeArguments
): ProcessingMode => {
  const hasOptionsDepPaths = options?.depPaths && options.depPaths.length > 0;
  const hasConfigDepPaths = Boolean(config.pastoralist?.depPaths);

  const depPaths = resolveDepPaths(options, config, log);
  const hasResolvedDepPaths = Boolean(depPaths && depPaths.length > 0);
  const shouldUseWorkspaceMode = Boolean(
    hasOptionsDepPaths || hasConfigDepPaths || hasResolvedDepPaths,
  );
  const mode = shouldUseWorkspaceMode ? "workspace" : "root";
  const result: ProcessingMode = { mode, depPaths, hasRootOverrides, missingInRoot };
  return result;
};

const toNullableDepPaths = (depPaths: string[]): string[] | null => {
  const hasDepPaths = depPaths.length > 0;
  if (hasDepPaths) return depPaths;
  return null;
};

export const resolveDepPaths = (
  options: Options,
  config: PastoralistJSON,
  log?: Logger,
): string[] | null => {
  if (options?.depPaths) {
    const depPaths2 = options.depPaths;
    return depPaths2;
  }

  const configDepPaths = config.pastoralist?.depPaths;
  const root = options.root || "./";

  const usesWorkspaceMode =
    configDepPaths === WORKSPACE_MODES.SINGLE || configDepPaths === WORKSPACE_MODES.MULTIPLE;
  if (Array.isArray(configDepPaths)) return configDepPaths;
  const shouldResolveWorkspaces = usesWorkspaceMode || !configDepPaths;
  if (!shouldResolveWorkspaces) return null;
  const depPaths = resolveWorkspaceManifestPaths(config, root, log);
  const result = toNullableDepPaths(depPaths);
  return result;
};
