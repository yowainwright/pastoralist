import { existsSync } from "node:fs";
import { basename, dirname, relative, resolve, sep } from "node:path";
import type { DependencyManifest } from "../../../core/dep-tracker";
import type { MavenDeclaration, NativeProject } from "../../types";
import { nativeDeclarationKey } from "../../utils";
import { readGradleBuild } from "./declarations";
import { gradleFiles, readGradleFile } from "./settings";
import { readGradleProperties } from "./utils";

type GradleFiles = ReturnType<typeof gradleFiles>;
type GradleMember = ReturnType<typeof readMember>;

export { isGradleInput } from "./settings";

export const loadGradleProject = (path: string, root = dirname(path)) => {
  const files = gradleFiles(path, root);
  const { build, name, limit } = files;
  const properties = projectProperties(files.root, limit);
  const parent = build ? readMember(files, build, name, properties) : undefined;
  const inherited = Object.assign({}, properties, parent?.extensions);
  const children = files.children.map((child) => {
    const local = projectProperties(dirname(child.path), limit);
    const variables = Object.assign({}, inherited, local);
    const member = readMember(files, child.path, child.name, variables);
    return member;
  });
  const roots = parent ? [parent] : [];
  const members = roots.concat(children);
  const config = rootConfig(name, parent);
  const nativeProject = gradleProject(files, members);
  const appendixEcosystem = "Maven" as const;
  const result = { config, nativeProject, appendixEcosystem };
  return result;
};

const projectProperties = (directory: string, limit: string): Record<string, string> => {
  const path = resolve(directory, "gradle.properties");
  const empty = {};
  if (!existsSync(path)) return empty;
  const properties = readGradleProperties(readGradleFile(path, limit));
  return properties;
};

const readMember = (
  files: GradleFiles,
  path: string,
  name: string,
  variables: Record<string, string>,
) => {
  const source = relative(files.root, path).split(sep).join("/");
  const content = readGradleFile(path, files.limit);
  const { dependencies, declarations, extensions } = readGradleBuild(content, source, variables);
  const manifest = { path, name, dependencies };
  const member = { manifest, source, declarations, extensions };
  return member;
};

const rootConfig = (name: string, parent?: GradleMember) => {
  const version = "";
  const dependencies = parent?.manifest.dependencies ?? {};
  const declarations = parent?.declarations ?? [];
  const global = declarations.filter((item) => item.kind === "override" && !item.scope);
  const overrides = Object.fromEntries(global.map((item) => [item.name, item.value]));
  const config = { name, version, dependencies, overrides };
  return config;
};

const gradleProject = (files: GradleFiles, members: GradleMember[]): NativeProject => {
  const { root, settings, input, limit } = files;
  const settingsSources = settings ? [basename(settings)] : [];
  const sources = settingsSources.concat(members.map((member) => member.source));
  const manifests = members.map((member) => member.manifest);
  const ownership = ownedDeclarations(members);
  const locked = manifests.flatMap((manifest) => lockedCoordinates(manifest.path, limit));
  const packageCount = new Set(locked).size;
  const tracking = Object.fromEntries(manifests.map(incompleteTracking));
  const manager = "gradle" as const;
  const data = { manager, root, input, manifests, sources, tracking, packageCount };
  const project = Object.assign({}, data, ownership);
  return project;
};

const ownedDeclarations = (members: GradleMember[]) => {
  const unique = new Map<string, MavenDeclaration>();
  const declarationOwners = new Map<string, Set<DependencyManifest>>();
  const collect = ({ declarations, manifest }: GradleMember) => {
    declarations.forEach((declaration) => {
      const key = nativeDeclarationKey("gradle", declaration);
      unique.set(key, declaration);
      declarationOwners.set(key, new Set([manifest]));
    });
  };
  members.forEach(collect);
  const declarations = Array.from(unique.values());
  const result = { declarations, declarationOwners };
  return result;
};

const lockedCoordinates = (path: string, limit: string): string[] => {
  const lockfile = resolve(dirname(path), "gradle.lockfile");
  const empty: string[] = [];
  if (!existsSync(lockfile)) return empty;
  const lines = readGradleFile(lockfile, limit).split(/\r?\n/);
  const entries = lines.map((line) => line.trim().split("=")[0]);
  const coordinates = entries.filter((entry) => /^[^#\s][^:]*:[^:]+:/.test(entry));
  return coordinates;
};

const incompleteTracking = (manifest: DependencyManifest) => {
  const dependents = {};
  const usage = { dependents, complete: false };
  const entry = [manifest.path, usage] as const;
  return entry;
};
