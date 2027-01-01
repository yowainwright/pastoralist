import { createRequire } from "module";
import { existsSync, readFileSync, realpathSync } from "fs";
import { basename, dirname, resolve } from "path";
import { pathToFileURL } from "url";
import type { Options, PastoralistJSON } from "../types";
import { resolvePathFromRoot } from "../cli/utils";
import type { CliConfigDeps, LoadedCliConfig } from "../cli/types";
import { logger } from "../observability";
import type {
  AppendixItem,
  ConfigAppendix,
  ConfigSource,
  LoadedConfig,
  MergedExternalConfig,
  PastoralistConfig,
  SecurityConfig,
} from "./types";
import { CONFIG_FILES, SECURITY_CONFIG_FIELDS, UNSUPPORTED_TYPESCRIPT_CONFIG } from "./constants";
import { validateConfig } from "./validation";
import { isRecord, parsePackageJson } from "../utils";
import { loadTargetAppendix, resolveAppendixTarget } from "../core/appendix";
import { loadGoProject } from "../mgrs/go";
import { loadCargoProject } from "../mgrs/cargo";
import { loadMavenProject } from "../mgrs/java/maven";
import { assertNativeTrackingOptions } from "../mgrs/utils";
import { detectPythonManager, resolvePythonInput, loadPythonProject } from "../mgrs/py";
import { isCondaPinFile, isPythonInput, pythonWorkspacePath } from "../mgrs/py/utils";
import type { NativeProject } from "../mgrs/types";

const configCache = new Map<string, LoadedConfig>();
const log = logger({ file: "config/index.ts" });
type NativeManifestLoader =
  | typeof loadMavenProject
  | typeof loadGoProject
  | typeof loadCargoProject;

const NATIVE_MANIFEST_LOADERS = new Map<string, NativeManifestLoader>([
  ["pom.xml", loadMavenProject],
  ["go.mod", loadGoProject],
  ["go.work", loadGoProject],
  ["Cargo.toml", loadCargoProject],
]);

export const clearConfigCache = (): void => {
  configCache.clear();
};

const isJsonFile = (filename: string): boolean =>
  filename.endsWith(".json") || filename === ".pastoralistrc";

const loadJsonConfig = (path: string): unknown => {
  const content = readFileSync(path, "utf8");
  const result: unknown = JSON.parse(content);
  return result;
};

const unwrapModuleConfig = (moduleValue: unknown): unknown => {
  const defaultExport = isRecord(moduleValue) ? moduleValue.default : undefined;
  const result = defaultExport ?? moduleValue;
  return result;
};

const isEsmPackageScope = (directory: string): boolean => {
  if (basename(directory) === "node_modules") return false;
  const manifestPath = resolve(directory, "package.json");
  if (existsSync(manifestPath)) {
    const manifest = loadJsonConfig(manifestPath);
    const isEsm = isRecord(manifest) && manifest.type === "module";
    return isEsm;
  }
  const parent = dirname(directory);
  if (parent === directory) return false;
  const isEsm = isEsmPackageScope(parent);
  return isEsm;
};

const warnIfLegacyCommonJsConfig = (filename: string, path: string): void => {
  if (!filename.endsWith(".js")) return;
  try {
    const directory = dirname(realpathSync(path));
    if (!isEsmPackageScope(directory)) return;
  } catch {
    return;
  }
  const warning = `CommonJS exports in an ESM package's .js config are deprecated. Rename ${path} to pastoralist.config.cjs.`;
  log.warn(warning, "loadJsConfig");
};

const evaluateCommonJsConfig = (path: string, source: string): unknown => {
  const exports: unknown = {};
  const module = { exports };
  const localRequire = createRequire(path);
  const evaluate = new Function("module", "exports", "require", "__filename", "__dirname", source);

  evaluate(module, module.exports, localRequire, path, dirname(path));
  const result = unwrapModuleConfig(module.exports);
  return result;
};

const loadJsConfig = async (filename: string, path: string): Promise<unknown> => {
  const source = readFileSync(path, "utf8");
  const canUseCommonJsFallback = filename.endsWith(".cjs") || filename.endsWith(".js");

  const hasCommonJsExports = /^[ \t]*(?:module\.exports|exports\.)/m.test(source);
  const shouldEvaluateCommonJs = canUseCommonJsFallback && hasCommonJsExports;
  if (shouldEvaluateCommonJs) {
    const result = evaluateCommonJsConfig(path, source);
    warnIfLegacyCommonJsConfig(filename, path);
    return result;
  }

  const resolvedPath = resolve(path);
  const module = await import(pathToFileURL(resolvedPath).href);
  const result2 = unwrapModuleConfig(module);
  return result2;
};

