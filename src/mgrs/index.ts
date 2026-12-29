import { existsSync } from "fs";
import { resolve } from "path";
import { IS_DEBUGGING } from "../constants";
import { logger } from "../observability";
import type { PastoralistJSON } from "../types";
import type {
  JsManager,
  OverrideField,
  PackageManager,
  PackageManagerPin,
  UnresolvedPackageManagerPin,
} from "./types";
import { COUNT_ORDER, DETECTION_ORDER } from "./constants";
import { getDevPackageManager } from "./utils";
import { bun } from "./bun";
import { npm } from "./npm";
import { pnpm } from "./pnpm";
import { yarn } from "./yarn";

const managers: Record<PackageManager, JsManager> = { bun, npm, pnpm, yarn };

const log = logger({ file: "mgrs/index.ts", isLogging: IS_DEBUGGING });

export const detectPackageManager = (root: string = process.cwd()): PackageManager => {
  const match = DETECTION_ORDER.find((name) => hasFile(root, getJsManager(name).detectFiles));
  const manager = match ?? "npm";
  const reason = match ? "Detected manager from lockfile" : "No manager lockfile found; using npm";
  log.debug(reason, "detectPackageManager", manager, root);
  return manager;
};

export const getOverrideFieldForPackageManager = (name: PackageManager): OverrideField =>
  getJsManager(name).overrideField;

export const getFullDependencyCount = (root: string = "./"): number => {
  const match = COUNT_ORDER.find((name) => hasFile(root, getJsManager(name).lockfiles));
  if (!match) return 0;
  const count = getJsManager(match).countPackages(root);
  return count;
};

export const getJsManager = (name: PackageManager): JsManager => managers[name];

export const readPackageManagerPin = (
  config: PastoralistJSON,
  root?: string,
): PackageManagerPin | UnresolvedPackageManagerPin | undefined => {
  const declaration = config.packageManager;
  const topLevel = typeof declaration === "string";
  const engine = topLevel ? undefined : getDevPackageManager(config);
  const [name, specifier] = topLevel ? declaration.split("@") : [engine?.name, engine?.version];
  const manager = COUNT_ORDER.find((candidate) => candidate === name);
  const readPin = manager && getJsManager(manager).readToolchainPackage;
  const validPin = readPin && typeof specifier === "string";
  if (!validPin) return undefined;
  const manifestField: PackageManagerPin["manifestField"] = topLevel
    ? "packageManager"
    : "devEngines.packageManager";
  const pkg = readPin(specifier, root);
  const unresolved = { name: manager, manifestField, specifier };
  const pin = pkg ? Object.assign({}, pkg, { manifestField }) : unresolved;
  return pin;
};

const hasFile = (root: string, files: readonly string[]): boolean =>
  files.some((file) => existsSync(resolve(root, file)));
