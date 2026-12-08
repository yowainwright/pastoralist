import { dirname } from "node:path";
import { detectUvProject, loadUvProject } from "./uv";
import { detectPdmProject, loadPdmProject } from "./pdm";
import type { PythonManager } from "./types";

export { assertPythonTrackingOptions } from "./utils";

const pythonLoaders = { uv: loadUvProject, pdm: loadPdmProject };

export const loadPythonProject = (path: string) => {
  const manager = detectPythonManager(dirname(path), false);
  if (!manager)
    throw new Error(
      `Unsupported Python package manager at ${path}; expected uv or PDM project evidence`,
    );
  const project = pythonLoaders[manager](path);
  return project;
};

export const detectPythonManager = (
  root: string,
  hasJavaScriptManifest: boolean,
): PythonManager | undefined => {
  const uv = detectUvProject(root, hasJavaScriptManifest);
  const pdm = detectPdmProject(root, hasJavaScriptManifest);
  const ambiguous = uv && pdm;
  if (ambiguous)
    throw new Error("Ambiguous Python package managers: both uv and PDM claim pyproject.toml");
  if (uv) return "uv";
  if (pdm) return "pdm";
  return undefined;
};