const loadConfigFile = (filename: string, path: string) => {
  if (isJsonFile(filename)) {
    const result = loadJsonConfig(path);
    return result;
  }
  const result2 = loadJsConfig(filename, path);
  return result2;
};

const toUnvalidatedConfig = (config: unknown): PastoralistConfig => {
  const emptyConfig: PastoralistConfig = {};
  if (!isRecord(config)) return emptyConfig;
  const unvalidatedConfig = config as PastoralistConfig;
  return unvalidatedConfig;
};

const validateAndReturn = (config: unknown, validate: boolean): PastoralistConfig => {
  if (!validate) {
    const unvalidatedConfig = toUnvalidatedConfig(config);
    return unvalidatedConfig;
  }
  const andReturn2 = validateConfig(config);
  return andReturn2;
};

const logConfigError = (filename: string, error: unknown): void => {
  const isError = error instanceof Error;
  const message = isError ? error.message : String(error);
  log.fail(`Failed to load config from ${filename}: ${message}`);
};

const tryLoadConfig = async (
  filename: string,
  root: string,
  validate: boolean,
): Promise<LoadedConfig | null | undefined> => {
  const path = resolve(root, filename);

  if (!existsSync(path)) return undefined;

  try {
    const rawConfig = await loadConfigFile(filename, path);
    const config = validateAndReturn(rawConfig, validate);
    const format = isJsonFile(filename) ? "json" : "javascript";
    const source: ConfigSource = { format, path };
    const result = { appendixTarget: undefined, config, source };
    return result;
  } catch (error) {
    logConfigError(filename, error);
    return null;
  }
};

const warnIfUnsupportedTypeScriptConfigExists = (root: string): void => {
  const path = resolve(root, UNSUPPORTED_TYPESCRIPT_CONFIG);
  if (!existsSync(path)) return;

  log.warn(
    `${UNSUPPORTED_TYPESCRIPT_CONFIG} is not supported. Use .pastoralistrc.json, pastoralist.config.cjs, pastoralist.config.js, or pastoralist.config.mjs.`,
    "warnIfUnsupportedTypeScriptConfigExists",
  );
};

const loadFirstAvailableConfig = async (
  filenames: readonly string[],
  root: string,
  validate: boolean,
): Promise<LoadedConfig | null | undefined> => {
  const [filename, ...remaining] = filenames;
  if (!filename) return undefined;

  const loaded = await tryLoadConfig(filename, root, validate);
  if (loaded !== undefined) return loaded;
  const next = loadFirstAvailableConfig(remaining, root, validate);
  return next;
};

export const loadExternalConfig = async (
  root: string = process.cwd(),
  validate: boolean = true,
): Promise<PastoralistConfig | undefined> => {
  const loaded = await loadFirstAvailableConfig(CONFIG_FILES, root, validate);
  if (loaded === undefined) warnIfUnsupportedTypeScriptConfigExists(root);
  const config = loaded?.config;
  return config;
};

const loadExternalConfigWithSource = async (
  root: string,
  validate: boolean,
): Promise<LoadedConfig> => {
  const loaded = await loadFirstAvailableConfig(CONFIG_FILES, root, validate);
  if (loaded === null) throw new Error(`Cannot load Pastoralist config in ${root}`);
  if (loaded) return loaded;

  warnIfUnsupportedTypeScriptConfigExists(root);
  const result = { appendixTarget: undefined, config: undefined, source: undefined };
  return result;
};

const mergeDependents = (external: AppendixItem, packageJson: AppendixItem) => {
  const dependents2 = Object.assign({}, external.dependents, packageJson.dependents);
  return dependents2;
};

const mergePatches = (external: AppendixItem, packageJson: AppendixItem) => {
  if (!packageJson.patches) {
    const patches2 = external.patches;
    return patches2;
  }
  const patches3 = (external.patches || []).concat(packageJson.patches);
  return patches3;
};

