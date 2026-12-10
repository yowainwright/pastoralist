import { existsSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { isRecord } from "../../utils";
import { detectUvProject, loadUvProject } from "./uv";
import { detectPdmProject, loadPdmProject } from "./pdm";
import { loadPipProject } from "./pip";
import { loadCondaProject } from "./conda";
import { loadPixiProject } from "./pixi";
import { loadHatchProject } from "./hatch";
import { createPythonProject, isCondaPinFile, readPythonToml } from "./utils";
import type { PythonManager, PythonProject } from "./types";

export { assertPythonTrackingOptions } from "./utils";

const pythonLoaders = {
  uv: loadUvProject,
  pdm: loadPdmProject,
  pixi: loadPixiProject,
  hatch: loadHatchProject,
};

export const loadPythonProject = (
  path: string,
  overrideSource?: string,
  root = dirname(path),
): PythonProject => {
  const explicit = loadExplicitPythonInput(path, root);
  if (explicit) return explicit;
  const manager = detectPythonManager(dirname(path), false, true);
  if (!manager)
    throw new Error(
      `Unsupported Python package manager at ${path}; expected uv or PDM project evidence or another supported native manager`,
    );
  const capabilityOnly = manager === "poetry" || manager === "pipenv";
  if (capabilityOnly) {
    const project = pythonCapabilityProject(path, manager);
    return project;
  }
  const project = pythonLoaders[manager](path, overrideSource);
  return project;
};

const loadExplicitPythonInput = (path: string, root: string): PythonProject | undefined => {
  const filename = basename(path);
  const loader = namedPythonLoader(filename);
  if (loader) {
    const project = loader(path);
    return project;
  }
  if (filename === "Pipfile") {
    const project = pythonCapabilityProject(path, "pipenv");
    return project;
  }
  const conda = /(?:condarc|\.ya?ml)$/.test(filename) || isCondaPinFile(path);
  const requirements = /\.(?:txt|in)$/.test(filename);
  const fileLoader = conda ? loadCondaProject : loadPipProject;
  const supported = conda || requirements;
  if (!supported) return undefined;
  const project = fileLoader(path, root);
  return project;
};

const namedPythonLoader = (filename: string) => {
  const loaders = { "pixi.toml": loadPixiProject, "hatch.toml": loadHatchProject };
  const known = Object.hasOwn(loaders, filename);
  if (!known) return undefined;
  const loader = loaders[filename as keyof typeof loaders];
  return loader;
};

export const detectPythonManager = (
  root: string,
  hasJavaScriptManifest: boolean,
  manifestOnly = false,
): Exclude<PythonManager, "pip" | "conda"> | undefined => {
  const tool = pythonToolTables(root, hasJavaScriptManifest);
  const uv = detectUvProject(root, hasJavaScriptManifest);
  const pdm = detectPdmProject(root, hasJavaScriptManifest);
  const pixiFile = !manifestOnly && existsSync(resolve(root, "pixi.toml"));
  const hatchFile = !manifestOnly && existsSync(resolve(root, "hatch.toml"));
  const pipenv = !manifestOnly && existsSync(resolve(root, "Pipfile"));
  const pixi = pixiFile || isRecord(tool.pixi);
  const hatchSettings = isRecord(tool.hatch) ? tool.hatch : {};
  const hatchEnvironment = hatchSettings.sources !== undefined || hatchSettings.envs !== undefined;
  const hatch = hatchFile || hatchEnvironment;
  const poetry = isRecord(tool.poetry) || existsSync(resolve(root, "poetry.lock"));
  const claims = { uv, pdm, pixi, hatch, poetry, pipenv };
  const manager = selectPythonManager(claims);
  return manager;
};

const selectPythonManager = (
  claims: Record<string, boolean>,
): Exclude<PythonManager, "pip" | "conda"> | undefined => {
  const matches = Object.keys(claims).filter((manager) => claims[manager as keyof typeof claims]);
  const empty = matches.length === 0;
  if (empty) return undefined;
  if (matches.length > 1)
    throw new Error(
      `Ambiguous Python package managers: ${matches.join(", ")}. Select an unambiguous native input with --path.`,
    );
  const manager = matches[0] as Exclude<PythonManager, "pip" | "conda"> | undefined;
  return manager;
};

const pythonToolTables = (
  root: string,
  hasJavaScriptManifest: boolean,
): Record<string, unknown> => {
  const path = resolve(root, "pyproject.toml");
  const empty = {};
  if (!existsSync(path)) return empty;
  try {
    const document = readPythonToml(path);
    const tool = isRecord(document.tool) ? document.tool : {};
    return tool;
  } catch (error) {
    if (!hasJavaScriptManifest) throw error;
    return empty;
  }
};

const pythonCapabilityProject = (path: string, manager: "poetry" | "pipenv"): PythonProject => {
  readPythonToml(path);
  const capability = `${manager} has no supported native dependency overrides; ordinary dependencies and lock versions are not override declarations`;
  const declarations: [] = [];
  const project = createPythonProject(path, manager, declarations);
  const nativeProject = Object.assign({}, project.nativeProject, { capability });
  const result = Object.assign({}, project, { nativeProject });
  return result;
};

export const resolvePythonInput = (root: string, path?: string): string | undefined => {
  if (path) {
    const selected = resolve(root, path);
    return selected;
  }
  const javascript = existsSync(resolve(root, "package.json"));
  const manager = detectPythonManager(root, javascript);
  const specific = pythonManifestName(manager);
  const existing = specific && existsSync(resolve(root, specific));
  const filename = existing ? specific : "pyproject.toml";
  const candidate = resolve(root, filename);
  if (manager) return candidate;
  const plain = !javascript && existsSync(candidate);
  if (plain) return candidate;
  return undefined;
};

const pythonManifestName = (manager: PythonManager | undefined): string | undefined => {
  const manifests = { pipenv: "Pipfile", pixi: "pixi.toml", hatch: "hatch.toml" };
  const name = manager ?? "";
  const known = Object.hasOwn(manifests, name);
  if (!known) return undefined;
  const filename = manifests[name as keyof typeof manifests];
  return filename;
};
