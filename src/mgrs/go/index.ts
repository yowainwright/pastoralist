import { spawnSync } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { isRecord } from "../../utils";
import type { PastoralistJSON } from "../../types";
import type { GoDeclaration, NativeProject } from "../types";

type Replacement = { declaration: GoDeclaration; target: string };

const GO_ENV = {
  GOENV: "off",
  GOFLAGS: "",
  GOTOOLCHAIN: "local",
  GOWORK: "off",
  GOPROXY: "off",
};

const realManifest = (path: string): string => {
  try {
    const file = realpathSync(path);
    return file;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw new Error(`Missing Go manifest: ${path}`, { cause: error });
    throw error;
  }
};

const assertManifestInRoot = (path: string, root: string): void => {
  const file = realManifest(path);
  const local = relative(root, file);
  const escapes = local === ".." || local.startsWith(`..${sep}`) || isAbsolute(local);
  if (escapes) throw new Error(`Go manifest is outside the project root: ${path}`);
  const filename = String(file);
  const stats = statSync(filename);
  if (!stats.isFile()) throw new Error(`Go manifest must be a regular file: ${path}`);
};

const invalidGoOutput = (path: string) => new Error(`Invalid Go manifest JSON for ${path}`);

const parseManifest = (stdout: string, path: string): Record<string, unknown> => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw invalidGoOutput(path);
  }
  if (!isRecord(parsed)) throw invalidGoOutput(path);
  return parsed;
};

const readManifest = (path: string, kind: "mod" | "work"): Record<string, unknown> => {
  const env = Object.assign({}, process.env, GO_ENV);
  const cwd = dirname(path);
  const args = [kind, "edit", "-json", path];
  const result = spawnSync("go", args, { cwd, env, encoding: "utf8", timeout: 10_000 });
  const failure = result.error as NodeJS.ErrnoException | undefined;
  if (failure?.code === "ENOENT") {
    throw new Error("Go override tracking requires the go executable on PATH");
  }
  if (result.error) throw new Error(`Could not run go for ${path}: ${result.error.message}`);
  if (result.status !== 0)
    throw new Error(`Could not read Go manifest ${path}: ${result.stderr.trim()}`);
  const manifest = parseManifest(result.stdout, path);
  return manifest;
};

const isModule = (value: unknown): value is { Path: string; Version?: string } => {
  if (!isRecord(value)) return false;
  const path = typeof value.Path === "string" && value.Path.length > 0;
  const version = value.Version === undefined || typeof value.Version === "string";
  const valid = path && version;
  return valid;
};

const readReplacement = (value: unknown, path: string, source: string): Replacement => {
  if (!isRecord(value)) throw invalidGoOutput(path);
  const { Old, New } = value;
  const valid = isModule(Old) && isModule(New);
  if (!valid) throw invalidGoOutput(path);
  const { Path: name } = Old;
  const scope = Old.Version ?? "";
  const replacement = New.Version ? `${New.Path}@${New.Version}` : New.Path;
  const declaration: GoDeclaration = {
    name,
    scope,
    value: replacement,
    source,
    kind: "override",
    ecosystem: "Go",
  };
  const target = New.Version ? replacement : resolve(dirname(path), New.Path);
  const parsed = { declaration, target };
  return parsed;
};

const replacements = (value: unknown, path: string, source: string): Replacement[] => {
  const valid = Array.isArray(value) || value === null;
  if (!valid) throw invalidGoOutput(path);
  const rows = value ?? [];
  const entries = rows.map((item) => readReplacement(item, path, source));
  return entries;
};

const readModule = (path: string, source: string) => {
  const manifest = readManifest(path, "mod");
  if (!isModule(manifest.Module)) throw invalidGoOutput(path);
  const { Path: name } = manifest.Module;
  const entries = replacements(manifest.Replace, path, source);
  const module = { name, entries };
  return module;
};

const memberPath = (member: unknown, directory: string, boundary: string): string => {
  if (!isRecord(member)) throw invalidGoOutput("go.work");
  const diskPath = member.DiskPath;
  const invalid = typeof diskPath !== "string" || !diskPath;
  if (invalid) throw invalidGoOutput("go.work");
  const path = resolve(directory, diskPath, "go.mod");
  assertManifestInRoot(path, boundary);
  return path;
};