const mergeAppendixEntry = (
  external: ConfigAppendix,
  key: string,
  value: AppendixItem,
): AppendixItem => {
  const existingItem = external?.[key];
  if (!existingItem) return value;
  assertMatchingAppendixEcosystem(key, existingItem, value);

  const dependents = mergeDependents(existingItem, value);
  const patches = mergePatches(existingItem, value);
  const ledger = value.ledger || existingItem.ledger;
  const ecosystem = value.ecosystem ?? existingItem.ecosystem;
  const native = value.native ?? existingItem.native;
  const appendixEntry: AppendixItem = { dependents, patches, ledger };
  if (ecosystem) appendixEntry.ecosystem = ecosystem;
  if (native) appendixEntry.native = native;
  return appendixEntry;
};

const assertMatchingAppendixEcosystem = (
  key: string,
  existing: AppendixItem,
  incoming: AppendixItem,
): void => {
  const existingEcosystem = existing.ecosystem ?? "npm";
  const incomingEcosystem = incoming.ecosystem ?? "npm";
  const matchesEcosystem = existingEcosystem === incomingEcosystem;
  if (matchesEcosystem) {
    assertMatchingNativeOwner(key, existing.native, incoming.native);
    return;
  }
  throw new Error(
    `Appendix key belongs to another ecosystem: ${key}. Use a separate appendixSource.`,
  );
};

const assertMatchingNativeOwner = (
  key: string,
  existing: AppendixItem["native"],
  incoming: AppendixItem["native"],
): void => {
  if (!existing) return;
  if (!incoming) return;
  const fields = ["manager", "ecosystem", "kind", "source", "scope", "name", "value"] as const;
  const same = fields.every((field) => existing[field] === incoming[field]);
  const matchingRoot = existing.root === incoming.root;
  const matches = same && matchingRoot;
  if (matches) return;
  throw new Error(
    `Appendix key belongs to another native owner: ${key}. Use a separate appendixSource.`,
  );
};

const mergePackageAppendix = (external: ConfigAppendix, packageJson: ConfigAppendix) => {
  const packageAppendix = Object.assign({}, external);
  Object.entries(packageJson || {}).forEach(([key, value]) => {
    packageAppendix[key] = mergeAppendixEntry(external, key, value);
  });
  return packageAppendix;
};

const deepMergeAppendix = (external: ConfigAppendix, packageJson: ConfigAppendix) => {
  if (!external) return packageJson;
  if (!packageJson) return external;

  const result = mergePackageAppendix(external, packageJson);
  return result;
};

export const mergeConfigs = (
  base: PastoralistConfig | undefined,
  override: PastoralistConfig | undefined,
): PastoralistConfig | undefined => {
  if (!base) return override;
  if (!override) return base;
  const appendix = deepMergeAppendix(base.appendix, override.appendix);
  const overridePaths = Object.assign({}, base.overridePaths, override.overridePaths);
  const resolutionPaths = Object.assign({}, base.resolutionPaths, override.resolutionPaths);
  const security = mergeSecurityConfig(base, override);
  const bestCase = mergeBestCaseConfig(base, override);
  const fields = { appendix, overridePaths, resolutionPaths, security, bestCase };
  const configs = Object.assign({}, base, override, fields);
  return configs;
};

const mergeSecurityConfig = (base: PastoralistConfig, override: PastoralistConfig) => {
  const baseEnabled = resolveSecurityEnabled(base.security?.enabled, base.checkSecurity);
  const overrideEnabled = resolveSecurityEnabled(
    override.security?.enabled,
    override.checkSecurity,
  );
  const enabled = overrideEnabled ?? baseEnabled;
  const security = Object.assign({}, base.security, override.security);
  if (enabled === undefined) return security;
  const resolved = Object.assign({}, security, { enabled });
  return resolved;
};

const mergeBestCaseConfig = (
  externalConfig: PastoralistConfig,
  packageJsonConfig: PastoralistConfig,
) => {
  const external = externalConfig.bestCase;
  const packageJson = packageJsonConfig.bestCase;
  const hasBestCase = Boolean(external || packageJson);
  if (!hasBestCase) return undefined;
  const hasSearch = Boolean(external?.search || packageJson?.search);
  if (!hasSearch) {
    const bestCaseConfig = Object.assign({}, external, packageJson);
    return bestCaseConfig;
  }
  const search = Object.assign({}, external?.search, packageJson?.search);
  const searchField = { search };
  const bestCaseConfig2 = Object.assign({}, external, packageJson, searchField);
  return bestCaseConfig2;
};

