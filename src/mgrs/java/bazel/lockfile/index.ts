import { readFileSync } from "node:fs";
import { isRecord } from "../../../../utils";
import type { DependencyPackageInstance } from "../../../../core/dep-tracker";

export type MavenLock = {
  packages: Record<string, DependencyPackageInstance>;
  ids: Record<string, string[]>;
  count: number;
};

export const readMavenInstallLock = (path: string): MavenLock => {
  const document: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecord(document)) throw new Error("Expected a maven_install.json object");
  const legacy = isRecord(document.dependency_tree);
  const lock = legacy ? readV1Lock(document.dependency_tree) : readCurrentLock(document);
  return lock;
};

export const lockedName = (id: string): string => {
  const [group, artifact] = id.split(":");
  const name = `${group}:${artifact}`;
  return name;
};

const readCurrentLock = (document: Record<string, unknown>): MavenLock => {
  const supported = ["2", "3"].includes(String(document.version));
  if (!supported) throw new Error("Unsupported maven_install.json version");
  const artifacts = isRecord(document.artifacts) ? document.artifacts : undefined;
  const dependencies = document.dependencies ?? {};
  const valid = artifacts && isRecord(dependencies);
  if (!valid) throw new Error("Unsupported maven_install.json format");
  const edges = Object.fromEntries(
    Object.entries(dependencies).map(([id, children]) => [id, stringList(children)]),
  );
  const known = Object.keys(artifacts).concat(Object.keys(edges));
  const packages = lockPackages(known, edges);
  const { length: count } = Object.keys(artifacts);
  const ids = packageIds(packages);
  const lock = { packages, ids, count };
  return lock;
};

const readV1Lock = (tree: unknown): MavenLock => {
  const entries = isRecord(tree) ? tree.dependencies : undefined;
  if (!Array.isArray(entries)) throw new Error("Unsupported maven_install.json v1 format");
  const nodes = entries.filter(isRecord).filter((entry) => typeof entry.coord === "string");
  const edges = Object.fromEntries(
    nodes.map((entry) => {
      const children = stringList(entry.directDependencies ?? entry.dependencies);
      const edge = [entry.coord as string, children] as const;
      return edge;
    }),
  );
  const known = Object.keys(edges);
  const packages = lockPackages(known, edges);
  const { length: count } = nodes;
  const ids = packageIds(packages);
  const lock = { packages, ids, count };
  return lock;
};

const stringList = (value: unknown): string[] => {
  const empty: string[] = [];
  if (value === undefined) return empty;
  const valid = Array.isArray(value) && value.every((item) => typeof item === "string");
  if (!valid) throw new Error("Expected maven_install.json dependency lists");
  return value;
};

const lockPackages = (ids: string[], edges: Record<string, string[]>) => {
  const unique = Array.from(new Set(ids));
  const entries = unique.map((id) => {
    const name = lockedName(id);
    const dependencies = edges[id] ?? [];
    const instance: DependencyPackageInstance = { name, dependencies };
    const entry = [id, instance] as const;
    return entry;
  });
  const packages = Object.fromEntries(entries);
  return packages;
};

const packageIds = (packages: Record<string, DependencyPackageInstance>) => {
  const groups = Object.entries(packages).reduce<Record<string, string[]>>((ids, [id, pkg]) => {
    const existing = ids[pkg.name] ?? [];
    const grouped = existing.concat(id);
    const updated = Object.assign(ids, { [pkg.name]: grouped });
    return updated;
  }, {});
  return groups;
};
