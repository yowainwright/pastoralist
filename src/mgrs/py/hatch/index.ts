import { basename } from "node:path";
import type { PythonProject } from "../types";
import { isRecord } from "../../../utils";
import { createPythonProject, readPythonToml } from "../utils";
import { readHatchDeclarations } from "./utils";

export const loadHatchProject = (path: string): PythonProject => {
  const source = basename(path);
  const document = readPythonToml(path);
  const tool = isRecord(document.tool) ? document.tool : {};
  const hatch = isRecord(tool.hatch) ? tool.hatch : {};
  const standalone = source === "hatch.toml";
  const settings = standalone ? document : hatch;
  const declarations = readHatchDeclarations(settings, source);
  const project = createPythonProject(path, "hatch", declarations);
  return project;
};