const mergeTargetAppendix = (
  config: PastoralistConfig | undefined,
  source: ConfigSource | undefined,
  appendixTarget: LoadedConfig["appendixTarget"],
): PastoralistConfig | undefined => {
  const targetIsLoadedConfig = appendixTarget?.path === source?.path;
  if (targetIsLoadedConfig) return config;

  const appendix = loadTargetAppendix(appendixTarget);
  if (!appendix) return config;
  const targetAppendix = mergeConfigs({ appendix }, config);
  return targetAppendix;
};

export const loadConfigWithSource = async (
  root: string = process.cwd(),
  packageJsonConfig?: PastoralistConfig,
  validate: boolean = true,
): Promise<LoadedConfig> => {
  const cacheKey = `${root}:${validate}:${JSON.stringify(packageJsonConfig)}`;
  const cached = configCache.get(cacheKey);

  if (cached) return cached;

  const external = await loadExternalConfigWithSource(root, validate);
  const merged = mergeConfigs(packageJsonConfig, external.config);
  const appendixTarget = resolveAppendixTarget(merged, external.source, root);
  const config = mergeTargetAppendix(merged, external.source, appendixTarget);
  const { source } = external;
  const loaded = { appendixTarget, config, source };

  if (config) configCache.set(cacheKey, loaded);
  return loaded;
};

export const loadConfig = async (
  root: string = process.cwd(),
  packageJsonConfig?: PastoralistConfig,
  validate: boolean = true,
): Promise<PastoralistConfig | undefined> => {
  const loaded = await loadConfigWithSource(root, packageJsonConfig, validate);
  const result = loaded.config;
  return result;
};

const getPackageConfigErrorMessage = (path: string): string => {
  try {
    const content = readFileSync(path, "utf8");
    const packageConfig = parsePackageJson(content);
    if (!packageConfig) {
      const invalidJsonMessage = `Invalid JSON at: ${path}`;
      return invalidJsonMessage;
    }
    const loadErrorMessage = `Unable to load package.json at ${path}`;
    return loadErrorMessage;
  } catch {
    const readErrorMessage = `Unable to read JSON at: ${path}`;
    return readErrorMessage;
  }
};

const loadPackageConfig = (
  path: string,
  deps: Pick<CliConfigDeps, "resolveJSON">,
): PastoralistJSON => {
  const name = basename(path);
  const unsupported = /^(?:MODULE\.bazel|(?:build|settings)\.gradle(?:\.kts)?)$/.test(name);
  if (unsupported) throw new Error(`Unsupported manifest ${name}. Java tracking requires pom.xml.`);
  const packageConfig = deps.resolveJSON(path);
  if (packageConfig) return packageConfig;
  const errorMessage = getPackageConfigErrorMessage(path);
  throw new Error(errorMessage);
};

const createPastoralistField = (config: PastoralistConfig | undefined) => {
  if (!config) return undefined;
  const pastoralistField = { pastoralist: config };
  return pastoralistField;
};

const loadMergedConfig = async (
  root: string,
  settings: PastoralistConfig | undefined,
  deps: Pick<CliConfigDeps, "loadConfig" | "loadConfigWithSource">,
): Promise<LoadedConfig> => {
  const loadWithoutSource = !deps.loadConfigWithSource && deps.loadConfig;
  if (loadWithoutSource) {
    const config = await loadWithoutSource(root, settings);
    const result = { appendixTarget: undefined, config, source: undefined };
    return result;
  }

  const loader = deps.loadConfigWithSource ?? loadConfigWithSource;
  const loaded = loader(root, settings);
  return loaded;
};

const assertNativeAppendixTarget = (options: Options, loaded: LoadedConfig): void => {
  const usesExecutableConfig = loaded.source?.format === "javascript";
  const needsNativeTarget = Boolean(options.nativeProject) && usesExecutableConfig;
  const missingTarget = needsNativeTarget && !loaded.appendixTarget;
  if (!missingTarget) return;
  throw new Error(
    `${options.nativeProject?.manager} projects using JavaScript config must set appendixSource to a separate JSON file`,
  );
};

const assertMavenDestination = (root: string, options: Options): void => {
  if (options.nativeProject?.manager !== "maven") return;
  if (options.dryRun) return;
  const javascript = existsSync(resolve(root, "package.json"));
  const occupied = javascript || resolvePythonInput(root);
  if (!occupied) return;
  throw new Error(
    "Maven tracking would share the default npm or Python appendix. Select a separate project directory or use --dry-run.",
  );
};

