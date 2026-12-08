import { existsSync } from "node:fs";
import { basename } from "node:path";
import { satisfies, validRange } from "@renovatebot/pep440";
import {
  trackDependencies,
  type DependencyDiagnostic,
  type DependencyManifest,
  type DependencyPackageInstance,
  type TrackedDependencies,
} from "../../../../core/dep-tracker";
import { normalizePythonName, readPythonToml } from "../../utils";
import { pdmOverrideSpecifier, pdmRequirement, pdmStrings, pdmTable } from "../utils";
import { PDM_LOCK_FILENAME } from "../constants";
import { SOURCE_FIELDS } from "./constants";
import type { PdmGraphContext, PdmPackage, PdmTrackingInput } from "./types";

export const readPdmTracking = (input: PdmTrackingInput) => {
  const { lockfile, manifest } = input;
  try {
    const result = trackLock(input);
    return result;
  } catch {
    const reason = existsSync(lockfile) ? "invalid-or-unsupported-lockfile" : "missing-lockfile";
    const diagnostic: DependencyDiagnostic = { lockfile, reason };
    const tracking = unknownTracking(manifest, diagnostic);
    const result = { tracking, packageCount: 0 };
    return result;
  }
};

const parsePackage = (value: unknown): PdmPackage => {
  const entry = pdmTable(value);
  const valid = typeof entry.name === "string" && typeof entry.version === "string";
  if (!valid) throw new Error("Invalid PDM locked package");
  const name = normalizePythonName(entry.name as string);
  const version = entry.version as string;
  const extraNames = pdmStrings(entry.extras).map(normalizePythonName);
  const extras = extraNames.toSorted().join(",");
  const groups = pdmStrings(entry.groups).toSorted();
  const source = SOURCE_FIELDS.map((field) => entry[field]);
  const id = JSON.stringify([name, version, extras, groups, entry.marker, source]);
  const dependencies = pdmStrings(entry.dependencies);
  const conditional = entry.marker !== undefined;
  const { url } = entry;
  const pkg = { id, name, version, extras, dependencies, conditional, url };
  return pkg;
};

const trackLock = ({ lockfile, manifest, requirements, overrides }: PdmTrackingInput) => {
  const locked = lockedPackages(lockfile);
  const index = indexPackages(locked);
  const context = { index, overrides };
  const entries = locked.map((pkg) => graphEntry(pkg, context));
  const local = rootPackages(manifest, requirements, context);
  const packages = Object.fromEntries(entries.concat(local));
  const directEntries = local.map(([id, pkg]) => [pkg.name, id]);
  const directDependencies = Object.fromEntries(directEntries);
  const graphRoot = { directDependencies };
  const roots = { [manifest.path]: graphRoot };
  const tracking = trackDependencies({ packages, roots });
  const tracked = tracking[manifest.path];
  const diagnostic: DependencyDiagnostic = { lockfile, reason: "unverified-lockfile" };
  const snapshot = Object.assign({}, tracked, { complete: false, diagnostic });
  const snapshots = { [manifest.path]: snapshot };
  const { length: packageCount } = locked;
  const result = { tracking: snapshots, packageCount };
  return result;
};

const unknownTracking = (manifest: DependencyManifest, diagnostic: DependencyDiagnostic) => {
  const entries = Object.keys(manifest.dependencies).map((name) => [name, [name]]);
  const dependents = Object.fromEntries(entries);
  const snapshot: TrackedDependencies = { dependents, complete: false, diagnostic };
  const tracking = { [manifest.path]: snapshot };
  return tracking;
};

const lockedPackages = (path: string): PdmPackage[] => {
  if (basename(path) !== PDM_LOCK_FILENAME) throw new Error("Unsupported PDM lockfile format");
  const lock = readPythonToml(path);
  const metadata = pdmTable(lock.metadata);
  const supported = metadata.lock_version === "4.6.0" && Array.isArray(lock.package);
  if (!supported) throw new Error("Unsupported PDM lockfile format");
  const entries = lock.package as unknown[];
  const packages = entries.map(parsePackage);
  const ids = new Set(packages.map((pkg) => pkg.id));
  if (ids.size !== packages.length) throw new Error("Duplicate PDM package identities");
  return packages;
};

