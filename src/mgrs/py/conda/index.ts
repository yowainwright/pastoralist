import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { PythonDeclaration, PythonProject } from "../types";
import { createPythonProject, isCondaPinFile, pythonRelativePath } from "../utils";
import { readCondaPins } from "./utils";

export const loadCondaProject = (path: string, root = dirname(path)): PythonProject => {
  const source = pythonRelativePath(root, path);
  const pinFile = isCondaPinFile(path);
  const content = readFileSync(path, "utf8");
  const declarations = readCondaPins(content, pinFile).map(({ name, value }): PythonDeclaration => {
    const declaration: PythonDeclaration = {
      name,
      value,
      source,
      scope: "",
      kind: "pin",
      ecosystem: "Conda",
    };
    return declaration;
  });
  const project = createPythonProject(path, "conda", declarations, root);
  return project;
};