const assertMixedNativeDestination = (loaded: LoadedConfig, options: Options): void => {
  const { nativeProject } = options;
  if (!nativeProject) return;
  const { manager } = nativeProject;
  const guarded = manager === "go" || manager === "cargo";
  if (!guarded) return;
  const explicitDestination = options.dryRun || loaded.config?.appendixSource;
  if (explicitDestination) return;
  const target = loaded.appendixTarget;
  const root = target ? dirname(target.path) : nativeProject.root!;
  const occupied = existsSync(resolve(root, "package.json")) || resolvePythonInput(root);
  if (!occupied) return;
  throw new Error(
    `${options.appendixEcosystem} tracking would share the default npm or Python appendix. Set appendixSource.`,
  );
};

const mergeExternalConfig = (
  configRoot: string,
  options: Options,
  packageConfig: PastoralistJSON,
  loaded: LoadedConfig,
): MergedExternalConfig => {
  assertNativeAppendixTarget(options, loaded);
  assertMavenDestination(configRoot, options);
  assertMixedNativeDestination(loaded, options);
  const pastoralist = createPastoralistField(loaded.config);
  const config = Object.assign({}, packageConfig, pastoralist);
  const { appendixTarget } = loaded;
  const externalConfig = { appendixTarget, config };
  return externalConfig;
};

const resolveSecurityEnabled = (
  enabled: boolean | undefined,
  checkSecurity: boolean | undefined,
): boolean | undefined => {
  if (enabled !== undefined) return enabled;
  return checkSecurity;
};

const buildSecurityConfig = (config: PastoralistJSON): Partial<SecurityConfig> => {
  const pastoralistConfig = config.pastoralist || {};
  const security = pastoralistConfig.security || {};
  const enabled = resolveSecurityEnabled(security.enabled, pastoralistConfig.checkSecurity);
  const fields = SECURITY_CONFIG_FIELDS.map((key) => [key, security[key]]);
  const securityConfig = Object.assign(Object.fromEntries(fields), { enabled });
  return securityConfig;
};

const createRootField = (root: string | undefined) => {
  if (!root) return undefined;
  const rootField = { root };
  return rootField;
};

const createBestCaseOptionField = (config: PastoralistJSON, options: Options) => {
  const bestCase = options.bestCase ?? config.pastoralist?.bestCase;
  if (!bestCase) return undefined;
  const bestCaseOptionField = { bestCase };
  return bestCaseOptionField;
};

const mergeOptionsWithConfig = (
  options: Options,
  rest: Omit<Options, "isTestingCLI" | "init">,
  context: Omit<LoadedCliConfig, "mergedOptions">,
  deps: Pick<CliConfigDeps, "buildMergedOptions">,
): Options => {
  const { config, manifestConfig, path, appendixTarget } = context;
  const security = buildSecurityConfig(config);
  const mergedOptions = deps.buildMergedOptions(options, rest, security, security.provider);
  const root = createRootField(options.root);
  const fields = { config, manifestConfig, path };
  const bestCase = createBestCaseOptionField(config, options);
  const target = appendixTarget ? { appendixTarget } : undefined;
  const optionsWithConfig = Object.assign({}, mergedOptions, fields, root, target, bestCase);
  return optionsWithConfig;
};

const resolveStandaloneNativeManifest = (root: string): string | undefined => {
  const cargo = resolve(root, "Cargo.toml");
  if (existsSync(cargo)) return cargo;
  const hasGo = existsSync(resolve(root, "go.work")) || existsSync(resolve(root, "go.mod"));
  if (hasGo) {
    throw new Error(
      "Go tracking requires an explicit manifest. Use --path go.work for a workspace or --path go.mod for a module.",
    );
  }
  return undefined;
};

const resolveCliManifestPath = (options: Options): string => {
  if (options.path) {
    const path = resolvePathFromRoot(options.path, options.root);
    return path;
  }
  const root = options.root || process.cwd();
  const hasJavaScriptManifest = existsSync(resolve(root, "package.json"));
  const python = resolvePythonInput(root);
  const isMixed = python && hasJavaScriptManifest;
  if (isMixed)
    throw new Error(
      "Multiple ecosystems detected; select --path pyproject.toml or --path package.json",
    );
  const canSelectNative = !python && !hasJavaScriptManifest;
  const native = canSelectNative ? resolveStandaloneNativeManifest(root) : undefined;
  const path = python ?? native ?? resolvePathFromRoot("package.json", options.root);
  return path;
};