const indexPackages = (locked: PdmPackage[]) => {
  const index = new Map<string, PdmPackage[]>();
  locked.forEach((pkg) => {
    const matches = index.get(pkg.name) ?? [];
    index.set(pkg.name, matches.concat(pkg));
  });
  return index;
};

const graphEntry = (pkg: PdmPackage, context: PdmGraphContext) => {
  const dependencies = pkg.dependencies.flatMap((requirement) =>
    resolveReference(requirement, context),
  );
  const { name } = pkg;
  const instance: DependencyPackageInstance = { name, dependencies };
  const entry: [string, DependencyPackageInstance] = [pkg.id, instance];
  return entry;
};

const rootPackages = (
  manifest: DependencyManifest,
  requirements: string[],
  context: PdmGraphContext,
) => {
  const grouped = new Map<string, string[]>();
  requirements.forEach((requirement) => {
    const name = pdmRequirement(requirement)?.[0] ?? `unsupported:${requirement}`;
    const current = grouped.get(name) ?? [];
    grouped.set(name, current.concat(resolveReference(requirement, context)));
  });
  const entries = Array.from(grouped, ([name, dependencies]) => {
    const id = `${manifest.path}:${name}`;
    const instance: DependencyPackageInstance = { name, dependencies };
    const entry: [string, DependencyPackageInstance] = [id, instance];
    return entry;
  });
  return entries;
};

const resolveReference = (requirement: string, context: PdmGraphContext): string[] => {
  const missing = [`missing:${requirement}`];
  const reference = referenceDetails(requirement, context.overrides);
  if (!reference) return missing;
  const candidates = context.index.get(reference.name) ?? [];
  const matches = candidates.filter((pkg) => {
    const matchesVersion = matchesConstraint(pkg, reference.constraint);
    const matchesExtras = pkg.extras === reference.extras && !pkg.conditional;
    const selected = matchesExtras && matchesVersion;
    return selected;
  });
  if (matches.length === 1) {
    const ids = [matches[0].id];
    return ids;
  }
  return missing;
};

const referenceDetails = (requirement: string, overrides: Record<string, string>) => {
  const entry = pdmRequirement(requirement);
  if (!entry) return undefined;
  const [name, specifier] = entry;
  if (specifier.includes(";")) return undefined;
  const extraMatch = /^\[([^\]]+)\]/.exec(specifier);
  const extraNames = extraMatch
    ? extraMatch[1].split(",").map((extra) => normalizePythonName(extra.trim()))
    : [];
  const extras = extraNames.toSorted().join(",");
  const raw = specifier.replace(/^\[[^\]]+\]/, "").trim();
  const unwrapped = raw.replace(/^\((.*)\)$/, "$1");
  const wildcard = raw === "*";
  const normalized = wildcard ? "" : unwrapped;
  const constraint = effectiveConstraint(name, normalized, overrides);
  if (constraint === undefined) return undefined;
  const reference = { name, extras, constraint };
  return reference;
};

const matchesConstraint = (pkg: PdmPackage, constraint: string): boolean => {
  if (constraint.startsWith("@")) {
    const source = constraint.slice(1).trim();
    const matches = pkg.url === source;
    return matches;
  }
  if (!validRange(constraint)) return false;
  const matches = satisfies(pkg.version, constraint, { prereleases: true });
  return matches;
};

const effectiveConstraint = (name: string, original: string, overrides: Record<string, string>) => {
  if (!Object.hasOwn(overrides, name)) return original;
  const constraint = pdmOverrideSpecifier(overrides[name]);
  return constraint;
};
