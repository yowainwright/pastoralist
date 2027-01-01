import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, relative, resolve, sep } from "node:path";
import { parse } from "smol-toml";
import { isRecord, redactUrlCredentials } from "../../../utils";
import type { Appendix, AppendixItem } from "../../../types";
import type { CargoDeclaration, NativeDeclaration } from "../../types";
import { nativeDeclarationKey } from "../../utils";
import { cargoSourceIdentity } from "../utils";

type PatchTarget = string | Record<string, unknown>;
export type CargoPatch = {
  declaration: CargoDeclaration;
  target: PatchTarget;
  base: string;
  origin: string;
  registry: string;
};
type PatchEntry = {
  scope: string;
  key: string;
  target: PatchTarget;
  file: string;
  replacementFile?: string;
};
type CargoConfigLayer = [string, ReturnType<typeof readCargoToml>];

export const readCargoToml = (path: string) => {
  try {
    const text = readFileSync(path, "utf8");
    const document = parse(text);
    return document;
  } catch (error) {
    throw new Error(`Could not read Cargo TOML: ${path}`, { cause: error });
  }
};

const patchTable = (value: unknown, file: string): Record<string, unknown> => {
  if (!isRecord(value)) throw new Error(`Invalid Cargo patch table in ${file}`);
  return value;
};

const safeCargoSource = (value: string): string => {
  const isUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
  if (!isUrl) return value;
  const url = URL.parse(value);
  if (!url) throw new Error("Invalid Cargo patch URL");
  const hasCredentials = url.username || url.password || url.search;
  if (!hasCredentials) return value;
  const sanitized = redactUrlCredentials(url);
  return sanitized;
};

const sanitizePatchTarget = (value: unknown): unknown => {
  if (typeof value === "string") {
    const sanitized = safeCargoSource(value);
    return sanitized;
  }
  if (Array.isArray(value)) {
    const ordered = value.map(sanitizePatchTarget);
    return ordered;
  }
  if (!isRecord(value)) return value;
  const keys = Object.keys(value).toSorted();
  const entries = keys.map((key) => [key, sanitizePatchTarget(value[key])]);
  const ordered = Object.fromEntries(entries);
  return ordered;
};

const serializePatch = (key: string, target: unknown): string => {
  const safeTarget = sanitizePatchTarget(target);
  const value = JSON.stringify({ key, target: safeTarget });
  return value;
};

const readSavedPatch = (value: string) => {
  try {
    const stored: unknown = JSON.parse(value);
    if (!isRecord(stored)) return undefined;
    const { key, target } = stored;
    const valid = typeof key === "string" && Object.hasOwn(stored, "target");
    if (!valid) return undefined;
    const patch = { key, target };
    return patch;
  } catch {
    return undefined;
  }
};

const redactSavedPatch = (native: NativeDeclaration): NativeDeclaration => {
  const patch = readSavedPatch(native.value);
  if (!patch) return native;
  const scope = safeCargoSource(native.scope);
  const value = serializePatch(patch.key, patch.target);
  const unchanged = scope === native.scope && value === native.value;
  if (unchanged) return native;
  const redacted = Object.assign({}, native, { scope, value });
  return redacted;
};

const mergeMigratedLedger = (legacy: AppendixItem["ledger"], current: AppendixItem["ledger"]) => {
  if (!legacy) return current;
  const { addedDate } = legacy;
  const ledger = Object.assign({}, legacy, current, { addedDate });
  return ledger;
};

const mergeMigratedPatch = (
  legacy: AppendixItem,
  current: AppendixItem | undefined,
  root: string,
): AppendixItem => {
  if (!current) return legacy;
  const { native } = current;
  const currentRoot = native?.root ?? ".";
  const sameOwner = native?.manager === "cargo" && currentRoot === root;
  if (!sameOwner)
    throw new Error(
      "Redacted Cargo appendix key has another owner. Use a separate appendixSource.",
    );
  const ledger = mergeMigratedLedger(legacy.ledger, current.ledger);
  const item = Object.assign({}, legacy, current, { ledger });
  return item;
};

export const migrateCargoAppendix = (appendix: Appendix, root: string): Appendix => {
  const migrated: Appendix = Object.assign(Object.create(null), appendix);
  for (const [key, item] of Object.entries(appendix)) {
    const { native } = item;
    const owner = native?.root ?? ".";
    const owned = native?.manager === "cargo" && owner === root;
    if (!owned) continue;
    const declaration = redactSavedPatch(native);
    if (declaration === native) continue;
    const targetKey = nativeDeclarationKey("cargo", declaration);
    const redacted = Object.assign({}, item, { native: declaration });
    delete migrated[key];
    migrated[targetKey] = mergeMigratedPatch(redacted, migrated[targetKey], root);
  }
  return migrated;
};