const loadNativeManifestInput = async (
  path: string,
  deps: CliConfigDeps,
  root: string,
  loadProject: NativeManifestLoader,
) => {
  const project = loadProject(path, root);
  const local = dirname(path);
  const primary = await loadMergedConfig(root, undefined, deps);
  const useLocal = !primary.config && resolve(root) !== local;
  const configRoot = useLocal ? local : root;
  const external = useLocal ? await loadMergedConfig(local, undefined, deps) : primary;
  const input = Object.assign({}, project, { configRoot, external });
  return input;
};

const loadPythonInput = async (path: string, deps: CliConfigDeps, configRoot: string) => {
  const external = await loadMergedConfig(configRoot, undefined, deps);
  const project = loadPythonProject(path, external.config?.overrideSource, configRoot);
  const appendixEcosystem = "PyPI" as const;
  const input = Object.assign({}, project, { appendixEcosystem, configRoot, external });
  return input;
};

const loadProjectInput = async (path: string, deps: CliConfigDeps, configRoot: string) => {
  const absolute = resolve(path);
  const loadProject = NATIVE_MANIFEST_LOADERS.get(basename(absolute));
  if (loadProject) {
    const project = loadNativeManifestInput(absolute, deps, configRoot, loadProject);
    return project;
  }
  if (isPythonInput(absolute)) {
    const project = loadPythonInput(absolute, deps, configRoot);
    return project;
  }
  const config = loadPackageConfig(path, deps);
  const external = await loadMergedConfig(configRoot, config.pastoralist, deps);
  const isMixed = existsSync(resolve(dirname(path), "pyproject.toml"));
  const appendixEcosystem: AppendixItem["ecosystem"] = isMixed ? "npm" : undefined;
  const project = { config, nativeProject: undefined, appendixEcosystem, configRoot, external };
  return project;
};

const nativeInputRoot = (path: string): string => {
  const input = resolve(path);
  const directory = dirname(input);
  const condaPins = isCondaPinFile(input);
  const fallback = condaPins ? dirname(directory) : directory;
  if (basename(input) !== "pyproject.toml") return fallback;
  const manager = detectPythonManager(directory, false, true);
  const workspace = manager === "uv" || manager === "pdm";
  if (!workspace) return directory;
  const manifest = pythonWorkspacePath(input, manager);
  const root = dirname(manifest);
  return root;
};

const withNativeAppendixTarget = (
  loaded: MergedExternalConfig,
  path: string,
  nativeProject: NativeProject | undefined,
  configRoot: string,
): MergedExternalConfig => {
  if (!nativeProject) return loaded;
  if (loaded.appendixTarget) return loaded;
  const projectRoot = nativeProject.root ?? dirname(path);
  const targetPath = resolve(projectRoot, ".pastoralistrc");
  const appendixTarget = { path: targetPath };
  const settings = loaded.config.pastoralist;
  const sameRoot = resolve(projectRoot) === resolve(configRoot);
  const pastoralist = sameRoot
    ? settings
    : mergeTargetAppendix(settings, undefined, appendixTarget);
  const config = Object.assign({}, loaded.config, { pastoralist });
  const result = Object.assign({}, loaded, { appendixTarget, config });
  return result;
};

export const loadCliConfig = async (
  options: Options,
  rest: Omit<Options, "isTestingCLI" | "init">,
  deps: CliConfigDeps,
): Promise<LoadedCliConfig> => {
  const path = resolveCliManifestPath(options);
  const root = options.root || nativeInputRoot(path);
  const input = await loadProjectInput(path, deps, root);
  const { config: packageConfig, configRoot, external, ...projectOptions } = input;
  const inputOptions = Object.assign({}, options, projectOptions);
  const combined = mergeExternalConfig(configRoot, inputOptions, packageConfig, external);
  const loaded = withNativeAppendixTarget(combined, path, projectOptions.nativeProject, configRoot);
  const context = Object.assign({}, loaded, { manifestConfig: packageConfig, path });
  const merged = mergeOptionsWithConfig(options, rest, context, deps);
  const mergedOptions = Object.assign({}, merged, projectOptions);
  if (projectOptions.nativeProject) assertNativeTrackingOptions(mergedOptions);
  const result = Object.assign({}, loaded, { manifestConfig: packageConfig, path, mergedOptions });
  return result;
};

export * from "./constants";
export * from "./validation/constants";
export * from "./types";
export { validateConfig, safeValidateConfig } from "./validation";