const assertUniqueWorkspaceModules = (modules: { name: string; source: string }[]): void => {
  const sources = new Map<string, string>();
  for (const { name, source } of modules) {
    const previous = sources.get(name);
    if (previous)
      throw new Error(`Duplicate Go workspace module ${name} in ${previous} and ${source}`);
    sources.set(name, source);
  }
};

const readWorkspaceMembers = (value: unknown, file: string, boundary: string): Replacement[] => {
  const valid = Array.isArray(value) || value === null;
  if (!valid) throw invalidGoOutput(file);
  const directory = dirname(file);
  const rows = value ?? [];
  const files = rows.map((member) => memberPath(member, directory, boundary));
  const members = new Set(files);
  const duplicate = members.size !== files.length;
  if (duplicate) throw new Error(`Duplicate Go workspace member in ${file}`);
  const modules = files.map((path) => {
    const source = relative(directory, path).split(sep).join("/");
    const { name, entries } = readModule(path, source);
    const member = { name, entries, source };
    return member;
  });
  assertUniqueWorkspaceModules(modules);
  const entries = modules.flatMap((member) => member.entries);
  return entries;
};

const selectorKey = (name: string, scope: string): string => JSON.stringify([name, scope]);

const assertCompatibleReplacements = (
  members: Replacement[],
  workspacePaths: ReadonlySet<string>,
): void => {
  const seen = new Map<string, Replacement>();
  for (const entry of members) {
    const { name, scope, source } = entry.declaration;
    if (workspacePaths.has(name)) continue;
    const key = selectorKey(name, scope);
    const previous = seen.get(key);
    const differentSource = previous && previous.declaration.source !== source;
    const conflict = differentSource && previous.target !== entry.target;
    if (conflict) {
      const { source: from } = previous.declaration;
      const selector = scope ? `${name}@${scope}` : name;
      throw new Error(`Conflicting Go replacements for ${selector} in ${from} and ${source}`);
    }
    seen.set(key, entry);
  }
};

const readWorkspace = (file: string, boundary: string) => {
  const manifest = readManifest(file, "work");
  const workspace = replacements(manifest.Replace, file, "go.work");
  const members = readWorkspaceMembers(manifest.Use, file, boundary);
  const selectors = workspace.map(({ declaration }) =>
    selectorKey(declaration.name, declaration.scope),
  );
  const covered = new Set(selectors);
  const remaining = members.filter(({ declaration: { name, scope } }) => {
    const uncovered = !covered.has(selectorKey(name, "")) && !covered.has(selectorKey(name, scope));
    return uncovered;
  });
  const workspacePaths = new Set(workspace.map(({ declaration }) => declaration.name));
  assertCompatibleReplacements(remaining, workspacePaths);
  const entries = workspace.concat(remaining);
  const project = { name: "go.work", entries };
  return project;
};

const goNativeProject = (root: string, input: string, entries: Replacement[]): NativeProject => {
  const declarations = entries.map(({ declaration }) => declaration);
  const tracking = {};
  const capability =
    "Go dependency usage unknown. Tracking reads replace directives from the selected manifests.";
  const nativeProject: NativeProject = {
    manager: "go",
    root,
    input,
    declarations,
    tracking,
    capability,
    packageCount: 0,
  };
  return nativeProject;
};

export const loadGoProject = (path: string, root: string) => {
  const boundary = realpathSync(root);
  const file = resolve(path);
  assertManifestInRoot(file, boundary);
  const source = basename(path);
  const workspace = source === "go.work";
  const project = workspace ? readWorkspace(file, boundary) : readModule(file, source);
  const { name, entries } = project;
  const config: PastoralistJSON = { name, version: "" };
  const directory = dirname(file);
  const nativeProject = goNativeProject(directory, source, entries);
  const appendixEcosystem = "Go" as const;
  const result = { config, nativeProject, appendixEcosystem };
  return result;
};