const patchEntry = (scope: string, key: string, target: unknown, file: string): PatchEntry => {
  const valid = typeof target === "string" || isRecord(target);
  if (!valid) {
    const safeScope = safeCargoSource(scope);
    throw new Error(`Invalid Cargo patch ${safeScope}.${key} in ${file}`);
  }
  const table = isRecord(target) ? target : {};
  const hasReplacement = typeof table.path === "string" || typeof table.git === "string";
  const replacementFile = hasReplacement ? file : undefined;
  const entry = { scope, key, target, file, replacementFile };
  return entry;
};

const patchDeclaration = (entry: PatchEntry, source: string): CargoDeclaration => {
  const { scope, key, target, file } = entry;
  const table = isRecord(target) ? target : {};
  const name = table.package ?? key;
  const valid = typeof name === "string" && Boolean(name);
  if (!valid) throw new Error(`Invalid Cargo patch name in ${file}`);
  const value = serializePatch(key, target);
  const safeScope = safeCargoSource(scope);
  const declaration: CargoDeclaration = {
    name,
    value,
    kind: "override",
    source,
    scope: safeScope,
    ecosystem: "Cargo",
  };
  return declaration;
};

type RegistryIndexes = ReadonlyMap<string, string>;

const createPatch = (entry: PatchEntry, root: string, registries: RegistryIndexes): CargoPatch => {
  const { scope, target, file, replacementFile } = entry;
  const sourceFile = replacementFile ?? file;
  const source = relative(root, sourceFile).split(sep).join("/");
  const manifest = source === "Cargo.toml";
  const base = manifest ? root : resolve(sourceFile, "../..");
  const declaration = patchDeclaration(entry, source);
  const origin = patchOrigin(scope, registries);
  const table = isRecord(target) ? target : {};
  const namedRegistry = typeof table.registry === "string";
  const destination = namedRegistry ? String(table.registry) : "crates-io";
  const registry = patchOrigin(destination, registries);
  const patch = { declaration, target, base, origin, registry };
  return patch;
};

const readPatchScope = (scope: string, entries: unknown, file: string) => {
  const table = patchTable(entries, file);
  const patches = Object.entries(table).map(([key, target]) => {
    const patch = patchEntry(scope, key, target, file);
    const id = JSON.stringify([scope, key]);
    const pair = [id, patch] as const;
    return pair;
  });
  return patches;
};

const readPatches = (patches: unknown, file: string) => {
  const empty: Array<readonly [string, PatchEntry]> = [];
  if (patches === undefined) return empty;
  const scopes = Object.entries(patchTable(patches, file));
  const entries = scopes.flatMap(([scope, table]) => readPatchScope(scope, table, file));
  return entries;
};

const readInclude = (file: string, value: unknown): string | undefined => {
  const path = isRecord(value) ? value.path : value;
  const valid = typeof path === "string" && path.endsWith(".toml");
  if (!valid) {
    throw new Error(`Invalid Cargo config include in ${file}`);
  }
  const included = resolve(dirname(file), path);
  const optional = isRecord(value) && value.optional === true;
  const maySkip = optional && !existsSync(included);
  if (maySkip) return undefined;
  return included;
};

const configLayers = (file: string, parents: string[] = []): CargoConfigLayer[] => {
  const canonical = realpathSync(file);
  if (parents.includes(canonical)) throw new Error(`Circular Cargo config include in ${file}`);
  const document = readCargoToml(file);
  const { include } = document;
  const valid = include === undefined || Array.isArray(include);
  if (!valid) {
    throw new Error(`Invalid Cargo config include in ${file}`);
  }
  const stack = parents.concat(canonical);
  const empty: CargoConfigLayer[] = [];
  const included = (include ?? []).flatMap((value) => {
    const child = readInclude(file, value);
    const layers = child ? configLayers(child, stack) : empty;
    return layers;
  });
  const local: CargoConfigLayer = [file, document];
  const layers = included.concat([local]);
  return layers;
};

const mergeTarget = (low: PatchTarget, high: PatchTarget, file: string): PatchTarget => {
  const strings = typeof low === "string" && typeof high === "string";
  if (strings) return high;
  const mismatch = typeof low === "string" || typeof high === "string";
  if (mismatch) {
    throw new Error(`Conflicting Cargo patch settings in ${file}`);
  }
  const entries = Object.entries(high).map(([key, value]) => {
    const previous = Object.hasOwn(low, key) ? low[key] : undefined;
    const arrays = Array.isArray(previous) && Array.isArray(value);
    const merged = arrays ? previous.concat(value) : value;
    const entry = [key, merged];
    return entry;
  });
  const updates = Object.fromEntries(entries);
  const merged = Object.assign(Object.create(null), low, updates);
  return merged;
};

const mergePatch = (low: PatchEntry | undefined, high: PatchEntry): PatchEntry => {
  if (!low) return high;
  const target = mergeTarget(low.target, high.target, high.file);
  const replacementFile = high.replacementFile ?? low.replacementFile;
  const entry = Object.assign({}, high, { target, replacementFile });
  return entry;
};

const configFile = (directory: string): string | undefined => {
  const legacy = resolve(directory, "config");
  if (existsSync(legacy)) return legacy;
  const toml = resolve(directory, "config.toml");
  if (existsSync(toml)) return toml;
  return undefined;
};

