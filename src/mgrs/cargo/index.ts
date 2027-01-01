import { spawnSync } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, relative, sep } from "node:path";
import type { DependencyTracking } from "../../core/dep-tracker";
import type { PastoralistJSON } from "../../types";
import { isRecord } from "../../utils";
import type { NativeProject } from "../types";
import { nativeDeclarationKey } from "../utils";
import { assertCargoToolchain, readCargoSettings, readCargoToml } from "./config";
import type { CargoPatch } from "./config";
import { cargoPatchDependents, readCargoResolution } from "./resolution";
import { findCargoExecutable } from "./utils";

const CARGO_INSPECTION_ENV = {
  CARGO_NET_OFFLINE: "true",
  RUSTUP_AUTO_INSTALL: "0",
  RUSTC_WRAPPER: "",
  CARGO_BUILD_RUSTC_WRAPPER: "",
  RUSTC_WORKSPACE_WRAPPER: "",
  CARGO_BUILD_RUSTC_WORKSPACE_WRAPPER: "",
  CARGO_ENCODED_RUSTFLAGS: "",
};

const loadCargoCommands = () => {
  const entries = (process.env.PATH ?? "").split(delimiter);
  const absoluteEntries = entries.filter((entry) => isAbsolute(entry));
  const PATH = absoluteEntries.join(delimiter);
  const executable = findCargoExecutable("cargo", absoluteEntries);
  if (!executable) throw new Error("Cargo override tracking requires the cargo executable on PATH");
  const compiler = findCargoExecutable("rustc", absoluteEntries);
  const env = Object.assign({}, process.env, CARGO_INSPECTION_ENV, {
    PATH,
    RUSTC: compiler,
    CARGO_BUILD_RUSTC: compiler,
  });
  const commands = { executable, compiler, env };
  return commands;
};

type CargoCommands = ReturnType<typeof loadCargoCommands>;

const cargo = (path: string, args: string[], commands: CargoCommands) => {
  const cwd = dirname(path);
  const { executable, env } = commands;
  const maxBuffer = 32 * 1024 * 1024;
  const result = spawnSync(executable, args, {
    cwd,
    env,
    encoding: "utf8",
    timeout: 15_000,
    maxBuffer,
  });
  return result;
};

const readJson = (text: string): unknown => {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch {
    return undefined;
  }
};

const assertCargoBoundary = (path: string, root: string): string => {
  const file = realpathSync(path);
  const boundary = realpathSync(root);
  const local = relative(boundary, file);
  const escapes = local === ".." || local.startsWith(`..${sep}`) || isAbsolute(local);
  if (escapes) throw new Error(`Cargo manifest is outside the project root: ${path}`);
  const filename = String(file);
  const stats = statSync(filename);
  if (!stats.isFile()) throw new Error(`Cargo manifest must be a regular file: ${path}`);
  return file;
};

const assertWorkspaceRoot = (path: string, file: string, commands: CargoCommands): void => {
  const args = ["locate-project", "--workspace", "--message-format", "json"];
  const result = cargo(path, args.concat("--manifest-path", path), commands);
  const failed = result.error || result.status !== 0;
  if (failed) throw new Error(`Could not locate Cargo workspace for ${path}`);
  const output = readJson(result.stdout);
  const workspace = isRecord(output) ? output.root : undefined;
  const valid = typeof workspace === "string" && isAbsolute(workspace);
  if (!valid) throw new Error(`Invalid Cargo workspace output for ${path}`);
  if (realpathSync(workspace) !== file)
    throw new Error(`Select the workspace Cargo.toml: ${workspace}`);
};

const readResolution = (path: string, commands: CargoCommands) => {
  if (!commands.compiler) return undefined;
  const args = [
    "metadata",
    "--manifest-path",
    path,
    "--format-version",
    "1",
    "--locked",
    "--offline",
    "--all-features",
  ];
  const result = cargo(path, args, commands);
  const failed = result.status !== 0 || result.error;
  if (failed) return undefined;
  const metadata = readJson(result.stdout);
  const resolution = readCargoResolution(metadata);
  return resolution;
};

const resolvePatchEvidence = (
  patches: CargoPatch[],
  resolution: NonNullable<ReturnType<typeof readResolution>>,
) => {
  const entries = patches.map((patch) => {
    const key = nativeDeclarationKey("cargo", patch.declaration);
    const dependents = cargoPatchDependents(patch, resolution);
    const entry = [key, dependents] as const;
    return entry;
  });
  const declarationDependents = new Map(entries);
  const { length: packageCount } = resolution.packages;
  const tracking = {};
  const evidence = { declarationDependents, packageCount, tracking };
  return evidence;
};

const unknownCargoEvidence = (path: string, lockfile: string, hasLock: boolean) => {
  const reason = hasLock ? "unverified-lockfile" : "missing-lockfile";
  const dependents = {};
  const diagnostic = { lockfile, reason } as const;
  const manifest = { complete: false, dependents, diagnostic };
  const tracking: DependencyTracking = { [path]: manifest };
  const evidence = { packageCount: 0, tracking };
  return evidence;
};

const cargoEvidence = (
  path: string,
  settings: ReturnType<typeof readCargoSettings>,
  commands: CargoCommands,
) => {
  const { patches, lockfile, hasEnvironment } = settings;
  const untracked = {};
  const empty = { packageCount: 0, tracking: untracked };
  if (patches.length === 0) return empty;
  const hasLock = existsSync(lockfile);
  const canResolve = hasLock && !hasEnvironment;
  const resolution = canResolve ? readResolution(path, commands) : undefined;
  if (resolution) {
    const evidence = resolvePatchEvidence(patches, resolution);
    return evidence;
  }
  const evidence = unknownCargoEvidence(path, lockfile, hasLock);
  return evidence;
};

const cargoProjectConfig = (data: unknown): PastoralistJSON => {
  const packageName = isRecord(data) ? data.name : undefined;
  const hasName = typeof packageName === "string";
  const name = hasName ? packageName : "Cargo.toml";
  const config = { name, version: "" };
  return config;
};

export const loadCargoProject = (path: string, root: string) => {
  const file = assertCargoBoundary(path, root);
  const directory = dirname(path);
  assertCargoToolchain(directory);
  const commands = loadCargoCommands();
  assertWorkspaceRoot(path, file, commands);
  const manifest = readCargoToml(path);
  const settings = readCargoSettings(directory, manifest.patch);
  const declarations = settings.patches.map(({ declaration }) => declaration);
  const config = cargoProjectConfig(manifest.package);
  const evidence = cargoEvidence(path, settings, commands);
  const project = { manager: "cargo", root: directory, input: "Cargo.toml", declarations } as const;
  const nativeProject: NativeProject = Object.assign({}, project, evidence);
  const appendixEcosystem = "Cargo" as const;
  const result = { config, nativeProject, appendixEcosystem };
  return result;
};
