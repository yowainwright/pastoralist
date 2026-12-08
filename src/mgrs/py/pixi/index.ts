import { basename, dirname, resolve } from "node:path";
import { existsSync } from "node:fs";
import type { PythonProject } from "../types";
import { createPythonProject, readPythonToml } from "../utils";
import { readPixiDeclarations } from "./utils";
import { readPixiSnapshot } from "./lockfile";

export const loadPixiProject = (path: string): PythonProject => {
  const source = basename(path);
  const document = readPythonToml(path);
  const declarations = readPixiDeclarations(document, source);
  const project = createPythonProject(path, "pixi", declarations);
  const lockfile = resolve(dirname(path), "pixi.lock");
  const snapshot = pixiLockEvidence(lockfile);
  const nativeProject = Object.assign({}, project.nativeProject, snapshot);
  const result = Object.assign({}, project, { nativeProject });
  return result;
};

const pixiLockEvidence = (path: string): { packageCount: number } => {
  try {
    const { packageCount } = readPixiSnapshot(path);
    const evidence = { packageCount };
    return evidence;
  } catch {
    const reason = existsSync(path) ? "invalid-or-unsupported-lockfile" : "missing-lockfile";
    const capability = `Pixi dependency usage is unknown: ${reason}`;
    const evidence = { packageCount: 0, capability };
    return evidence;
  }
};