const ancestors = (root: string): string[] => {
  const directories = new Set<string>();
  let directory = root;
  while (true) {
    directories.add(directory);
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  const paths = Array.from(directories);
  return paths;
};

const rustupToolchainFile = (root: string): string | undefined => {
  for (const directory of ancestors(root)) {
    const legacy = resolve(directory, "rust-toolchain");
    if (existsSync(legacy)) return legacy;
    const toml = resolve(directory, "rust-toolchain.toml");
    if (existsSync(toml)) return toml;
  }
  return undefined;
};

export const assertCargoToolchain = (root: string): void => {
  const file = rustupToolchainFile(root);
  if (!file) return;
  const content = readFileSync(file, "utf8");
  const channelOnly = /^[a-zA-Z0-9_.-]+$/.test(content.trim());
  if (channelOnly) return;
  const { toolchain } = parse(content);
  const pathBased = isRecord(toolchain) && Object.hasOwn(toolchain, "path");
  if (pathBased)
    throw new Error(`Cargo tracking cannot use a path-based Rustup toolchain: ${file}`);
};

const configFiles = (root: string): string[] => {
  const files = new Set<string>();
  for (const directory of ancestors(root)) {
    const file = configFile(resolve(directory, ".cargo"));
    if (file) files.add(file);
  }
  const home = process.env.CARGO_HOME || resolve(homedir(), ".cargo");
  const file = configFile(resolve(root, home));
  if (file) files.add(file);
  const candidates = Array.from(files);
  const ordered = candidates.toReversed();
  return ordered;
};

const registryEntries = (input: unknown): Array<[string, string]> => {
  const empty: Array<[string, string]> = [];
  if (!isRecord(input)) return empty;
  const entries = Object.entries(input).flatMap(([name, registry]) => {
    const index = isRecord(registry) ? registry.index : undefined;
    const valid = typeof index === "string";
    const pair: Array<[string, string]> = valid ? [[name, index]] : empty;
    return pair;
  });
  return entries;
};

const patchOrigin = (scope: string, registries: ReadonlyMap<string, string>): string => {
  const scopedRegistry = /^[a-zA-Z0-9_-]+$/.test(scope);
  const name = scope.toUpperCase().replaceAll("-", "_");
  const env = scopedRegistry ? process.env[`CARGO_REGISTRIES_${name}_INDEX`] : undefined;
  const source = env ?? registries.get(scope) ?? scope;
  const origin = cargoSourceIdentity(source);
  return origin;
};

const configuredPatches = (layers: CargoConfigLayer[]): PatchEntry[] => {
  const configured = new Map<string, PatchEntry>();
  const entries = layers.flatMap(([file, document]) => readPatches(document.patch, file));
  for (const [key, patch] of entries) {
    const merged = mergePatch(configured.get(key), patch);
    configured.set(key, merged);
  }
  const patches = Array.from(configured.values());
  return patches;
};

const mergeEffectivePatches = (entries: PatchEntry[], registries: RegistryIndexes) => {
  const effective = new Map<string, PatchEntry>();
  for (const entry of entries) {
    const origin = patchOrigin(entry.scope, registries);
    const id = JSON.stringify([origin, entry.key]);
    effective.set(id, entry);
  }
  return effective;
};

const effectivePatches = (
  root: string,
  manifest: unknown,
  layers: CargoConfigLayer[],
): CargoPatch[] => {
  const registries = new Map(
    layers.flatMap(([, document]) => registryEntries(document.registries)),
  );
  const manifestFile = resolve(root, "Cargo.toml");
  const manifestEntries = readPatches(manifest, manifestFile).map(([, entry]) => entry);
  const entries = manifestEntries.concat(configuredPatches(layers));
  const effective = mergeEffectivePatches(entries, registries);
  const declarations = Array.from(effective.values(), (entry) =>
    createPatch(entry, root, registries),
  );
  return declarations;
};

const cargoLockfile = (root: string, layers: CargoConfigLayer[]): string => {
  const env = process.env.CARGO_RESOLVER_LOCKFILE_PATH;
  if (env) {
    const path = resolve(root, env);
    return path;
  }
  for (const [file, document] of layers.toReversed()) {
    if (!isRecord(document.resolver)) continue;
    const configured = document.resolver["lockfile-path"];
    if (typeof configured !== "string") continue;
    const path = resolve(file, "../..", configured);
    return path;
  }
  const defaultPath = resolve(root, "Cargo.lock");
  return defaultPath;
};

export const readCargoSettings = (root: string, manifest: unknown) => {
  const files = configFiles(root);
  const layers = files.flatMap((file) => configLayers(file));
  const patches = effectivePatches(root, manifest, layers);
  const lockfile = cargoLockfile(root, layers);
  const hasEnvironment = layers.some(([, document]) => {
    const { env } = document;
    const configured = isRecord(env) && Object.keys(env).length > 0;
    return configured;
  });
  const settings = { patches, lockfile, hasEnvironment };
  return settings;
};
